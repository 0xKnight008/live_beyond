import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SlidingWindowRateLimiter,
  RateLimitError,
  DailyBudgetGuard,
  InMemoryCostLedger,
  BudgetExceededError,
} from '../src/modules/governance/governance.service';

function controllableClock(start = 1_000_000) {
  let t = start;
  return { now: () => new Date(t), advance: (ms: number) => (t += ms), set: (ms: number) => (t = ms) };
}

test('Governance: 滑动窗口限流——窗口内达上限即拒，窗口滑过后恢复', async () => {
  const clock = controllableClock();
  const limiter = new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 3 }, clock.now);
  await limiter.tryAcquire('u1');
  await limiter.tryAcquire('u1');
  assert.equal((await limiter.tryAcquire('u1')).remaining, 0);
  await assert.rejects(() => limiter.tryAcquire('u1'), RateLimitError);
  // 不同主体独立计数
  assert.equal((await limiter.tryAcquire('u2')).allowed, true);
  // 滑过窗口后恢复
  clock.advance(60_001);
  assert.equal((await limiter.tryAcquire('u1')).allowed, true);
});

test('Governance: 全局日预算——未超放行，超预算拒绝新成本', async () => {
  const clock = controllableClock();
  const ledger = new InMemoryCostLedger();
  const guard = new DailyBudgetGuard(ledger, 500, clock.now);
  await guard.record({ userId: 'u', jobId: 'j1', amountUsd: 300, source: 'engine' });
  const ok = await guard.check(150);
  assert.equal(ok.allowed, true);
  assert.equal(ok.remaining, 200);
  await assert.rejects(() => guard.check(250), BudgetExceededError);
});

test('Governance: 预算按 UTC 日天然重置', async () => {
  let t = Date.UTC(2026, 11, 1, 12, 0, 0);
  const clock = () => new Date(t);
  const ledger = new InMemoryCostLedger();
  const guard = new DailyBudgetGuard(ledger, 500, clock);
  await guard.record({ userId: 'u', jobId: 'j', amountUsd: 480, source: 'engine' });
  await assert.rejects(() => guard.check(50), BudgetExceededError);
  t = Date.UTC(2026, 11, 2, 0, 5, 0); // 次日
  const r = await guard.check(50);
  assert.equal(r.allowed, true);
  assert.equal(r.spent, 0);
});
