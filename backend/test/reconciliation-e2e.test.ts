import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHarness } from './harness';
import { ConsentJurisdiction } from '../src/domain/enums';
import { ReconciliationService } from '../src/modules/billing/reconciliation.service';

test('Reconciliation: 出片结算(HOLD→DEBIT)后守恒口径零 HOLD_MISMATCH', async () => {
  const m2 = buildHarness();

  // 账期发放 1 集（Stripe webhook→grant 的衔接已在 billing.test 覆盖）
  await m2.quota.grant({
    userId: 'u1', cycle: '2026-12', episodes: 1,
    expiresAt: '2027-01-31T00:00:00Z', grantKey: 'g1',
  });

  // 授权
  const c = await m2.consent.startConsent({
    userId: 'u1', characterId: 'lead', jurisdiction: ConsentJurisdiction.US, scopes: ['compose'], redirectUrl: 'x',
  });
  await m2.consent.completeConsent(c.consentId, { assetId: 'lead' });

  // 建作业（HOLD）并出片（过检 DEBIT）
  const job = await m2.orchestrator.createJob({
    userId: 'u1', instanceId: 'i', nodeId: 'n', sceneGoal: 'g', availableCharacters: [],
    idempotencyKey: 'full-1', cycle: '2026-12',
  });
  await m2.orchestrator.run(job.jobId);

  const reconciliation = new ReconciliationService(
    { findByUser: async () => null } as never, // 本用例不校验订阅维度
    m2.entitlements,
    m2.ledger,
  );
  const report = await reconciliation.reconcile('2026-12', ['u1']);

  assert.equal(report.issues.filter((i) => i.severity === 'error').length, 0);
  assert.equal(report.issues.filter((i) => i.code === 'HOLD_MISMATCH').length, 0, 'HOLD 已被 DEBIT 结算，不应误报');
  assert.equal(report.balanced, true);

  const ent = await m2.entitlements.getForCycle('u1', '2026-12');
  assert.equal(ent!.debited, 1);
  assert.equal(ent!.held, 0);
});

test('Reconciliation: ACTIVE 订阅完全无流水时也报告 MISSING_GRANT', async () => {
  const reconciliation = new ReconciliationService(
    { findByUser: async () => ({ status: 'ACTIVE' }) } as never,
    { getForCycle: async () => null } as never,
    { listByUser: async () => [] } as never,
  );
  const report = await reconciliation.reconcile('2026-12', ['missing-user']);
  assert.equal(report.balanced, false);
  assert.deepEqual(report.issues.map((i) => i.code), ['MISSING_GRANT']);
});

