/**
 * M5 组合工厂：按 persistence profile 装配同一套领域服务。
 *
 * - memory（默认）：内存仓储 + Fake 适配器 + InMemoryQueue，零外部依赖，全量 node:test 跑这一套；
 * - pg：PostgreSQL 仓储 + PgQueue（SKIP LOCKED 原子领取/租约）+ 凭证就绪时的真实适配器。
 *
 * 所有领域服务（Quota/Orchestrator/Billing/Delivery/Notification/Governance/...）与控制器
 * 完全复用，不感知底层实现；切换 profile 只改本文件与环境变量，业务零改动。
 */
import { AppConfig } from '../config/app-config';
import { I18nService } from '../modules/i18n/i18n.service';
import {
  IamService,
  InMemoryUserRepository,
  InMemoryEmailTokenRepository,
} from '../modules/iam/iam.service';
import { StoryEngine } from '../modules/story/story.engine';
import {
  InMemoryScriptRepository,
  InMemorySnapshotRepository,
  InMemoryStoryInstanceRepository,
  type ScriptRepository,
} from '../modules/story/story.repositories';
import {
  ConsentService,
  InMemoryConsentRepository,
} from '../modules/consent/consent.service';
import {
  QuotaService,
  InMemoryEntitlementRepository,
  InMemoryLedgerRepository,
} from '../modules/billing/quota.service';
import {
  InMemoryJobRepository,
  InMemoryShotRepository,
} from '../modules/production/production.repositories';
import {
  FakeStoryboardPlanner,
  FakeVideoComposer,
} from '../modules/production/storyboard.planner';
import { EngineRouter } from '../media/engine-router';
import { buildDefaultAdapters } from '../media/fake-video.adapter';
import { FakePortraitAssetAdapter } from '../media/fake-portrait.adapter';
import { ProductionOrchestrator } from '../modules/production/production.orchestrator';
import { FakeStripeVerifier } from '../modules/billing/fake-stripe.verifier';
import {
  InMemorySubscriptionRepository,
  InMemoryProcessedEventRepository,
} from '../modules/billing/stripe.types';
import { BillingService } from '../modules/billing/billing.service';
import { ReconciliationService } from '../modules/billing/reconciliation.service';
import {
  DeliveryService,
  InMemoryDeliveryRepository,
  type DeliveryRepository,
} from '../modules/delivery/delivery.service';
import { FakeCloudflareStreamAdapter } from '../media/fake-cloudflare.adapter';
import { SubscriptionAccessPolicy } from '../modules/delivery/access.policy';
import {
  NotificationService,
  InMemoryEmailMessageRepository,
  FakeTransactionalEmailer,
  type TransactionalEmailer,
} from '../modules/notification/notification.service';
import { InMemoryQueue } from '../queue/in-memory.queue';
import { MessageQueue } from '../queue/message-queue.interface';
import { WorkerRegistrar } from '../queue/worker.registrar';
import {
  SlidingWindowRateLimiter,
  DailyBudgetGuard,
  InMemoryCostLedger,
} from '../modules/governance/governance.service';
import {
  MetricsCollector,
  MetricsService,
  InMemoryMetricsEventStore,
} from '../modules/metrics/metrics.service';
import { AlertService } from '../modules/alerting/alerting.service';
import { AdminService, InMemoryReviewRepository } from '../modules/admin/admin.service';
import {
  AiDisclosureService,
  InMemoryDisclosureRepository,
} from '../modules/compliance/ai-disclosure.service';
import { SUPPORTED_LOCALES } from '../domain/enums';
import { PgDatabase } from './postgres/pg.database';
import { PgJobRepository, PgShotRepository } from './postgres/pg.production.repo';
import {
  PgEntitlementRepository,
  PgLedgerRepository,
  PgProcessedEventRepository,
  PgSubscriptionRepository,
} from './postgres/pg.billing.repo';
import {
  PgConsentRepository,
  PgCostLedger,
  PgDeliveryRepository,
  PgDisclosureRepository,
  PgEmailMessageRepository,
  PgMetricsEventStore,
  PgReviewRepository,
} from './postgres/pg.platform.repo';
import { PgQueue } from './postgres/pg.queue';
import {
  PgEmailTokenRepository,
  PgScriptRepository,
  PgSnapshotRepository,
  PgStoryInstanceRepository,
  PgUserRepository,
} from './postgres/pg.iam-story.repo';
import { StripeWebhookVerifier } from './adapters/stripe-webhook.verifier';
import { CloudflareApiDeliveryAdapter } from './adapters/cloudflare-stream.adapter';
import { ResendTransactionalEmailer } from './adapters/resend-emailer.adapter';
import { SesTransactionalEmailer } from './adapters/ses-emailer.adapter';
import { AuthService, InMemorySessionRepository } from '../modules/iam/auth.service';
import { UserLoopService, InMemoryUserLoopRepository } from '../modules/user-loop/user-loop.service';
import { CheckoutService, StripeApiGateway } from '../modules/billing/checkout.service';
import { PgSessionRepository, PgUserLoopRepository } from './postgres/pg.user-loop.repo';
import gildedAgeGraph from '../../../contracts/story-graph.the-gilded-age.json';

