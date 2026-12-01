/**
 * 消息队列抽象 —— 与 BullMQ 概念同构（Job / attempts / backoff / dead-letter）。
 * M3 提供 InMemoryQueue（无 Redis 可测）；生产环境替换为 BullMqQueue（基于 Redis），
 * Worker 处理器与业务服务零改动。
 */

export type QueueJobStatus = 'waiting' | 'active' | 'completed' | 'failed' | 'dead';

export interface QueueJob<T = unknown> {
  id: string;
  name: string;
  data: T;
  attemptsMade: number;
  maxAttempts: number;
  status: QueueJobStatus;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface QueueAddOptions {
  maxAttempts?: number;
  /** 幂等键：同 key 的作业不重复入队（BullMQ 用 jobId 实现）。 */
  dedupeKey?: string;
}

export type JobHandler<T = unknown> = (job: QueueJob<T>) => Promise<void>;

export interface MessageQueue {
  add<T>(name: string, data: T, opts?: QueueAddOptions): Promise<QueueJob<T>>;
  process<T>(name: string, handler: JobHandler<T>): void;
  /** 触发队列处理（内存实现用于测试/同步驱动；BullMQ/PG 实现由 Worker/调度自动消费）。 */
  drain(name?: string): Promise<void>;
  getJobs(name?: string): Promise<QueueJob[]>;
  getDeadLetters(): Promise<QueueJob[]>;
}
