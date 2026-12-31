import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NotificationService,
  InMemoryEmailMessageRepository,
  FakeTransactionalEmailer,
} from '../src/modules/notification/notification.service';
import { Locale } from '../src/domain/enums';

const t = (locale: Locale, key: string) => `${key}#${locale}`;

function svc(maxAttempts = 4) {
  const repo = new InMemoryEmailMessageRepository();
  const emailer = new FakeTransactionalEmailer();
  const service = new NotificationService(repo, emailer, { t }, maxAttempts);
  return { service, repo, emailer };
}

test('Notification: 入队并发送成功，只含播放入口不含视频字节', async () => {
  const { service, emailer } = svc();
  const msg = await service.enqueue({
    userId: 'u1', purpose: 'ready', locale: Locale.EN_US, playEntryUrl: 'https://app/play/j1',
  });
  const done = await service.processOne(msg.messageId);
  assert.equal(done.status, 'SENT');
  assert.equal(emailer.sent.length, 1);
  assert.match(done.playEntryUrl!, /^https:\/\/app\/play\//);
  assert.ok(!JSON.stringify(done).includes('.mp4'));
});

test('Notification: 临时失败独立重试，最终成功不影响其他流程', async () => {
  const { service, emailer } = svc();
  emailer.failNext = 2;
  const msg = await service.enqueue({ userId: 'u', purpose: 'ready', locale: Locale.EN_US });
  let r = await service.processOne(msg.messageId);
  assert.equal(r.status, 'BOUNCED');
  assert.equal(r.attempts, 1);
  r = await service.processOne(msg.messageId);
  assert.equal(r.status, 'BOUNCED');
  r = await service.processOne(msg.messageId);
  assert.equal(r.status, 'SENT');
  assert.equal(emailer.sent.length, 1);
});

test('Notification: 超过最大尝试转 EXHAUSTED，不再重试', async () => {
  const { service, emailer } = svc(2);
  emailer.failNext = 99;
  const msg = await service.enqueue({ userId: 'u', purpose: 'ready', locale: Locale.EN_US });
  await service.processOne(msg.messageId);
  const final = await service.processOne(msg.messageId);
  assert.equal(final.status, 'EXHAUSTED');
  assert.equal(final.attempts, 2);
  // drainRetriable 不再包含 EXHAUSTED
  const stat = await service.drainRetriable();
  assert.equal(stat.exhausted, 0); // 已 EXHAUSTED 不在可重试列表
});

test('Notification: 到期提醒 T-14/T-7/T-1 正确映射且同档去重', async () => {
  const { service, repo } = svc();
  const base = { userId: 'u', jobId: 'j', locale: Locale.ZH_CN, playEntryUrl: 'https://app/p' };
  const m14 = await service.scheduleExpiryReminders({ ...base, daysLeft: 14 });
  const m7 = await service.scheduleExpiryReminders({ ...base, daysLeft: 7 });
  const m1 = await service.scheduleExpiryReminders({ ...base, daysLeft: 1 });
  assert.equal(m14!.purpose, 'expiry_t14');
  assert.equal(m7!.purpose, 'expiry_t7');
  assert.equal(m1!.purpose, 'expiry_t1');
  // 非提醒日不生成
  assert.equal(await service.scheduleExpiryReminders({ ...base, daysLeft: 10 }), null);
  // 同档重复不生成
  assert.equal(await service.scheduleExpiryReminders({ ...base, daysLeft: 7 }), null);
  const all = await repo.listByUser('u');
  assert.equal(all.length, 3);
});

test('Notification: 发送前把 userId 解析为已验证邮箱', async () => {
  const repo = new InMemoryEmailMessageRepository();
  const emailer = new FakeTransactionalEmailer();
  const service = new NotificationService(repo, emailer, { t }, 4, async (userId) => {
    assert.equal(userId, 'u1');
    return 'viewer@example.com';
  });
  const msg = await service.enqueue({ userId: 'u1', purpose: 'ready', locale: Locale.EN_US });
  await service.processOne(msg.messageId);
  assert.equal(emailer.sent[0].toUserId, 'viewer@example.com');
});

test('Notification: 三语主题解析', async () => {
  const { service } = svc();
  for (const locale of [Locale.EN_US, Locale.ZH_CN, Locale.ES_US]) {
    const msg = await service.enqueue({ userId: 'u', purpose: 'expiry_t7', locale });
    assert.equal(msg.subject, `email.expiry.t7.subject#${locale}`);
  }
});
