import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBillingHarness, stripeEvent, sigFor } from './billing-harness';
import { LedgerType } from '../src/domain/enums';

test('Billing: 错误签名直接拒绝（400 语义）', async () => {
  const { billing } = buildBillingHarness();
  const ev = stripeEvent({});
  const body = JSON.stringify(ev);
  await assert.rejects(() => billing.handleWebhook(body, 't=forged'), /签名/);
});

test('Billing: invoice.paid → 订阅 ACTIVE 并按账期发放额度（renew=1 集）', async () => {
  const h = buildBillingHarness();
  const ev = stripeEvent({ type: 'invoice.paid', planCode: 'renew19.99' });
  const r = await h.billing.handleWebhook(JSON.stringify(ev), sigFor(ev));
  assert.equal(r.processed, true);
  const sub = await h.subscriptions.findByExternalId('sub_1');
  assert.equal(sub!.status, 'ACTIVE');
  const ent = await h.entitlements.getForCycle('u1', '2026-12');
  assert.equal(ent!.totalEpisodes, 1);
});

test('Billing: burst 计划发放 3 集', async () => {
  const h = buildBillingHarness();
  const ev = stripeEvent({ type: 'checkout.session.completed', planCode: 'burst59.99', subscriptionId: 'sub_b' });
  await h.billing.handleWebhook(JSON.stringify(ev), sigFor(ev));
  const ent = await h.entitlements.getForCycle('u1', '2026-12');
  assert.equal(ent!.totalEpisodes, 3);
});

test('Billing: 重复事件投递只处理一次（eventId 去重）', async () => {
  const h = buildBillingHarness();
  const ev = stripeEvent({ eventId: 'evt_dup', subscriptionId: 'sub_x' });
  const first = await h.billing.handleWebhook(JSON.stringify(ev), sigFor(ev));
  const second = await h.billing.handleWebhook(JSON.stringify(ev), sigFor(ev));
  assert.equal(first.processed, true);
  assert.equal(second.processed, false);
  const entries = await h.ledger.listByUser('u1');
  assert.equal(entries.filter((e) => e.type === LedgerType.GRANT).length, 1);
});

test('Billing: 续费新账期重新发放，同账期不重复', async () => {
  const h = buildBillingHarness();
  const dec = stripeEvent({ eventId: 'evt_1', subscriptionId: 'sub_r', occurredAt: '2026-12-05T00:00:00Z' });
  await h.billing.handleWebhook(JSON.stringify(dec), sigFor(dec));
  const jan = stripeEvent({ eventId: 'evt_2', subscriptionId: 'sub_r', occurredAt: '2027-01-05T00:00:00Z' });
  await h.billing.handleWebhook(JSON.stringify(jan), sigFor(jan));
  assert.ok(await h.entitlements.getForCycle('u1', '2026-12'));
  assert.ok(await h.entitlements.getForCycle('u1', '2027-01'));
});

test('Billing: payment_failed → PAST_DUE；subscription.deleted → CANCELLED', async () => {
  const h = buildBillingHarness();
  const paid = stripeEvent({ eventId: 'evt_p', subscriptionId: 'sub_s' });
  await h.billing.handleWebhook(JSON.stringify(paid), sigFor(paid));

  const failed = stripeEvent({
    eventId: 'evt_f', type: 'invoice.payment_failed', subscriptionId: 'sub_s', occurredAt: '2026-12-10T00:00:00Z',
  });
  await h.billing.handleWebhook(JSON.stringify(failed), sigFor(failed));
  assert.equal((await h.subscriptions.findByExternalId('sub_s'))!.status, 'PAST_DUE');

  const del = stripeEvent({
    eventId: 'evt_d', type: 'customer.subscription.deleted', subscriptionId: 'sub_s', occurredAt: '2026-12-20T00:00:00Z',
  });
  await h.billing.handleWebhook(JSON.stringify(del), sigFor(del));
  const sub = await h.subscriptions.findByExternalId('sub_s');
  assert.equal(sub!.status, 'CANCELLED');
  assert.equal(sub!.autoRenew, false);
});

test('Billing: charge.refunded 只追加 REFUND 流水，不改写历史', async () => {
  const h = buildBillingHarness();
  const ev = stripeEvent({ type: 'charge.refunded', eventId: 'evt_ref', amountUsd: 19.99 });
  await h.billing.handleWebhook(JSON.stringify(ev), sigFor(ev));
  const entries = await h.ledger.listByUser('u1');
  const refund = entries.find((e) => e.type === LedgerType.REFUND);
  assert.ok(refund);
});

test('Reconciliation: 健康账期 balanced=true', async () => {
  const h = buildBillingHarness();
  const ev = stripeEvent({ subscriptionId: 'sub_rec' });
  await h.billing.handleWebhook(JSON.stringify(ev), sigFor(ev));
  const report = await h.reconciliation.reconcile('2026-12', ['u1']);
  assert.equal(report.balanced, true);
  assert.equal(report.issues.length, 0);
});

test('Reconciliation: 有 GRANT 流水但缺权益记录 → ORPHAN_GRANT 错误', async () => {
  const h = buildBillingHarness();
  // 正常发一次（产生 GRANT 流水 + 权益）
  const ev = stripeEvent({ userId: 'u9', subscriptionId: 'sub_9', eventId: 'evt_9' });
  await h.billing.handleWebhook(JSON.stringify(ev), sigFor(ev));
  // 模拟权益记录丢失（存储故障/误删）：重新建一个空权益仓储视角不易，直接用一个仅写流水的用户
  await h.ledger.append({
    ledgerId: 'l1', userId: 'uOrphan', type: LedgerType.GRANT, amountEpisode: 1,
    idempotencyKey: 'k1', cycle: '2026-12', createdAt: '2026-12-01T00:00:00Z',
  });
  const report = await h.reconciliation.reconcile('2026-12', ['uOrphan']);
  assert.equal(report.balanced, false);
  assert.ok(report.issues.some((i) => i.code === 'ORPHAN_GRANT'));
});

test('Reconciliation: 退款产生 REFUND_PENDING_REVIEW 警告', async () => {
  const h = buildBillingHarness();
  const paid = stripeEvent({ eventId: 'evt_p', subscriptionId: 'sub_rr' });
  await h.billing.handleWebhook(JSON.stringify(paid), sigFor(paid));
  const refund = stripeEvent({ type: 'charge.refunded', eventId: 'evt_rf' });
  await h.billing.handleWebhook(JSON.stringify(refund), sigFor(refund));
  const report = await h.reconciliation.reconcile('2026-12', ['u1']);
  assert.ok(report.issues.some((i) => i.code === 'REFUND_PENDING_REVIEW'));
  // 仅警告不算不平
  assert.equal(report.balanced, true);
});
