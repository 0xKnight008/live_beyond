import { DynamicModule, Module } from '@nestjs/common';
import { HealthController } from './modules/health/health.controller';
import { I18nService } from './modules/i18n/i18n.service';
import { IamController } from './modules/iam/iam.controller';
import {
  IamService,
  InMemoryUserRepository,
  InMemoryEmailTokenRepository,
} from './modules/iam/iam.service';
import { StoryController } from './modules/story/story.controller';
import { StoryEngine } from './modules/story/story.engine';
import {
  InMemoryScriptRepository,
  InMemorySnapshotRepository,
  InMemoryStoryInstanceRepository,
} from './modules/story/story.repositories';
import { ConsentController } from './modules/consent/consent.controller';
import { ConsentService, InMemoryConsentRepository } from './modules/consent/consent.service';
import { QuotaController } from './modules/billing/quota.controller';
import {
  QuotaService,
  InMemoryEntitlementRepository,
  InMemoryLedgerRepository,
} from './modules/billing/quota.service';
import { ProductionController } from './modules/production/production.controller';
import { ProductionOrchestrator } from './modules/production/production.orchestrator';
import {
  InMemoryJobRepository,
  InMemoryShotRepository,
} from './modules/production/production.repositories';
import {
  FakeStoryboardPlanner,
  FakeVideoComposer,
} from './modules/production/storyboard.planner';
import { EngineRouter } from './media/engine-router';
import { buildDefaultAdapters } from './media/fake-video.adapter';
import { FakePortraitAssetAdapter } from './media/fake-portrait.adapter';
import { FakeStripeVerifier } from './modules/billing/fake-stripe.verifier';
import {
  InMemorySubscriptionRepository,
  InMemoryProcessedEventRepository,
} from './modules/billing/stripe.types';
import { BillingService } from './modules/billing/billing.service';
import { BillingController } from './modules/billing/billing.controller';
import { ReconciliationService } from './modules/billing/reconciliation.service';
import { DeliveryController } from './modules/delivery/delivery.controller';
import { DeliveryService, InMemoryDeliveryRepository } from './modules/delivery/delivery.service';
import { FakeCloudflareStreamAdapter } from './media/fake-cloudflare.adapter';
import { SubscriptionAccessPolicy } from './modules/delivery/access.policy';
import { NotificationController } from './modules/notification/notification.controller';
import {
  NotificationService,
  InMemoryEmailMessageRepository,
  FakeTransactionalEmailer,
} from './modules/notification/notification.service';
import { QueueController } from './queue/queue.controller';
import { InMemoryQueue } from './queue/in-memory.queue';
import { WorkerRegistrar } from './queue/worker.registrar';
import { loadConfig } from './config/app-config';
import {
  SlidingWindowRateLimiter,
  DailyBudgetGuard,
  InMemoryCostLedger,
} from './modules/governance/governance.service';
import {
  MetricsCollector,
  MetricsService,
  InMemoryMetricsEventStore,
} from './modules/metrics/metrics.service';
import { MetricsController } from './modules/metrics/metrics.controller';
import { AlertService } from './modules/alerting/alerting.service';
import { AlertController } from './modules/alerting/alerting.controller';
import { AdminService, InMemoryReviewRepository } from './modules/admin/admin.service';
import { AdminController } from './modules/admin/admin.controller';
import { DashboardController } from './modules/admin/dashboard.controller';
import { GovernanceController } from './modules/governance/governance.controller';
import {
  AiDisclosureService,
  InMemoryDisclosureRepository,
} from './modules/compliance/ai-disclosure.service';
import { SUPPORTED_LOCALES } from './domain/enums';
import {
  APP_CAPABILITIES,
  I18N_SERVICE,
  IAM_SERVICE,
  STORY_ENGINE,
  CONSENT_SERVICE,
  QUOTA_SERVICE,
  PRODUCTION_ORCHESTRATOR,
  BILLING_SERVICE,
  RECONCILIATION_SERVICE,
  DELIVERY_SERVICE,
  NOTIFICATION_SERVICE,
  MESSAGE_QUEUE,
  RATE_LIMITER,
  BUDGET_GUARD,
  METRICS_SERVICE,
  METRICS_COLLECTOR,
  ALERT_SERVICE,
  ADMIN_SERVICE,
  AI_DISCLOSURE_SERVICE,
} from './app.tokens';

const STRIPE_SIGNING_SECRET = 'whsec_test'; // 生产从 config.secrets.stripeWebhookSecret 注入

/** M4 内测保守治理阈值（可配置化）。 */
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 10; // 账户 10 请求/分
const DAILY_BUDGET_USD = 500; // 全局日成本上限

