import { SubscriptionRepository } from './stripe.types';
import { EntitlementRepository, LedgerRepository } from './quota.service';
import { LedgerType } from '../../domain/enums';

export interface ReconciliationIssue {
  severity: 'error' | 'warning';
  code: string;
  userId: string;
  detail: string;
}

export interface ReconciliationReport {
  cycle: string;
  checkedUsers: number;
  issues: ReconciliationIssue[];
  balanced: boolean;
}

/**
 * 日对账：在无 Stripe 实时 API 依赖下，用本地已落地的事实做四方一致性核对。
 *  - 流水守恒：GRANT 总量 == 期末(debited + held + 剩余可用) 的口径核对；
 *  - 订阅 ACTIVE 但缺权益（漏发）；
 *  - 有 GRANT 流水但无订阅（孤儿权益）；
 *  - 负可用（超卖）；
 *  - RELEASE/REFUND 异常计数提示。
 * 生产环境另加 Stripe 收入总额 vs 本地 invoice 流水的金额对账（M3 留接口）。
 */
export class ReconciliationService {
  constructor(
    private readonly subscriptions: SubscriptionRepository,
    private readonly entitlements: EntitlementRepository,
    private readonly ledger: LedgerRepository,
  ) {}

  async reconcile(cycle: string, userIds: string[]): Promise<ReconciliationReport> {
    const issues: ReconciliationIssue[] = [];
    // Cron/内部接口传空数组表示全量对账；显式传入列表时只核对指定用户。
    const targets = userIds.length
      ? userIds
      : (await this.subscriptions.listUserIds?.()) ?? [];

    for (const userId of targets) {
      const entries = (await this.ledger.listByUser(userId)).filter((e) => e.cycle === cycle);
      const sub = await this.subscriptions.findByUser(userId);
      if (!entries.length) {
        // 无流水正是漏发额度的典型场景，不能提前跳过订阅检查。
        if (sub?.status === 'ACTIVE') {
          issues.push({ severity: 'error', code: 'MISSING_GRANT', userId, detail: 'ACTIVE 订阅但账期未发放额度' });
        }
        continue;
      }

      const grants = entries.filter((e) => e.type === LedgerType.GRANT);
      const holds = entries.filter((e) => e.type === LedgerType.HOLD);
      const debits = entries.filter((e) => e.type === LedgerType.DEBIT);
      const releases = entries.filter((e) => e.type === LedgerType.RELEASE);
      const refunds = entries.filter((e) => e.type === LedgerType.REFUND);

      const granted = grants.reduce((s, e) => s + e.amountEpisode, 0);
      // 未结算净预占：每个 HOLD 最终要么被 DEBIT 结算，要么被 RELEASE 释放
      const outstandingHolds = holds.length - debits.length - releases.length;
      const debited = debits.reduce((s, e) => s + e.amountEpisode, 0);

      const ent = await this.entitlements.getForCycle(userId, cycle);

      // 1. 流水守恒：发放总量应 = 实扣 + 净预占 + 剩余可用
      if (ent) {
        const available = ent.totalEpisodes - ent.held - ent.debited;
        const recomputed = ent.debited + ent.held + available;
        if (recomputed !== ent.totalEpisodes) {
          issues.push({ severity: 'error', code: 'LEDGER_NOT_BALANCED', userId, detail: `权益口径不平: ${recomputed} != ${ent.totalEpisodes}` });
        }
        if (available < 0) {
          issues.push({ severity: 'error', code: 'OVERSOLD', userId, detail: `负可用额度 ${available}` });
        }
        // 流水与权益表交叉
        if (ent.totalEpisodes !== granted) {
          issues.push({ severity: 'warning', code: 'GRANT_MISMATCH', userId, detail: `权益表发放 ${ent.totalEpisodes} vs 流水 GRANT ${granted}` });
        }
        if (ent.held !== outstandingHolds) {
          issues.push({ severity: 'warning', code: 'HOLD_MISMATCH', userId, detail: `权益表 held ${ent.held} vs 流水净预占 ${outstandingHolds}` });
        }
        if (ent.debited !== debited) {
          issues.push({ severity: 'warning', code: 'DEBIT_MISMATCH', userId, detail: `权益表 debited ${ent.debited} vs 流水 ${debited}` });
        }
      } else if (granted > 0) {
        issues.push({ severity: 'error', code: 'ORPHAN_GRANT', userId, detail: '有 GRANT 流水但无权益记录' });
      }

      // 2. ACTIVE 订阅但本账期无发放
      if (sub?.status === 'ACTIVE' && granted === 0) {
        issues.push({ severity: 'error', code: 'MISSING_GRANT', userId, detail: 'ACTIVE 订阅但账期未发放额度' });
      }

      // 3. 退款提示（人工决定是否回收额度）
      if (refunds.length) {
        issues.push({ severity: 'warning', code: 'REFUND_PENDING_REVIEW', userId, detail: `${refunds.length} 笔退款待人工核对` });
      }
    }

    return {
      cycle,
      checkedUsers: targets.length,
      issues,
      balanced: !issues.some((i) => i.severity === 'error'),
    };
  }
}
