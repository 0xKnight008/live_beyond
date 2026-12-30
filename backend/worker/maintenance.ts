/**
 * Worker/Cron 维护任务编排（P3）。
 *
 * 设计要点：
 *  - 高频 tick 只调用持久队列 drain，让制作/交付/邮件按既有 handler 推进；
 *  - 日级任务（到期清理、对账、T-14/T-7/T-1 提醒扫描）用 name+dedupe_key 幂等入队；
 *  - PG 下唯一索引 uq_queue_dedupe 跨 isolate/跨 cron 重复触发保护；
 *  - memory profile 下由 InMemoryQueue 的 dedupeIndex 提供同实例保护，足够本地验收。
 */
import type { AppContainer } from '../src/infra/composition';
import { QUEUE } from '../src/queue/queue.names';

const DAY_MS = 86_400_000;

function utcDay(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}

function utcCycle(d = new Date()): string {
  return d.toISOString().slice(0, 7);
}

/** 为 Worker 运行时补上到期提醒扫描处理器；container 缓存保证每个 isolate 只注册一次。 */
export function registerWorkerMaintenanceHandlers(container: AppContainer): void {
  const { queue, notification } = container.services;
  const { deliveryRepo } = container;

  queue.process(QUEUE.EXPIRY_REMINDER, async () => {
    const now = Date.now();
    const deliveries = await deliveryRepo.listAllActive();
    let created = 0;

    for (const d of deliveries) {
      if (d.revoked || d.deletedAt) continue;
      const expiresAt = new Date(d.viewExpiresAt).getTime();
      if (!Number.isFinite(expiresAt) || expiresAt <= now) continue;

      // 向上取整：剩余 13.x 天按 14 天提醒窗口处理，1.x 天按 1 天处理。
      const daysLeft = Math.ceil((expiresAt - now) / DAY_MS);
      if (![14, 7, 1].includes(daysLeft)) continue;

      const msg = await notification.scheduleExpiryReminders({
        userId: d.userId,
        jobId: d.jobId,
        locale: d.defaultLocale,
        playEntryUrl: '',
        daysLeft,
      });
      if (msg) created += 1;
    }

    // MessageQueue handler 约定返回 void；计数仅用于本地/日志观察。
    void created;
  });
}

/**
 * 一轮 Cron/HTTP 维护。
 * @param enqueueDaily 是否入队日级任务；测试高频 drain 时可关闭。
 */
export async function runMaintenanceTick(
  container: AppContainer,
  options: { enqueueDaily?: boolean; now?: Date } = {},
): Promise<{
  drained: true;
  day: string;
  enqueuedDaily: boolean;
  emails: { sent: number; exhausted: number; stillRetriable: number };
}> {
  registerWorkerMaintenanceHandlers(container);

  const now = options.now ?? new Date();
  const day = utcDay(now);
  const enqueueDaily = options.enqueueDaily ?? true;

  if (enqueueDaily) {
    const queue = container.services.queue;
    await Promise.all([
      queue.add(QUEUE.SWEEP_EXPIRY, { day }, { dedupeKey: `sweep-expired:${day}`, maxAttempts: 1 }),
      queue.add(
        QUEUE.RECONCILE,
        { cycle: utcCycle(now), userIds: [] },
        { dedupeKey: `reconcile:${day}`, maxAttempts: 1 },
      ),
      queue.add(QUEUE.EXPIRY_REMINDER, { day }, { dedupeKey: `expiry-reminder-scan:${day}`, maxAttempts: 1 }),
    ]);
  }

  await container.services.queue.drain();
  // 邮件仓储中的可重试消息不由 QUEUE.EMAIL 自动入队，因此 Cron 每轮显式驱动一次。
  const emails = await container.services.notification.drainRetriable();
  return { drained: true, day, enqueuedDaily: enqueueDaily, emails };
}
