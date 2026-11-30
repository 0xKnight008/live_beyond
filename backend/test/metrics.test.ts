import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MetricsCollector,
  MetricsService,
  InMemoryMetricsEventStore,
  MetricEventName,
  percentile,
} from '../src/modules/metrics/metrics.service';

test('Metrics: 百分位线性插值正确', () => {
  assert.equal(percentile([], 90), 0);
  assert.equal(percentile([10], 50), 10);
  const v = [1, 2, 3, 4];
  assert.equal(percentile(v, 50), 2.5);
  assert.equal(percentile(v, 100), 4);
});

test('Metrics: 事件幂等——同 eventId 只落一次', async () => {
  const store = new InMemoryMetricsEventStore();
  const c = new MetricsCollector(store);
  await c.track({ name: MetricEventName.JOB_READY, userId: 'u', eventId: 'dup1' });
  await c.track({ name: MetricEventName.JOB_READY, userId: 'u', eventId: 'dup1' });
  const all = await store.list();
  assert.equal(all.length, 1);
});

test('Metrics: 漏斗聚合——授权完成率/交付率/观看率/转化/续订 + P50/P90', async () => {
  const store = new InMemoryMetricsEventStore();
  const c = new MetricsCollector(store);
  const users = ['a', 'b', 'c', 'd'];
  // 4 人发起授权，3 人完成
  for (const u of users) await c.track({ name: MetricEventName.CONSENT_STARTED, userId: u });
  for (const u of users.slice(0, 3)) await c.track({ name: MetricEventName.CONSENT_COMPLETED, userId: u });
  // 4 个作业，3 个 READY（交付率 75%）
  for (let i = 0; i < 4; i++) await c.track({ name: MetricEventName.JOB_CREATED, userId: users[i] });
  const durations = [20, 40, 55];
  const costs = [5, 8, 12];
  for (let i = 0; i < 3; i++) {
    await c.track({
      name: MetricEventName.JOB_READY, userId: users[i],
      attrs: { durationMin: durations[i], costUsd: costs[i] },
    });
  }
  // 2 人看首集
  for (const u of users.slice(0, 2)) await c.track({ name: MetricEventName.FIRST_EPISODE_WATCHED, userId: u });
  // 2 人转化，1 人续订
  for (const u of users.slice(0, 2)) await c.track({ name: MetricEventName.TRIAL_TO_PAID, userId: u });
  await c.track({ name: MetricEventName.SUBSCRIPTION_RENEWED, userId: users[0] });
  // 分支选择
  await c.track({ name: MetricEventName.BRANCH_CHOSEN, userId: 'a', attrs: { choiceId: 'left' } });
  await c.track({ name: MetricEventName.BRANCH_CHOSEN, userId: 'b', attrs: { choiceId: 'right' } });
  await c.track({ name: MetricEventName.BRANCH_CHOSEN, userId: 'c', attrs: { choiceId: 'left' } });

  const m = await new MetricsService(store).aggregate();
  assert.equal(m.consentCompletionRate, 0.75);
  assert.equal(m.deliveryRate, 0.75);
  assert.equal(m.firstEpisodeWatchRate, round(2 / 3));
  assert.equal(m.trialToPaidRate, 0.5);
  assert.equal(m.renewalRate, 0.5);
  assert.deepEqual(m.branchChoiceDistribution, { left: 2, right: 1 });
  assert.equal(m.productionMinutesP90, 52); // 线性插值：rank 1.8 → 40 + 15×0.8
  assert.equal(m.episodeCostP50, 8);
});

function round(n: number) {
  return Math.round(n * 100) / 100;
}
