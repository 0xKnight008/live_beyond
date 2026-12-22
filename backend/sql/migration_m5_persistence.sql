-- =====================================================================
-- M5 — Persistence & concurrency foundation migration
-- 目标：把内存/Fake 原型落到 PostgreSQL，支持多节点原子领取与租约恢复。
-- 约定：金额 V2 用 USD numeric(12,2)；时长单位秒；不可变流水只追加。
-- 幂等：所有去重靠唯一索引 + ON CONFLICT DO NOTHING，应用层不做先查后写。
-- 本迁移对齐 backend/src/infra/postgres 的仓储实现，幂等可重复执行。
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "citext";

-- ---------------------------------------------------------------------
-- 0. 枚举补齐（V2 新增状态；与 domain/enums.ts const 对象保持字面值一致）
-- ---------------------------------------------------------------------
-- queue_jobs 使用独立状态枚举；shot_tasks.route_tag 保持 text，
-- 与 domain/enums.ts 的 virtual | personalized | premium_portrait 对齐。
DO $$ BEGIN
  CREATE TYPE queue_job_status AS ENUM ('waiting','active','completed','failed','dead');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------------
-- 1. 制作作业 / 镜头：补齐 V2 领域字段
-- ---------------------------------------------------------------------
ALTER TABLE production_jobs
  ADD COLUMN IF NOT EXISTS hold_key        text,
  ADD COLUMN IF NOT EXISTS master_uri      text,
  ADD COLUMN IF NOT EXISTS cycle           text,
  ADD COLUMN IF NOT EXISTS node_id         text;

