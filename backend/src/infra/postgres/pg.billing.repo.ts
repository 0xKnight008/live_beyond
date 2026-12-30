/**
 * 计费域 PostgreSQL 仓储（M5）。
 * 实现 quota.service / stripe.types 中的既有接口。
 * 关键：billing_ledger 为不可变流水，append 用 ON CONFLICT DO NOTHING 实现幂等；
 * 权益表 held/debited 由服务层在事务内更新（两阶段 HOLD→DEBIT/RELEASE）。
 */
import { PgExecutor, toIso, toNum } from './pg.database';
import {
  Entitlement,
  EntitlementRepository,
  LedgerEntry,
  LedgerRepository,
} from '../../modules/billing/quota.service';
import {
  ProcessedEventRepository,
  SubscriptionRecord,
  SubscriptionRepository,
} from '../../modules/billing/stripe.types';

// ---------- 权益（账期额度） ----------
export class PgEntitlementRepository implements EntitlementRepository {
  constructor(private readonly db: PgExecutor) {}

  async getForCycle(userId: string, cycle: string): Promise<Entitlement | null> {
    const r = await this.db.query(
      `SELECT ent_id, user_id, cycle, total_episodes, held, debited, expires_at
       FROM entitlements WHERE user_id = $1 AND cycle = $2`,
      [userId, cycle],
    );
    if (!r.rowCount) return null;
    const x = r.rows[0];
    return {
      entId: x.ent_id,
      userId: x.user_id,
      cycle: x.cycle,
      totalEpisodes: toNum(x.total_episodes),
      held: toNum(x.held),
      debited: toNum(x.debited),
      expiresAt: toIso(x.expires_at) as string,
    };
  }

  async save(e: Entitlement): Promise<void> {
    await this.db.query(
      `INSERT INTO entitlements
        (ent_id, user_id, cycle, total_episodes, held, debited, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (user_id, cycle) DO UPDATE SET
         total_episodes = EXCLUDED.total_episodes,
         held = EXCLUDED.held,
         debited = EXCLUDED.debited,
         expires_at = EXCLUDED.expires_at`,
      [e.entId, e.userId, e.cycle, e.totalEpisodes, e.held, e.debited, e.expiresAt],
    );
  }
}

// ---------- 不可变流水（append-only + 幂等） ----------
export class PgLedgerRepository implements LedgerRepository {
  constructor(private readonly db: PgExecutor) {}

  async exists(idempotencyKey: string): Promise<boolean> {
    const r = await this.db.query(
      'SELECT 1 FROM billing_ledger WHERE idempotency_key = $1 LIMIT 1',
      [idempotencyKey],
    );
    return (r.rowCount ?? 0) > 0;
  }

  async append(entry: LedgerEntry): Promise<void> {
    // event_id 非空唯一索引：用幂等键承载，保证重复投递不产生第二条
    await this.db.query(
      `INSERT INTO billing_ledger
        (ledger_id, user_id, event_id, type, amount_episode, cycle, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [
        entry.ledgerId,
        entry.userId,
        entry.idempotencyKey,
        entry.type,
        entry.amountEpisode,
        entry.cycle,
        entry.idempotencyKey,
      ],
    );
  }

  async listByUser(userId: string): Promise<LedgerEntry[]> {
    const r = await this.db.query(
      `SELECT ledger_id, user_id, type, amount_episode, idempotency_key, cycle, created_at
       FROM billing_ledger WHERE user_id = $1 ORDER BY created_at`,
      [userId],
    );
    return r.rows.map((x) => ({
      ledgerId: x.ledger_id,
      userId: x.user_id,
      type: x.type,
      amountEpisode: toNum(x.amount_episode),
      idempotencyKey: x.idempotency_key,
      cycle: x.cycle ?? '',
      createdAt: toIso(x.created_at) as string,
    }));
  }
}

// ---------- 订阅（Stripe 句柄映射） ----------
export class PgSubscriptionRepository implements SubscriptionRepository {
  constructor(private readonly db: PgExecutor) {}

  private map(x: Record<string, unknown>): SubscriptionRecord {
    return {
      subId: x.sub_id as string,
      userId: x.user_id as string,
      externalSubId: (x.external_sub_id as string) ?? '',
      customerId: (x.customer_id as string) ?? '',
      planCode: x.plan_code as string,
      status: x.status as SubscriptionRecord['status'],
      autoRenew: Boolean(x.auto_renew),
      cycleStart: toIso(x.cycle_start) as string,
      cycleEnd: toIso(x.cycle_end) as string,
      updatedAt: toIso(x.updated_at) as string,
    };
  }

  async save(sub: SubscriptionRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO subscriptions
        (sub_id, user_id, plan_code, status, cycle_start, cycle_end, auto_renew,
         external_sub_id, customer_id, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now())
       ON CONFLICT (sub_id) DO UPDATE SET
         plan_code = EXCLUDED.plan_code,
         status = EXCLUDED.status,
         cycle_start = EXCLUDED.cycle_start,
         cycle_end = EXCLUDED.cycle_end,
         auto_renew = EXCLUDED.auto_renew,
         external_sub_id = EXCLUDED.external_sub_id,
         customer_id = EXCLUDED.customer_id,
         updated_at = now()`,
      [
        sub.subId,
        sub.userId,
        sub.planCode,
        sub.status,
        sub.cycleStart,
        sub.cycleEnd,
        sub.autoRenew,
        sub.externalSubId,
        sub.customerId,
      ],
    );
  }

  async findByExternalId(externalSubId: string): Promise<SubscriptionRecord | null> {
    const r = await this.db.query(
      'SELECT * FROM subscriptions WHERE external_sub_id = $1',
      [externalSubId],
    );
    return r.rowCount ? this.map(r.rows[0]) : null;
  }

  async findByUser(userId: string): Promise<SubscriptionRecord | null> {
    const r = await this.db.query(
      'SELECT * FROM subscriptions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1',
      [userId],
    );
    return r.rowCount ? this.map(r.rows[0]) : null;
  }

  async listUserIds(): Promise<string[]> {
    const r = await this.db.query<{ user_id: string }>(
      'SELECT DISTINCT user_id FROM subscriptions ORDER BY user_id',
    );
    return r.rows.map((x) => x.user_id);
  }
}

// ---------- Stripe 事件全局幂等 ----------
export class PgProcessedEventRepository implements ProcessedEventRepository {
  constructor(private readonly db: PgExecutor) {}

  async exists(eventId: string): Promise<boolean> {
    const r = await this.db.query(
      'SELECT 1 FROM processed_stripe_events WHERE event_id = $1',
      [eventId],
    );
    return (r.rowCount ?? 0) > 0;
  }

  async markProcessed(eventId: string, at: string): Promise<void> {
    await this.db.query(
      `INSERT INTO processed_stripe_events (event_id, processed_at)
       VALUES ($1, $2) ON CONFLICT (event_id) DO NOTHING`,
      [eventId, at],
    );
  }
}
