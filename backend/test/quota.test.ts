import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  QuotaService,
  InMemoryEntitlementRepository,
  InMemoryLedgerRepository,
  QuotaError,
} from '../src/modules/billing/quota.service';
import { LedgerType } from '../src/domain/enums';

function svc() {
  const entitlements = new InMemoryEntitlementRepository();
  const ledger = new InMemoryLedgerRepository();
  return { q: new QuotaService(entitlements, ledger), entitlements, ledger };
}

const CYCLE = '2026-12';
const FUTURE = new Date(Date.now() + 30 * 86400e3).toISOString();

test('Quota: GRANT→HOLD→DEBIT 两阶段，成功后实扣且占用释放', async () => {
  const { q, entitlements } = svc();
  await q.grant({ userId: 'u', cycle: CYCLE, episodes: 1, expiresAt: FUTURE, grantKey: 'g1' });
  let ent = await entitlements.getForCycle('u', CYCLE);
  assert.equal(q.available(ent!), 1);

  ent = await q.hold({ userId: 'u', cycle: CYCLE, holdKey: 'h1' });
  assert.equal(ent.held, 1);
  assert.equal(q.available(ent), 0);

  ent = await q.debit({ userId: 'u', cycle: CYCLE, holdKey: 'h1' });
  assert.equal(ent.held, 0);
  assert.equal(ent.debited, 1);
  assert.equal(q.available(ent), 0);
});

test('Quota: HOLD 幂等——同 holdKey 重复不重复占用', async () => {
  const { q, entitlements } = svc();
  await q.grant({ userId: 'u', cycle: CYCLE, episodes: 2, expiresAt: FUTURE, grantKey: 'g' });
  await q.hold({ userId: 'u', cycle: CYCLE, holdKey: 'h' });
  await q.hold({ userId: 'u', cycle: CYCLE, holdKey: 'h' }); // 重复
  const ent = await entitlements.getForCycle('u', CYCLE);
  assert.equal(ent!.held, 1);
});

test('Quota: 失败 RELEASE 退回可用，且幂等', async () => {
  const { q, entitlements, ledger } = svc();
  await q.grant({ userId: 'u', cycle: CYCLE, episodes: 1, expiresAt: FUTURE, grantKey: 'g' });
  await q.hold({ userId: 'u', cycle: CYCLE, holdKey: 'h' });
  const released = await q.release({ userId: 'u', cycle: CYCLE, holdKey: 'h' });
  assert.equal(released.held, 0);
  assert.equal(q.available(released), 1);
  await q.release({ userId: 'u', cycle: CYCLE, holdKey: 'h' }); // 幂等：无 HOLD 可释放应抛错而非扣负
  const entries = await ledger.listByUser('u');
  const releaseCount = entries.filter((e) => e.type === LedgerType.RELEASE).length;
  assert.equal(releaseCount, 1);
  void entitlements;
});

test('Quota: 额度不足拒绝开拍', async () => {
  const { q } = svc();
  await q.grant({ userId: 'u', cycle: CYCLE, episodes: 1, expiresAt: FUTURE, grantKey: 'g' });
  await q.hold({ userId: 'u', cycle: CYCLE, holdKey: 'h1' });
  await assert.rejects(() => q.hold({ userId: 'u', cycle: CYCLE, holdKey: 'h2' }), QuotaError);
});

test('Quota: 过期账期不允许 HOLD，额度不滚存', async () => {
  const { q } = svc();
  const past = new Date(Date.now() - 1000).toISOString();
  await q.grant({ userId: 'u', cycle: '2026-11', episodes: 1, expiresAt: past, grantKey: 'g' });
  await assert.rejects(
    () => q.hold({ userId: 'u', cycle: '2026-11', holdKey: 'h' }),
    /过期/,
  );
});
