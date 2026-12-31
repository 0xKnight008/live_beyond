import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHarness } from './harness';
import { JobStatus, ShotStatus, ConsentJurisdiction, ConsentStatus, EngineProvider } from '../src/domain/enums';
import { buildDefaultAdapters } from '../src/media/fake-video.adapter';

const CYCLE = '2026-12';
const FUTURE = new Date(Date.now() + 30 * 86400e3).toISOString();

async function seedEntitlement(h: ReturnType<typeof buildHarness>, episodes = 3) {
  await h.quota.grant({ userId: 'u1', cycle: CYCLE, episodes, expiresAt: FUTURE, grantKey: 'grant-u1' });
}

test('Orchestrator: 端到端出片——HOLD→分镜→DAG→选路→合成→QC→READY→DEBIT', async () => {
  const h = buildHarness();
  await seedEntitlement(h);

  // 先完成真人素材授权（premium_portrait 镜头需要）
  const consent = await h.consent.startConsent({
    userId: 'u1', characterId: 'lead', jurisdiction: ConsentJurisdiction.US,
    scopes: ['compose'], redirectUrl: 'x',
  });
  const activated = await h.consent.completeConsent(consent.consentId, { assetId: 'lead' });
  // 规划器用的 asset ref 是 asset://portrait/lead，对齐
  assert.equal(activated.assetRef, 'asset://portrait/lead');

  const job = await h.orchestrator.createJob({
    userId: 'u1', instanceId: 'inst1', nodeId: 'laura-hawkins-02',
    sceneGoal: 'g', availableCharacters: ['lead'],
    idempotencyKey: 'req-001', cycle: CYCLE,
  });
  assert.equal(job.status, JobStatus.QUOTA_HELD);

  const ent1 = await h.entitlements.getForCycle('u1', CYCLE);
  assert.equal(ent1!.held, 1); // 已预占

  const result = await h.orchestrator.run(job.jobId);
  assert.equal(result.status, JobStatus.READY);
  assert.ok(result.masterUri);
  assert.equal(result.shots.length, 3);

  // 选路：1 virtual→magi2, 2 personalized→magi2, 3 premium_portrait→seedance
  assert.equal(result.shots[0].provider, 'magi2_higgsfield');
  assert.equal(result.shots[1].provider, 'magi2_higgsfield');
  assert.equal(result.shots[2].provider, 'seedance');
  assert.ok(result.shots.every((s) => s.status === ShotStatus.SUCCEEDED));

  // 每个镜头都有 upstreamTaskId（回查/对账）
  assert.ok(result.shots.every((s) => s.upstreamTaskId));

  // 过检实扣：held 归零、debited=1
  const ent2 = await h.entitlements.getForCycle('u1', CYCLE);
  assert.equal(ent2!.held, 0);
  assert.equal(ent2!.debited, 1);
});

test('Orchestrator: 幂等——同 idempotencyKey 重复请求返回同一作业，不重复占额', async () => {
  const h = buildHarness();
  await seedEntitlement(h);
  const input = {
    userId: 'u1', instanceId: 'i', nodeId: 'n', sceneGoal: 'g',
    availableCharacters: [], idempotencyKey: 'dup-key', cycle: CYCLE,
  };
  const j1 = await h.orchestrator.createJob(input);
  const j2 = await h.orchestrator.createJob({ ...input });
  assert.equal(j1.jobId, j2.jobId);
  const ent = await h.entitlements.getForCycle('u1', CYCLE);
  assert.equal(ent!.held, 1); // 只占一次
});

test('Orchestrator: 授权门禁失败→CONSENT_EXPIRED，保留预占不转 FAILED', async () => {
  const h = buildHarness();
  await seedEntitlement(h);
  // 不做任何授权：premium_portrait 镜头的 asset://portrait/lead 无授权
  const job = await h.orchestrator.createJob({
    userId: 'u1', instanceId: 'i', nodeId: 'n', sceneGoal: 'g',
    availableCharacters: [], idempotencyKey: 'no-consent', cycle: CYCLE,
  });
  await assert.rejects(() => h.orchestrator.run(job.jobId), /授权/);
  const reloaded = await h.jobs.findById(job.jobId);
  assert.equal(reloaded!.status, JobStatus.CONSENT_EXPIRED);
  const ent = await h.entitlements.getForCycle('u1', CYCLE);
  assert.equal(ent!.held, 1); // 预占保留，待重新授权
});

test('Orchestrator: 撤回授权后门禁拒绝', async () => {
  const h = buildHarness();
  await seedEntitlement(h);
  const c = await h.consent.startConsent({
    userId: 'u1', characterId: 'lead', jurisdiction: ConsentJurisdiction.US, scopes: ['compose'], redirectUrl: 'x',
  });
  const done = await h.consent.completeConsent(c.consentId, { assetId: 'lead' });
  await h.consent.revoke(c.consentId);
  const rec = await h.consentRepo.findByAssetRef(done.assetRef!);
  assert.equal(rec!.status, ConsentStatus.REVOKED);
  await assert.rejects(() => h.consent.assertUsableForAsset(done.assetRef!), /REVOKED/);
});

test('Orchestrator: 免费首集不占额度，成功也不 DEBIT', async () => {
  const h = buildHarness();
  // 不发权益，isFreeTrial=true 也能跑
  const consent = await h.consent.startConsent({
    userId: 'u2', characterId: 'lead', jurisdiction: ConsentJurisdiction.US, scopes: ['compose'], redirectUrl: 'x',
  });
  await h.consent.completeConsent(consent.consentId, { assetId: 'lead' });
  const job = await h.orchestrator.createJob({
    userId: 'u2', instanceId: 'i', nodeId: 'n', sceneGoal: 'g',
    availableCharacters: [], idempotencyKey: 'free-1', cycle: CYCLE, isFreeTrial: true,
  });
  const result = await h.orchestrator.run(job.jobId);
  assert.equal(result.status, JobStatus.READY);
  assert.equal(await h.entitlements.getForCycle('u2', CYCLE), null);
});

