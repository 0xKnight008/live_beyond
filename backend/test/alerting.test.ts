import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AlertService, DEFAULT_ALERT_THRESHOLDS } from '../src/modules/alerting/alerting.service';
import { InMemoryJobRepository, ProductionJob } from '../src/modules/production/production.repositories';
import { InMemoryEmailMessageRepository } from '../src/modules/notification/notification.service';
import { InMemoryQueue } from '../src/queue/in-memory.queue';
import { JobStatus } from '../src/domain/enums';

function job(over: Partial<ProductionJob>): ProductionJob {
  return {
    jobId: over.jobId ?? `j_${Math.random().toString(36).slice(2, 8)}`,
    userId: 'u', instanceId: 'i', nodeId: 'n', idempotencyKey: `k_${Math.random()}`,
    cycle: '2026-12', status: JobStatus.DELIVERED, resolution: 'r720p' as never,
    shotBudgetSec: 45, costCap: 100, isFreeTrial: false, holdKey: 'h',
    createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', ...over,
  };
}

function svc(thresholds = DEFAULT_ALERT_THRESHOLDS) {
  const jobs = new InMemoryJobRepository();
  const emails = new InMemoryEmailMessageRepository();
  const queue = new InMemoryQueue();
  const alert = new AlertService(jobs, emails, queue, thresholds);
  return { alert, jobs, emails, queue };
}

test('Alerting: 无异常时不产生告警', async () => {
  const { alert, jobs } = svc();
  await jobs.save(job({ status: JobStatus.DELIVERED }));
  const alerts = await alert.evaluate();
  assert.equal(alerts.length, 0);
});

test('Alerting: 积压超阈值 → BACKLOG_HIGH', async () => {
  const thresholds = { ...DEFAULT_ALERT_THRESHOLDS, backlogJobs: 2 };
  const { alert, jobs } = svc(thresholds);
  await jobs.save(job({ jobId: 'a', status: JobStatus.GENERATING }));
  await jobs.save(job({ jobId: 'b', status: JobStatus.QUEUED }));
  await jobs.save(job({ jobId: 'c', status: JobStatus.READY }));
  const alerts = await alert.evaluate();
  assert.ok(alerts.some((a) => a.code === 'BACKLOG_HIGH'));
});

test('Alerting: 失败率达严重线 → CRITICAL FAILURE_RATE_HIGH', async () => {
  const { alert, jobs } = svc();
  // 4 终态，2 FAILED → 50% ≥ 25% critical
  await jobs.save(job({ jobId: 'f1', status: JobStatus.FAILED }));
  await jobs.save(job({ jobId: 'f2', status: JobStatus.FAILED }));
  await jobs.save(job({ jobId: 'd1', status: JobStatus.DELIVERED }));
  await jobs.save(job({ jobId: 'd2', status: JobStatus.CANCELLED }));
  const alerts = await alert.evaluate();
  const fail = alerts.find((a) => a.code === 'FAILURE_RATE_HIGH');
  assert.ok(fail);
  assert.equal(fail!.severity, 'critical');
});

test('Alerting: 待人工 + 死信 + 账单差异 + 退信 全部识别', async () => {
  const { alert, jobs, emails, queue } = svc();
  await jobs.save(job({ jobId: 'm1', status: JobStatus.MANUAL_REVIEW }));
  await queue.add('x', {}, { maxAttempts: 1 });
  await queue.process('x', async () => {
    throw new Error('boom');
  });
  await queue.drain('x');
  await emails.save({
    messageId: 'e1', userId: 'u', purpose: 'ready', locale: 'en-US' as never, subject: 's',
    status: 'EXHAUSTED', attempts: 4, maxAttempts: 4, createdAt: '',
  });
  const alerts = await alert.evaluate({ issues: [{ severity: 'error', code: 'OVERSOLD' }] });
  const codes = alerts.map((a) => a.code);
  assert.ok(codes.includes('MANUAL_REVIEW_PENDING'));
  assert.ok(codes.includes('DEAD_LETTER'));
  assert.ok(codes.includes('BILLING_DISCREPANCY'));
  assert.ok(codes.includes('EMAIL_BOUNCE'));
});
