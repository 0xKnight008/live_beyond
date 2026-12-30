/**
 * Stripe 接入端口。真实实现用 stripe SDK + webhook 签名验证；
 * M3 提供 Fake 实现（FakeStripeGateway），领域服务只依赖本接口，不出现 stripe 专有类型。
 */

/** 归一化后的 Stripe 事件（屏蔽原始 event 结构）。 */
export interface NormalizedStripeEvent {
  eventId: string; // evt_xxx，全局去重键
  type: StripeEventType;
  customerId: string;
  userId: string; // 通过 customer metadata 映射回本系统用户
  subscriptionId?: string;
  invoiceId?: string;
  amountUsd?: number; // 含税实收，单位美元
  currency?: string;
  planCode?: string; // renew19.99 | burst59.99
  status?: StripeSubStatus;
  occurredAt: string;
}

export type StripeEventType =
  | 'checkout.session.completed'
  | 'invoice.paid'
  | 'invoice.payment_failed'
  | 'customer.subscription.updated'
  | 'customer.subscription.deleted'
  | 'charge.refunded';

export type StripeSubStatus = 'active' | 'past_due' | 'canceled' | 'trialing' | 'unpaid';

/** 验签：真实实现 stripe.webhooks.constructEvent，失败抛错。 */
export interface StripeSignatureVerifier {
  verify(rawBody: string, signature: string, signingSecret: string): NormalizedStripeEvent;
}

/** 订阅记录（对应 subscriptions 表）。 */
export interface SubscriptionRecord {
  subId: string;
  userId: string;
  externalSubId: string; // stripe subscription id
  customerId: string;
  planCode: string;
  status: 'TRIAL' | 'ACTIVE' | 'PAST_DUE' | 'CANCELLED' | 'EXPIRED';
  autoRenew: boolean;
  cycleStart: string;
  cycleEnd: string;
  updatedAt: string;
}

export interface SubscriptionRepository {
  save(sub: SubscriptionRecord): Promise<void>;
  findByExternalId(externalSubId: string): Promise<SubscriptionRecord | null>;
  findByUser(userId: string): Promise<SubscriptionRecord | null>;
  /** 列出有订阅记录的用户，供 Cron 做全量日对账。 */
  listUserIds?(): Promise<string[]>;
}

export interface ProcessedEventRepository {
  /** 事件是否已处理（幂等去重）。 */
  exists(eventId: string): Promise<boolean>;
  markProcessed(eventId: string, at: string): Promise<void>;
}

export class InMemorySubscriptionRepository implements SubscriptionRepository {
  private byExt = new Map<string, SubscriptionRecord>();
  private byUser = new Map<string, SubscriptionRecord>();
  async save(s: SubscriptionRecord) {
    this.byExt.set(s.externalSubId, s);
    this.byUser.set(s.userId, s);
  }
  async findByExternalId(id: string) {
    return this.byExt.get(id) ?? null;
  }
  async findByUser(userId: string) {
    return this.byUser.get(userId) ?? null;
  }
  async listUserIds() {
    return [...this.byUser.keys()];
  }
}
export class InMemoryProcessedEventRepository implements ProcessedEventRepository {
  private set = new Set<string>();
  async exists(eventId: string) {
    return this.set.has(eventId);
  }
  async markProcessed(eventId: string) {
    this.set.add(eventId);
  }
}

/** 计划 → 每账期集数（与 US_PRICING 对应）。 */
export const PLAN_EPISODES: Record<string, number> = {
  'renew19.99': 1,
  'burst59.99': 3,
};
