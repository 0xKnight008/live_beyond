/**
 * 领域状态枚举 —— 必须与 backend/sql/schema.sql 的 PG ENUM 保持一致。
 * 业务层只依赖这里的常量，不直接写魔法字符串。
 */

export const JobStatus = {
  PENDING: 'PENDING',
  QUOTA_HELD: 'QUOTA_HELD',
  QUEUED: 'QUEUED',
  STORYBOARDING: 'STORYBOARDING',
  ASSET_CHECK: 'ASSET_CHECK',
  GENERATING: 'GENERATING',
  COMPOSING: 'COMPOSING',
  QC: 'QC',
  READY: 'READY',
  NOTIFYING: 'NOTIFYING',
  DELIVERED: 'DELIVERED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
  MANUAL_REVIEW: 'MANUAL_REVIEW',
  CONSENT_EXPIRED: 'CONSENT_EXPIRED',
} as const;
export type JobStatus = (typeof JobStatus)[keyof typeof JobStatus];

/** 合法状态迁移表；编排器只允许沿此表推进，非法迁移直接拒绝。 */
export const JOB_TRANSITIONS: Record<JobStatus, JobStatus[]> = {
  PENDING: ['QUOTA_HELD', 'CANCELLED'],
  QUOTA_HELD: ['QUEUED', 'CANCELLED'],
  QUEUED: ['STORYBOARDING', 'CANCELLED'],
  STORYBOARDING: ['ASSET_CHECK', 'FAILED', 'MANUAL_REVIEW'],
  ASSET_CHECK: ['GENERATING', 'CONSENT_EXPIRED', 'MANUAL_REVIEW'],
  GENERATING: ['COMPOSING', 'FAILED', 'MANUAL_REVIEW'],
  COMPOSING: ['QC', 'FAILED'],
  QC: ['READY', 'GENERATING', 'MANUAL_REVIEW', 'FAILED'], // 质检不过按镜头补拍回到 GENERATING
  READY: ['NOTIFYING'],
  NOTIFYING: ['DELIVERED', 'MANUAL_REVIEW'], // 邮件失败独立重试，不回退 READY
  DELIVERED: [],
  FAILED: [], // 永久不可交付：释放预占额度
  CANCELLED: [], // 未启动可撤销：释放预占额度
  MANUAL_REVIEW: ['GENERATING', 'FAILED', 'CANCELLED'],
  CONSENT_EXPIRED: ['ASSET_CHECK'], // 重新授权后恢复
};

export const ShotStatus = {
  SUBMITTED: 'SUBMITTED',
  RUNNING: 'RUNNING',
  SUCCEEDED: 'SUCCEEDED',
  FAILED: 'FAILED',
  QUERY_PENDING: 'QUERY_PENDING', // 结果不明：先 QUERY，禁止盲目重提
} as const;
export type ShotStatus = (typeof ShotStatus)[keyof typeof ShotStatus];

export const LedgerType = {
  GRANT: 'GRANT', // 账期发放
  HOLD: 'HOLD', // 开拍预占
  DEBIT: 'DEBIT', // 过检可看实扣
  RELEASE: 'RELEASE', // 失败/取消释放
  REFUND: 'REFUND',
  COMPENSATE: 'COMPENSATE', // 人工补偿
} as const;
export type LedgerType = (typeof LedgerType)[keyof typeof LedgerType];

export const ConsentStatus = {
  PENDING: 'PENDING',
  ACTIVE: 'ACTIVE',
  EXPIRED: 'EXPIRED',
  REVOKED: 'REVOKED',
} as const;
export type ConsentStatus = (typeof ConsentStatus)[keyof typeof ConsentStatus];

export const Resolution = { R720P: 'r720p', R1080P: 'r1080p' } as const;
export type Resolution = (typeof Resolution)[keyof typeof Resolution];

/** V1 计费常量（人民币元） */
export const PRICING = {
  FREE_TRIAL: 0,
  RENEW_MONTHLY: 199, // 1 集/账期
  BURST_MONTHLY: 549, // 3 集/账期
  PAYMENT_FEE_RATE: 0.03, // 保守计提（微信/支付宝实际约 0.6%）
  VIEW_WINDOW_DAYS: 90, // 成片可看窗口（已确认，非 180）
  RENEW_GRACE_DAYS: 7, // 平台失败跨期释放额度的补做窗口
} as const;

