-- Interactive Film V1 — PostgreSQL DDL
-- 模块化单体的统一逻辑库；所有金额单位：人民币元（numeric(12,2)），时长单位：秒。
-- 不可变流水表只追加，应用层禁止 UPDATE/DELETE（另用规则/权限加固）。

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "citext";

-- ---------- 枚举 ----------
CREATE TYPE job_status AS ENUM (
  'PENDING','QUOTA_HELD','QUEUED','STORYBOARDING','ASSET_CHECK','GENERATING',
  'COMPOSING','QC','READY','NOTIFYING','DELIVERED',
  'FAILED','CANCELLED','MANUAL_REVIEW','CONSENT_EXPIRED'
);
CREATE TYPE shot_status AS ENUM ('SUBMITTED','RUNNING','SUCCEEDED','FAILED','QUERY_PENDING');
CREATE TYPE ledger_type AS ENUM ('GRANT','HOLD','DEBIT','RELEASE','REFUND','COMPENSATE');
CREATE TYPE consent_status AS ENUM ('PENDING','ACTIVE','EXPIRED','REVOKED');
CREATE TYPE sub_status AS ENUM ('TRIAL','ACTIVE','PAST_DUE','CANCELLED','EXPIRED');
CREATE TYPE resolution_t AS ENUM ('r720p','r1080p');