const STRIPE_TEST_SECRET = 'whsec_test';

export interface AppContainer {
  services: {
    iam: IamService;
    storyEngine: StoryEngine;
    consent: ConsentService;
    quota: QuotaService;
    orchestrator: ProductionOrchestrator;
    billing: BillingService;
    reconciliation: ReconciliationService;
    delivery: DeliveryService;
    notification: NotificationService;
    queue: MessageQueue;
    rateLimiter: SlidingWindowRateLimiter;
    budgetGuard: DailyBudgetGuard;
    metricsCollector: MetricsCollector;
    metricsService: MetricsService;
    alertService: AlertService;
    adminService: AdminService;
    aiDisclosure: AiDisclosureService;
    auth: AuthService;
    userLoop: UserLoopService;
    checkout: CheckoutService;
  };
  scriptRepo: ScriptRepository;
  deliveryRepo: DeliveryRepository;
  capabilities: Record<string, boolean>;
  /** PG profile 下持有连接池，关停时 close()；memory profile 为 undefined。 */
  pg?: PgDatabase;
}

export async function buildContainer(config: AppConfig, i18n: I18nService): Promise<AppContainer> {
  if (config.persistence === 'pg') {
    return buildPg(config, i18n);
  }
  return buildMemory(config, i18n);
}

/** 默认内存装配（M1–M4 既有行为，测试与本地零依赖）。 */
async function buildMemory(config: AppConfig, i18n: I18nService): Promise<AppContainer> {
  const userRepo = new InMemoryUserRepository();
  const emailTokenRepo = new InMemoryEmailTokenRepository();
  const iam = new IamService(userRepo, emailTokenRepo, async () => undefined);
  const auth = new AuthService(
    userRepo,
    emailTokenRepo,
    new InMemorySessionRepository(),
    async () => undefined,
    `${config.publicWebUrl}/login/`,
  );
  const scriptRepo = new InMemoryScriptRepository();
  const storyEngine = new StoryEngine(
    scriptRepo,
    new InMemoryStoryInstanceRepository(),
    new InMemorySnapshotRepository(),
  );
  await storyEngine.publishGraph(gildedAgeGraph);

  const consentRepo = new InMemoryConsentRepository();
  const consent = new ConsentService(consentRepo, new FakePortraitAssetAdapter());
  const entitlements = new InMemoryEntitlementRepository();
  const ledger = new InMemoryLedgerRepository();
  const quota = new QuotaService(entitlements, ledger);
  const jobRepo = new InMemoryJobRepository();
  const shotRepo = new InMemoryShotRepository();
  const router = new EngineRouter({ adapters: buildDefaultAdapters() });
  const orchestrator = new ProductionOrchestrator(
    jobRepo,
    shotRepo,
    quota,
    consent,
    router,
    new FakeStoryboardPlanner(),
    new FakeVideoComposer(),
  );

  const subscriptions = new InMemorySubscriptionRepository();
  const processedEvents = new InMemoryProcessedEventRepository();
  const billing = new BillingService(
    new FakeStripeVerifier(STRIPE_TEST_SECRET),
    config.secrets.stripeWebhookSecret ?? STRIPE_TEST_SECRET,
    subscriptions,
    processedEvents,
    quota,
    ledger,
  );
  const reconciliation = new ReconciliationService(subscriptions, entitlements, ledger);

  const deliveryRepo = new InMemoryDeliveryRepository();
  const delivery = new DeliveryService(
    deliveryRepo,
    new FakeCloudflareStreamAdapter(),
    new SubscriptionAccessPolicy(subscriptions, jobRepo),
  );

  const emailRepo = new InMemoryEmailMessageRepository();
  const notification = new NotificationService(emailRepo, new FakeTransactionalEmailer(), i18n);

  const queue = new InMemoryQueue();
  const aiDisclosure = new AiDisclosureService(new InMemoryDisclosureRepository(), [
    ...SUPPORTED_LOCALES,
  ]);
  new WorkerRegistrar(queue, {
    orchestrator,
    delivery,
    notification,
    reconciliation,
    disclosure: aiDisclosure,
  }).register();

  const userLoopRepo = new InMemoryUserLoopRepository();
  const userLoop = new UserLoopService(
    userRepo, userLoopRepo, consentRepo, jobRepo, deliveryRepo, subscriptions,
    entitlements, storyEngine, orchestrator, queue, config.publicWebUrl,
    config.userProductionEnabled, true,
  );
  const checkout = new CheckoutService(userLoopRepo, {
    'renew19.99': config.secrets.stripeRenewPriceId ?? '',
    'burst59.99': config.secrets.stripeBurstPriceId ?? '',
  }, config.publicWebUrl, stripeGatewayFor(config));

  const rateLimiter = new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 10 });
  const budgetGuard = new DailyBudgetGuard(new InMemoryCostLedger(), 500);
  const metricsStore = new InMemoryMetricsEventStore();
  const metricsCollector = new MetricsCollector(metricsStore);
  const metricsService = new MetricsService(metricsStore);
  const alertService = new AlertService(jobRepo, emailRepo, queue);
  const adminService = new AdminService(
    jobRepo,
    consentRepo,
    scriptRepo,
    new InMemoryReviewRepository(),
    queue,
  );

  return {
    services: {
      iam,
      storyEngine,
      consent,
      quota,
      orchestrator,
      billing,
      reconciliation,
      delivery,
      notification,
      queue,
      rateLimiter,
      budgetGuard,
      metricsCollector,
      metricsService,
      alertService,
      adminService,
      aiDisclosure,
      auth,
      userLoop,
      checkout,
    },
    scriptRepo,
    deliveryRepo,
    capabilities: capabilityFlags(config),
  };
}

