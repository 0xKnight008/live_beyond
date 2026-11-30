/** 集中配置，从环境变量读取；缺失密钥时以 undefined 传递，组合根决定是否可装配对应供应商。 */
export interface AppConfig {
  env: string;
  port: number;
  defaultLocale: string;
  secrets: {
    higgsfieldApiKey?: string;
    libtvAccessKey?: string;
    arkApiKey?: string;
    cloudflareAccountId?: string;
    cloudflareStreamToken?: string;
    stripeSecretKey?: string;
    stripeWebhookSecret?: string;
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return {
    env: env.NODE_ENV ?? 'development',
    port: Number(env.PORT ?? 3000),
    defaultLocale: env.DEFAULT_LOCALE ?? 'en-US',
    secrets: {
      higgsfieldApiKey: env.HIGGSFIELD_API_KEY,
      libtvAccessKey: env.LIBTV_ACCESS_KEY,
      arkApiKey: env.ARK_API_KEY,
      cloudflareAccountId: env.CLOUDFLARE_ACCOUNT_ID,
      cloudflareStreamToken: env.CLOUDFLARE_STREAM_TOKEN,
      stripeSecretKey: env.STRIPE_SECRET_KEY,
      stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET,
    },
  };
}
