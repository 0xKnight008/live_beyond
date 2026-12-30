import { createApp, getContainer, runMaintenanceTick, type WorkerEnv } from './app';

const app = createApp();

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    return app.fetch(request, env, ctx);
  },

  /**
   * Cron Trigger 入口。wrangler.jsonc 中配置每分钟 tick；
   * 实际队列空转成本由 P3 的频率/门控策略控制。
   */
  async scheduled(event: ScheduledEvent, env: WorkerEnv, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      (async () => {
        const container = await getContainer(env);
        await runMaintenanceTick(container);
        console.log('[cron] maintenance tick complete', { cron: event.cron, scheduledTime: event.scheduledTime });
      })(),
    );
  },
};
