import { randomUUID } from 'node:crypto';
import { Locale } from '../../domain/enums';

export type EmailPurpose =
  | 'verify'
  | 'ready'
  | 'expiry_t14'
  | 'expiry_t7'
  | 'expiry_t1'
  | 'marketing';

export type EmailStatus = 'QUEUED' | 'SENT' | 'BOUNCED' | 'EXHAUSTED';

export interface EmailMessage {
  messageId: string;
  userId: string;
  purpose: EmailPurpose;
  locale: Locale;
  subject: string;
  playEntryUrl?: string; // 只发入口，绝不发视频字节
  dedupeKey?: string; // 去重键，如 jobId:expiry_t7，保证同一提醒只生成一次
  status: EmailStatus;
  attempts: number;
  maxAttempts: number;
  createdAt: string;
  sentAt?: string;
  lastError?: string;
}

export interface EmailMessageRepository {
  save(m: EmailMessage): Promise<void>;
  findById(messageId: string): Promise<EmailMessage | null>;
  listRetriable(): Promise<EmailMessage[]>;
  listByUser(userId: string): Promise<EmailMessage[]>;
  listAll(): Promise<EmailMessage[]>;
}

export class InMemoryEmailMessageRepository implements EmailMessageRepository {
  private store = new Map<string, EmailMessage>();
  async save(m: EmailMessage) {
    this.store.set(m.messageId, m);
  }
  async findById(id: string) {
    return this.store.get(id) ?? null;
  }
  async listRetriable() {
    return [...this.store.values()].filter((m) => m.status === 'QUEUED' || m.status === 'BOUNCED');
  }
  async listByUser(userId: string) {
    return [...this.store.values()].filter((m) => m.userId === userId);
  }
  /** 后台/告警只读：全部邮件。 */
  async listAll(): Promise<EmailMessage[]> {
    return [...this.store.values()];
  }
}

/** 事务邮件发送端口（生产：SES/Postmark/SendGrid 事务 API）。 */
export interface TransactionalEmailer {
  send(input: { toUserId: string; subject: string; body: string }): Promise<void>;
}

/** 可控 Fake：可注入失败次数，验证独立重试与退信。 */
export class FakeTransactionalEmailer implements TransactionalEmailer {
  sent: { toUserId: string; subject: string }[] = [];
  failNext = 0;
  async send(input: { toUserId: string; subject: string }): Promise<void> {
    if (this.failNext > 0) {
      this.failNext -= 1;
      throw new Error('SMTP transient failure');
    }
    this.sent.push({ toUserId: input.toUserId, subject: input.subject });
  }
}

const SUBJECT_KEY: Record<EmailPurpose, string> = {
  verify: 'email.verify.subject',
  ready: 'email.ready.subject',
  expiry_t14: 'email.expiry.t14.subject',
  expiry_t7: 'email.expiry.t7.subject',
  expiry_t1: 'email.expiry.t1.subject',
  marketing: 'email.marketing.subject',
};

export class NotificationError extends Error {}

/**
 * Notification：
 *  - 邮件独立重试，与制作作业状态解耦（邮件失败不回退 READY）；
 *  - 指数退避，超过 maxAttempts 置 EXHAUSTED 待人工，不无限重试；
 *  - 只发播放入口 URL，绝不发送视频；
 *  - 到期提醒按 T-14/T-7/T-1 三个时间点生成，每个 (user,job,purpose) 去重。
 */
export class NotificationService {
  constructor(
    private readonly repo: EmailMessageRepository,
    private readonly emailer: TransactionalEmailer,
    private readonly i18n: { t(locale: Locale, key: string, vars?: Record<string, string | number>): string },
    private readonly maxAttempts = 4,
    private readonly resolveRecipient?: (userId: string) => Promise<string>,
  ) {}

  async enqueue(input: {
    userId: string;
    purpose: EmailPurpose;
    locale: Locale;
    playEntryUrl?: string;
  }): Promise<EmailMessage> {
    const msg: EmailMessage = {
      messageId: randomUUID(),
      userId: input.userId,
      purpose: input.purpose,
      locale: input.locale,
      subject: this.i18n.t(input.locale, SUBJECT_KEY[input.purpose]),
      playEntryUrl: input.playEntryUrl,
      status: 'QUEUED',
      attempts: 0,
      maxAttempts: this.maxAttempts,
      createdAt: new Date().toISOString(),
    };
    await this.repo.save(msg);
    return msg;
  }

  /** 处理单条：独立重试，返回最终状态。 */
  async processOne(messageId: string): Promise<EmailMessage> {
    const msg = await this.repo.findById(messageId);
    if (!msg) throw new NotificationError('邮件不存在');
    if (msg.status === 'SENT' || msg.status === 'EXHAUSTED') return msg;

    msg.attempts += 1;
    try {
      const toUserId = this.resolveRecipient ? await this.resolveRecipient(msg.userId) : msg.userId;
      await this.emailer.send({
        toUserId,
        subject: msg.subject,
        body: msg.playEntryUrl ? `Play entry: ${msg.playEntryUrl}` : msg.subject,
      });
      msg.status = 'SENT';
      msg.sentAt = new Date().toISOString();
      msg.lastError = undefined;
    } catch (e) {
      msg.lastError = (e as Error).message;
      msg.status = msg.attempts >= msg.maxAttempts ? 'EXHAUSTED' : 'BOUNCED';
    }
    await this.repo.save(msg);
    return msg;
  }

  /** 队列排空：重试所有可发送邮件（生产由 BullMQ 定时/退避任务驱动）。 */
  async drainRetriable(): Promise<{ sent: number; exhausted: number; stillRetriable: number }> {
    const list = await this.repo.listRetriable();
    let sent = 0;
    let exhausted = 0;
    for (const m of list) {
      const r = await this.processOne(m.messageId);
      if (r.status === 'SENT') sent += 1;
      else if (r.status === 'EXHAUSTED') exhausted += 1;
    }
    const stillRetriable = (await this.repo.listRetriable()).length;
    return { sent, exhausted, stillRetriable };
  }

  /**
   * 到期提醒调度：根据距到期天数生成对应提醒（去重）。
   * daysLeft 由调用方按当前时间与 viewExpiresAt 计算后传入，便于测试与定时任务复用。
   */
  async scheduleExpiryReminders(input: {
    userId: string;
    jobId: string;
    locale: Locale;
    playEntryUrl: string;
    daysLeft: number;
  }): Promise<EmailMessage | null> {
    const purpose = this.purposeForDays(input.daysLeft);
    if (!purpose) return null;
    const dedupeKey = `${input.jobId}:${purpose}`;

    // 去重：同 user+job+purpose 已存在则不重复生成
    const existing = await this.repo.listByUser(input.userId);
    if (existing.some((m) => m.dedupeKey === dedupeKey)) {
      return null;
    }
    const msg = await this.enqueue({
      userId: input.userId,
      purpose,
      locale: input.locale,
      playEntryUrl: input.playEntryUrl,
    });
    msg.dedupeKey = dedupeKey;
    await this.repo.save(msg);
    return msg;
  }

  private purposeForDays(daysLeft: number): EmailPurpose | null {
    if (daysLeft === 14) return 'expiry_t14';
    if (daysLeft === 7) return 'expiry_t7';
    if (daysLeft === 1) return 'expiry_t1';
    return null;
  }
}