test('Orchestrator: 未启动可取消并释放预占', async () => {
  const h = buildHarness();
  await seedEntitlement(h);
  const job = await h.orchestrator.createJob({
    userId: 'u1', instanceId: 'i', nodeId: 'n', sceneGoal: 'g',
    availableCharacters: [], idempotencyKey: 'cancel-1', cycle: CYCLE,
  });
  const cancelled = await h.orchestrator.cancel(job.jobId);
  assert.equal(cancelled.status, JobStatus.CANCELLED);
  const ent = await h.entitlements.getForCycle('u1', CYCLE);
  assert.equal(ent!.held, 0);
  assert.equal(h.quota.available(ent!), 3);
});

test('Orchestrator: DAG 顺序——连续性镜头按 dependsOn 串行，seq 递增完成', async () => {
  const h = buildHarness();
  await seedEntitlement(h);
  const consent = await h.consent.startConsent({
    userId: 'u1', characterId: 'lead', jurisdiction: ConsentJurisdiction.US, scopes: ['compose'], redirectUrl: 'x',
  });
  await h.consent.completeConsent(consent.consentId, { assetId: 'lead' });
  const job = await h.orchestrator.createJob({
    userId: 'u1', instanceId: 'i', nodeId: 'n', sceneGoal: 'g',
    availableCharacters: [], idempotencyKey: 'dag-1', cycle: CYCLE,
  });
  await h.orchestrator.run(job.jobId);
  const shots = await h.shots.listByJob(job.jobId);
  assert.deepEqual(shots.map((s) => s.seq), [1, 2, 3]);
  // 镜头2依赖1、镜头3依赖2：依赖镜头都已成功
  const bySeq = new Map(shots.map((s) => [s.seq, s]));
  for (const s of shots) {
    for (const dep of s.dependsOnSeq) {
      assert.equal(bySeq.get(dep)!.status, ShotStatus.SUCCEEDED);
    }
  }
});

test('Orchestrator: 异步 RUNNING 提交经回查成功，不误判 FAILED', async () => {
  const adapters = buildDefaultAdapters();
  let submits = 0;
  let queries = 0;
  adapters[EngineProvider.MAGI2_HIGGSFIELD].submitShot = async ({ idempotencyKey }) => {
    submits += 1;
    return { upstreamTaskId: `task-${idempotencyKey}`, status: 'RUNNING' };
  };
  adapters[EngineProvider.MAGI2_HIGGSFIELD].queryTask = async (upstreamTaskId) => {
    queries += 1;
    return { upstreamTaskId, status: 'SUCCEEDED', outputUri: `tos://${upstreamTaskId}.mp4`, billedSec: 5, tokens: 10 };
  };
  const h = buildHarness(adapters);
  await seedEntitlement(h);
  const consent = await h.consent.startConsent({
    userId: 'u1', characterId: 'lead', jurisdiction: ConsentJurisdiction.US, scopes: ['compose'], redirectUrl: 'x',
  });
  await h.consent.completeConsent(consent.consentId, { assetId: 'lead' });
  const job = await h.orchestrator.createJob({
    userId: 'u1', instanceId: 'i', nodeId: 'n', sceneGoal: 'g',
    availableCharacters: [], idempotencyKey: 'async-running', cycle: CYCLE,
  });

  const result = await h.orchestrator.run(job.jobId);
  assert.equal(result.status, JobStatus.READY);
  assert.equal(submits, 2);
  assert.equal(queries, 2);
  assert.ok(result.shots.every((s) => s.status === ShotStatus.SUCCEEDED));
});

test('Orchestrator: 回查持续 UNKNOWN 保持 QUERY_PENDING 并转人工，不重提、不释放预占', async () => {
  const adapters = buildDefaultAdapters();
  let submits = 0;
  let queries = 0;
  adapters[EngineProvider.MAGI2_HIGGSFIELD].submitShot = async ({ idempotencyKey }) => {
    submits += 1;
    return { upstreamTaskId: `unknown-${idempotencyKey}`, status: 'UNKNOWN' };
  };
  adapters[EngineProvider.MAGI2_HIGGSFIELD].queryTask = async (upstreamTaskId) => {
    queries += 1;
    return { upstreamTaskId, status: 'UNKNOWN' };
  };
  const h = buildHarness(adapters);
  await seedEntitlement(h);
  const consent = await h.consent.startConsent({
    userId: 'u1', characterId: 'lead', jurisdiction: ConsentJurisdiction.US, scopes: ['compose'], redirectUrl: 'x',
  });
  await h.consent.completeConsent(consent.consentId, { assetId: 'lead' });
  const job = await h.orchestrator.createJob({
    userId: 'u1', instanceId: 'i', nodeId: 'n', sceneGoal: 'g',
    availableCharacters: [], idempotencyKey: 'unknown-pending', cycle: CYCLE,
  });

  const result = await h.orchestrator.run(job.jobId);
  assert.equal(result.status, JobStatus.MANUAL_REVIEW);
  assert.equal(result.shots[0].status, ShotStatus.QUERY_PENDING);
  assert.ok(result.shots[0].upstreamTaskId);
  assert.equal(submits, 1);
  assert.equal(queries, 3);
  assert.equal((await h.jobs.findById(job.jobId))!.status, JobStatus.MANUAL_REVIEW);
  assert.equal((await h.entitlements.getForCycle('u1', CYCLE))!.held, 1);
});
