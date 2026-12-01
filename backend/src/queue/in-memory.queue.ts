import { randomUUID } from 'node:crypto';
import { JobHandler, MessageQueue, QueueAddOptions, QueueJob } from './message-queue.interface';

/**
 * 内存队列（M3 测试/单机模式）。
 * 支持：命名队列、处理器注册、最大尝试次数、失败转死信、dedupeKey 幂等入队。
 * 生产替换为 BullMQ（Redis 持久化 + 指数退避 + 可观测性），接口一致。
 */
export class InMemoryQueue implements MessageQueue {
  private jobs = new Map<string, QueueJob>();
  private handlers = new Map<string, JobHandler>();
  private dedupeIndex = new Map<string, string>(); // dedupeKey -> jobId

  async add<T>(name: string, data: T, opts: QueueAddOptions = {}): Promise<QueueJob<T>> {
    if (opts.dedupeKey) {
      const existingId = this.dedupeIndex.get(`${name}:${opts.dedupeKey}`);
      if (existingId) {
        return this.jobs.get(existingId) as QueueJob<T>; // 幂等：不重复入队
      }
    }
    const now = new Date().toISOString();
    const job: QueueJob<T> = {
      id: randomUUID(),
      name,
      data,
      attemptsMade: 0,
      maxAttempts: opts.maxAttempts ?? 3,
      status: 'waiting',
      createdAt: now,
      updatedAt: now,
    };
    this.jobs.set(job.id, job);
    if (opts.dedupeKey) this.dedupeIndex.set(`${name}:${opts.dedupeKey}`, job.id);
    return job;
  }

  process<T>(name: string, handler: JobHandler<T>): void {
    this.handlers.set(name, handler as JobHandler);
  }

  async drain(name?: string): Promise<void> {
    const pending = [...this.jobs.values()].filter(
      (j) => (name ? j.name === name : true) && (j.status === 'waiting' || j.status === 'failed'),
    );
    for (const job of pending) {
      const handler = this.handlers.get(job.name);
      if (!handler) continue;
      job.status = 'active';
      job.attemptsMade += 1;
      try {
        await handler(job);
        job.status = 'completed';
        job.lastError = undefined;
      } catch (e) {
        job.lastError = (e as Error).message;
        if (job.attemptsMade >= job.maxAttempts) {
          job.status = 'dead'; // 死信：转人工/告警
        } else {
          job.status = 'failed'; // 等待下次 drain/退避重试
        }
      }
      job.updatedAt = new Date().toISOString();
    }
  }

  async getJobs(name?: string): Promise<QueueJob[]> {
    return [...this.jobs.values()].filter((j) => (name ? j.name === name : true));
  }

  async getDeadLetters(): Promise<QueueJob[]> {
    return [...this.jobs.values()].filter((j) => j.status === 'dead');
  }
}
