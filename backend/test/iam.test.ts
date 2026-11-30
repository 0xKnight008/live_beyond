import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  IamService,
  InMemoryUserRepository,
  InMemoryEmailTokenRepository,
  IamError,
} from '../src/modules/iam/iam.service';
import { Locale } from '../src/domain/enums';

function newIam(mailer: (to: string, token: string, locale: Locale) => Promise<void> = async () => {}) {
  return new IamService(new InMemoryUserRepository(), new InMemoryEmailTokenRepository(), mailer);
}

test('IAM: 注册触发验证邮件，验证前邮箱未确认', async () => {
  let sentTo = '';
  const iam = newIam(async (to) => { sentTo = to; });
  const { user, verifyToken } = await iam.register({ email: 'Fan@Example.com', locale: Locale.ES_US });
  assert.equal(sentTo, 'fan@example.com'); // 归一化小写
  assert.equal(user.emailVerified, false);
  assert.ok(verifyToken);
});

test('IAM: 邮箱验证前置——验证后才可标记已确认，token 不可重复使用', async () => {
  const iam = newIam();
  const { user, verifyToken } = await iam.register({ email: 'a@b.com' });
  const verified = await iam.verifyEmail(verifyToken);
  assert.equal(verified.userId, user.userId);
  assert.equal(verified.emailVerified, true);
  await assert.rejects(() => iam.verifyEmail(verifyToken), /已使用/);
});

test('IAM: 拒绝重复邮箱与非法格式', async () => {
  const iam = newIam();
  await iam.register({ email: 'dup@b.com' });
  await assert.rejects(() => iam.register({ email: 'DUP@b.com' }), IamError);
  await assert.rejects(() => iam.register({ email: 'bad-email' }), /格式无效/);
});

test('IAM: 过期 token 验证失败', async () => {
  const iam = new IamService(
    new InMemoryUserRepository(),
    new InMemoryEmailTokenRepository(),
    async () => {},
    -1, // TTL 已过期
  );
  const { verifyToken } = await iam.register({ email: 'exp@b.com' });
  await assert.rejects(() => iam.verifyEmail(verifyToken), /已过期/);
});
