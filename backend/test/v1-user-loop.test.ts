import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AuthService,
  InMemorySessionRepository,
} from '../src/modules/iam/auth.service';
import {
  InMemoryEmailTokenRepository,
  InMemoryUserRepository,
  type UserRecord,
} from '../src/modules/iam/iam.service';
import {
  CheckoutError,
  CheckoutService,
  type StripeCheckoutGateway,
} from '../src/modules/billing/checkout.service';
import { InMemoryUserLoopRepository } from '../src/modules/user-loop/user-loop.service';
import { CORE_CHARACTERS } from '../src/modules/story/gilded-age.characters';
import { SubscriptionAccessPolicy } from '../src/modules/delivery/access.policy';
import { InMemorySubscriptionRepository } from '../src/modules/billing/stripe.types';
import { InMemoryJobRepository, type ProductionJob } from '../src/modules/production/production.repositories';
import { JobStatus, Resolution } from '../src/domain/enums';
import { createApp, getContainer, resetContainerCacheForTests, type WorkerEnv } from '../worker/app';

const graph = JSON.parse(
  readFileSync(join(__dirname, '../../contracts/story-graph.the-gilded-age.json'), 'utf8'),
) as {
  scriptId: string;
  version: string;
  nodes: Array<{
    nodeId: string;
    playableCharacters: string[];
    shotBudgetSec: number;
    choices: Array<{ choiceId: string; to: string }>;
  }>;
};

function memoryEnv(extra: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    PERSISTENCE: 'memory',
    NODE_ENV: 'test',
    DEFAULT_LOCALE: 'en-US',
    INTERNAL_API_TOKEN: 'unit-internal-token',
    PUBLIC_WEB_URL: 'http://localhost:5173',
    ALLOWED_ORIGINS: 'http://localhost:5173',
    ...extra,
  };
}

