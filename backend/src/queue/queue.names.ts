/** 队列名常量：生产环境与 BullMQ queue 名称一一对应。 */
export const QUEUE = {
  PRODUCTION: 'production', // 制作流水线（分镜→门禁→DAG→合成→QC）
  DELIVERY: 'delivery', // READY 后入片 Cloudflare + 通知
  EMAIL: 'email', // 事务邮件独立重试
  SWEEP_EXPIRY: 'sweep-expiry', // 90 天到期清理
  EXPIRY_REMINDER: 'expiry-reminder', // T-14/T-7/T-1 提醒
  RECONCILE: 'reconcile', // 日对账
} as const;
export type QueueName = (typeof QUEUE)[keyof typeof QUEUE];
