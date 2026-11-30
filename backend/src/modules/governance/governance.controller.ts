import { Body, Controller, Get, Inject, Post, HttpCode, BadRequestException, Headers } from '@nestjs/common';
import {
  SlidingWindowRateLimiter,
  DailyBudgetGuard,
  RateLimitError,
  BudgetExceededError,
} from './governance.service';
import { RATE_LIMITER, BUDGET_GUARD } from '../../app.tokens';

@Controller('governance')
export class GovernanceController {
  constructor(
    @Inject(RATE_LIMITER) private readonly limiter: SlidingWindowRateLimiter,
    @Inject(BUDGET_GUARD) private readonly budget: DailyBudgetGuard,
  ) {}

  /** 账户限流检查（网关/业务在写操作前调用）。主体取 x-subject 头或 body.subject。 */
  @Post('rate-limit/check')
  @HttpCode(200)
  async checkRate(@Headers('x-subject') headerSubject: string, @Body() body: { subject?: string }) {
    const subject = body.subject ?? headerSubject ?? 'anonymous';
    try {
      return await this.limiter.tryAcquire(subject);
    } catch (e) {
      if (e instanceof RateLimitError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  /** 全局日预算：查询当前用量/剩余。 */
  @Get('budget')
  async budgetStatus() {
    const spent = await this.budget.spentToday();
    return { spentTodayUsd: spent, ...(await this.budget.check(0)) };
  }

  /** 预算预检（开拍前）。 */
  @Post('budget/check')
  @HttpCode(200)
  async budgetCheck(@Body() body: { proposedCostUsd?: number }) {
    try {
      return await this.budget.check(body.proposedCostUsd ?? 0);
    } catch (e) {
      if (e instanceof BudgetExceededError) throw new BadRequestException(e.message);
      throw e;
    }
  }
}
