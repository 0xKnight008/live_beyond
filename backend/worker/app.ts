/**
 * Cloudflare Workers HTTP 适配层（P1/P2）。
 *
 * 设计约束：
 *  - 不重写业务：所有用例继续调用 src/ 中已被 103 个 node:test 覆盖的 service；
 *  - 不引入 Nest/Express：Hono 只负责 HTTP 解析、状态码、CORS 与运维鉴权；
 *  - 同一 isolate 内复用容器与连接池；Hyperdrive 连接串优先于普通 DATABASE_URL；
 *  - 运维/管理端点默认需要 x-internal-token；P4 再叠加/替换为 Cloudflare Access JWT。
 */
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { loadConfig } from '../src/config/app-config';
import { I18nService } from '../src/modules/i18n/i18n.service';
import { buildContainer, type AppContainer } from '../src/infra/composition';
import { DASHBOARD_HTML } from '../src/modules/admin/dashboard-html';
import { registerWorkerMaintenanceHandlers, runMaintenanceTick } from './maintenance';
import type { UserRecord } from '../src/modules/iam/iam.service';
import { UserLoopError } from '../src/modules/user-loop/user-loop.service';
import { CheckoutError } from '../src/modules/billing/checkout.service';

const SESSION_COOKIE = 'lb_session';

export interface WorkerEnv {
  ENVIRONMENT?: string;
  PERSISTENCE?: 'memory' | 'pg';
  DATABASE_URL?: string;
  DATABASE_POOL_MAX?: string;
  DATABASE_CONNECTION_MODE?: 'pool' | 'client';
  HYPERDRIVE?: { connectionString: string };
  INTERNAL_API_TOKEN?: string;
  ALLOWED_ORIGINS?: string;

  // 业务密钥（wrangler secret 注入；此处只声明，不打印）
  NODE_ENV?: string;
  DEFAULT_LOCALE?: string;
  WORKER_BATCH_SIZE?: string;
  WORKER_LEASE_MS?: string;
  WORKER_BACKOFF_BASE_MS?: string;
  RESEND_API_KEY?: string;
  RESEND_FROM_ADDRESS?: string;
  SES_REGION?: string;
  SES_ACCESS_KEY_ID?: string;
  SES_SECRET_ACCESS_KEY?: string;
  SES_FROM_ADDRESS?: string;
  SES_CONFIGURATION_SET?: string;
  CF_STREAM_SIGNING_KEY_ID?: string;
  CF_STREAM_SIGNING_KEY?: string;
  HIGGSFIELD_API_KEY?: string;
  LIBTV_ACCESS_KEY?: string;
  ARK_API_KEY?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_STREAM_TOKEN?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_RENEW_PRICE_ID?: string;
  STRIPE_BURST_PRICE_ID?: string;
  PUBLIC_WEB_URL?: string;
  USER_PRODUCTION_ENABLED?: string;
}

type AppVariables = { container: AppContainer; user?: UserRecord };
type AppContext = Context<{ Bindings: WorkerEnv; Variables: AppVariables }>;

let containerPromise: Promise<AppContainer> | undefined;

/** 仅供测试/运维脚本重置 isolate 内缓存。 */
export function resetContainerCacheForTests(): void {
  containerPromise = undefined;
}

async function createContainer(env: WorkerEnv): Promise<AppContainer> {
  // Hyperdrive 会把 Worker 到 PG 的连接池化；必须使用它给出的 connectionString。
  const databaseUrl = env.HYPERDRIVE?.connectionString ?? env.DATABASE_URL;
  const config = loadConfig({
    ...env,
    DATABASE_URL: databaseUrl,
    // Hyperdrive 已负责边缘侧连接池；Worker 内使用短连接 Client，避免跨请求保留 idle socket 后挂起。
    DATABASE_CONNECTION_MODE: env.DATABASE_CONNECTION_MODE ?? 'client',
    DATABASE_POOL_MAX: env.DATABASE_POOL_MAX ?? '1',
  } as unknown as NodeJS.ProcessEnv);
  const i18n = await I18nService.create();
  const container = await buildContainer(config, i18n);
  registerWorkerMaintenanceHandlers(container);
  return container;
}

