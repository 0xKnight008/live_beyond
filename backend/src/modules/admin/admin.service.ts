/**
 * 管理后台领域服务（M4）：失败作业台、人工复核、权利登记只读视图、剧本只读视图。
 * 复核动作走既有状态机与队列，不绕过任何门禁；复核记录 append-only 留痕。
 */
import { randomUUID } from 'node:crypto';
import { JobStatus, assertTransition } from '../../domain/enums';
import { JobRepository, ProductionJob } from '../production/production.repositories';
import { ConsentRepository } from '../consent/consent.service';
import { ScriptRepository } from '../story/story.repositories';
import { MessageQueue } from '../../queue/message-queue.interface';
import { QUEUE } from '../../queue/queue.names';

export const ReviewDecision = {
  RESUME: 'RESUME', // 退回 GENERATING 补拍/重试
  FAIL: 'FAIL', // 人工判定不可交付
  CANCEL: 'CANCEL',
} as const;
export type ReviewDecision = (typeof ReviewDecision)[keyof typeof ReviewDecision];

export interface ReviewRecord {
  reviewId: string;
  jobId: string;
  reviewerId: string;
  decision: ReviewDecision;
  note: string;
  at: string;
}

export interface ReviewRepository {
  add(record: ReviewRecord): Promise<void>;
  listByJob(jobId: string): Promise<ReviewRecord[]>;
  listAll(): Promise<ReviewRecord[]>;
}

export class InMemoryReviewRepository implements ReviewRepository {
  private store: ReviewRecord[] = [];
  async add(r: ReviewRecord) {
    this.store.push(r);
  }
  async listByJob(jobId: string) {
    return this.store.filter((r) => r.jobId === jobId);
  }
  async listAll() {
    return [...this.store];
  }
}

export class AdminError extends Error {}

export class AdminService {
  constructor(
    private readonly jobs: JobRepository,
    private readonly consents: ConsentRepository,
    private readonly scripts: ScriptRepository,
    private readonly reviews: ReviewRepository,
    private readonly queue: MessageQueue,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  /** 失败作业台：FAILED / MANUAL_REVIEW / CONSENT_EXPIRED / QUERY_PENDING 类需关注作业。 */
  async failureBoard(): Promise<ProductionJob[]> {
    const all = await this.jobs.listAll();
    const attention = new Set<string>([
      JobStatus.FAILED,
      JobStatus.MANUAL_REVIEW,
      JobStatus.CONSENT_EXPIRED,
    ]);
    return all.filter((j) => attention.has(j.status)).sort(byUpdatedDesc);
  }

  /** 人工复核：记录决议并沿合法状态机推进，必要时重新入制作队列。 */
  async review(input: {
    jobId: string;
    reviewerId: string;
    decision: ReviewDecision;
    note: string;
  }): Promise<{ job: ProductionJob; requeued: boolean }> {
    const job = await this.jobs.findById(input.jobId);
    if (!job) throw new AdminError(`作业不存在: ${input.jobId}`);
    if (job.status !== JobStatus.MANUAL_REVIEW) {
      throw new AdminError(`仅 MANUAL_REVIEW 作业可人工复核，当前状态 ${job.status}`);
    }

    const target =
      input.decision === ReviewDecision.RESUME
        ? JobStatus.GENERATING
        : input.decision === ReviewDecision.FAIL
          ? JobStatus.FAILED
          : JobStatus.CANCELLED;

    assertTransition(job.status, target); // 不合法迁移直接拒绝
    job.status = target;
    job.updatedAt = this.clock().toISOString();
    await this.jobs.save(job);

    await this.reviews.add({
      reviewId: randomUUID(),
      jobId: input.jobId,
      reviewerId: input.reviewerId,
      decision: input.decision,
      note: input.note,
      at: this.clock().toISOString(),
    });

    let requeued = false;
    if (input.decision === ReviewDecision.RESUME) {
      await this.queue.add(
        QUEUE.PRODUCTION,
        { jobId: input.jobId },
        { dedupeKey: `prod:${input.jobId}:resume` },
      );
      requeued = true;
    }
    return { job, requeued };
  }

  /** 权利登记只读视图：当前系统内全部肖像授权及其状态。 */
  async rightsRegistry() {
    const list = await this.consents.listAll();
    return list.map((c) => ({
      consentId: c.consentId,
      userId: c.userId,
      characterId: c.characterId,
      assetRef: c.assetRef,
      status: c.status,
      jurisdiction: c.jurisdiction,
      scopes: c.scopes,
      expiresAt: c.expiresAt,
    }));
  }

  /** 剧本只读视图：已发布剧本图元信息。 */
  async publishedScripts() {
    const all = await this.scripts.listAll();
    return all.map((s) => ({
      scriptId: s.scriptId,
      version: s.version,
      nodeCount: s.nodes?.length ?? 0,
    }));
  }

  async reviewHistory(jobId: string): Promise<ReviewRecord[]> {
    return this.reviews.listByJob(jobId);
  }
}

function byUpdatedDesc(a: ProductionJob, b: ProductionJob): number {
  return b.updatedAt.localeCompare(a.updatedAt);
}
