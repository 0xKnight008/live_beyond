import { Body, Controller, Inject, Post, HttpCode, BadRequestException } from '@nestjs/common';
import { QuotaService } from './quota.service';
import { QUOTA_SERVICE } from '../../app.tokens';
@Controller('billing')
export class QuotaController {
  constructor(@Inject(QUOTA_SERVICE) private readonly quota: QuotaService) {}

  /** 账期发放权益（订阅生效/续费由 M3 Stripe webhook 触发；这里提供运营/测试入口）。 */
  @Post('entitlements/grant')
  @HttpCode(201)
  async grant(
    @Body()
    body: { userId?: string; cycle?: string; episodes?: number; expiresAt?: string; grantKey?: string },
  ) {
    try {
      const ent = await this.quota.grant({
        userId: body.userId ?? '',
        cycle: body.cycle ?? '',
        episodes: body.episodes ?? 0,
        expiresAt: body.expiresAt ?? '',
        grantKey: body.grantKey ?? '',
      });
      return {
        entId: ent.entId,
        cycle: ent.cycle,
        totalEpisodes: ent.totalEpisodes,
        held: ent.held,
        debited: ent.debited,
        available: this.quota.available(ent),
      };
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }
}
