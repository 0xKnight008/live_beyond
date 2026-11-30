import { randomUUID } from 'node:crypto';
import {
  NormalizedStripeEvent,
  SubscriptionRepository,
  ProcessedEventRepository,
  StripeSignatureVerifier,
  SubscriptionRecord,
  PLAN_EPISODES,
} from './stripe.types';
import { QuotaService } from './quota.service';
import { LedgerType } from '../../domain/enums';
import { LedgerRepository } from './quota.service';

export class BillingError extends Error {}

/** 账期标识：按事件时间归到 YYYY-MM（美国订阅按月）。 */
function cycleOf(iso: string): string {
  return iso.slice(0, 7);
}

/**
 * Stripe 计费编排：
 *  - webhook 先验签，失败即拒（400）；
 *  - eventId 全局去重，重复投递只处理一次（Stripe 至少一次投递）；
 *  - invoice.paid → 订阅置 ACTIVE 并按账期发放额度（幂等 grantKey）；
 *  - payment_failed → PAST_DUE（宽限期，不立即清权益）；
 *  - subscription.deleted → CANCELLED（到期不续，到期后额度自然失效，不滚存）；
 *  - charge.refunded → 记 REFUND 流水（append-only）。
 */
export class BillingService {
  constructor(
    private readonly verifier: StripeSignatureVerifier,
    private readonly signingSecret: string,
    private readonly subscriptions: SubscriptionRepository,
    private readonly processedEvents: ProcessedEventRepository,
    private readonly quota: QuotaService,
    private readonly ledger: LedgerRepository,
    private readonly cycleLengthDays = 30,
  ) {}

  /** 处理原始 webhook：验签 + 去重 + 分发。返回是否实际处理（false=重复事件）。 */
  async handleWebhook(rawBody: string, signature: string): Promise<{ processed: boolean; eventId: string }> {
    const event = this.verifier.verify(rawBody, signature, this.signingSecret);

    if (await this.processedEvents.exists(event.eventId)) {
      return { processed: false, eventId: event.eventId }; // 幂等：重复事件直接确认
    }

    await this.dispatch(event);
    await this.processedEvents.markProcessed(event.eventId, new Date().toISOString());
    return { processed: true, eventId: event.eventId };
  }

  private async dispatch(e: NormalizedStripeEvent): Promise<void> {
    switch (e.type) {
      case 'checkout.session.completed':
      case 'invoice.paid':
        await this.onPaid(e);
        break;
      case 'invoice.payment_failed':
        await this.onPaymentFailed(e);
        break;
      case 'customer.subscription.updated':
        await this.onSubUpdated(e);
        break;
      case 'customer.subscription.deleted':
        await this.onSubDeleted(e);
        break;
      case 'charge.refunded':
        await this.onRefunded(e);
        break;
      default:
        throw new BillingError(`未支持的 Stripe 事件类型: ${(e as { type: string }).type}`);
    }
  }

  private async onPaid(e: NormalizedStripeEvent): Promise<void> {
    if (!e.subscriptionId || !e.planCode) throw new BillingError('付费事件缺少 subscription/plan');
    const episodes = PLAN_EPISODES[e.planCode];
    if (!episodes) throw new BillingError(`未知计划 ${e.planCode}`);

    const cycle = cycleOf(e.occurredAt);
    const cycleEnd = new Date(new Date(e.occurredAt).getTime() + this.cycleLengthDays * 86400e3).toISOString();

    const existing = await this.subscriptions.findByExternalId(e.subscriptionId);
    const sub: SubscriptionRecord = {
      subId: existing?.subId ?? randomUUID(),
      userId: e.userId,
      externalSubId: e.subscriptionId,
      customerId: e.customerId,
      planCode: e.planCode,
      status: 'ACTIVE',
      autoRenew: true,
      cycleStart: e.occurredAt,
      cycleEnd,
      updatedAt: new Date().toISOString(),
    };
    await this.subscriptions.save(sub);

    // 按账期发放额度（grantKey 含账期，续费新月重新发放；同账期重复事件幂等）
    await this.quota.grant({
      userId: e.userId,
      cycle,
      episodes,
      expiresAt: cycleEnd,
      grantKey: `stripe:${e.subscriptionId}:${cycle}`,
    });
  }

  private async onPaymentFailed(e: NormalizedStripeEvent): Promise<void> {
    if (!e.subscriptionId) return;
    const sub = await this.subscriptions.findByExternalId(e.subscriptionId);
    if (sub) {
      await this.subscriptions.save({ ...sub, status: 'PAST_DUE', updatedAt: new Date().toISOString() });
    }
  }

  private async onSubUpdated(e: NormalizedStripeEvent): Promise<void> {
    if (!e.subscriptionId) return;
    const sub = await this.subscriptions.findByExternalId(e.subscriptionId);
    if (!sub) return;
    const map = { active: 'ACTIVE', past_due: 'PAST_DUE', canceled: 'CANCELLED', unpaid: 'PAST_DUE', trialing: 'TRIAL' } as const;
    const next = e.status ? map[e.status] : undefined;
    if (next) await this.subscriptions.save({ ...sub, status: next, updatedAt: new Date().toISOString() });
  }

  private async onSubDeleted(e: NormalizedStripeEvent): Promise<void> {
    if (!e.subscriptionId) return;
    const sub = await this.subscriptions.findByExternalId(e.subscriptionId);
    if (sub) {
      await this.subscriptions.save({ ...sub, status: 'CANCELLED', autoRenew: false, updatedAt: new Date().toISOString() });
    }
  }

  private async onRefunded(e: NormalizedStripeEvent): Promise<void> {
    // 只追加 REFUND 流水，不改写历史；已发放额度的回收由对账/人工策略决定（保守不自动扣减在制作中的额度）
    const key = `refund:${e.eventId}`;
    if (await this.ledger.exists(key)) return;
    await this.ledger.append({
      ledgerId: randomUUID(),
      userId: e.userId,
      type: LedgerType.REFUND,
      amountEpisode: 0,
      idempotencyKey: key,
      cycle: cycleOf(e.occurredAt),
      createdAt: new Date().toISOString(),
    });
  }
}
