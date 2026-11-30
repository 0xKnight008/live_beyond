import { Body, Controller, Inject, Param, Post, HttpCode, BadRequestException } from '@nestjs/common';
import { DeliveryService } from './delivery.service';
import { DELIVERY_SERVICE } from '../../app.tokens';
import { Locale } from '../../domain/enums';

@Controller('delivery')
export class DeliveryController {
  constructor(@Inject(DELIVERY_SERVICE) private readonly delivery: DeliveryService) {}

  /** READY 后入片 Cloudflare，建立 90 天交付记录。 */
  @Post('jobs/:jobId')
  @HttpCode(201)
  async deliver(
    @Param('jobId') jobId: string,
    @Body() body: { userId?: string; sourceUrl?: string; locale?: string },
  ) {
    try {
      const locale = (body.locale as Locale) ?? Locale.EN_US;
      const record = await this.delivery.deliver({
        jobId,
        userId: body.userId ?? '',
        sourceUrl: body.sourceUrl ?? '',
        defaultLocale: locale,
      });
      return {
        deliveryId: record.deliveryId,
        jobId: record.jobId,
        playbackId: record.playbackId,
        storageUri: record.storageUri,
        viewExpiresAt: record.viewExpiresAt,
      };
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  /** 权益+窗口+撤回三重校验后签发短时播放地址。 */
  @Post('jobs/:jobId/sign')
  @HttpCode(200)
  async sign(@Param('jobId') jobId: string, @Body() body: { ttlSec?: number }) {
    try {
      return await this.delivery.signPlayback(jobId, body.ttlSec ?? 3600);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  /** 授权撤回联动：停发签名并删除上游。 */
  @Post('jobs/:jobId/revoke')
  @HttpCode(200)
  async revoke(@Param('jobId') jobId: string) {
    try {
      const r = await this.delivery.revokeForJob(jobId);
      return { jobId: r.jobId, revoked: r.revoked, deletedAt: r.deletedAt };
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  /** 定时任务：清理过 90 天窗口的交付。 */
  @Post('sweep-expired')
  @HttpCode(200)
  async sweep() {
    const cleaned = await this.delivery.sweepExpired();
    return { cleanedJobs: cleaned };
  }
}
