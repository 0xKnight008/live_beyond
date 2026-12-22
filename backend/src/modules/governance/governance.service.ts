import { randomUUID } from 'node:crypto';

/**
 * 治理端口与实现：账户级限流 + 全局日成本预算。
 * M4 内存实现（可注入时钟，确定性可测）；生产换 Redis 滑动窗口 + PG 成本汇总，接口不变。
 */

export class RateLimitError extends Error {}
export class BudgetExceededError extends Error {}

export interface RateLimitRule {
  /** 窗口长度（毫秒），内测默认 60_000 */
  windowMs: number;
  /** 窗口内最大请求数 */
  maxRequests: number;
}

/**
 * 账户级滑动窗口限流器。
 * 每个主体（userId / IP）保留窗口内时间戳，过期惰性清理；超限抛 RateLimitError。
 */
export class SlidingWindowRateLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly rule: RateLimitRule,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /** 尝试计入一次请求；被限流时抛错且不计入。 */
  async tryAcquire(subject: string): Promise<{ allowed: boolean; remaining: number; resetAt: string }> {
    const now = this.clock().getTime();
    const windowStart = now - this.rule.windowMs;
    const timestamps = (this.hits.get(subject) ?? []).filter((ts) => ts > windowStart);
    if (timestamps.length >= this.rule.maxRequests) {
      const oldest = timestamps[0];
      const resetAt = new Date(oldest + this.rule.windowMs).toISOString();
      this.hits.set(subject, timestamps);
      throw new RateLimitError(`触发限流：${subject} 在 ${this.rule.windowMs / 1000}s 内超过 ${this.rule.maxRequests} 次`);
    }
    timestamps.push(now);
    this.hits.set(subject, timestamps);
    return {
      allowed: true,
      remaining: this.rule.maxRequests - timestamps.length,
      resetAt: new Date(now + this.rule.windowMs).toISOString(),
    };
  }

  /** 观测用：当前窗口内已用次数。 */
  currentUsage(subject: string): number {
    const now = this.clock().getTime();
    return (this.hits.get(subject) ?? []).filter((ts) => ts > now - this.rule.windowMs).length;
  }
}

/** 一条已发生的上游/制作成本（append-only，按 UTC 日聚合）。 */
export interface CostEvent {
  costId: string;
  userId: string;
  jobId: string;
  amountUsd: number;
  occurredAt: string; // ISO
  source: string; // engine / delivery / stripe_fee ...
}

export interface CostLedger {
  append(event: CostEvent): Promise<void>;
  listByDay(dayUtc: string): Promise<CostEvent[]>;
}

export class InMemoryCostLedger implements CostLedger {
  private events: CostEvent[] = [];
  async append(e: CostEvent) {
    this.events.push(e);
  }
  async listByDay(dayUtc: string) {
    return this.events.filter((e) => e.occurredAt.slice(0, 10) === dayUtc);
  }
}

/**
 * 全局日成本预算闸门。制作开拍前检查；超预算拒绝新作业（已在制作业不中断）。
 * 预算按 UTC 自然日重置（天然按天聚合，无需额外清理）。
 */
export class DailyBudgetGuard {
  constructor(
    private readonly costLedger: CostLedger,
    private readonly dailyLimitUsd: number,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  private day(): string {
    return this.clock().toISOString().slice(0, 10);
  }

  async spentToday(): Promise<number> {
    const events = await this.costLedger.listByDay(this.day());
    return round2(events.reduce((s, e) => s + e.amountUsd, 0));
  }

  /** 预估一笔新成本是否会击穿预算；返回当前已用/剩余。 */
  async check(proposedCostUsd: number): Promise<{ spent: number; limit: number; remaining: number; allowed: boolean }> {
    const spent = await this.spentToday();
    const remaining = round2(this.dailyLimitUsd - spent);
    const allowed = round2(spent + proposedCostUsd) <= this.dailyLimitUsd;
    if (!allowed) {
      throw new BudgetExceededError(
        `全局日预算不足：今日已用 $${spent} / 上限 $${this.dailyLimitUsd}，本笔 $${proposedCostUsd} 将超限`,
      );
    }
    return { spent, limit: this.dailyLimitUsd, remaining, allowed };
  }

  /** 实际成本落账（作业 READY 后）。 */
  async record(event: Omit<CostEvent, 'costId' | 'occurredAt'> & { occurredAt?: string }): Promise<CostEvent> {
    const full: CostEvent = {
      costId: randomUUID(),
      occurredAt: event.occurredAt ?? this.clock().toISOString(),
      ...event,
    } as CostEvent;
    await this.costLedger.append(full);
    return full;
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
