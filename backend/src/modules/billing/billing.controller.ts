import { Body, Controller, Inject, Post, Headers, Req, HttpCode, BadRequestException } from '@nestjs/common';
import type { Request } from 'express';
import { BillingService } from './billing.service';
import { ReconciliationService } from './reconciliation.service';
import { BILLING_SERVICE, RECONCILIATION_SERVICE } from '../../app.tokens';

@Controller('billing')
export class BillingController {
  constructor(
    @Inject(BILLING_SERVICE) private readonly billing: BillingService,
    @Inject(RECONCILIATION_SERVICE) private readonly reconciliation: ReconciliationService,
  ) {}

  /**
   * Stripe webhook：必须用原始 body 验签（防篡改/重放）。
   * 生产在 main.ts 对该路由开启 rawBody；这里读取 req.rawBody。
   */
  @Post('stripe/webhook')
  @HttpCode(200)
  async webhook(@Req() req: Request, @Headers('stripe-signature') signature: string) {
    try {
      const raw = (req as Request & { rawBody?: Buffer }).rawBody?.toString('utf8') ?? JSON.stringify(req.body);
      return await this.billing.handleWebhook(raw, signature ?? '');
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  /** 运营/定时任务入口：跑指定账期对账。 */
  @Post('reconcile')
  @HttpCode(200)
  async reconcile(@Body() body: { cycle?: string; userIds?: string[] }) {
    return this.reconciliation.reconcile(body.cycle ?? '', body.userIds ?? []);
  }
}