/** PG 装配：同一批服务，仓储/队列换成持久实现，适配器按凭证升级为真实实现。 */
async function buildPg(config: AppConfig, i18n: I18nService): Promise<AppContainer> {
  if (!config.databaseUrl) {
    throw new Error('PERSISTENCE=pg 必须提供 DATABASE_URL（fail-fast，拒绝裸连）');
  }
  const pg = new PgDatabase({
    connectionString: config.databaseUrl,
    max: config.databasePoolMax,
    connectionMode: config.databaseConnectionMode,
  });
  const db = pg; // 仓储接收 PgExecutor（Pool 满足）

  const userRepo = new PgUserRepository(db);
  const emailTokenRepo = new PgEmailTokenRepository(db);
  const iam = new IamService(userRepo, emailTokenRepo, async () => undefined);
  const scriptRepo = new PgScriptRepository(db);
  const storyEngine = new StoryEngine(
    scriptRepo,
    new PgStoryInstanceRepository(db),
    new PgSnapshotRepository(db),
  );
  await storyEngine.publishGraph(gildedAgeGraph);

  const consentRepo = new PgConsentRepository(db);
  const consent = new ConsentService(consentRepo, new FakePortraitAssetAdapter());
  const entitlements = new PgEntitlementRepository(db);
  const ledger = new PgLedgerRepository(db);
  const quota = new QuotaService(entitlements, ledger);
  const jobRepo = new PgJobRepository(db);
  const shotRepo = new PgShotRepository(db);
  const router = new EngineRouter({ adapters: buildDefaultAdapters() });
  const orchestrator = new ProductionOrchestrator(
    jobRepo,
    shotRepo,
    quota,
    consent,
    router,
    new FakeStoryboardPlanner(),
    new FakeVideoComposer(),
  );

  const subscriptions = new PgSubscriptionRepository(db);
  const processedEvents = new PgProcessedEventRepository(db);
  const stripeVerifier = config.secrets.stripeWebhookSecret
    ? new StripeWebhookVerifier()
    : new FakeStripeVerifier(STRIPE_TEST_SECRET);
  const billing = new BillingService(
    stripeVerifier,
    config.secrets.stripeWebhookSecret ?? STRIPE_TEST_SECRET,
    subscriptions,
    processedEvents,
    quota,
    ledger,
  );
  const reconciliation = new ReconciliationService(subscriptions, entitlements, ledger);

  const deliveryAdapter =
    config.secrets.cloudflareAccountId &&
    config.secrets.cloudflareStreamToken &&
    config.cloudflareSigning
      ? new CloudflareApiDeliveryAdapter({
          accountId: config.secrets.cloudflareAccountId,
          apiToken: config.secrets.cloudflareStreamToken,
          signingKey: config.cloudflareSigning.key,
          signingKeyId: config.cloudflareSigning.keyId,
        })
      : new FakeCloudflareStreamAdapter();
  const deliveryRepo = new PgDeliveryRepository(db);
  const delivery = new DeliveryService(
    deliveryRepo,
    deliveryAdapter,
    new SubscriptionAccessPolicy(subscriptions, jobRepo),
  );

  const emailRepo = new PgEmailMessageRepository(db);
  const emailer = transactionalEmailerFor(config);
  const notification = new NotificationService(emailRepo, emailer, i18n, 4, async (userId) => {
    const user = await userRepo.findById(userId);
    if (!user?.emailVerified) throw new Error('Verified recipient email is unavailable.');
    return user.email;
  });
  const auth = new AuthService(
    userRepo,
    emailTokenRepo,
    new PgSessionRepository(db),
    async ({ email, url, locale }) => {
      await emailer.send({
        toUserId: email,
        subject: locale === 'zh-CN' ? '你的 LIVE BEYOND 登录链接' : 'Your LIVE BEYOND sign-in link',
        body: `<p>Open this one-time link within 15 minutes:</p><p><a href="${url}">Sign in to LIVE BEYOND</a></p>`,
      });
    },
    `${config.publicWebUrl}/login/`,
  );

  const queue: MessageQueue = new PgQueue(pg, {
    batchSize: config.worker.batchSize,
    leaseMs: config.worker.leaseMs,
    backoffBaseMs: config.worker.backoffBaseMs,
  });
  const aiDisclosure = new AiDisclosureService(new PgDisclosureRepository(db), [
    ...SUPPORTED_LOCALES,
  ]);
  new WorkerRegistrar(queue, {
    orchestrator,
    delivery,
    notification,
    reconciliation,
    disclosure: aiDisclosure,
  }).register();

  const userLoopRepo = new PgUserLoopRepository(db);
  const userLoop = new UserLoopService(
    userRepo, userLoopRepo, consentRepo, jobRepo, deliveryRepo, subscriptions,
    entitlements, storyEngine, orchestrator, queue, config.publicWebUrl,
    config.userProductionEnabled,
  );
  const checkout = new CheckoutService(userLoopRepo, {
    'renew19.99': config.secrets.stripeRenewPriceId ?? '',
    'burst59.99': config.secrets.stripeBurstPriceId ?? '',
  }, config.publicWebUrl, stripeGatewayFor(config));

  const rateLimiter = new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 10 });
  const budgetGuard = new DailyBudgetGuard(new PgCostLedger(db), 500);
  const metricsStore = new PgMetricsEventStore(db);
  const metricsCollector = new MetricsCollector(metricsStore);
  const metricsService = new MetricsService(metricsStore);
  const alertService = new AlertService(jobRepo, emailRepo, queue);
  const adminService = new AdminService(
    jobRepo,
    consentRepo,
    scriptRepo,
    new PgReviewRepository(db),
    queue,
  );

  return {
    services: {
      iam,
      storyEngine,
      consent,
      quota,
      orchestrator,
      billing,
      reconciliation,
      delivery,
      notification,
      queue,
      rateLimiter,
      budgetGuard,
      metricsCollector,
      metricsService,
      alertService,
      adminService,
      aiDisclosure,
      auth,
      userLoop,
      checkout,
    },
    scriptRepo,
    deliveryRepo,
    capabilities: capabilityFlags(config),
    pg,
  };
}