-- ---------- IAM ----------
CREATE TABLE users (
  user_id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email          citext NOT NULL UNIQUE,
  email_verified boolean NOT NULL DEFAULT false,
  display_name   text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  deleted_at     timestamptz
);
CREATE TABLE email_verifications (
  token       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(user_id),
  purpose     text NOT NULL,                 -- signup | notification | marketing
  consumed_at timestamptz,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------- Story Engine ----------
CREATE TABLE script_versions (
  script_id   text NOT NULL,
  version     text NOT NULL,
  graph_json  jsonb NOT NULL,                -- 完整剧本图（节点/选项/进入条件/状态delta）
  locked      boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (script_id, version)
);
CREATE TABLE story_instances (
  instance_id  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(user_id),
  script_id    text NOT NULL,
  version      text NOT NULL,
  current_node text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
-- 每集快照：锁定当时角色、事实、关系、剧本版本
CREATE TABLE story_snapshots (
  snapshot_id  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  instance_id  uuid NOT NULL REFERENCES story_instances(instance_id),
  node_id      text NOT NULL,
  facts        jsonb NOT NULL DEFAULT '{}',
  relations    jsonb NOT NULL DEFAULT '{}',
  character_ids jsonb NOT NULL DEFAULT '[]',
  script_version text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- ---------- Character & Consent ----------
CREATE TABLE characters (
  character_id  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid REFERENCES users(user_id),       -- 预置演员可为空
  script_id     text NOT NULL,
  role_key      text NOT NULL,                        -- 如 laura-hawkins / philip-sterling
  is_self       boolean NOT NULL DEFAULT false,
  look_json     jsonb NOT NULL DEFAULT '{}',          -- 定妆/服装/色调（不含人脸原图）
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE portrait_consents (
  consent_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(user_id),
  character_id  uuid NOT NULL REFERENCES characters(character_id),
  asset_ref     text,                                 -- 仅存 asset:// ID，绝不存人脸原图/生物特征
  status        consent_status NOT NULL DEFAULT 'PENDING',
  scopes        jsonb NOT NULL DEFAULT '[]',          -- 预览/合成/分享用途授权
  granted_at    timestamptz,
  expires_at    timestamptz,
  revoked_at    timestamptz,
  upstream_delete_at timestamptz,                     -- 撤回后发起上游删除的回执时间
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------- Production ----------
CREATE TABLE production_jobs (
  job_id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(user_id),
  instance_id      uuid NOT NULL REFERENCES story_instances(instance_id),
  node_id          text NOT NULL,
  idempotency_key  text NOT NULL UNIQUE,              -- 客户端幂等去重
  status           job_status NOT NULL DEFAULT 'PENDING',
  resolution       resolution_t NOT NULL DEFAULT 'r720p',
  model_version    text NOT NULL DEFAULT 'seedance-2.5',
  shot_budget_sec  int NOT NULL DEFAULT 120,
  cost_cap         numeric(12,2) NOT NULL,            -- 补拍成本上限
  entitlement_hold_id uuid,
  is_free_trial    boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_jobs_user_status ON production_jobs(user_id, status);

CREATE TABLE shot_tasks (
  shot_id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id           uuid NOT NULL REFERENCES production_jobs(job_id) ON DELETE CASCADE,
  seq              int NOT NULL,
  depends_on       uuid[] NOT NULL DEFAULT '{}',      -- 连续性镜头依赖（串行）
  upstream_task_id text,                              -- 方舟任务ID，回查/对账用
  attempts         int NOT NULL DEFAULT 0,
  model_version    text,
  tokens           bigint NOT NULL DEFAULT 0,
  billed_sec       numeric(8,2) NOT NULL DEFAULT 0,
  status           shot_status NOT NULL DEFAULT 'SUBMITTED',
  error_note       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, seq)
);

-- ---------- Billing ----------
CREATE TABLE subscriptions (
  sub_id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(user_id),
  plan_code     text NOT NULL,                       -- free | renew199 | burst549
  status        sub_status NOT NULL DEFAULT 'TRIAL',
  cycle_start   timestamptz NOT NULL DEFAULT now(),
  cycle_end     timestamptz NOT NULL,
  auto_renew    boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE entitlements (
  ent_id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(user_id),
  sub_id        uuid REFERENCES subscriptions(sub_id),
  cycle         text NOT NULL,                       -- 账期标识 2026-12
  total_episodes int NOT NULL,
  held          int NOT NULL DEFAULT 0,
  debited       int NOT NULL DEFAULT 0,
  expires_at    timestamptz NOT NULL,                -- 未用额度到期清零，不滚存
  UNIQUE (user_id, cycle)
);
CREATE TABLE orders (
  order_id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(user_id),
  channel       text NOT NULL,                       -- wechat | alipay
  amount        numeric(12,2) NOT NULL,
  external_order_no text,
  status        text NOT NULL DEFAULT 'CREATED',
  created_at    timestamptz NOT NULL DEFAULT now()
);
-- 不可变流水（只追加）
CREATE TABLE billing_ledger (
  ledger_id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users(user_id),
  order_id       uuid REFERENCES orders(order_id),
  event_id       text NOT NULL,                     -- 支付渠道事件ID，去重
  type           ledger_type NOT NULL,
  amount_episode int NOT NULL DEFAULT 0,
  amount_money   numeric(12,2) NOT NULL DEFAULT 0,
  cycle          text,
  idempotency_key text NOT NULL UNIQUE,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX uq_ledger_event ON billing_ledger(event_id) WHERE event_id IS NOT NULL;

-- ---------- Media / Storage ----------
CREATE TABLE media_objects (
  object_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id        uuid REFERENCES production_jobs(job_id),
  kind          text NOT NULL,                       -- raw_shot | master | cover | asset
  storage_uri   text NOT NULL,                       -- tos://bucket/key（私有）
  size_bytes    bigint,
  expires_at    timestamptz,                         -- 成片 90 天 / raw 随授权清理
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE deliveries (
  delivery_id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id        uuid NOT NULL REFERENCES production_jobs(job_id),
  user_id       uuid NOT NULL REFERENCES users(user_id),
  view_expires_at timestamptz NOT NULL,              -- 交付起 90 天
  downloadable  boolean NOT NULL DEFAULT true,
  delivered_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------- Notification ----------
CREATE TABLE email_messages (
  message_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(user_id),
  purpose       text NOT NULL,                       -- verify | ready | expiry_t14/t7/t1 | marketing
  subject       text NOT NULL,
  play_entry_url text,                               -- 只发入口，不发视频
  status        text NOT NULL DEFAULT 'QUEUED',      -- QUEUED|SENT|BOUNCED
  attempts      int NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now(),
  sent_at       timestamptz
);
CREATE TABLE youtube_publishes (
  publish_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id        uuid REFERENCES production_jobs(job_id),
  video_id      text,
  privacy       text NOT NULL DEFAULT 'unlisted',
  ai_disclosed  boolean NOT NULL DEFAULT true,
  status        text NOT NULL DEFAULT 'PENDING',
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------- Ops ----------
CREATE TABLE manual_reviews (
  review_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id        uuid REFERENCES production_jobs(job_id),
  reason        text NOT NULL,
  resolution    text,                                -- approve | reshoot | reject
  handled_by    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  handled_at    timestamptz
);

-- 不可变流水加固：禁止更新/删除（应用账号）
CREATE RULE no_update_ledger AS ON UPDATE TO billing_ledger DO INSTEAD NOTHING;
CREATE RULE no_delete_ledger AS ON DELETE TO billing_ledger DO INSTEAD NOTHING;
