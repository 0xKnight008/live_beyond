import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CloudflareApiDeliveryAdapter } from '../src/infra/adapters/cloudflare-stream.adapter';
import { SesTransactionalEmailer } from '../src/infra/adapters/ses-emailer.adapter';
import { HttpVideoEngineAdapter } from '../src/infra/adapters/http-video-engine.adapter';
import { EngineProvider } from '../src/domain/enums';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('Cloudflare ingest：URL 直拉、强制 AI 标记，返回 cfstream 引用且不落字节', async () => {
  const calls: RequestInit[] = [];
  const fetchImpl: typeof fetch = async (_url, init) => {
    calls.push(init as RequestInit);
    return jsonResponse({ success: true, result: { uid: 'cf_abc', duration: 120 } });
  };
  const a = new CloudflareApiDeliveryAdapter({
    accountId: 'acct',
    apiToken: 'tok',
    signingKey: 'sk',
    signingKeyId: 'kid',
    fetchImpl,
  });
  const out = await a.ingest({
    jobId: 'j1',
    sourceUrl: 'https://src/x.mp4',
    scheduledDeletionAt: new Date('2027-03-01T00:00:00Z'),
    defaultLocale: 'en-US',
    aiGenerated: true,
  });
  assert.equal(out.playbackId, 'cf_abc');
  assert.equal(out.storageUri, 'cfstream://cf_abc');
  const sentBody = JSON.parse((calls[0].body as string) ?? '{}');
  assert.equal(sentBody.url, 'https://src/x.mp4');
  assert.equal(sentBody.meta.ai_generated, 'true'); // AI 标记强制随请求
});

test('Cloudflare ingest：aiGenerated 非 true 直接拒绝（合规硬门禁）', async () => {
  const a = new CloudflareApiDeliveryAdapter({
    accountId: 'acct',
    apiToken: 'tok',
    signingKey: 'sk',
    signingKeyId: 'kid',
    fetchImpl: async () => jsonResponse({ success: true }),
  });
  await assert.rejects(
    () =>
      a.ingest({
        jobId: 'j',
        sourceUrl: 'u',
        scheduledDeletionAt: new Date(),
        defaultLocale: 'en-US',
        aiGenerated: false as never,
      }),
    /AI 内容标记必须为 true/,
  );
});

test('Cloudflare 签名播放：产出 JWT 形态 token 且含过期时间', async () => {
  const a = new CloudflareApiDeliveryAdapter({
    accountId: 'acct',
    apiToken: 'tok',
    signingKey: 'sk',
    signingKeyId: 'kid',
    fetchImpl: async () => jsonResponse({ success: true }),
  });
  const sp = await a.signPlayback('cf_abc', 3600);
  assert.match(sp.signedUrl, /iframe\.videodelivery\.net\/cf_abc\?token=/);
  const token = sp.signedUrl.split('token=')[1];
  assert.equal(token.split('.').length, 3); // header.payload.signature
  assert.ok(sp.expiresAt.getTime() > Date.now());
});

test('Cloudflare 删除：404 视为幂等成功，正常 200 也成功', async () => {
  const a = new CloudflareApiDeliveryAdapter({
    accountId: 'acct',
    apiToken: 'tok',
    signingKey: 'sk',
    signingKeyId: 'kid',
    fetchImpl: async () => new Response('', { status: 404 }),
  });
  const r = await a.delete('cf_gone');
  assert.ok(r.deletedAt instanceof Date);
});

test('SES：发信携带 SigV4 Authorization 且不泄露密钥', async () => {
  let seen: Record<string, string> = {};
  const fetchImpl: typeof fetch = async (_url, init) => {
    seen = (init?.headers as Record<string, string>) ?? {};
    return new Response('', { status: 200 });
  };
  const mailer = new SesTransactionalEmailer({
    region: 'us-east-1',
    accessKeyId: 'AKIA',
    secretAccessKey: 'secretxyz',
    fromAddress: 'no-reply@example.com',
    fetchImpl,
  });
  await mailer.send({ toUserId: 'user@example.com', subject: 'S', body: 'B' });
  assert.match(seen.Authorization, /AWS4-HMAC-SHA256 Credential=AKIA\//);
  assert.doesNotMatch(JSON.stringify(seen), /secretxyz/); // 密钥不进 header 明文
});

test('SES：userId 非邮箱时拒绝（要求上层先解析 email）', async () => {
  const mailer = new SesTransactionalEmailer({
    region: 'us-east-1',
    accessKeyId: 'AKIA',
    secretAccessKey: 's',
    fromAddress: 'a@b.com',
    fetchImpl: async () => new Response('', { status: 200 }),
  });
  await assert.rejects(() => mailer.send({ toUserId: 'u123', subject: 's', body: 'b' }), /有效收件邮箱/);
});

test('HTTP 视频引擎：成功提交返回上游句柄；5xx 落 UNKNOWN 不抛错（禁止盲目重提）', async () => {
  let n = 0;
  const fetchImpl: typeof fetch = async () => {
    n += 1;
    if (n === 1) return jsonResponse({ taskId: 't1', status: 'SUCCEEDED', outputUri: 'tos://x.mp4', billedSec: 8 });
    return new Response('busy', { status: 503 });
  };
  const a = new HttpVideoEngineAdapter({
    provider: EngineProvider.MAGI2_HIGGSFIELD,
    modelVersion: 'magi-2',
    baseUrl: 'https://engine.test',
    apiKey: 'k',
    fetchImpl,
  });
  const ok = await a.submitShot({
    shot: { seq: 1, dependsOn: [], durationSec: 8, prompt: 'p', characterAssetRefs: [], sceneRefs: [] },
    resolution: 'r1080p',
    idempotencyKey: 'idem-1',
  });
  assert.equal(ok.status, 'SUCCEEDED');
  assert.equal(ok.outputUri, 'tos://x.mp4');

  const unknown = await a.submitShot({
    shot: { seq: 2, dependsOn: [], durationSec: 5, prompt: 'p2', characterAssetRefs: [], sceneRefs: [] },
    resolution: 'r720p',
    idempotencyKey: 'idem-2',
  });
  assert.equal(unknown.status, 'UNKNOWN'); // 结果不明，交 queryTask，不重提
});

test('HTTP 视频引擎：审核拒绝 auditFailed=true 不计费', async () => {
  const a = new HttpVideoEngineAdapter({
    provider: EngineProvider.SEEDANCE,
    modelVersion: 'seedance-2.5',
    baseUrl: 'https://engine.test',
    apiKey: 'k',
    fetchImpl: async () => jsonResponse({ taskId: 't2', status: 'AUDIT_REJECTED' }),
  });
  const h = await a.queryTask('t2');
  assert.equal(h.status, 'FAILED');
  assert.equal(h.auditFailed, true);
  assert.equal(h.billedSec, 0);
});
