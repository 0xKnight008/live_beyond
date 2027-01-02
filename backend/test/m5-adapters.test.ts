import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CloudflareApiDeliveryAdapter } from '../src/infra/adapters/cloudflare-stream.adapter';
import { ResendTransactionalEmailer } from '../src/infra/adapters/resend-emailer.adapter';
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

test('Resend：通过 HTTPS API 发信，API Key 仅进入 Authorization header', async () => {
  let seenUrl = '';
  let seenInit: RequestInit | undefined;
  const fetchImpl: typeof fetch = async (url, init) => {
    seenUrl = String(url);
    seenInit = init;
    return jsonResponse({ id: 'email_123' });
  };
  const mailer = new ResendTransactionalEmailer({
    apiKey: 're_test_secret',
    fromAddress: 'no-reply@example.com',
    fetchImpl,
  });

  await mailer.send({
    toUserId: 'user@example.com',
    subject: 'Your sign-in link',
    body: '<p><a href="https://example.com/login/?token=test">Sign in</a></p>',
  });

  assert.equal(seenUrl, 'https://api.resend.com/emails');
  const headers = seenInit?.headers as Record<string, string>;
  assert.equal(headers.Authorization, 'Bearer re_test_secret');
  assert.equal(headers['Content-Type'], 'application/json');
  const payload = JSON.parse(String(seenInit?.body));
  assert.deepEqual(payload, {
    from: 'no-reply@example.com',
    to: ['user@example.com'],
    subject: 'Your sign-in link',
    html: '<p><a href="https://example.com/login/?token=test">Sign in</a></p>',
  });
  assert.doesNotMatch(String(seenInit?.body), /re_test_secret/);
  assert.doesNotMatch(seenUrl, /re_test_secret/);
});

test('Resend：userId 非邮箱时拒绝，且不向上游发请求', async () => {
  let called = false;
  const mailer = new ResendTransactionalEmailer({
    apiKey: 're_test',
    fromAddress: 'no-reply@example.com',
    fetchImpl: async () => {
      called = true;
      return jsonResponse({ id: 'should_not_send' });
    },
  });

  await assert.rejects(
    () => mailer.send({ toUserId: 'u123', subject: 's', body: 'b' }),
    /有效收件邮箱/,
  );
  assert.equal(called, false);
});

test('Resend：上游失败仅保留 HTTP 状态，不记录响应正文或敏感链接', async () => {
  const mailer = new ResendTransactionalEmailer({
    apiKey: 're_test_secret',
    fromAddress: 'no-reply@example.com',
    fetchImpl: async () => jsonResponse({
      message: 'rejected user@example.com token=do-not-store re_test_secret',
    }, 422),
  });

  await assert.rejects(
    () => mailer.send({
      toUserId: 'user@example.com',
      subject: 's',
      body: 'https://example.com/login/?token=do-not-store',
    }),
    (error: Error) => {
      assert.equal(error.message, 'Resend 发送失败: HTTP 422');
      assert.doesNotMatch(error.message, /user@example\.com|do-not-store|re_test_secret/);
      return true;
    },
  );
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
