import { Body, Controller, Get, Inject, Post, HttpCode, BadRequestException } from '@nestjs/common';
import { MetricsCollector, MetricsService, MetricEventName } from './metrics.service';
import { METRICS_COLLECTOR, METRICS_SERVICE } from '../../app.tokens';

@Controller('metrics')
export class MetricsController {
  constructor(
    @Inject(METRICS_COLLECTOR) private readonly collector: MetricsCollector,
    @Inject(METRICS_SERVICE) private readonly metrics: MetricsService,
  ) {}

  /** 埋点上报（内部服务/前端调用，eventId 幂等）。 */
  @Post('events')
  @HttpCode(202)
  async track(
    @Body()
    body: {
      name?: MetricEventName;
      userId?: string;
      eventId?: string;
      attrs?: Record<string, string | number | boolean>;
    },
  ) {
    try {
      const event = await this.collector.track({
        name: body.name ?? ('' as MetricEventName),
        userId: body.userId ?? '',
        eventId: body.eventId,
        attrs: body.attrs,
      });
      return { eventId: event.eventId };
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  /** 漏斗与单位经济聚合（看板数据源）。 */
  @Get('aggregate')
  async aggregate() {
    return this.metrics.aggregate();
  }
}