/**
 * 组合根：M1–M4 内存仓储 + Fake 适配器（无外部依赖即可测），通过 token 注入。
 * 仓储实例在服务间共享（如 JobRepository 同时供编排、告警、后台读取）。
 * 生产替换点（接口不变）：仓储→PostgreSQL；Fake→真实供应商 HTTP；
 * InMemoryQueue→BullMQ(Redis)；限流器→Redis 滑动窗口；指标→事件表/数仓。
 */
@Module({})
export class AppModule {
  static async register(): Promise<DynamicModule> {
    const config = loadConfig();
    const i18n = await I18nService.create();

    // IAM
    const iam = new IamService(
      new InMemoryUserRepository(),
      new InMemoryEmailTokenRepository(),
      async () => {
        /* 事务邮件在生产接入 */
      },
    );

    // Story（脚本仓储共享给后台只读视图）
    const scriptRepo = new InMemoryScriptRepository();
    const storyEngine = new StoryEngine(
      scriptRepo,
      new InMemoryStoryInstanceRepository(),
      new InMemorySnapshotRepository(),
    );

    // M2: Consent / Quota / Production（仓储提为共享实例）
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

    // M3: Billing / Reconciliation
    const subscriptions = new InMemorySubscriptionRepository();
    const processedEvents = new InMemoryProcessedEventRepository();
    const billing = new BillingService(
      new FakeStripeVerifier(STRIPE_SIGNING_SECRET),
      config.secrets.stripeWebhookSecret ?? STRIPE_SIGNING_SECRET,
      subscriptions,
      processedEvents,
      quota,
      ledger,
    );
    const reconciliation = new ReconciliationService(subscriptions, entitlements, ledger);

    // M3: Delivery
    const delivery = new DeliveryService(
      new InMemoryDeliveryRepository(),
      new FakeCloudflareStreamAdapter(),
      new SubscriptionAccessPolicy(subscriptions),
    );

    // M3: Notification（邮件仓储共享给告警退信统计）
    const emailRepo = new InMemoryEmailMessageRepository();
    const notification = new NotificationService(emailRepo, new FakeTransactionalEmailer(), i18n);

    // M3: Queue + Workers（AI 披露门禁在下方先建，交付 Worker 强制校验）
    const queue = new InMemoryQueue();
    const aiDisclosure = new AiDisclosureService(
      new InMemoryDisclosureRepository(),
      [...SUPPORTED_LOCALES],
    );
    new WorkerRegistrar(queue, {
      orchestrator,
      delivery,
      notification,
      reconciliation,
      disclosure: aiDisclosure,
    }).register();

    // M4: Governance / Metrics / Alerting / Admin / Compliance
    const rateLimiter = new SlidingWindowRateLimiter({
      windowMs: RATE_LIMIT_WINDOW_MS,
      maxRequests: RATE_LIMIT_MAX,
    });
    const budgetGuard = new DailyBudgetGuard(new InMemoryCostLedger(), DAILY_BUDGET_USD);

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

    const capabilities = {
      magi2: Boolean(config.secrets.higgsfieldApiKey),
      libtv: Boolean(config.secrets.libtvAccessKey),
      seedance: Boolean(config.secrets.arkApiKey),
      cloudflare: Boolean(config.secrets.cloudflareStreamToken),
      stripe: Boolean(config.secrets.stripeSecretKey),
    };

    return {
      module: AppModule,
      controllers: [
        HealthController,
        IamController,
        StoryController,
        ConsentController,
        QuotaController,
        ProductionController,
        BillingController,
        DeliveryController,
        NotificationController,
        QueueController,
        GovernanceController,
        MetricsController,
        AlertController,
        AdminController,
        DashboardController,
      ],
      providers: [
        { provide: I18N_SERVICE, useValue: i18n },
        { provide: IAM_SERVICE, useValue: iam },
        { provide: STORY_ENGINE, useValue: storyEngine },
        { provide: CONSENT_SERVICE, useValue: consent },
        { provide: QUOTA_SERVICE, useValue: quota },
        { provide: PRODUCTION_ORCHESTRATOR, useValue: orchestrator },
        { provide: BILLING_SERVICE, useValue: billing },
        { provide: RECONCILIATION_SERVICE, useValue: reconciliation },
        { provide: DELIVERY_SERVICE, useValue: delivery },
        { provide: NOTIFICATION_SERVICE, useValue: notification },
        { provide: MESSAGE_QUEUE, useValue: queue },
        { provide: RATE_LIMITER, useValue: rateLimiter },
        { provide: BUDGET_GUARD, useValue: budgetGuard },
        { provide: METRICS_COLLECTOR, useValue: metricsCollector },
        { provide: METRICS_SERVICE, useValue: metricsService },
        { provide: ALERT_SERVICE, useValue: alertService },
        { provide: ADMIN_SERVICE, useValue: adminService },
        { provide: AI_DISCLOSURE_SERVICE, useValue: aiDisclosure },
        { provide: APP_CAPABILITIES, useValue: capabilities },
      ],
    };
  }
}
