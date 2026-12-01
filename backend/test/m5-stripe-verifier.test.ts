import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { StripeWebhookVerifier } from '../src/infra/adapters/stripe-webhook.verifier';

function sign(rawBody: string, secret: string, t: number): string {
  const v1 = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return `t=${t},v1=${v1}`;
}

const SECRET = 'whsec_live_test';
const baseEvent = {
  id: 'evt_1',
  type: 'invoice.paid',
  created: 1_700_000_000,
  data: {
    object: {
      id: 'in_1',
      customer: 'cus_1',
      subscription: 'sub_1',
      status: 'paid',
      amount_paid: 1999,
      currency: 'usd',
      metadata: { user_id: 'u1', plan_code: 'renew19.99' },
    },
  },
};

test('Stripe 真实验签：合法签名通过并归一化（金额分→美元）', () => {
  const fixedNow = new Date((baseEvent.created + 10) * 1000);
  const v = new StripeWebhookVerifier({ now: () => fixedNow });
  const raw = JSON.stringify(baseEvent);
  const sig = sign(raw, SECRET, baseEvent.created);
  const ev = v.verify(raw, sig, SECRET);
  assert.equal(ev.eventId, 'evt_1');
  assert.equal(ev.userId, 'u1');
  assert.equal(ev.subscriptionId, 'sub_1');
  assert.equal(ev.amountUsd, 19.99);
  assert.equal(ev.planCode, 'renew19.99');
});

test('Stripe 真实验签：篡改 body 后签名失效 → 抛错', () => {
  const fixedNow = new Date((baseEvent.created + 10) * 1000);
  const v = new StripeWebhookVerifier({ now: () => fixedNow });
  const raw = JSON.stringify(baseEvent);
  const sig = sign(raw, SECRET, baseEvent.created);
  const tampered = raw.replace('evt_1', 'evt_2');
  assert.throws(() => v.verify(tampered, sig, SECRET), /签名验证失败/);
});

test('Stripe 真实验签：超出时间容差按重放拒绝', () => {
  const now = new Date((baseEvent.created + 1000) * 1000); // 远超默认 300s
  const v = new StripeWebhookVerifier({ now: () => now });
  const raw = JSON.stringify(baseEvent);
  const sig = sign(raw, SECRET, baseEvent.created);
  assert.throws(() => v.verify(raw, sig, SECRET), /重放/);
});

test('Stripe 真实验签：缺少 v1 头 → 抛错', () => {
  const v = new StripeWebhookVerifier();
  assert.throws(
    () => v.verify(JSON.stringify(baseEvent), 't=123', SECRET),
    /缺少 t 或 v1/,
  );
});
