/**
 * PostgreSQL 持久化队列（M5）—— 与 BullMQ 概念同构，实现同一个 MessageQueue 接口。
 *
 * 多节点并发安全（Egg 文档同款原则：调度器每机跑一次，全局锁靠数据库原子领取）：
 *  - 领取用单事务 SELECT ... FOR UPDATE SKIP LOCKED，同行不会被两个 worker 同时取到；
 *  - 领取即置 active + claimed_by + lease_expires_at；进程崩溃则租约到期后由其他节点回收；
 *  - 行锁只在领取短事务内持有，handler 在事务外执行，避免长事务；
 *  - 失败未超 max_attempts → failed + 指数退避 available_at；超限 → dead（死信/人工/告警）。
 *
 * 与 InMemoryQueue 行为对齐，WorkerRegistrar 的处理器零改动；
 * 生产若改用 Redis/BullMQ，整体替换本类即可，process() 注册的回调原样复用。
 */
import { randomUUID } from 'node:crypto';
import { PgDatabase } from './pg.database';
import {
  JobHandler,
  MessageQueue,
  QueueAddOptions,
  QueueJob,
  QueueJobStatus,
} from '../../queue/message-queue.interface';

interface QueueJobRow {
  id: string;
  name: string;
  data_json: unknown;
  status: QueueJobStatus;
  attempts_made: number;
  max_attempts: number;
  dedupe_key: string | null;
  last_error: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

export interface PgQueueOptions {
  workerId?: string;
  /** 每次 drain 领取上限，对应 WORKER_BATCH_SIZE。 */
  batchSize?: number;
  /** 租约时长毫秒；handler 超过该时长未心跳，作业可被其他节点回收。 */
  leaseMs?: number;
  /** 退避基数毫秒（测试可传 0 立即重试）。 */
  backoffBaseMs?: number;
}

export class PgQueue implements MessageQueue {
  private readonly workerId: string;
  private readonly batchSize: number;
  private readonly leaseMs: number;
  private readonly backoffBaseMs: number;
  private readonly handlers = new Map<string, JobHandler>();

  constructor(
    private readonly db: PgDatabase,
    opts: PgQueueOptions = {},
  ) {
    this.workerId = opts.workerId ?? randomUUID();
    this.batchSize = opts.batchSize ?? 10;
    this.leaseMs = opts.leaseMs ?? 5 * 60_000;
    this.backoffBaseMs = opts.backoffBaseMs ?? 1000;
  }

  private map(r: QueueJobRow): QueueJob {
    return {
      id: r.id,
      name: r.name,
      data: r.data_json,
      attemptsMade: Number(r.attempts_made),
      maxAttempts: Number(r.max_attempts),
      status: r.status,
      lastError: r.last_error ?? undefined,
      createdAt: new Date(r.created_at).toISOString(),
      updatedAt: new Date(r.updated_at).toISOString(),
    };
  }

  async add<T>(name: string, data: T, opts: QueueAddOptions = {}): Promise<QueueJob<T>> {
    const maxAttempts = opts.maxAttempts ?? 3;
    const inserted = await this.db.query<QueueJobRow>(
      `INSERT INTO queue_jobs (id, name, data_json, max_attempts, dedupe_key)
       VALUES (gen_random_uuid(), $1, $2, $3, $4)
       ON CONFLICT (name, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
       RETURNING *`,
      [name, JSON.stringify(data), maxAttempts, opts.dedupeKey ?? null],
    );
    if (inserted.rowCount) return this.map(inserted.rows[0]) as QueueJob<T>;

    // 幂等命中：返回同名同 dedupe_key 的既有作业
    const existing = await this.db.query<QueueJobRow>(
      'SELECT * FROM queue_jobs WHERE name = $1 AND dedupe_key = $2',
      [name, opts.dedupeKey ?? null],
    );
    if (existing.rowCount) return this.map(existing.rows[0]) as QueueJob<T>;
    // dedupeKey 为空却未插入的极端情况：兜底重插
    const retry = await this.db.query<QueueJobRow>(
      `INSERT INTO queue_jobs (id, name, data_json, max_attempts)
       VALUES (gen_random_uuid(), $1, $2, $3) RETURNING *`,
      [name, JSON.stringify(data), maxAttempts],
    );
    return this.map(retry.rows[0]) as QueueJob<T>;
  }

