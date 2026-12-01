import { DynamicModule, Module, OnModuleDestroy } from '@nestjs/common';
import { HealthController } from './modules/health/health.controller';
import { I18nService } from './modules/i18n/i18n.service';
import { IamController } from './modules/iam/iam.controller';
import { StoryController } from './modules/story/story.controller';
import { ConsentController } from './modules/consent/consent.controller';
import { QuotaController } from './modules/billing/quota.controller';
import { ProductionController } from './modules/production/production.controller';
import { BillingController } from './modules/billing/billing.controller';
import { DeliveryController } from './modules/delivery/delivery.controller';
import { NotificationController } from './modules/notification/notification.controller';
import { QueueController } from './queue/queue.controller';
import { GovernanceController } from './modules/governance/governance.controller';
import { MetricsController } from './modules/metrics/metrics.controller';
import { AlertController } from './modules/alerting/alerting.controller';
import { AdminController } from './modules/admin/admin.controller';
import { DashboardController } from './modules/admin/dashboard.controller';
import { loadConfig } from './config/app-config';
import { buildContainer } from './infra/composition';
import { PgDatabase } from './infra/postgres/pg.database';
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

/** PG 连接池生命周期：Nest 关停钩子触发时优雅关闭，且只执行一次。 */
class PgLifecycle implements OnModuleDestroy {
  constructor(private readonly pg?: PgDatabase) {}
  async onModuleDestroy(): Promise<void> {
    if (this.pg && !this.pg.isClosed) {
      await this.pg.close();
    }
  }
}

/**
 * 组合根：M5 起按 PERSISTENCE profile 装配（memory | pg）。
 * 领域服务与控制器完全复用，仅仓储/队列/适配器在 composition 工厂内切换。
 */
@Module({})
export class AppModule {
  static async register(): Promise<DynamicModule> {
    const config = loadConfig();
    const i18n = await I18nService.create();
    const c = await buildContainer(config, i18n);
    const s = c.services;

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
        { provide: PgLifecycle, useValue: new PgLifecycle(c.pg) },
        { provide: I18N_SERVICE, useValue: i18n },
        { provide: IAM_SERVICE, useValue: s.iam },
        { provide: STORY_ENGINE, useValue: s.storyEngine },
        { provide: CONSENT_SERVICE, useValue: s.consent },
        { provide: QUOTA_SERVICE, useValue: s.quota },
        { provide: PRODUCTION_ORCHESTRATOR, useValue: s.orchestrator },
        { provide: BILLING_SERVICE, useValue: s.billing },
        { provide: RECONCILIATION_SERVICE, useValue: s.reconciliation },
        { provide: DELIVERY_SERVICE, useValue: s.delivery },
        { provide: NOTIFICATION_SERVICE, useValue: s.notification },
        { provide: MESSAGE_QUEUE, useValue: s.queue },
        { provide: RATE_LIMITER, useValue: s.rateLimiter },
        { provide: BUDGET_GUARD, useValue: s.budgetGuard },
        { provide: METRICS_COLLECTOR, useValue: s.metricsCollector },
        { provide: METRICS_SERVICE, useValue: s.metricsService },
        { provide: ALERT_SERVICE, useValue: s.alertService },
        { provide: ADMIN_SERVICE, useValue: s.adminService },
        { provide: AI_DISCLOSURE_SERVICE, useValue: s.aiDisclosure },
        { provide: APP_CAPABILITIES, useValue: c.capabilities },
      ],
    };
  }
}
