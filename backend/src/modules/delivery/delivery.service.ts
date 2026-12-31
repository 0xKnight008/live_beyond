import { randomUUID } from 'node:crypto';
import { US_PRICING } from '../../domain/enums';
import { VideoDeliveryAdapter } from '../../media/delivery-adapter.interface';
import { Locale } from '../../domain/enums';

export interface DeliveryRecord {
  deliveryId: string;
  jobId: string;
  userId: string;
  playbackId: string;
  storageUri: string;
  defaultLocale: Locale;
  deliveredAt: string;
  viewExpiresAt: string; // 交付起 90 天
  revoked: boolean;
  revokedAt?: string;
  deletedAt?: string;
}

export interface DeliveryRepository {
  save(d: DeliveryRecord): Promise<void>;
  findByJob(jobId: string): Promise<DeliveryRecord | null>;
  findActiveByUser(userId: string): Promise<DeliveryRecord[]>;
  listAllActive(): Promise<DeliveryRecord[]>;
}

export class InMemoryDeliveryRepository implements DeliveryRepository {
  private store = new Map<string, DeliveryRecord>();
  async save(d: DeliveryRecord) {
    this.store.set(d.deliveryId, d);
  }
  async findByJob(jobId: string) {
    return [...this.store.values()].find((d) => d.jobId === jobId) ?? null;
  }
  async findActiveByUser(userId: string) {
    return [...this.store.values()].filter((d) => d.userId === userId && !d.revoked);
  }
  async listAllActive() {
    return [...this.store.values()].filter((d) => !d.revoked);
  }
}

/** 权益校验端口：签名前确认订阅/权益仍有效（M3 由 Billing/Quota 提供判定）。 */
export interface AccessPolicy {
  canPlay(userId: string, at?: Date, jobId?: string): Promise<boolean>;
}

export class DeliveryError extends Error {}

/**
 * 视频交付生命周期：
 *  - 大视频不落 OCI：只保存 Cloudflare playbackId / cfstream:// 引用；
 *  - 90 天观看窗口：交付即计算 viewExpiresAt，到期由 sweepExpired 删除并停发；
 *  - 签名三重前置：权益有效 + 在观看窗口内 + 未撤回/未删除；
 *  - 授权撤回联动：revokeForJob 立即吊销签名并删除上游视频。
 */
export class DeliveryService {
  constructor(
    private readonly repo: DeliveryRepository,
    private readonly adapter: VideoDeliveryAdapter,
    private readonly access: AccessPolicy,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /** 作业 READY 后入片 Cloudflare 并建立 90 天交付记录。 */
  async deliver(input: {
    jobId: string;
    userId: string;
    sourceUrl: string;
    defaultLocale: Locale;
  }): Promise<DeliveryRecord> {
    const existing = await this.repo.findByJob(input.jobId);
    if (existing) return existing; // 幂等：同作业不重复入片

    const now = this.clock();
    const viewExpiresAt = new Date(
      now.getTime() + US_PRICING.VIEW_WINDOW_DAYS * 86400e3,
    ).toISOString();

    const ingested = await this.adapter.ingest({
      jobId: input.jobId,
      sourceUrl: input.sourceUrl,
      scheduledDeletionAt: new Date(viewExpiresAt),
      defaultLocale: input.defaultLocale,
      aiGenerated: true,
    });

    const record: DeliveryRecord = {
      deliveryId: randomUUID(),
      jobId: input.jobId,
      userId: input.userId,
      playbackId: ingested.playbackId,
      storageUri: ingested.storageUri,
      defaultLocale: input.defaultLocale,
      deliveredAt: now.toISOString(),
      viewExpiresAt,
      revoked: false,
    };
    await this.repo.save(record);
    return record;
  }

  /** 签发短时播放地址：权益 + 90 天窗口 + 撤回状态三重校验。 */
  async signPlayback(jobId: string, ttlSec = 3600): Promise<{ signedUrl: string; expiresAt: Date }> {
    const record = await this.requireRecord(jobId);
    const now = this.clock();

    if (record.revoked || record.deletedAt) throw new DeliveryError('交付已撤回或删除，拒绝播放');
    if (new Date(record.viewExpiresAt).getTime() <= now.getTime()) {
      throw new DeliveryError('观看窗口已过期（90 天）');
    }
    if (!(await this.access.canPlay(record.userId, now, jobId))) {
      throw new DeliveryError('权益校验失败：订阅/额度无效，拒绝播放');
    }
    return this.adapter.signPlayback(record.playbackId, ttlSec);
  }

  /** 授权撤回联动：立即停发签名并删除上游视频。幂等。 */
  async revokeForJob(jobId: string): Promise<DeliveryRecord> {
    const record = await this.requireRecord(jobId);
    if (record.revoked) return record;
    const { deletedAt } = await this.adapter.delete(record.playbackId);
    const updated: DeliveryRecord = {
      ...record,
      revoked: true,
      revokedAt: this.clock().toISOString(),
      deletedAt: deletedAt.toISOString(),
    };
    await this.repo.save(updated);
    return updated;
  }

  /** 到期清理：扫描超过 90 天窗口的交付，删除上游并标记。返回被清理的 jobId。 */
  async sweepExpired(): Promise<string[]> {
    const now = this.clock().getTime();
    const all = await this.repo.listAllActive();
    const expired = all.filter(
      (d) => !d.revoked && new Date(d.viewExpiresAt).getTime() <= now,
    );
    const cleaned: string[] = [];
    for (const d of expired) {
      const { deletedAt } = await this.adapter.delete(d.playbackId);
      await this.repo.save({ ...d, revoked: true, revokedAt: new Date(now).toISOString(), deletedAt: deletedAt.toISOString() });
      cleaned.push(d.jobId);
    }
    return cleaned;
  }

  private async requireRecord(jobId: string): Promise<DeliveryRecord> {
    const r = await this.repo.findByJob(jobId);
    if (!r) throw new DeliveryError(`作业 ${jobId} 无交付记录`);
    return r;
  }
}
