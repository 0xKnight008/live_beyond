/**
 * 集中配置，从环境变量读取；缺失密钥时以 undefined 传递，组合根决定是否可装配对应供应商。
 * M5：新增持久化 profile、DATABASE_URL 与真实适配器凭证；任何 secret 都不打印/不落盘。
 */
export type PersistenceProfile = 'memory' | 'pg';

export interface AppConfig {
  env: string;
  port: number;
  defaultLocale: string;
  /** Public web origin used for Magic Links, playback entries and Stripe returns. */
  publicWebUrl: string;
  /** User-facing production is enabled only for explicit non-production test adapters here. */
  userProductionEnabled: boolean;
  /** 持久化画像：memory（默认，零外部依赖，测试/单机）| pg（PostgreSQL + 持久队列）。 */
  persistence: PersistenceProfile;
  databaseUrl?: string;
  /** 单 isolate 内 PG 连接池上限；Workers + Hyperdrive 建议 1。 */
  databasePoolMax: number;
  /** pool：Node 长驻进程；client：Workers/Hyperdrive 短连接。 */
  databaseConnectionMode: 'pool' | 'client';
  /** PG 队列/Worker 参数。 */
  worker: {
    batchSize: number;
    leaseMs: number;
    backoffBaseMs: number;
  };
  /** 事务邮件默认供应商：Resend；两项齐全时优先于旧 SES 配置。 */
  resend?: {
    apiKey: string;
    fromAddress: string;
  };
  /** 旧部署的事务邮件回退供应商（SES）。 */
  ses?: {
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
    fromAddress: string;
    configurationSet?: string;
  };
  /** Cloudflare Stream 签名播放。 */
  cloudflareSigning?: {
    keyId: string;
    key: string;
  };
  secrets: {
    higgsfieldApiKey?: string;
    libtvAccessKey?: string;
    arkApiKey?: string;
    cloudflareAccountId?: string;
    cloudflareStreamToken?: string;
    stripeSecretKey?: string;
    stripeWebhookSecret?: string;
    stripeRenewPriceId?: string;
    stripeBurstPriceId?: string;
  };
}

function num(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const v = Number(env[key]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const persistence: PersistenceProfile = env.PERSISTENCE === 'pg' ? 'pg' : 'memory';

  const resend =
    env.RESEND_API_KEY && env.RESEND_FROM_ADDRESS
      ? {
          apiKey: env.RESEND_API_KEY,
          fromAddress: env.RESEND_FROM_ADDRESS,
        }
      : undefined;

  const ses =
    env.SES_REGION && env.SES_ACCESS_KEY_ID && env.SES_SECRET_ACCESS_KEY && env.SES_FROM_ADDRESS
      ? {
          region: env.SES_REGION,
          accessKeyId: env.SES_ACCESS_KEY_ID,
          secretAccessKey: env.SES_SECRET_ACCESS_KEY,
          fromAddress: env.SES_FROM_ADDRESS,
          configurationSet: env.SES_CONFIGURATION_SET,
        }
      : undefined;

  const cloudflareSigning =
    env.CF_STREAM_SIGNING_KEY_ID && env.CF_STREAM_SIGNING_KEY
      ? { keyId: env.CF_STREAM_SIGNING_KEY_ID, key: env.CF_STREAM_SIGNING_KEY }
      : undefined;

  return {
    env: env.NODE_ENV ?? 'development',
    port: num(env, 'PORT', 3000),
    defaultLocale: env.DEFAULT_LOCALE ?? 'en-US',
    publicWebUrl: (env.PUBLIC_WEB_URL ?? 'http://localhost:3000').replace(/\/$/, ''),
    userProductionEnabled: env.NODE_ENV !== 'production' && (persistence === 'memory' || env.USER_PRODUCTION_ENABLED === 'true'),
    persistence,
    databaseUrl: env.DATABASE_URL,
    databasePoolMax: num(env, 'DATABASE_POOL_MAX', 10),
    databaseConnectionMode: env.DATABASE_CONNECTION_MODE === 'client' ? 'client' : 'pool',
    worker: {
      batchSize: num(env, 'WORKER_BATCH_SIZE', 10),
      leaseMs: num(env, 'WORKER_LEASE_MS', 5 * 60_000),
      backoffBaseMs: num(env, 'WORKER_BACKOFF_BASE_MS', 1000),
    },
    resend,
    ses,
    cloudflareSigning,
    secrets: {
      higgsfieldApiKey: env.HIGGSFIELD_API_KEY,
      libtvAccessKey: env.LIBTV_ACCESS_KEY,
      arkApiKey: env.ARK_API_KEY,
      cloudflareAccountId: env.CLOUDFLARE_ACCOUNT_ID,
      cloudflareStreamToken: env.CLOUDFLARE_STREAM_TOKEN,
      stripeSecretKey: env.STRIPE_SECRET_KEY,
      stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET,
      stripeRenewPriceId: env.STRIPE_RENEW_PRICE_ID,
      stripeBurstPriceId: env.STRIPE_BURST_PRICE_ID,
    },
  };
}
