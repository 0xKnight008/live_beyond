import { randomUUID } from 'node:crypto';
import { LedgerType } from '../../domain/enums';

/** 账期权益：total = held + debited + 剩余可拍。未用额度到期不滚存。 */
export interface Entitlement {
  entId: string;
  userId: string;
  cycle: string; // e.g. 2026-12
  totalEpisodes: number;
  held: number;
  debited: number;
  expiresAt: string;
}

export interface LedgerEntry {
  ledgerId: string;
  userId: string;
  type: LedgerType;
  amountEpisode: number; // 集数维度的增减（HOLD/DEBIT 为正，RELEASE 为负冲销）
  idempotencyKey: string;
  cycle: string;
  createdAt: string;
}

export interface EntitlementRepository {
  getForCycle(userId: string, cycle: string): Promise<Entitlement | null>;
  save(e: Entitlement): Promise<void>;
}
export interface LedgerRepository {
  exists(idempotencyKey: string): Promise<boolean>;
  append(entry: LedgerEntry): Promise<void>;
  listByUser(userId: string): Promise<LedgerEntry[]>;
}

export class InMemoryEntitlementRepository implements EntitlementRepository {
  private store = new Map<string, Entitlement>();
  async getForCycle(userId: string, cycle: string) {
    return this.store.get(`${userId}@${cycle}`) ?? null;
  }
  async save(e: Entitlement) {
    this.store.set(`${e.userId}@${e.cycle}`, e);
  }
}
export class InMemoryLedgerRepository implements LedgerRepository {
  private store: LedgerEntry[] = [];
  async exists(k: string) {
    return this.store.some((e) => e.idempotencyKey === k);
  }
  async append(e: LedgerEntry) {
    this.store.push(e);
  }
  async listByUser(userId: string) {
    return this.store.filter((e) => e.userId === userId);
  }
}

export class QuotaError extends Error {}

/**
 * 两阶段额度（集数口径，V1/V2 通用；钱在 M3 Stripe 侧）。
 * 铁律：
 *  - 每个动作带幂等键，重复请求返回同一结果，绝不重复占用；
 *  - 流水只追加（append-only），HOLD/DEBIT/RELEASE 全程留痕；
 *  - 失败/取消必须 RELEASE 释放预占；过检可看才 DEBIT 实扣。
 */
export class QuotaService {
  constructor(
    private readonly entitlements: EntitlementRepository,
    private readonly ledger: LedgerRepository,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /** 账期发放（订阅生效/续费）。幂等：同一 grantKey 重复发放不叠加。 */
  async grant(input: {
    userId: string;
    cycle: string;
    episodes: number;
    expiresAt: string;
    grantKey: string;
  }): Promise<Entitlement> {
    const existing = await this.entitlements.getForCycle(input.userId, input.cycle);
    if (existing) return existing; // 同账期已发放
    await this.appendLedger(input.userId, LedgerType.GRANT, input.episodes, input.grantKey, input.cycle);
    const ent: Entitlement = {
      entId: randomUUID(),
      userId: input.userId,
      cycle: input.cycle,
      totalEpisodes: input.episodes,
      held: 0,
      debited: 0,
      expiresAt: input.expiresAt,
    };
    await this.entitlements.save(ent);
    return ent;
  }

  /** 阶段一：开拍预占 1 集。 */
  async hold(input: { userId: string; cycle: string; holdKey: string }): Promise<Entitlement> {
    if (await this.ledger.exists(input.holdKey)) {
      return this.requireEntitlement(input.userId, input.cycle); // 幂等：已 HOLD 直接返回当前状态
    }
    const ent = await this.requireEntitlement(input.userId, input.cycle);
    this.assertNotExpired(ent);
    const available = ent.totalEpisodes - ent.held - ent.debited;
    if (available < 1) throw new QuotaError('可用集数不足，无法开拍');
    ent.held += 1;
    await this.entitlements.save(ent);
    await this.appendLedger(ent.userId, LedgerType.HOLD, 1, input.holdKey, ent.cycle);
    return ent;
  }

  /** 阶段二（成功）：过检可看，HOLD 转实扣。 */
  async debit(input: { userId: string; cycle: string; holdKey: string }): Promise<Entitlement> {
    const debitKey = `${input.holdKey}:debit`;
    if (await this.ledger.exists(debitKey)) {
      return this.requireEntitlement(input.userId, input.cycle);
    }
    const ent = await this.requireEntitlement(input.userId, input.cycle);
    if (ent.held < 1) throw new QuotaError('无预占额度可实扣（HOLD 缺失或已结算）');
    ent.held -= 1;
    ent.debited += 1;
    await this.entitlements.save(ent);
    await this.appendLedger(ent.userId, LedgerType.DEBIT, 1, debitKey, ent.cycle);
    return ent;
  }

  /** 阶段二（失败/取消）：释放预占，退回可用。 */
  async release(input: { userId: string; cycle: string; holdKey: string }): Promise<Entitlement> {
    const releaseKey = `${input.holdKey}:release`;
    if (await this.ledger.exists(releaseKey)) {
      return this.requireEntitlement(input.userId, input.cycle);
    }
    const ent = await this.requireEntitlement(input.userId, input.cycle);
    if (ent.held < 1) throw new QuotaError('无预占额度可释放');
    ent.held -= 1;
    await this.entitlements.save(ent);
    await this.appendLedger(ent.userId, LedgerType.RELEASE, -1, releaseKey, ent.cycle);
    return ent;
  }

  available(ent: Entitlement): number {
    return ent.totalEpisodes - ent.held - ent.debited;
  }

  private async requireEntitlement(userId: string, cycle: string): Promise<Entitlement> {
    const ent = await this.entitlements.getForCycle(userId, cycle);
    if (!ent) throw new QuotaError(`账期 ${cycle} 无权益记录`);
    return ent;
  }

  private assertNotExpired(ent: Entitlement): void {
    if (new Date(ent.expiresAt).getTime() <= this.clock().getTime()) {
      throw new QuotaError('账期权益已过期，未用额度不滚存');
    }
  }

  private async appendLedger(
    userId: string,
    type: LedgerType,
    amountEpisode: number,
    key: string,
    cycle: string,
  ): Promise<void> {
    if (await this.ledger.exists(key)) return; // 双重保险
    await this.ledger.append({
      ledgerId: randomUUID(),
      userId,
      type,
      amountEpisode,
      idempotencyKey: key,
      cycle,
      createdAt: this.clock().toISOString(),
    });
  }
}