/** Resend 为默认生产供应商；仅在未配置 Resend 时兼容旧 SES 部署。 */
export function transactionalEmailerFor(config: AppConfig): TransactionalEmailer {
  if (config.resend) {
    return new ResendTransactionalEmailer({
      apiKey: config.resend.apiKey,
      fromAddress: config.resend.fromAddress,
    });
  }
  if (config.ses) {
    return new SesTransactionalEmailer({
      region: config.ses.region,
      accessKeyId: config.ses.accessKeyId,
      secretAccessKey: config.ses.secretAccessKey,
      fromAddress: config.ses.fromAddress,
      configurationSet: config.ses.configurationSet,
    });
  }
  return new FakeTransactionalEmailer();
}

function stripeGatewayFor(config: AppConfig): StripeApiGateway | undefined {
  if (
    config.secrets.stripeSecretKey &&
    config.secrets.stripeRenewPriceId &&
    config.secrets.stripeBurstPriceId
  ) {
    return new StripeApiGateway(config.secrets.stripeSecretKey);
  }
  return undefined;
}

function capabilityFlags(config: AppConfig): Record<string, boolean> {
  return {
    magi2: Boolean(config.secrets.higgsfieldApiKey),
    libtv: Boolean(config.secrets.libtvAccessKey),
    seedance: Boolean(config.secrets.arkApiKey),
    cloudflare: Boolean(config.secrets.cloudflareAccountId && config.secrets.cloudflareStreamToken && config.cloudflareSigning),
    stripe: Boolean(stripeGatewayFor(config)),
    stripeWebhook: Boolean(config.secrets.stripeWebhookSecret),
    magicLinkEmail:
      (config.env !== 'production' && config.persistence === 'memory') ||
      Boolean(config.resend || config.ses),
    portraitAuthorization: config.env !== 'production' && config.persistence === 'memory',
    userProduction: config.userProductionEnabled,
  };
}