async function jsonRequest(
  app: ReturnType<typeof createApp>,
  env: WorkerEnv,
  path: string,
  options: { method?: string; body?: unknown; cookie?: string; headers?: Record<string, string> } = {},
) {
  const response = await app.request(path, {
    method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
    headers: {
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(options.cookie ? { cookie: options.cookie } : {}),
      ...options.headers,
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  }, env);
  const body = await response.json() as any;
  return { response, body };
}

async function signIn(app: ReturnType<typeof createApp>, env: WorkerEnv, email: string) {
  const requested = await jsonRequest(app, env, '/auth/magic-link', {
    body: { email, locale: 'en-US' },
  });
  assert.equal(requested.response.status, 202);
  assert.ok(requested.body.developmentVerifyToken);
  const verified = await jsonRequest(app, env, '/auth/verify', {
    body: { token: requested.body.developmentVerifyToken },
  });
  assert.equal(verified.response.status, 200);
  const setCookie = verified.response.headers.get('set-cookie') ?? '';
  assert.match(setCookie, /lb_session=/);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  return { cookie: setCookie.split(';')[0], user: verified.body.user as UserRecord };
}

test('V1 契约：26 位人物、182 节点、364 选项与独立入口完整对应', () => {
  assert.equal(graph.scriptId, 'the-gilded-age');
  assert.equal(graph.version, 'v1.0.0');
  assert.equal(CORE_CHARACTERS.length, 26);
  assert.equal(graph.nodes.length, 182);
  assert.equal(graph.nodes.flatMap((node) => node.choices).length, 364);
  assert.equal(new Set(CORE_CHARACTERS.map((character) => character.characterId)).size, 26);
  assert.equal(new Set(graph.nodes.map((node) => node.nodeId)).size, 182);
  const nodeIds = new Set(graph.nodes.map((node) => node.nodeId));

  for (const character of CORE_CHARACTERS) {
    const nodes = graph.nodes.filter((node) => node.playableCharacters[0] === character.characterId);
    assert.equal(nodes.length, 7, character.characterId);
    assert.equal(character.entryNodeId, `${character.characterId}-01`);
    assert.ok(nodeIds.has(character.entryNodeId));
    assert.ok(existsSync(join(__dirname, '../../web/public', character.stillUrl)), character.stillUrl);
    for (const node of nodes) {
      assert.equal(node.playableCharacters.length, 1);
      assert.equal(node.choices.length, 2);
      assert.equal(node.shotBudgetSec, 120);
      assert.equal(new Set(node.choices.map((choice) => choice.choiceId)).size, 2);
      for (const choice of node.choices) assert.ok(nodeIds.has(choice.to), choice.to);
    }
  }
});

test('Auth：Magic Link 一次性使用，Session 只存哈希，退出后立即失效', async () => {
  const users = new InMemoryUserRepository();
  const tokens = new InMemoryEmailTokenRepository();
  const sessions = new InMemorySessionRepository();
  const sent: string[] = [];
  const auth = new AuthService(users, tokens, sessions, async ({ url }) => {
    sent.push(url);
  }, 'https://livebeyond.io/login/');

  const { verifyToken } = await auth.requestMagicLink({ email: 'Viewer@Example.com' });
  assert.equal(sent.length, 1);
  assert.ok(sent[0].includes(encodeURIComponent(verifyToken)));
  const verified = await auth.verifyMagicLink(verifyToken);
  assert.equal(verified.user.email, 'viewer@example.com');
  assert.equal(verified.user.emailVerified, true);

  const tokenHash = createHash('sha256').update(verified.sessionToken).digest('hex');
  assert.ok(await sessions.find(tokenHash));
  assert.equal(await sessions.find(verified.sessionToken), null);
  assert.equal((await auth.resolve(verified.sessionToken))?.userId, verified.user.userId);
  await assert.rejects(() => auth.verifyMagicLink(verifyToken), /invalid or has expired/);

  await auth.logout(verified.sessionToken);
  assert.equal(await auth.resolve(verified.sessionToken), null);
});

test('Checkout：Price 白名单、Customer 复用、Hosted Portal 与未配置 fail-closed', async () => {
  const loop = new InMemoryUserLoopRepository();
  const calls: { customers: number; checkoutPriceIds: string[]; portals: number } = {
    customers: 0, checkoutPriceIds: [], portals: 0,
  };
  const gateway: StripeCheckoutGateway = {
    async createCustomer() { calls.customers += 1; return { customerId: 'cus_test_1' }; },
    async createCheckoutSession(input) {
      calls.checkoutPriceIds.push(input.priceId);
      return { url: 'https://checkout.stripe.com/c/pay/cs_test_1' };
    },
    async createPortalSession() {
      calls.portals += 1;
      return { url: 'https://billing.stripe.com/p/session/test_1' };
    },
  };
  const checkout = new CheckoutService(loop, {
    'renew19.99': 'price_renew_test',
    'burst59.99': 'price_burst_test',
  }, 'https://livebeyond.io', gateway);
  const user: UserRecord = {
    userId: 'u1', email: 'viewer@example.com', emailVerified: true,
    locale: 'en-US', createdAt: new Date().toISOString(),
  };

  await checkout.checkout(user, 'renew19.99');
  await checkout.checkout(user, 'burst59.99');
  await checkout.portal(user);
  assert.equal(calls.customers, 1);
  assert.deepEqual(calls.checkoutPriceIds, ['price_renew_test', 'price_burst_test']);
  assert.equal(calls.portals, 1);
  await assert.rejects(() => checkout.checkout(user, 'not-a-plan'), /available subscription plan/);

  const disabled = new CheckoutService(loop, {
    'renew19.99': '', 'burst59.99': '',
  }, 'https://livebeyond.io');
  await assert.rejects(
    () => disabled.checkout(user, 'renew19.99'),
    (error: unknown) => error instanceof CheckoutError && error.statusCode === 503,
  );
});

test('Worker 用户闭环：注册→角色→授权→制作→交付→播放，幂等且越权不可见', async () => {
  resetContainerCacheForTests();
  const app = createApp();
  const env = memoryEnv();

  assert.equal((await jsonRequest(app, env, '/me/dashboard')).response.status, 401);
  const alice = await signIn(app, env, 'alice@example.com');
  const initial = await jsonRequest(app, env, '/me/dashboard', { cookie: alice.cookie });
  assert.equal(initial.response.status, 200);
  assert.equal(initial.body.characters.length, 26);
  assert.equal(initial.body.freeEpisodeAvailable, true);

  assert.equal((await jsonRequest(app, env, '/me/character', {
    method: 'PUT', cookie: alice.cookie, body: { characterId: 'not-a-core-character' },
  })).response.status, 400);
  const selected = await jsonRequest(app, env, '/me/character', {
    method: 'PUT', cookie: alice.cookie, body: { characterId: 'laura-hawkins' },
  });
  assert.equal(selected.response.status, 200);
  assert.equal(selected.body.selection.scriptId, 'the-gilded-age');

  const consent = await jsonRequest(app, env, '/me/portrait-consents', {
    cookie: alice.cookie, body: { characterId: 'laura-hawkins' },
  });
  assert.equal(consent.response.status, 201);
  assert.match(consent.body.authUrl, /upstream\.example/);
  const completed = await jsonRequest(app, env, `/me/portrait-consents/${consent.body.consentId}/complete`, {
    cookie: alice.cookie, body: { assetId: 'browser-portrait', authorization: 'local-test-adapter' },
  });
  assert.equal(completed.response.status, 200);
  assert.equal(completed.body.status, 'ACTIVE');

  const idempotencyKey = 'browser-retry-key-0001';
  const produced = await jsonRequest(app, env, '/me/episodes', {
    cookie: alice.cookie, body: {}, headers: { 'idempotency-key': idempotencyKey },
  });
  assert.equal(produced.response.status, 201);
  assert.equal(produced.body.characterId, 'laura-hawkins');
  const retried = await jsonRequest(app, env, '/me/episodes', {
    cookie: alice.cookie, body: {}, headers: { 'idempotency-key': idempotencyKey },
  });
  assert.equal(retried.body.jobId, produced.body.jobId);

  const dashboard = await jsonRequest(app, env, '/me/dashboard', { cookie: alice.cookie });
  assert.equal(dashboard.body.episodes.length, 1);
  assert.equal(dashboard.body.episodes[0].status, 'DELIVERED');
  assert.equal(dashboard.body.episodes[0].playbackReady, true);
  assert.equal(dashboard.body.freeEpisodeAvailable, false);
  const playback = await jsonRequest(app, env, `/me/episodes/${produced.body.jobId}/playback`, {
    cookie: alice.cookie,
  });
  assert.equal(playback.response.status, 200);
  assert.equal(playback.body.provider, 'cloudflare-stream');
  assert.match(playback.body.signedUrl, /^https:\/\/stream\.example\.com\//);

  const paywall = await jsonRequest(app, env, '/me/episodes', {
    cookie: alice.cookie, body: {}, headers: { 'idempotency-key': 'second-episode-key-0001' },
  });
  assert.equal(paywall.response.status, 400);
  assert.match(paywall.body.message, /free episode has been used/);

  const bob = await signIn(app, env, 'bob@example.com');
  assert.equal((await jsonRequest(app, env, `/me/episodes/${produced.body.jobId}/playback`, {
    cookie: bob.cookie,
  })).response.status, 404);
  assert.equal((await jsonRequest(app, env, `/me/portrait-consents/${consent.body.consentId}/complete`, {
    cookie: bob.cookie, body: { assetId: 'not-owned' },
  })).response.status, 404);
  assert.equal((await jsonRequest(app, env, `/me/portrait-consents/${consent.body.consentId}/revoke`, {
    cookie: bob.cookie, body: {},
  })).response.status, 404);

  const revoked = await jsonRequest(app, env, `/me/portrait-consents/${consent.body.consentId}/revoke`, {
    cookie: alice.cookie, body: {},
  });
  assert.equal(revoked.response.status, 200);
  assert.equal(revoked.body.revokedDeliveries, 1);
  assert.equal((await jsonRequest(app, env, `/me/episodes/${produced.body.jobId}/playback`, {
    cookie: alice.cookie,
  })).response.status, 400);

  await jsonRequest(app, env, '/auth/logout', { cookie: alice.cookie, body: {} });
  assert.equal((await jsonRequest(app, env, '/me', { cookie: alice.cookie })).response.status, 401);
});

test('免费首集播放权益独立于过期或取消的订阅', async () => {
  const subscriptions = new InMemorySubscriptionRepository();
  const jobs = new InMemoryJobRepository();
  const now = new Date('2026-12-15T00:00:00.000Z');
  await subscriptions.save({
    subId: 'sub1', userId: 'u1', externalSubId: 'ext1', customerId: 'cus1',
    planCode: 'renew19.99', status: 'CANCELLED', autoRenew: false,
    cycleStart: '2026-11-01T00:00:00.000Z', cycleEnd: '2026-12-01T00:00:00.000Z',
    updatedAt: now.toISOString(),
  });
  const freeJob: ProductionJob = {
    jobId: 'job-free', userId: 'u1', instanceId: 'i1', nodeId: 'laura-hawkins-01',
    idempotencyKey: 'u1:free', cycle: '2026-12', status: JobStatus.DELIVERED,
    resolution: Resolution.R720P, shotBudgetSec: 120, costCap: 200,
    isFreeTrial: true, holdKey: 'hold:free', createdAt: now.toISOString(), updatedAt: now.toISOString(),
  };
  await jobs.save(freeJob);
  await jobs.save({ ...freeJob, jobId: 'job-paid', isFreeTrial: false, idempotencyKey: 'u1:paid' });
  const policy = new SubscriptionAccessPolicy(subscriptions, jobs);
  assert.equal(await policy.canPlay('u1', now, 'job-free'), true);
  assert.equal(await policy.canPlay('u1', now, 'job-paid'), false);
  assert.equal(await policy.canPlay('u2', now, 'job-free'), false);
});

test('生产环境：Fake 制作与测试肖像授权均 fail-closed', async () => {
  resetContainerCacheForTests();
  const app = createApp();
  const env = memoryEnv({ NODE_ENV: 'production' });
  const container = await getContainer(env);
  assert.equal(container.capabilities.userProduction, false);
  assert.equal(container.capabilities.portraitAuthorization, false);
  assert.equal(container.capabilities.magicLinkEmail, false);

  const requested = await container.services.auth.requestMagicLink({ email: 'prod@example.com' });
  const verified = await container.services.auth.verifyMagicLink(requested.verifyToken);
  const cookie = `lb_session=${verified.sessionToken}`;
  const produced = await jsonRequest(app, env, '/me/episodes', {
    cookie, body: {}, headers: { 'idempotency-key': 'production-test-key1' },
  });
  assert.equal(produced.response.status, 503);
  assert.match(produced.body.message, /real generation providers/);
  const consent = await jsonRequest(app, env, '/me/portrait-consents', {
    cookie, body: { characterId: 'laura-hawkins' },
  });
  assert.equal(consent.response.status, 503);
  assert.match(consent.body.message, /real provider/);

  const playback = await jsonRequest(app, env, '/me/episodes/not-a-real-job/playback', { cookie });
  assert.equal(playback.response.status, 503);
  assert.match(playback.body.message, /Cloudflare Stream/);
  const webhook = await jsonRequest(app, env, '/billing/stripe/webhook', {
    body: {}, headers: { 'stripe-signature': 'fake-test-signature' },
  });
  assert.equal(webhook.response.status, 503);
  assert.match(webhook.body.message, /webhook is not configured/);
});