export function getContainer(env: WorkerEnv): Promise<AppContainer> {
  if (!containerPromise) containerPromise = createContainer(env);
  return containerPromise;
}

async function readJson(c: AppContext): Promise<Record<string, unknown>> {
  try {
    const v = await c.req.json<unknown>();
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function badRequest(c: AppContext, e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  const statusCode = e instanceof UserLoopError || e instanceof CheckoutError ? e.statusCode : 400;
  return c.json({ statusCode, error: statusCode >= 500 ? 'Service Unavailable' : 'Bad Request', message }, statusCode as 400);
}

function isProtectedPath(pathname: string, method: string): boolean {
  if (pathname === '/cron/tick') return true;
  if (pathname.startsWith('/admin')) return true;
  if (pathname.startsWith('/queue/')) return true;
  if (pathname === '/billing/reconcile') return true;
  if (pathname === '/billing/entitlements/grant') return true;
  if (pathname === '/delivery/sweep-expired') return true;
  if (pathname === '/notifications/drain') return true;
  // 预算/限流检查可作为内部治理接口；GET budget 也不暴露业务数据给公网。
  if (pathname.startsWith('/governance/')) return true;
  if (pathname.startsWith('/iam/')) return true;
  if (pathname.startsWith('/story/')) return true;
  if (pathname.startsWith('/consent')) return true;
  if (pathname.startsWith('/production/')) return true;
  if (pathname.startsWith('/delivery/')) return true;
  if (pathname.startsWith('/metrics/')) return true;
  return false;
}

function parseAllowedOrigins(raw?: string): string[] {
  return (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function createApp(): Hono<{ Bindings: WorkerEnv; Variables: AppVariables }> {
  const app = new Hono<{ Bindings: WorkerEnv; Variables: AppVariables }>();

  app.use('*', async (c, next) => {
    const allowed = parseAllowedOrigins(c.env.ALLOWED_ORIGINS);
    const corsMiddleware = cors({
      origin: (origin) => {
        if (!origin) return allowed[0] ?? '';
        if (allowed.length) return allowed.includes(origin) ? origin : '';
        return c.env.NODE_ENV === 'production' ? '' : origin;
      },
      credentials: true,
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'Stripe-Signature', 'X-Internal-Token', 'X-Subject', 'Idempotency-Key'],
      maxAge: 86400,
    });
    return corsMiddleware(c, next);
  });

  app.use('*', async (c, next) => {
    c.set('container', await getContainer(c.env));
    await next();
  });

  app.use('*', async (c, next) => {
    const url = new URL(c.req.url);
    if (isProtectedPath(url.pathname, c.req.method)) {
      const expected = c.env.INTERNAL_API_TOKEN;
      if (!expected) {
        return c.json(
          {
            statusCode: 503,
            error: 'Service Unavailable',
            message: 'INTERNAL_API_TOKEN is not configured; protected operations are disabled.',
          },
          503,
        );
      }
      const provided = c.req.header('x-internal-token') ?? '';
      if (provided !== expected) {
        return c.json({ statusCode: 401, error: 'Unauthorized', message: 'Invalid internal token.' }, 401);
      }
    }
    await next();
  });

  const requireSession = async (c: AppContext, next: () => Promise<void>) => {
    const user = await c.get('container').services.auth.resolve(getCookie(c, SESSION_COOKIE));
    if (!user) {
      return c.json({ statusCode: 401, error: 'Unauthorized', message: 'Sign in to continue.' }, 401);
    }
    c.set('user', user);
    await next();
  };
  app.use('/me', requireSession);
  app.use('/me/*', requireSession);

  app.get('/', (c) =>
    c.json({
      service: 'livebeyond-api',
      status: 'ok',
      docs: '/health',
      dashboard: '/admin/dashboard',
    }),
  );

  // ---------- Health / metrics / alerting ----------
  app.get('/health', (c) => {
    const container = c.get('container');
    return c.json({
      status: 'ok',
      ts: new Date().toISOString(),
      runtime: 'cloudflare-workers',
      persistence: c.env.PERSISTENCE ?? (c.env.HYPERDRIVE || c.env.DATABASE_URL ? 'pg' : 'memory'),
      capabilities: container.capabilities,
      queueDrainEndpoint: '/queue/drain',
    });
  });

  app.post('/metrics/events', async (c) => {
    const body = await readJson(c);
    try {
      const event = await c.get('container').services.metricsCollector.track({
        name: body.name as never,
        userId: String(body.userId ?? ''),
        eventId: body.eventId ? String(body.eventId) : undefined,
        attrs: (body.attrs as Record<string, string | number | boolean> | undefined) ?? undefined,
      });
      return c.json({ eventId: event.eventId }, 202);
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.get('/metrics/aggregate', async (c) => {
    return c.json(await c.get('container').services.metricsService.aggregate());
  });

  app.get('/alerts/evaluate', async (c) => {
    const list = await c.get('container').services.alertService.evaluate();
    return c.json({
      count: list.length,
      critical: list.filter((a) => a.severity === 'critical').length,
      alerts: list,
    });
  });

  // ---------- Passwordless user session ----------
  app.post('/auth/magic-link', async (c) => {
    const body = await readJson(c);
    try {
      const container = c.get('container');
      if (!container.capabilities.magicLinkEmail) {
        return c.json({ statusCode: 503, error: 'Service Unavailable', message: 'Transactional email is not configured.' }, 503);
      }
      const requestedLocale = String(body.locale ?? 'en-US');
      const locale = ['zh-CN', 'en-US', 'es-US'].includes(requestedLocale) ? requestedLocale as 'zh-CN' | 'en-US' | 'es-US' : 'en-US';
      const result = await container.services.auth.requestMagicLink({ email: String(body.email ?? ''), locale });
      const response: Record<string, unknown> = { accepted: true };
      if (c.env.NODE_ENV !== 'production' && c.env.PERSISTENCE !== 'pg') {
        response.developmentVerifyToken = result.verifyToken;
      }
      return c.json(response, 202);
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/auth/verify', async (c) => {
    const body = await readJson(c);
    try {
      const result = await c.get('container').services.auth.verifyMagicLink(String(body.token ?? ''));
      const maxAge = Math.max(1, Math.floor((new Date(result.expiresAt).getTime() - Date.now()) / 1000));
      setCookie(c, SESSION_COOKIE, result.sessionToken, {
        httpOnly: true,
        secure: c.env.NODE_ENV === 'production' || new URL(c.req.url).protocol === 'https:',
        sameSite: 'Lax',
        path: '/',
        maxAge,
      });
      return c.json({ user: result.user, expiresAt: result.expiresAt });
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/auth/logout', async (c) => {
    await c.get('container').services.auth.logout(getCookie(c, SESSION_COOKIE));
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.json({ signedOut: true });
  });

  app.get('/me', (c) => c.json({ user: c.get('user') }));
  app.get('/me/dashboard', async (c) => {
    try {
      return c.json(await c.get('container').services.userLoop.dashboard(c.get('user')!.userId));
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.put('/me/character', async (c) => {
    const body = await readJson(c);
    try {
      const selection = await c.get('container').services.userLoop.selectCharacter(
        c.get('user')!.userId,
        String(body.characterId ?? ''),
      );
      return c.json({ selection });
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/me/portrait-consents', async (c) => {
    const body = await readJson(c);
    try {
      const user = c.get('user')!;
      const container = c.get('container');
      if (!container.capabilities.portraitAuthorization) {
        return c.json({
          statusCode: 503,
          error: 'Service Unavailable',
          message: 'Portrait authorization is unavailable until the real provider is configured.',
        }, 503);
      }
      const characterId = String(body.characterId ?? '');
      const characters = container.services.userLoop.characters();
      if (!characters.some((character) => character.characterId === characterId)) {
        throw new UserLoopError('Choose a valid The Gilded Age character.');
      }
      const webUrl = (c.env.PUBLIC_WEB_URL ?? 'http://localhost:3000').replace(/\/$/, '');
      const result = await c.get('container').services.consent.startConsent({
        userId: user.userId,
        characterId,
        jurisdiction: 'US',
        scopes: ['preview', 'compose'],
        redirectUrl: `${webUrl}/dashboard/?portrait=callback`,
      });
      return c.json(result, 201);
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/me/portrait-consents/:consentId/complete', async (c) => {
    const body = await readJson(c);
    try {
      const user = c.get('user')!;
      await c.get('container').services.userLoop.requireConsent(user.userId, c.req.param('consentId'));
      const consent = await c.get('container').services.consent.completeConsent(c.req.param('consentId'), body);
      return c.json({ consentId: consent.consentId, characterId: consent.characterId, status: consent.status, expiresAt: consent.expiresAt });
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/me/portrait-consents/:consentId/revoke', async (c) => {
    try {
      const user = c.get('user')!;
      const services = c.get('container').services;
      const owned = await services.userLoop.requireConsent(user.userId, c.req.param('consentId'));
      const consent = await services.consent.revoke(owned.consentId);
      const jobs = await services.userLoop.dashboard(user.userId);
      const affected = jobs.episodes.filter((episode) => episode.characterId === owned.characterId && episode.playbackReady);
      for (const episode of affected) await services.delivery.revokeForJob(episode.jobId);
      return c.json({ consentId: consent.consentId, status: consent.status, revokedDeliveries: affected.length });
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/me/episodes', async (c) => {
    const body = await readJson(c);
    try {
      const idempotencyKey = c.req.header('idempotency-key') ?? String(body.idempotencyKey ?? '');
      const job = await c.get('container').services.userLoop.startEpisode(c.get('user')!.userId, idempotencyKey);
      return c.json({ jobId: job.jobId, status: job.status, characterId: job.characterId }, 201);
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.get('/me/episodes/:jobId/playback', async (c) => {
    try {
      const user = c.get('user')!;
      const container = c.get('container');
      if (c.env.NODE_ENV === 'production' && !container.capabilities.cloudflare) {
        return c.json({
          statusCode: 503,
          error: 'Service Unavailable',
          message: 'Cloudflare Stream playback is not configured.',
        }, 503);
      }
      const services = container.services;
      const delivery = await services.userLoop.requireDelivery(user.userId, c.req.param('jobId'));
      const playback = await services.delivery.signPlayback(delivery.jobId, 900);
      return c.json({
        signedUrl: playback.signedUrl,
        expiresAt: playback.expiresAt,
        viewExpiresAt: delivery.viewExpiresAt,
        provider: 'cloudflare-stream',
      });
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/me/billing/checkout', async (c) => {
    const body = await readJson(c);
    try {
      return c.json(await c.get('container').services.checkout.checkout(c.get('user')!, String(body.planCode ?? '')));
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/me/billing/portal', async (c) => {
    try {
      return c.json(await c.get('container').services.checkout.portal(c.get('user')!));
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/dev/activate-subscription', async (c) => {
    if (c.env.NODE_ENV === 'production' || c.env.PERSISTENCE === 'pg') {
      return c.json({ statusCode: 404, error: 'Not Found' }, 404);
    }
    const user = await c.get('container').services.auth.resolve(getCookie(c, SESSION_COOKIE));
    if (!user) return c.json({ statusCode: 401, error: 'Unauthorized' }, 401);
    const body = await readJson(c);
    const planCode = body.planCode === 'burst59.99' ? 'burst59.99' : 'renew19.99';
    return c.json(await c.get('container').services.userLoop.devActivateSubscription(user.userId, planCode));
  });

  // ---------- Legacy internal IAM (x-internal-token required) ----------
  app.post('/iam/register', async (c) => {
    const body = await readJson(c);
    try {
      const locale = body.locale ? String(body.locale) : 'en-US';
      const normalized = ['zh-CN', 'en-US', 'es-US'].includes(locale) ? locale : 'en-US';
      const { user } = await c.get('container').services.iam.register({
        email: String(body.email ?? ''),
        displayName: body.displayName ? String(body.displayName) : undefined,
        locale: normalized as never,
      });
      return c.json({ userId: user.userId, email: user.email, emailVerified: false, locale: normalized }, 201);
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/iam/verify-email/:token', async (c) => {
    try {
      const user = await c.get('container').services.iam.verifyEmail(c.req.param('token'));
      return c.json({ userId: user.userId, emailVerified: user.emailVerified });
    } catch (e) {
      return badRequest(c, e);
    }
  });

  // ---------- Story ----------
  app.post('/story/graphs', async (c) => {
    const body = await c.req.json<unknown>();
    try {
      const graph = (await c.get('container').services.storyEngine.publishGraph(body)) as {
        scriptId: string;
        version: string;
        locked: boolean;
        nodes: unknown[];
      };
      return c.json(
        { scriptId: graph.scriptId, version: graph.version, locked: graph.locked, nodes: graph.nodes.length },
        201,
      );
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/story/instances', async (c) => {
    const body = await readJson(c);
    try {
      const inst = await c.get('container').services.storyEngine.startInstance({
        userId: String(body.userId ?? ''),
        scriptId: String(body.scriptId ?? ''),
        version: String(body.version ?? ''),
        entryNodeId: body.entryNodeId ? String(body.entryNodeId) : '',
        characterIds: Array.isArray(body.characterIds) ? (body.characterIds as string[]) : [],
      });
      return c.json({ instanceId: inst.instanceId, currentNode: inst.currentNode }, 201);
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/story/instances/:id/choose', async (c) => {
    const body = await readJson(c);
    try {
      const snap = await c
        .get('container')
        .services.storyEngine.choose(c.req.param('id'), String(body.choiceId ?? ''));
      return c.json({ nodeId: snap.nodeId, facts: snap.facts, snapshotId: snap.snapshotId });
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/story/instances/:id/history', async (c) => {
    return c.json(await c.get('container').services.storyEngine.history(c.req.param('id')));
  });

  // ---------- Consent ----------
  app.post('/consent', async (c) => {
    const body = await readJson(c);
    try {
      const result = await c.get('container').services.consent.startConsent({
        userId: String(body.userId ?? ''),
        characterId: String(body.characterId ?? ''),
        jurisdiction: (body.jurisdiction as 'US' | 'CN' | 'EU') ?? 'US',
        scopes: Array.isArray(body.scopes) ? (body.scopes as string[]) : ['compose'],
        redirectUrl: body.redirectUrl ? String(body.redirectUrl) : '',
      });
      return c.json(result, 201);
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/consent/:consentId/complete', async (c) => {
    const payload = await c.req.json<unknown>().catch(() => ({}));
    try {
      return c.json(await c.get('container').services.consent.completeConsent(c.req.param('consentId'), payload));
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/consent/:consentId/revoke', async (c) => {
    try {
      return c.json(await c.get('container').services.consent.revoke(c.req.param('consentId')));
    } catch (e) {
      return badRequest(c, e);
    }
  });

  // ---------- Billing / quota / Stripe ----------
  app.post('/billing/entitlements/grant', async (c) => {
    const body = await readJson(c);
    try {
      const quota = c.get('container').services.quota;
      const ent = await quota.grant({
        userId: String(body.userId ?? ''),
        cycle: String(body.cycle ?? ''),
        episodes: Number(body.episodes ?? 0),
        expiresAt: String(body.expiresAt ?? ''),
        grantKey: String(body.grantKey ?? ''),
      });
      return c.json(
        {
          entId: ent.entId,
          cycle: ent.cycle,
          totalEpisodes: ent.totalEpisodes,
          held: ent.held,
          debited: ent.debited,
          available: quota.available(ent),
        },
        201,
      );
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/billing/stripe/webhook', async (c) => {
    if (c.env.NODE_ENV === 'production' && !c.get('container').capabilities.stripeWebhook) {
      return c.json({
        statusCode: 503,
        error: 'Service Unavailable',
        message: 'Stripe webhook is not configured; no event was accepted.',
      }, 503);
    }
    const raw = await c.req.text();
    try {
      const result = await c
        .get('container')
        .services.billing.handleWebhook(raw, c.req.header('stripe-signature') ?? '');
      return c.json(result);
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/billing/reconcile', async (c) => {
    const body = await readJson(c);
    try {
      return c.json(
        await c
          .get('container')
          .services.reconciliation.reconcile(String(body.cycle ?? ''), Array.isArray(body.userIds) ? (body.userIds as string[]) : []),
      );
    } catch (e) {
      return badRequest(c, e);
    }
  });

  // ---------- Production ----------
  app.post('/production/jobs', async (c) => {
    const body = await readJson(c);
    try {
      const job = await c.get('container').services.orchestrator.createJob({
        userId: String(body.userId ?? ''),
        instanceId: String(body.instanceId ?? ''),
        nodeId: String(body.nodeId ?? ''),
        sceneGoal: String(body.sceneGoal ?? ''),
        availableCharacters: Array.isArray(body.availableCharacters) ? (body.availableCharacters as string[]) : [],
        idempotencyKey: String(body.idempotencyKey ?? ''),
        cycle: String(body.cycle ?? ''),
        resolution: body.resolution as 'r720p' | 'r1080p' | undefined,
        shotBudgetSec: body.shotBudgetSec === undefined ? undefined : Number(body.shotBudgetSec),
        costCap: body.costCap === undefined ? undefined : Number(body.costCap),
        isFreeTrial: Boolean(body.isFreeTrial),
      });
      return c.json({ jobId: job.jobId, status: job.status, idempotencyKey: job.idempotencyKey }, 201);
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/production/jobs/:id/run', async (c) => {
    try {
      return c.json(await c.get('container').services.orchestrator.run(c.req.param('id')));
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/production/jobs/:id/cancel', async (c) => {
    try {
      const job = await c.get('container').services.orchestrator.cancel(c.req.param('id'));
      return c.json({ jobId: job.jobId, status: job.status });
    } catch (e) {
      return badRequest(c, e);
    }
  });

  // ---------- Delivery ----------
  app.post('/delivery/jobs/:jobId', async (c) => {
    const body = await readJson(c);
    try {
      const record = await c.get('container').services.delivery.deliver({
        jobId: c.req.param('jobId'),
        userId: String(body.userId ?? ''),
        sourceUrl: String(body.sourceUrl ?? ''),
        defaultLocale: (body.locale as 'zh-CN' | 'en-US' | 'es-US') ?? 'en-US',
      });
      return c.json(
        {
          deliveryId: record.deliveryId,
          jobId: record.jobId,
          playbackId: record.playbackId,
          storageUri: record.storageUri,
          viewExpiresAt: record.viewExpiresAt,
        },
        201,
      );
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/delivery/jobs/:jobId/sign', async (c) => {
    const body = await readJson(c);
    try {
      return c.json(
        await c.get('container').services.delivery.signPlayback(c.req.param('jobId'), Number(body.ttlSec ?? 3600)),
      );
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/delivery/jobs/:jobId/revoke', async (c) => {
    try {
      const r = await c.get('container').services.delivery.revokeForJob(c.req.param('jobId'));
      return c.json({ jobId: r.jobId, revoked: r.revoked, deletedAt: r.deletedAt });
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/delivery/sweep-expired', async (c) => {
    const cleaned = await c.get('container').services.delivery.sweepExpired();
    return c.json({ cleanedJobs: cleaned });
  });

  // ---------- Notifications ----------
  app.post('/notifications/expiry-reminders', async (c) => {
    const body = await readJson(c);
    try {
      const msg = await c.get('container').services.notification.scheduleExpiryReminders({
        userId: String(body.userId ?? ''),
        jobId: String(body.jobId ?? ''),
        locale: (body.locale as 'zh-CN' | 'en-US' | 'es-US') ?? 'en-US',
        playEntryUrl: String(body.playEntryUrl ?? ''),
        daysLeft: Number(body.daysLeft ?? 0),
      });
      return c.json(msg ? { messageId: msg.messageId, purpose: msg.purpose } : { created: false, reason: '非提醒日或已存在' }, 201);
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/notifications/drain', async (c) => {
    return c.json(await c.get('container').services.notification.drainRetriable());
  });

  // ---------- Queue / cron ----------
  app.post('/queue/drain', async (c) => {
    const body = await readJson(c);
    try {
      const queue = c.get('container').services.queue;
      const allowedNames = ['production', 'delivery', 'email', 'sweep-expiry', 'expiry-reminder', 'reconcile'];
      const name = body.name && allowedNames.includes(String(body.name)) ? String(body.name) : undefined;
      await queue.drain(name);
      const [jobs, deadLetters] = await Promise.all([queue.getJobs(name), queue.getDeadLetters()]);
      return c.json({
        jobs: jobs.map((j) => ({ id: j.id, name: j.name, status: j.status, attempts: j.attemptsMade })),
        deadLetters: deadLetters.length,
      });
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.post('/cron/tick', async (c) => {
    const result = await runMaintenanceTick(c.get('container'));
    return c.json({ ok: true, ...result });
  });

  // ---------- Governance ----------
  app.post('/governance/rate-limit/check', async (c) => {
    const body = await readJson(c);
    const subject = String(body.subject ?? c.req.header('x-subject') ?? 'anonymous');
    try {
      return c.json(await c.get('container').services.rateLimiter.tryAcquire(subject));
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.get('/governance/budget', async (c) => {
    const budget = c.get('container').services.budgetGuard;
    const spent = await budget.spentToday();
    return c.json({ spentTodayUsd: spent, ...(await budget.check(0)) });
  });

  app.post('/governance/budget/check', async (c) => {
    const body = await readJson(c);
    try {
      return c.json(await c.get('container').services.budgetGuard.check(Number(body.proposedCostUsd ?? 0)));
    } catch (e) {
      return badRequest(c, e);
    }
  });

  // ---------- Admin ----------
  app.get('/admin/dashboard', (c) => c.html(DASHBOARD_HTML));

  app.get('/admin/failure-board', async (c) => {
    return c.json({ jobs: await c.get('container').services.adminService.failureBoard() });
  });

  app.post('/admin/jobs/:jobId/review', async (c) => {
    const body = await readJson(c);
    try {
      const result = await c.get('container').services.adminService.review({
        jobId: c.req.param('jobId'),
        reviewerId: String(body.reviewerId ?? 'system'),
        decision: (body.decision as 'RESUME' | 'FAIL' | 'CANCEL') ?? 'RESUME',
        note: String(body.note ?? ''),
      });
      return c.json(result);
    } catch (e) {
      return badRequest(c, e);
    }
  });

  app.get('/admin/jobs/:jobId/review-history', async (c) => {
    return c.json({ reviews: await c.get('container').services.adminService.reviewHistory(c.req.param('jobId')) });
  });

  app.get('/admin/rights', async (c) => {
    return c.json({ registrations: await c.get('container').services.adminService.rightsRegistry() });
  });

  app.get('/admin/scripts', async (c) => {
    return c.json({ scripts: await c.get('container').services.adminService.publishedScripts() });
  });

  app.notFound((c) => c.json({ statusCode: 404, error: 'Not Found', path: new URL(c.req.url).pathname }, 404));
  app.onError((e, c) => {
    console.error('[livebeyond-api] unhandled error', e instanceof Error ? e.message : String(e));
    return c.json({ statusCode: 500, error: 'Internal Server Error' }, 500);
  });

  return app;
}

export { runMaintenanceTick } from './maintenance';
