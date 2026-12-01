import { Body, Controller, Inject, Post, HttpCode, BadRequestException } from '@nestjs/common';
import { MessageQueue } from '../queue/message-queue.interface';
import { QUEUE } from '../queue/queue.names';
import { MESSAGE_QUEUE } from '../app.tokens';

/**
 * 队列运维端点（M3 内存队列驱动；BullMQ 下由其 Worker 自动消费，drain 变为只读观测）。
 * 生产环境收敛为内部/管理端权限，不暴露给终端用户。
 */
@Controller('queue')
export class QueueController {
  constructor(@Inject(MESSAGE_QUEUE) private readonly queue: MessageQueue) {}

  @Post('drain')
  @HttpCode(200)
  async drain(@Body() body: { name?: string }) {
    try {
      const name = body.name && Object.values(QUEUE).includes(body.name as never) ? body.name : undefined;
      await this.queue.drain(name);
      const [jobs, deadLetters] = await Promise.all([
        this.queue.getJobs(name),
        this.queue.getDeadLetters(),
      ]);
      return {
        jobs: jobs.map((j) => ({ id: j.id, name: j.name, status: j.status, attempts: j.attemptsMade })),
        deadLetters: deadLetters.length,
      };
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }
}