  process<T>(name: string, handler: JobHandler<T>): void {
    this.handlers.set(name, handler as JobHandler);
  }

  /**
   * 驱动一轮消费（测试/调度器调用；BullMQ 下由 Worker 自动轮询，本方法为空操作等价物）。
   * 步骤：短事务原子领取（含租约回收）→ 事务外执行 → 按结果回写状态。
   */
  async drain(name?: string): Promise<void> {
    const claimed = await this.db.withTx<QueueJobRow[]>(async (tx) => {
      const r = await tx.query<QueueJobRow>(
        `WITH picked AS (
           SELECT id FROM queue_jobs
           WHERE ($1::text IS NULL OR name = $1)
             AND (
               (status IN ('waiting','failed') AND available_at <= now())
               OR (status = 'active' AND lease_expires_at < now())
             )
           ORDER BY created_at
           LIMIT $2
           FOR UPDATE SKIP LOCKED
         )
         UPDATE queue_jobs j SET
           status = 'active',
           attempts_made = j.attempts_made + 1,
           claimed_by = $3,
           lease_expires_at = now() + make_interval(secs => ($4::numeric / 1000.0)),
           updated_at = now()
         FROM picked WHERE j.id = picked.id
         RETURNING j.*`,
        [name ?? null, this.batchSize, this.workerId, this.leaseMs],
      );
      return r.rows;
    });

    for (const row of claimed) {
      const job = this.map(row);
      const handler = this.handlers.get(job.name);
      if (!handler) continue; // 无处理器：保留 active，等租约回收或后续注册
      try {
        await handler(job);
        await this.markCompleted(job.id);
      } catch (e) {
        await this.markFailure(job, e as Error);
      }
    }
  }

  private async markCompleted(id: string): Promise<void> {
    await this.db.query(
      `UPDATE queue_jobs SET status='completed', last_error=NULL,
         claimed_by=NULL, lease_expires_at=NULL, updated_at=now() WHERE id=$1`,
      [id],
    );
  }

  private async markFailure(job: QueueJob, err: Error): Promise<void> {
    const attempts = job.attemptsMade; // 领取时已原子递增，与 InMemoryQueue 语义一致
    const dead = attempts >= job.maxAttempts;
    const backoffMs = dead ? 0 : this.backoffBaseMs * 2 ** (attempts - 1);
    await this.db.query(
      `UPDATE queue_jobs SET
         attempts_made=$2,
         status=$3,
         last_error=$4,
         available_at = now() + make_interval(secs => ($5::numeric / 1000.0)),
         claimed_by=NULL, lease_expires_at=NULL, updated_at=now()
       WHERE id=$1`,
      [job.id, attempts, dead ? 'dead' : 'failed', err.message, backoffMs],
    );
  }

  async getJobs(name?: string): Promise<QueueJob[]> {
    const r = name
      ? await this.db.query<QueueJobRow>('SELECT * FROM queue_jobs WHERE name=$1 ORDER BY created_at', [name])
      : await this.db.query<QueueJobRow>('SELECT * FROM queue_jobs ORDER BY created_at');
    return r.rows.map((x) => this.map(x));
  }

  async getDeadLetters(): Promise<QueueJob[]> {
    const r = await this.db.query<QueueJobRow>(
      "SELECT * FROM queue_jobs WHERE status='dead' ORDER BY updated_at",
    );
    return r.rows.map((x) => this.map(x));
  }
}
