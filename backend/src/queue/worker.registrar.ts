import { MessageQueue } from './message-queue.interface';
import { QUEUE } from './queue.names';
import { ProductionOrchestrator } from '../modules/production/production.orchestrator';
import { DeliveryService } from '../modules/delivery/delivery.service';
import { NotificationService } from '../modules/notification/notification.service';
import { ReconciliationService } from '../modules/billing/reconciliation.service';
import { AiDisclosureService } from '../modules/compliance/ai-disclosure.service';

export interface ProductionJobData {
  jobId: string;
  playEntryUrl?: string;
}
export interface DeliveryJobData {
  jobId: string;
  userId: string;
  sourceUrl: string;
  locale: import('../domain/enums').Locale;
  playEntryUrl: string;
}
export interface EmailJobData {
  messageId: string;
}
export interface ReconcileJobData {
  cycle: string;
  userIds: string[];
}

/**
 * Worker 注册器：把队列名绑定到处理器。
 * 内存队列由 drain() 驱动；BullMQ 下这些 handler 原样作为 Worker 回调，
 * 重试/退避/死信由队列层负责，业务服务无感知。
 */
export class WorkerRegistrar {
  constructor(
    private readonly queue: MessageQueue,
    private readonly deps: {
      orchestrator: ProductionOrchestrator;
      delivery: DeliveryService;
      notification: NotificationService;
      reconciliation: ReconciliationService;
      /** 可选：AI 显式标识门禁；注入后交付强制校验。 */
      disclosure?: AiDisclosureService;
    },
  ) {}

  register(): void {
    // 制作：跑端到端流水线（M2 编排器；生产可进一步拆为每阶段子队列）
    this.queue.process<ProductionJobData>(QUEUE.PRODUCTION, async (job) => {
      const result = await this.deps.orchestrator.run(job.data.jobId);
      if (result.status === 'READY' && result.masterUri) {
        const production = await this.deps.orchestrator.getJob(job.data.jobId);
        await this.deps.orchestrator.markNotifying(job.data.jobId);
        await this.queue.add(QUEUE.DELIVERY, {
          jobId: production.jobId,
          userId: production.userId,
          sourceUrl: result.masterUri,
          locale: 'en-US',
          playEntryUrl: job.data.playEntryUrl ?? '',
        } satisfies DeliveryJobData, { dedupeKey: `delivery:${production.jobId}` });
      }
    });

    // 交付：READY 后先过 AI 标识门禁，再入片 Cloudflare，最后入队成片邮件
    this.queue.process<DeliveryJobData>(QUEUE.DELIVERY, async (job) => {
      if (this.deps.disclosure) {
        await this.deps.disclosure.attach({ jobId: job.data.jobId }); // 幂等建立
        await this.deps.disclosure.assertDisclosed(job.data.jobId); // 强制校验，缺失即失败重试
      }
      const record = await this.deps.delivery.deliver({
        jobId: job.data.jobId,
        userId: job.data.userId,
        sourceUrl: job.data.sourceUrl,
        defaultLocale: job.data.locale,
      });
      await this.deps.orchestrator.markDelivered(job.data.jobId);
      await this.deps.notification.enqueue({
        userId: job.data.userId,
        purpose: 'ready',
        locale: job.data.locale,
        playEntryUrl: job.data.playEntryUrl,
      });
      void record;
    });

    // 邮件：独立重试（失败不影响交付状态）
    this.queue.process<EmailJobData>(QUEUE.EMAIL, async (job) => {
      await this.deps.notification.processOne(job.data.messageId);
    });

    // 到期清理
    this.queue.process(QUEUE.SWEEP_EXPIRY, async () => {
      await this.deps.delivery.sweepExpired();
    });

    // 日对账
    this.queue.process<ReconcileJobData>(QUEUE.RECONCILE, async (job) => {
      const report = await this.deps.reconciliation.reconcile(job.data.cycle, job.data.userIds);
      if (!report.balanced) {
        // 死信/告警通道：生产接告警面板；这里抛错让队列重试并最终进死信
        throw new Error(`对账不平: ${report.issues.filter((i) => i.severity === 'error').map((i) => i.code).join(',')}`);
      }
    });
  }
}