/** 单集边际成本基线（来自产品方案，720p） */
export const EPISODE_COST = {
  FREE_TRIAL: 42.29, // 20s×1.20 + ¥6
  BASELINE: 100.45, // 45s×1.30 + ¥12
  STRESS: 154.08, // 60s×1.50 + ¥18
} as const;

export function assertTransition(from: JobStatus, to: JobStatus): void {
  if (!JOB_TRANSITIONS[from]?.includes(to)) {
    throw new Error(`非法作业状态迁移: ${from} -> ${to}`);
  }
}

// ============ V2：美国市场 / 多引擎 / 三语（2026-11-30 确认） ============

/** 三语 locale：美国英语为主，简体中文与美国西语并存 */
export const Locale = {
  ZH_CN: 'zh-CN',
  EN_US: 'en-US',
  ES_US: 'es-US',
} as const;
export type Locale = (typeof Locale)[keyof typeof Locale];
export const SUPPORTED_LOCALES: Locale[] = [Locale.EN_US, Locale.ZH_CN, Locale.ES_US];
export const DEFAULT_LOCALE: Locale = Locale.EN_US;

/** 视频引擎供应商（统一经 VideoModelAdapter，按镜头路由） */
export const EngineProvider = {
  MAGI2_HIGGSFIELD: 'magi2_higgsfield', // 主：国际 API、1080p 原生音画、¥0.5/s
  LIBTV: 'libtv', // 辅：OpenAPI 聚合，仅非肖像/虚拟角色，服务端调用
  SEEDANCE: 'seedance', // 兜底：最高保真真人特写 / 私域 asset://
} as const;
export type EngineProvider = (typeof EngineProvider)[keyof typeof EngineProvider];

/** 镜头路由标签：决定选哪个引擎 */
export type ShotRouteTag = 'virtual' | 'personalized' | 'premium_portrait';

/** 视频交付通道（大视频不落 OCI） */
export const DeliveryProvider = {
  CLOUDFLARE_STREAM: 'cloudflare_stream', // V2 主交付
  MUX: 'mux',
  YOUTUBE_MARKETING: 'youtube_marketing', // 仅公共预告/营销，不做付费私有交付
} as const;
export type DeliveryProvider = (typeof DeliveryProvider)[keyof typeof DeliveryProvider];

/** 美国合规状态 */
export const ConsentJurisdiction = {
  US: 'US', // right of publicity（州法，加州最严）+ AI 披露 + SAG-AFTRA 注意义务
  CN: 'CN', // PIPIA / 生成式 AI 备案
  EU: 'EU', // GDPR（后置）
} as const;
export type ConsentJurisdiction = (typeof ConsentJurisdiction)[keyof typeof ConsentJurisdiction];

/**
 * V2 美元定价（Stripe Web 订阅，规避应用商店 30%）。
 * Stripe 费率约 2.9% + $0.30；单位经济见 V2 评估文档 §4。
 */
export const US_PRICING = {
  currency: 'USD',
  FREE_TRIAL: 0,
  RENEW_MONTHLY: 19.99, // 1 集 1080p/账期
  BURST_MONTHLY: 59.99, // 3 集 1080p/账期
  STRIPE_PERCENT_FEE: 0.029,
  STRIPE_FIXED_FEE: 0.3,
  VIEW_WINDOW_DAYS: 90,
  RENEW_GRACE_DAYS: 7,
} as const;

/** V2 单集边际成本基线（美元，MAGI-2 主引擎，1080p，含废片倍率与其他变量） */
export const US_EPISODE_COST = {
  PERSONALIZED_45S: 6.6, // 个性化 45s×1.3 ≈ $4.1 生成 + $2.5 其他
  FULL_120S: 13.1, // 全量 120s×1.25 ≈ $10.6 生成 + $2.5 其他
  FREE_TRIAL_ACQ: 7.0, // 免费首集获客补贴近似
} as const;
