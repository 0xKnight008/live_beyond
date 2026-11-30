/**
 * 指标埋点与聚合（M4 内测放量闸门数据源）。
 * 事件 append-only、内存实现；生产换 PG 事件表 / 数仓，聚合函数为纯函数可直接复用。
 */

export const MetricEventName = {
  CONSENT_STARTED: 'consent_started',
  CONSENT_COMPLETED: 'consent_completed',
  JOB_CREATED: 'job_created',
  JOB_READY: 'job_ready',
  FIRST_EPISODE_WATCHED: 'first_episode_watched',
  BRANCH_CHOSEN: 'branch_chosen',
  TRIAL_TO_PAID: 'trial_to_paid',
  SUBSCRIPTION_RENEWED: 'subscription_renewed',
} as const;
export type MetricEventName = (typeof MetricEventName)[keyof typeof MetricEventName];

export interface MetricEvent {
  eventId: string;
  name: MetricEventName;
  userId: string;
  /** 事件时刻 ISO */
  at: string;
  /** 维度/数值负载，按事件名约定 */
  attrs?: Record<string, string | number | boolean>;
}

export interface MetricsEventStore {
  append(event: MetricEvent): Promise<void>;
  list(name?: MetricEventName): Promise<MetricEvent[]>;
}

export class InMemoryMetricsEventStore implements MetricsEventStore {
  private events: MetricEvent[] = [];
  async append(e: MetricEvent) {
    this.events.push(e);
  }
  async list(name?: MetricEventName) {
    return name ? this.events.filter((e) => e.name === name) : [...this.events];
  }
}

export class MetricsError extends Error {}

/**
 * 采集器：负责事件落库与幂等（eventId 去重，重试安全）。
 */
export class MetricsCollector {
  private seen = new Set<string>();
  constructor(private readonly store: MetricsEventStore, private readonly clock: () => Date = () => new Date()) {}

  async track(input: {
    name: MetricEventName;
    userId: string;
    eventId?: string;
    attrs?: Record<string, string | number | boolean>;
  }): Promise<MetricEvent> {
    const eventId = input.eventId ?? `evt_${input.name}_${Math.random().toString(36).slice(2, 10)}`;
    if (this.seen.has(eventId)) {
      const all = await this.store.list();
      return all.find((e) => e.eventId === eventId)!;
    }
    this.seen.add(eventId);
    const event: MetricEvent = {
      eventId,
      name: input.name,
      userId: input.userId,
      at: this.clock().toISOString(),
      attrs: input.attrs,
    };
    await this.store.append(event);
    return event;
  }
}

/** 线性插值百分位（nearest-rank 风格，输入会被排序且不修改原数组）。 */
export function percentile(sortedOrRaw: number[], p: number): number {
  if (sortedOrRaw.length === 0) return 0;
  const values = [...sortedOrRaw].sort((a, b) => a - b);
  if (values.length === 1) return values[0];
  const rank = (p / 100) * (values.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  if (lo === hi) return values[lo];
  const frac = rank - lo;
  return round2(values[lo] + (values[hi] - values[lo]) * frac);
}

export interface FunnelMetrics {
  consentStarted: number;
  consentCompleted: number;
  consentCompletionRate: number; // 完成/发起
  jobsCreated: number;
  jobsReady: number;
  deliveryRate: number; // READY/CREATED —— 放量闸门 ≥95%
  firstEpisodeWatchRate: number; // 看过首集的去重用户 / 有 READY 作业的去重用户
  trialToPaidRate: number; // 转化用户 / 发起过授权的用户
  renewalRate: number; // 续订用户 / 曾付费转化用户
  branchChoiceDistribution: Record<string, number>;
  /** 单集制作耗时（分钟）百分位 */
  productionMinutesP50: number;
  productionMinutesP90: number;
  /** 单集成本（美元）百分位 */
  episodeCostP50: number;
  episodeCostP90: number;
}

/**
 * 聚合服务：从原始事件计算漏斗与单位经济指标。纯计算，无副作用。
 * 制作时长/成本通过 JOB_READY 事件 attrs: { durationMin, costUsd } 提供。
 */
export class MetricsService {
  constructor(private readonly store: MetricsEventStore) {}

  private rate(numerator: number, denominator: number): number {
    return denominator === 0 ? 0 : round2(numerator / denominator);
  }

  async aggregate(): Promise<FunnelMetrics> {
    const all = await this.store.list();
    const of = (n: MetricEventName) => all.filter((e) => e.name === n);
    const uniqUsers = (evs: MetricEvent[]) => new Set(evs.map((e) => e.userId)).size;

    const consentStarted = of(MetricEventName.CONSENT_STARTED);
    const consentCompleted = of(MetricEventName.CONSENT_COMPLETED);
    const jobsCreated = of(MetricEventName.JOB_CREATED);
    const jobsReady = of(MetricEventName.JOB_READY);
    const watched = of(MetricEventName.FIRST_EPISODE_WATCHED);
    const conversions = of(MetricEventName.TRIAL_TO_PAID);
    const renewals = of(MetricEventName.SUBSCRIPTION_RENEWED);
    const branches = of(MetricEventName.BRANCH_CHOSEN);

    const durationMin = jobsReady
      .map((e) => Number(e.attrs?.durationMin))
      .filter((n) => Number.isFinite(n) && n > 0);
    const costUsd = jobsReady
      .map((e) => Number(e.attrs?.costUsd))
      .filter((n) => Number.isFinite(n) && n > 0);

    const branchChoiceDistribution: Record<string, number> = {};
    for (const e of branches) {
      const key = String(e.attrs?.choiceId ?? 'unknown');
      branchChoiceDistribution[key] = (branchChoiceDistribution[key] ?? 0) + 1;
    }

    return {
      consentStarted: consentStarted.length,
      consentCompleted: consentCompleted.length,
      consentCompletionRate: this.rate(uniqUsers(consentCompleted), uniqUsers(consentStarted)),
      jobsCreated: jobsCreated.length,
      jobsReady: jobsReady.length,
      deliveryRate: this.rate(jobsReady.length, jobsCreated.length),
      firstEpisodeWatchRate: this.rate(uniqUsers(watched), uniqUsers(jobsReady)),
      trialToPaidRate: this.rate(uniqUsers(conversions), uniqUsers(consentStarted)),
      renewalRate: this.rate(uniqUsers(renewals), uniqUsers(conversions)),
      branchChoiceDistribution,
      productionMinutesP50: percentile(durationMin, 50),
      productionMinutesP90: percentile(durationMin, 90),
      episodeCostP50: percentile(costUsd, 50),
      episodeCostP90: percentile(costUsd, 90),
    };
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
