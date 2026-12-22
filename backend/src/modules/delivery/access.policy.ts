import { AccessPolicy } from './delivery.service';
import { SubscriptionRepository } from '../billing/stripe.types';
import { US_PRICING } from '../../domain/enums';

/**
 * 播放权益策略：订阅 ACTIVE / PAST_DUE（宽限期内）允许播放。
 * M3 用订阅仓储内存判定；生产可叠加 90 天窗口（DeliveryService 已单独校验）与风控。
 */
export class SubscriptionAccessPolicy implements AccessPolicy {
  constructor(private readonly subscriptions: SubscriptionRepository) {}

  async canPlay(userId: string, at = new Date()): Promise<boolean> {
    const sub = await this.subscriptions.findByUser(userId);
    if (!sub) return false;
    const cycleEnd = new Date(sub.cycleEnd).getTime();
    if (!Number.isFinite(cycleEnd)) return false;
    const now = at.getTime();
    if (sub.status === 'ACTIVE' || sub.status === 'TRIAL') return cycleEnd > now;
    if (sub.status === 'PAST_DUE') {
      return now < cycleEnd + US_PRICING.RENEW_GRACE_DAYS * 86400e3;
    }
    return false;
  }
}

/** 测试/免费首集用：始终放行（仅限 isFreeTrial 交付，生产不可默认使用）。 */
export class AllowAllAccessPolicy implements AccessPolicy {
  async canPlay(): Promise<boolean> {
    return true;
  }
}
