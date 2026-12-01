import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config/app-config';
import { PgDatabase } from '../src/infra/postgres/pg.database';

test('配置：默认 memory profile，不要求 DATABASE_URL', () => {
  const cfg = loadConfig({ NODE_ENV: 'test' });
  assert.equal(cfg.persistence, 'memory');
  assert.equal(cfg.databaseUrl, undefined);
});

test('配置：PERSISTENCE=pg 时识别为 pg profile', () => {
  const cfg = loadConfig({ PERSISTENCE: 'pg', DATABASE_URL: 'postgres://u:p@db:5432/app' });
  assert.equal(cfg.persistence, 'pg');
  assert.equal(cfg.worker.batchSize > 0, true);
});

test('配置：SES/CF 签名仅在凭证齐全时装配，缺项为 undefined', () => {
  const partial = loadConfig({ SES_REGION: 'us-east-1' });
  assert.equal(partial.ses, undefined);
  const full = loadConfig({
    SES_REGION: 'us-east-1',
    SES_ACCESS_KEY_ID: 'a',
    SES_SECRET_ACCESS_KEY: 'b',
    SES_FROM_ADDRESS: 'no-reply@x.com',
    CF_STREAM_SIGNING_KEY_ID: 'kid',
    CF_STREAM_SIGNING_KEY: 'k',
  });
  assert.equal(full.ses?.fromAddress, 'no-reply@x.com');
  assert.equal(full.cloudflareSigning?.keyId, 'kid');
});

test('PgDatabase：未提供连接串且无 DATABASE_URL 时构造不立即连接（懒连接），close 幂等', async () => {
  // 不在构造期发起连接（pg Pool 懒连接）；close 重复调用安全
  const db = new PgDatabase({ connectionString: 'postgres://u:p@127.0.0.1:1/none' });
  assert.equal(db.isClosed, false);
  await db.close();
  assert.equal(db.isClosed, true);
  await db.close(); // 第二次不抛错
  assert.equal(db.isClosed, true);
});

test('fail-fast：真实适配器缺凭证时构造即抛错', async () => {
  const { CloudflareApiDeliveryAdapter } = await import(
    '../src/infra/adapters/cloudflare-stream.adapter'
  );
  const { SesTransactionalEmailer } = await import('../src/infra/adapters/ses-emailer.adapter');
  assert.throws(
    () => new CloudflareApiDeliveryAdapter({ accountId: '', apiToken: '', signingKey: '', signingKeyId: '' }),
    /配置/,
  );
  assert.throws(
    () =>
      new SesTransactionalEmailer({
        region: 'us-east-1',
        accessKeyId: '',
        secretAccessKey: '',
        fromAddress: '',
      }),
    /配置/,
  );
});
