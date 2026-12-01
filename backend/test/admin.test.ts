import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AdminService,
  InMemoryReviewRepository,
  ReviewDecision,
  AdminError,
} from '../src/modules/admin/admin.service';
import { InMemoryJobRepository, ProductionJob } from '../src/modules/production/production.repositories';
import { InMemoryConsentRepository } from '../src/modules/consent/consent.service';
import { InMemoryScriptRepository } from '../src/modules/story/story.repositories';
import { InMemoryQueue } from '../src/queue/in-memory.queue';
import { JobStatus, ConsentStatus, ConsentJurisdiction, Locale } from '../src/domain/enums';
import { QUEUE } from '../src/queue/queue.names';

function job(over: Partial<ProductionJob>): ProductionJob {
  return {
    jobId: over.jobId ?? 'j1', userId: 'u', instanceId: 'i', nodeId: 'n',
    idempotencyKey: over.idempotencyKey ?? `k_${Math.random()}`, cycle: '2026-12',
    status: JobStatus.DELIVERED, resolution: 'r720p' as never, shotBudgetSec: 45, costCap: 100,
    isFreeTrial: false, holdKey: 'h', createdAt: '', updatedAt: '', ...over,
  };
}

function svc() {
  const jobs = new InMemoryJobRepository();
  const consents = new InMemoryConsentRepository();
  const scripts = new InMemoryScriptRepository();
  const reviews = new InMemoryReviewRepository();
  const queue = new InMemoryQueue();
  const admin = new AdminService(jobs, consents, scripts, reviews, queue);
  return { admin, jobs, consents, scripts, reviews, queue };
}

test('Admin: 失败作业台只收 FAILED/MANUAL_REVIEW/CONSENT_EXPIRED', async () => {
  const { admin, jobs } = svc();
  await jobs.save(job({ jobId: 'f', status: JobStatus.FAILED }));
  await jobs.save(job({ jobId: 'm', idempotencyKey: 'km', status: JobStatus.MANUAL_REVIEW }));
  await jobs.save(job({ jobId: 'c', idempotencyKey: 'kc', status: JobStatus.CONSENT_EXPIRED }));
  await jobs.save(job({ jobId: 'd', idempotencyKey: 'kd', status: JobStatus.DELIVERED }));
  const board = await admin.failureBoard();
  assert.deepEqual(board.map((j) => j.jobId).sort(), ['c', 'f', 'm']);
});

test('Admin: 复核 RESUME 沿状态机推进并重新入队', async () => {
  const { admin, jobs, queue } = svc();
  await jobs.save(job({ jobId: 'm1', status: JobStatus.MANUAL_REVIEW }));
  const r = await admin.review({ jobId: 'm1', reviewerId: 'admin1', decision: ReviewDecision.RESUME, note: '补拍' });
  assert.equal(r.job.status, JobStatus.GENERATING);
  assert.equal(r.requeued, true);
  assert.equal((await queue.getJobs(QUEUE.PRODUCTION)).length, 1);
  assert.equal((await admin.reviewHistory('m1')).length, 1);
  assert.equal((await jobs.findById('m1'))!.status, JobStatus.GENERATING);
});

test('Admin: 复核 FAIL 落终态 FAILED 且不入队', async () => {
  const { admin, jobs, queue } = svc();
  await jobs.save(job({ jobId: 'm2', idempotencyKey: 'k2', status: JobStatus.MANUAL_REVIEW }));
  const r = await admin.review({ jobId: 'm2', reviewerId: 'a', decision: ReviewDecision.FAIL, note: '不可用' });
  assert.equal(r.job.status, JobStatus.FAILED);
  assert.equal(r.requeued, false);
  assert.equal((await queue.getJobs(QUEUE.PRODUCTION)).length, 0);
});

test('Admin: 非 MANUAL_REVIEW 作业拒绝复核', async () => {
  const { admin, jobs } = svc();
  await jobs.save(job({ jobId: 'd1', idempotencyKey: 'k3', status: JobStatus.DELIVERED }));
  await assert.rejects(
    () => admin.review({ jobId: 'd1', reviewerId: 'a', decision: ReviewDecision.RESUME, note: '' }),
    AdminError,
  );
});

test('Admin: 权利登记与剧本只读视图', async () => {
  const { admin, consents, scripts } = svc();
  await consents.save({
    consentId: 'c1', userId: 'u1', characterId: 'lead', assetRef: 'asset://p/1',
    status: ConsentStatus.ACTIVE, jurisdiction: ConsentJurisdiction.US, scopes: ['compose'], createdAt: '',
  });
  await scripts.save({
    scriptId: 's1', version: '1.0.0',
    // 最小合法图字段（后台只读 nodeCount）
    nodes: [{ id: 'n1' }],
  } as never);
  const rights = await admin.rightsRegistry();
  assert.equal(rights[0].assetRef, 'asset://p/1');
  const pubs = await admin.publishedScripts();
  assert.equal(pubs[0].nodeCount, 1);
  void Locale;
});
