import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DeliveryService, InMemoryDeliveryRepository, AccessPolicy } from '../src/modules/delivery/delivery.service';
import { FakeCloudflareStreamAdapter } from '../src/media/fake-cloudflare.adapter';
import { Locale } from '../src/domain/enums';
import { SubscriptionAccessPolicy } from '../src/modules/delivery/access.policy';
import { InMemorySubscriptionRepository, SubscriptionRecord } from '../src/modules/billing/stripe.types';

class FakeAccess implements AccessPolicy {
  allowed = true;
  async canPlay() {
    return this.allowed;
  }
}

function svc(now = new Date('2026-12-01T00:00:00Z')) {
  let current = now.getTime();
  const clock = () => new Date(current);
  const advance = (ms: number) => {
    current += ms;
  };
  const access = new FakeAccess();
  const adapter = new FakeCloudflareStreamAdapter();
  const repo = new InMemoryDeliveryRepository();
  const service = new DeliveryService(repo, adapter, access, clock);
  return { service, adapter, repo, access, advance, clock };
}

test('Delivery: 入片建立 90 天窗口并可签发短 TTL 播放地址', async () => {
  const { service } = svc();
  const d = await service.deliver({
    jobId: 'j1', userId: 'u1', sourceUrl: 'https://src/master.mp4', defaultLocale: Locale.EN_US,
  });
  const days = (new Date(d.viewExpiresAt).getTime() - new Date(d.deliveredAt).getTime()) / 86400e3;
  assert.equal(Math.round(days), 90);
  const play = await service.signPlayback('j1', 600);
  assert.match(play.signedUrl, /^https:\/\/stream.example.com\/signed\//);
});

test('Delivery: 同作业重复入片幂等（不产生第二条交付）', async () => {
  const { service, repo } = svc();
  await service.deliver({ jobId: 'j', userId: 'u', sourceUrl: 'a', defaultLocale: Locale.EN_US });
  await service.deliver({ jobId: 'j', userId: 'u', sourceUrl: 'b', defaultLocale: Locale.EN_US });
  const all = await repo.listAllActive();
  assert.equal(all.length, 1);
});

test('Delivery: 权益失效拒发播放地址', async () => {
  const { service, access } = svc();
  await service.deliver({ jobId: 'j', userId: 'u', sourceUrl: 'a', defaultLocale: Locale.EN_US });
  access.allowed = false;
  await assert.rejects(() => service.signPlayback('j'), /权益/);
});

test('Delivery: 超过 90 天窗口拒绝播放，sweep 清理上游', async () => {
  const { service, advance } = svc();
  const d = await service.deliver({ jobId: 'j', userId: 'u', sourceUrl: 'a', defaultLocale: Locale.EN_US });
  // 89 天仍可看
  advance(89 * 86400e3);
  await service.signPlayback('j');
  // 第 91 天过期
  advance(2 * 86400e3);
  await assert.rejects(() => service.signPlayback('j'), /90 天/);
  const cleaned = await service.sweepExpired();
  assert.deepEqual(cleaned, ['j']);
  // 清理后上游已删除，再次签名被拒
  await assert.rejects(() => service.signPlayback('j'), /删除|撤回/);
  void d;
});

test('Delivery: 撤回联动——立即停发签名并删除上游，幂等', async () => {
  const { service, adapter } = svc();
  const d = await service.deliver({ jobId: 'j', userId: 'u', sourceUrl: 'a', defaultLocale: Locale.EN_US });
  const r1 = await service.revokeForJob('j');
  const r2 = await service.revokeForJob('j'); // 幂等
  assert.equal(r1.revoked, true);
  assert.equal(r2.revoked, true);
  assert.ok(r1.deletedAt);
  assert.equal(adapter.inspect(d.playbackId)?.deleted, true);
  assert.equal(adapter.inspect(d.playbackId)?.signedRevoked, true);
  await assert.rejects(() => service.signPlayback('j'), /撤回|删除/);
});

test('Delivery: AI 标记缺失时拒绝入片（合规强制）', async () => {
  const adapter = new FakeCloudflareStreamAdapter();
  await assert.rejects(
    () =>
      adapter.ingest({
        jobId: 'j',
        sourceUrl: 'a',
        scheduledDeletionAt: new Date(),
        defaultLocale: Locale.EN_US,
        // @ts-expect-error 故意传 false 触发校验
        aiGenerated: false,
      }),
    /AI 内容标记/,
  );
});

test('Delivery: 订阅播放权益受账期与 PAST_DUE 宽限期约束', async () => {
  const subscriptions = new InMemorySubscriptionRepository();
  const policy = new SubscriptionAccessPolicy(subscriptions);
  const sub: SubscriptionRecord = {
    subId: 'sub-1', userId: 'u1', externalSubId: 'stripe-1', customerId: 'cus-1',
    planCode: 'renew19.99', status: 'ACTIVE', autoRenew: true,
    cycleStart: '2026-12-01T00:00:00.000Z', cycleEnd: '2026-12-31T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
  await subscriptions.save(sub);
  assert.equal(await policy.canPlay('u1', new Date('2026-12-30T23:59:59.000Z')), true);
  assert.equal(await policy.canPlay('u1', new Date('2027-01-01T00:00:00.000Z')), false);

  await subscriptions.save({ ...sub, status: 'PAST_DUE' });
  assert.equal(await policy.canPlay('u1', new Date('2027-01-06T00:00:00.000Z')), true);
  assert.equal(await policy.canPlay('u1', new Date('2027-01-08T00:00:00.000Z')), false);
});
