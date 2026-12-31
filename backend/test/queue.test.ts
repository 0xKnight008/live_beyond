import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryQueue } from '../src/queue/in-memory.queue';
import { QUEUE } from '../src/queue/queue.names';
import { WorkerRegistrar } from '../src/queue/worker.registrar';
import { buildHarness } from './harness';
import {
  DeliveryService,
  InMemoryDeliveryRepository,
  AccessPolicy,
} from '../src/modules/delivery/delivery.service';
import { FakeCloudflareStreamAdapter } from '../src/media/fake-cloudflare.adapter';
import {
  NotificationService,
  InMemoryEmailMessageRepository,
  FakeTransactionalEmailer,
} from '../src/modules/notification/notification.service';
import { buildBillingHarness, stripeEvent, sigFor } from './billing-harness';
import { ConsentJurisdiction, Locale, JobStatus } from '../src/domain/enums';

const tStub = (l: Locale, key: string) => `${key}#${l}`;
class AllowAll implements AccessPolicy {
  async canPlay() {
    return true;
  }
}

async function buildWorkerStack() {
  const m2 = buildHarness();
  const deliveryRepo = new InMemoryDeliveryRepository();
  const cloudflare = new FakeCloudflareStreamAdapter();
  const delivery = new DeliveryService(deliveryRepo, cloudflare, new AllowAll());
  const emailRepo = new InMemoryEmailMessageRepository();
  const emailer = new FakeTransactionalEmailer();
  const notification = new NotificationService(emailRepo, emailer, { t: tStub });
  const bh = buildBillingHarness();
  const queue = new InMemoryQueue();
  const registrar = new WorkerRegistrar(queue, {
    orchestrator: m2.orchestrator,
    delivery,
    notification,
    reconciliation: bh.reconciliation,
  });
  registrar.register();
  return { m2, delivery, deliveryRepo, notification, emailRepo, emailer, queue, bh };
}

test('Worker: 制作→交付→邮件 全链路经队列驱动', async () => {
  const s = await buildWorkerStack();
  // 授权 + 权益
  const c = await s.m2.consent.startConsent({
    userId: 'u1', characterId: 'lead', jurisdiction: ConsentJurisdiction.US, scopes: ['compose'], redirectUrl: 'x',
  });
  await s.m2.consent.completeConsent(c.consentId, { assetId: 'lead' });
  await s.m2.quota.grant({
    userId: 'u1', cycle: '2026-12', episodes: 2, expiresAt: '2027-01-31T00:00:00Z', grantKey: 'g',
  });
  const job = await s.m2.orchestrator.createJob({
    userId: 'u1', instanceId: 'i', nodeId: 'n', sceneGoal: 'g', availableCharacters: [],
    idempotencyKey: 'w1', cycle: '2026-12',
  });

  // 1) 制作队列：READY 后自动转入 NOTIFYING，并以 jobId 去重加入交付队列。
  await s.queue.add(QUEUE.PRODUCTION, { jobId: job.jobId, playEntryUrl: 'https://app/p' });
  await s.queue.drain(QUEUE.PRODUCTION);
  const reloaded = await s.m2.jobs.findById(job.jobId);
  assert.equal(reloaded!.status, JobStatus.NOTIFYING);
  const queuedDeliveries = await s.queue.getJobs(QUEUE.DELIVERY);
  assert.equal(queuedDeliveries.length, 1);
  assert.equal((queuedDeliveries[0].data as { jobId: string }).jobId, job.jobId);

  // 2) 自动交付队列：入片 Cloudflare、标记 DELIVERED、生成成片邮件。
  await s.queue.drain(QUEUE.DELIVERY);
  const delivered = await s.m2.jobs.findById(job.jobId);
  assert.equal(delivered!.status, JobStatus.DELIVERED);
  const delivery = await s.deliveryRepo.findByJob(job.jobId);
  assert.ok(delivery);
  assert.match(delivery.storageUri, /^cfstream:\/\//);

  // ready 邮件已入队
  const pendingEmails = await s.emailRepo.listByUser('u1');
  assert.equal(pendingEmails.length, 1);

  // 3) 邮件队列
  await s.queue.add(QUEUE.EMAIL, { messageId: pendingEmails[0].messageId });
  await s.queue.drain(QUEUE.EMAIL);
  assert.equal(s.emailer.sent.length, 1);
});

test('Queue: dedupeKey 幂等入队，不重复', async () => {
  const q = new InMemoryQueue();
  await q.add('x', { a: 1 }, { dedupeKey: 'k' });
  await q.add('x', { a: 2 }, { dedupeKey: 'k' });
  assert.equal((await q.getJobs('x')).length, 1);
});

test('Queue: 失败重试，超过 maxAttempts 进死信', async () => {
  const q = new InMemoryQueue();
  let calls = 0;
  q.process('flaky', async () => {
    calls += 1;
    throw new Error('boom');
  });
  await q.add('flaky', {}, { maxAttempts: 3 });
  await q.drain('flaky'); // attempt1 -> failed
  await q.drain('flaky'); // attempt2 -> failed
  await q.drain('flaky'); // attempt3 -> dead
  assert.equal(calls, 3);
  assert.equal((await q.getDeadLetters()).length, 1);
});

test('Worker: 对账不平抛错，作业最终进死信（告警通道）', async () => {
  const s = await buildWorkerStack();
  // 造孤儿 GRANT：只写流水不建权益
  await s.bh.ledger.append({
    ledgerId: 'x', userId: 'uOrphan', type: 'GRANT' as never, amountEpisode: 1,
    idempotencyKey: 'ok', cycle: '2026-12', createdAt: '2026-12-01T00:00:00Z',
  });
  await s.queue.add(QUEUE.RECONCILE, { cycle: '2026-12', userIds: ['uOrphan'] }, { maxAttempts: 1 });
  await s.queue.drain(QUEUE.RECONCILE);
  assert.equal((await s.queue.getDeadLetters()).length, 1);
  void stripeEvent;
  void sigFor;
});
