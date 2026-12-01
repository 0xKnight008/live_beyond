/**
 * 告警评估（M4）：积压 / 失败率 / 账单差异 / 退信。
 * 纯规则评估 + 只读信号源，可注入时钟与阈值，确定性可测。生产由定时任务周期触发并推送告警通道。
 */
import { JobStatus } from '../../domain/enums';
import { JobRepository } from '../production/production.repositories';
import { EmailMessageRepository } from '../notification/notification.service';
import { MessageQueue } from '../../queue/message-queue.interface';

export const AlertSeverity = {
  CRITICAL: 'critical',
  WARNING: 'warning',
  INFO: 'info',
} as const;
export type AlertSeverity = (typeof AlertSeverity)[keyof typeof AlertSeverity];

export interface Alert {
  code:
    | 'BACKLOG_HIGH'
    | 'MANUAL_REVIEW_PENDING'
    | 'DEAD_LETTER'
    | 'FAILURE_RATE_HIGH'
    | 'BILLING_DISCREPANCY'
    | 'EMAIL_BOUNCE';
  severity: AlertSeverity;
  message: string;
  value: number;
  threshold: number;
  at: string;
}

export interface AlertThresholds {
  backlogJobs: number; // 非终态作业数告警线
  failureRateWarn: number; // 0..1
  failureRateCritical: number;
  bounceRateWarn: number;
}

export const DEFAULT_ALERT_THRESHOLDS: AlertThresholds = {
  backlogJobs: 20, // 30 人内测：在制超过 20 即提醒
  failureRateWarn: 0.1,
  failureRateCritical: 0.25,
  bounceRateWarn: 0.1,
};

export interface ReconcileSignal {
  issues: { severity: 'error' | 'warning'; code: string }[];
}

const TERMINAL: ReadonlySet<string> = new Set([
  JobStatus.DELIVERED,
  JobStatus.FAILED,
  JobStatus.CANCELLED,
]);
const ATTENTION: ReadonlySet<string> = new Set([JobStatus.MANUAL_REVIEW, JobStatus.CONSENT_EXPIRED]);

export class AlertService {
  constructor(
    private readonly jobs: JobRepository,
    private readonly emails: EmailMessageRepository,
    private readonly queue: MessageQueue,
    private readonly thresholds: AlertThresholds = DEFAULT_ALERT_THRESHOLDS,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  private now(): string {
    return this.clock().toISOString();
  }

  private make(a: Omit<Alert, 'at'>): Alert {
    return { ...a, at: this.now() };
  }

  async evaluate(reconcile?: ReconcileSignal): Promise<Alert[]> {
    const alerts: Alert[] = [];
    const all = await this.jobs.listAll();

    // 1) 积压：非终态作业
    const active = all.filter((j) => !TERMINAL.has(j.status));
    if (active.length > this.thresholds.backlogJobs) {
      alerts.push(
        this.make({
          code: 'BACKLOG_HIGH',
          severity: AlertSeverity.WARNING,
          message: `在制作业积压 ${active.length} 超过阈值 ${this.thresholds.backlogJobs}`,
          value: active.length,
          threshold: this.thresholds.backlogJobs,
        }),
      );
    }

    // 2) 待人工处理（人工复核台 / 授权失效）
    const needReview = all.filter((j) => ATTENTION.has(j.status));
    if (needReview.length > 0) {
      alerts.push(
        this.make({
          code: 'MANUAL_REVIEW_PENDING',
          severity: AlertSeverity.WARNING,
          message: `${needReview.length} 个作业待人工处理（MANUAL_REVIEW/CONSENT_EXPIRED）`,
          value: needReview.length,
          threshold: 0,
        }),
      );
    }

    // 3) 死信队列
    const dead = (await this.queue.getDeadLetters()).length;
    if (dead > 0) {
      alerts.push(
        this.make({
          code: 'DEAD_LETTER',
          severity: AlertSeverity.CRITICAL,
          message: `队列死信 ${dead} 条，需人工介入`,
          value: dead,
          threshold: 0,
        }),
      );
    }

    // 4) 失败率
    const finished = all.filter((j) => TERMINAL.has(j.status));
    const failed = all.filter((j) => j.status === JobStatus.FAILED);
    if (finished.length > 0) {
      const rate = failed.length / finished.length;
      if (rate >= this.thresholds.failureRateCritical) {
        alerts.push(
          this.make({
            code: 'FAILURE_RATE_HIGH',
            severity: AlertSeverity.CRITICAL,
            message: `作业失败率 ${(rate * 100).toFixed(1)}% 达到严重线`,
            value: round4(rate),
            threshold: this.thresholds.failureRateCritical,
          }),
        );
      } else if (rate >= this.thresholds.failureRateWarn) {
        alerts.push(
          this.make({
            code: 'FAILURE_RATE_HIGH',
            severity: AlertSeverity.WARNING,
            message: `作业失败率 ${(rate * 100).toFixed(1)}% 超过预警线`,
            value: round4(rate),
            threshold: this.thresholds.failureRateWarn,
          }),
        );
      }
    }

    // 5) 账单差异（对账报告中的 error 即严重告警）
    const billingErrors = reconcile?.issues.filter((i) => i.severity === 'error') ?? [];
    if (billingErrors.length > 0) {
      alerts.push(
        this.make({
          code: 'BILLING_DISCREPANCY',
          severity: AlertSeverity.CRITICAL,
          message: `对账发现 ${billingErrors.length} 项错误差异：${billingErrors
            .map((i) => i.code)
            .join(',')}`,
          value: billingErrors.length,
          threshold: 0,
        }),
      );
    }

    // 6) 邮件退信/耗尽
    const allMail = await this.emails.listAll();
    if (allMail.length > 0) {
      const bounced = allMail.filter((m) => m.status === 'BOUNCED' || m.status === 'EXHAUSTED');
      const bounceRate = bounced.length / allMail.length;
      if (bounced.length > 0 && bounceRate >= this.thresholds.bounceRateWarn) {
        alerts.push(
          this.make({
            code: 'EMAIL_BOUNCE',
            severity: AlertSeverity.WARNING,
            message: `事务邮件退信/耗尽 ${bounced.length} 封，退信率 ${(bounceRate * 100).toFixed(1)}%`,
            value: bounced.length,
            threshold: this.thresholds.bounceRateWarn,
          }),
        );
      }
    }

    return alerts;
  }
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
