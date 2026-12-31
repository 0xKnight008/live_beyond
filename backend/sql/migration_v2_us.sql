-- V2 增量迁移：美国市场 / 多引擎 / Cloudflare 交付 / 三语 / 美国合规
-- 在 schema.sql 基础上执行；幂等（IF NOT EXISTS / IF EXISTS）。

-- 三语 locale
DO $$ BEGIN
  CREATE TYPE locale_t AS ENUM ('zh-CN','en-US','es-US');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- 引擎供应商
DO $$ BEGIN
  CREATE TYPE engine_provider_t AS ENUM ('magi2_higgsfield','libtv','seedance');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- 交付通道
DO $$ BEGIN
  CREATE TYPE delivery_provider_t AS ENUM ('cloudflare_stream','mux','youtube_marketing');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- 合规法域
DO $$ BEGIN
  CREATE TYPE jurisdiction_t AS ENUM ('US','CN','EU');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE users ADD COLUMN IF NOT EXISTS locale locale_t NOT NULL DEFAULT 'en-US';

-- 订阅改为美元多币种（保留旧人民币字段不破坏历史，新逻辑用 *_usd）
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS currency char(3) NOT NULL DEFAULT 'USD';
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS plan_price_usd numeric(10,2);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS currency char(3) NOT NULL DEFAULT 'USD';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stripe_payment_intent text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stripe_event_id text;
CREATE UNIQUE INDEX IF NOT EXISTS uq_order_stripe_event
  ON orders(stripe_event_id) WHERE stripe_event_id IS NOT NULL;

-- 镜头级引擎路由：记录每个镜头实际走的供应商与合规标签
ALTER TABLE shot_tasks ADD COLUMN IF NOT EXISTS provider engine_provider_t NOT NULL DEFAULT 'magi2_higgsfield';
ALTER TABLE shot_tasks ADD COLUMN IF NOT EXISTS route_tag text; -- virtual | personalized | premium_portrait
ALTER TABLE shot_tasks ADD COLUMN IF NOT EXISTS contains_real_face boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS idx_shot_provider ON shot_tasks(provider);

-- 交付通道从单一 TOS 扩展为可插拔（Cloudflare 为主）
ALTER TABLE media_objects ADD COLUMN IF NOT EXISTS delivery_provider delivery_provider_t;
ALTER TABLE media_objects ADD COLUMN IF NOT EXISTS playback_id text;
ALTER TABLE media_objects ADD COLUMN IF NOT EXISTS signed_url_expires_at timestamptz;
CREATE INDEX IF NOT EXISTS idx_media_playback ON media_objects(playback_id);

-- 成片 90 天观看窗口（deliveries 已有 view_expires_at，补充三语与法域）
ALTER TABLE deliveries ADD COLUMN IF NOT EXISTS locale locale_t NOT NULL DEFAULT 'en-US';

-- 肖像授权：美国 right-of-publicity 法域与 SAG-AFTRA/AI 披露合规
ALTER TABLE portrait_consents ADD COLUMN IF NOT EXISTS jurisdiction jurisdiction_t NOT NULL DEFAULT 'US';
ALTER TABLE portrait_consents ADD COLUMN IF NOT EXISTS publicity_signed_at timestamptz; -- 书面授权签署
ALTER TABLE portrait_consents ADD COLUMN IF NOT EXISTS sag_afhtra_notice boolean NOT NULL DEFAULT false;
ALTER TABLE portrait_consents ADD COLUMN IF NOT EXISTS ai_disclosure_accepted boolean NOT NULL DEFAULT false;

-- 三语文案资源（节点逻辑语言中性，文案外置）
CREATE TABLE IF NOT EXISTS localized_texts (
  resource_key text NOT NULL,          -- 如 node.laura-hawkins-01.choice.laura-hawkins-01-a
  locale       locale_t NOT NULL,
  text         text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (resource_key, locale)
);

-- 引擎供应商健康/熔断（供 EngineRouter 读取）
CREATE TABLE IF NOT EXISTS engine_health (
  provider     engine_provider_t PRIMARY KEY,
  healthy      boolean NOT NULL DEFAULT true,
  note         text,
  updated_at   timestamptz NOT NULL DEFAULT now()
);
INSERT INTO engine_health(provider, healthy) VALUES
  ('magi2_higgsfield', true), ('libtv', true), ('seedance', true)
ON CONFLICT (provider) DO NOTHING;