-- 既有 shot_budget_sec 已存在；成本上限 cost_cap 已存在（V1 CNY，V2 复用作 USD 数值列，语义在应用层）
ALTER TABLE shot_tasks
  ADD COLUMN IF NOT EXISTS route_tag         text,
  ADD COLUMN IF NOT EXISTS contains_real_face boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS provider          text,
  ADD COLUMN IF NOT EXISTS output_uri        text,
  ADD COLUMN IF NOT EXISTS spec_json         jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS depends_on_seq    int[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS route_seq         int;

-- 修复早期 M5 的错误枚举/约束：route_tag 是领域路由标签，provider 在首次落镜头时尚未选路。
ALTER TABLE production_jobs DROP COLUMN IF EXISTS shot_budget_sec_existing;
ALTER TABLE shot_tasks ALTER COLUMN route_tag TYPE text;
DROP TYPE IF EXISTS shot_route_tag;
ALTER TABLE shot_tasks ALTER COLUMN provider DROP NOT NULL;
ALTER TABLE shot_tasks ALTER COLUMN provider DROP DEFAULT;

-- 镜头幂等：同作业同 seq 唯一（已有 UNIQUE(job_id, seq)），上游句柄回查索引
CREATE INDEX IF NOT EXISTS idx_shot_upstream ON shot_tasks(upstream_task_id) WHERE upstream_task_id IS NOT NULL;

-- ---------------------------------------------------------------------
-- 2. 持久化消息队列（BullMQ 同构；多节点靠 SKIP LOCKED 原子领取）
--    生产若改用 Redis/BullMQ，本表与 PgQueue 整体替换，Worker 处理器不变。
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS queue_jobs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL,                         -- 对应 QUEUE.* 常量
  data_json       jsonb NOT NULL,
  status          queue_job_status NOT NULL DEFAULT 'waiting',
  attempts_made   int NOT NULL DEFAULT 0,
  max_attempts    int NOT NULL DEFAULT 3,
  dedupe_key      text,                                  -- 幂等：name+dedupe_key 唯一
  last_error      text,
  -- 领取与租约
  claimed_by      text,                                  -- worker 实例 id
  lease_expires_at timestamptz,                          -- 租约到期；超时可被其他节点回收
  available_at    timestamptz NOT NULL DEFAULT now(),    -- 退避后可再次领取的时刻
  -- 审计
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- 幂等入队：同名同 dedupe_key 只保留一条
CREATE UNIQUE INDEX IF NOT EXISTS uq_queue_dedupe
  ON queue_jobs(name, dedupe_key) WHERE dedupe_key IS NOT NULL;

-- 领取热点索引：按队列 + 状态 + 可领取时间，配合 SKIP LOCKED
CREATE INDEX IF NOT EXISTS idx_queue_claim
  ON queue_jobs(name, status, available_at);

-- 租约回收扫描
CREATE INDEX IF NOT EXISTS idx_queue_lease
  ON queue_jobs(status, lease_expires_at) WHERE status = 'active';

-- ---------------------------------------------------------------------
-- 3. Stripe 事件幂等去重（ProcessedEventRepository）
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS processed_stripe_events (
  event_id     text PRIMARY KEY,
  processed_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 4. 订阅外部映射补齐（subscriptions 已存在，补 stripe 句柄列）
-- ---------------------------------------------------------------------
ALTER TABLE subscriptions
  ADD COLUMN IF NOT EXISTS external_sub_id text,
  ADD COLUMN IF NOT EXISTS customer_id     text,
  ADD COLUMN IF NOT EXISTS updated_at      timestamptz NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS uq_sub_external ON subscriptions(external_sub_id) WHERE external_sub_id IS NOT NULL;

-- ---------------------------------------------------------------------
-- 5. 交付记录（DeliveryRepository；只存 playbackId/cfstream 引用，不存字节）
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS deliveries_record (
  delivery_id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id           uuid NOT NULL UNIQUE REFERENCES production_jobs(job_id),
  user_id          uuid NOT NULL REFERENCES users(user_id),
  playback_id      text NOT NULL,
  storage_uri      text NOT NULL,                          -- cfstream://uid
  default_locale   text NOT NULL,
  delivered_at     timestamptz NOT NULL DEFAULT now(),
  view_expires_at  timestamptz NOT NULL,                   -- 交付起 90 天
  revoked          boolean NOT NULL DEFAULT false,
  revoked_at       timestamptz,
  deleted_at       timestamptz
);
CREATE INDEX IF NOT EXISTS idx_delivery_user_active ON deliveries_record(user_id) WHERE revoked = false;
CREATE INDEX IF NOT EXISTS idx_delivery_expiry ON deliveries_record(view_expires_at) WHERE revoked = false;

-- ---------------------------------------------------------------------
-- 6. 邮件消息补齐 V2 字段（email_messages 已存在，补 locale/dedupe/max_attempts/last_error）
-- ---------------------------------------------------------------------
ALTER TABLE email_messages
  ADD COLUMN IF NOT EXISTS locale       text NOT NULL DEFAULT 'en-US',
  ADD COLUMN IF NOT EXISTS dedupe_key   text,
  ADD COLUMN IF NOT EXISTS max_attempts int NOT NULL DEFAULT 4,
  ADD COLUMN IF NOT EXISTS last_error   text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_email_dedupe ON email_messages(dedupe_key) WHERE dedupe_key IS NOT NULL;

-- ---------------------------------------------------------------------
-- 7. 治理：成本流水（按 UTC 日聚合）
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cost_events (
  cost_id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      text NOT NULL,
  job_id       text NOT NULL,
  amount_usd   numeric(12,4) NOT NULL,
  source       text NOT NULL,
  occurred_at  timestamptz NOT NULL DEFAULT now(),
  day_utc      date NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
);
CREATE INDEX IF NOT EXISTS idx_cost_day ON cost_events(day_utc);

-- ---------------------------------------------------------------------
-- 8. 指标事件（append-only，event_id 幂等）
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS metric_events (
  event_id  text PRIMARY KEY,
  name      text NOT NULL,
  user_id   text NOT NULL,
  at        timestamptz NOT NULL,
  attrs     jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_metric_name ON metric_events(name);

-- ---------------------------------------------------------------------
-- 9. AI 显式标识记录（合规硬门禁，append-only）
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ai_disclosures (
  disclosure_id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id          text NOT NULL UNIQUE,
  label           text NOT NULL,
  disclosure_key  text NOT NULL,
  machine_markers jsonb NOT NULL,
  locales         jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- 10. 人工复核留痕（manual_reviews 已存在，补 V2 决策列）
-- ---------------------------------------------------------------------
ALTER TABLE manual_reviews
  ADD COLUMN IF NOT EXISTS reviewer_id text,
  ADD COLUMN IF NOT EXISTS decision    text,
  ADD COLUMN IF NOT EXISTS note        text,
  ADD COLUMN IF NOT EXISTS at          timestamptz NOT NULL DEFAULT now();

-- ---------------------------------------------------------------------
-- 11. 肖像授权补齐 V2 字段（jurisdiction）
-- ---------------------------------------------------------------------
ALTER TABLE portrait_consents
  ADD COLUMN IF NOT EXISTS jurisdiction text NOT NULL DEFAULT 'US';
