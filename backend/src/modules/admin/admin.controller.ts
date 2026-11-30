import { Body, Controller, Get, Inject, Param, Post, HttpCode, BadRequestException } from '@nestjs/common';
import { AdminService, ReviewDecision } from './admin.service';
import { ADMIN_SERVICE } from '../../app.tokens';

/**
 * 管理后台 API（M4）。生产环境须加管理员鉴权中间件/网络隔离；内测期由网关层限定访问。
 */
@Controller('admin')
export class AdminController {
  constructor(@Inject(ADMIN_SERVICE) private readonly admin: AdminService) {}

  @Get('failure-board')
  async failureBoard() {
    return { jobs: await this.admin.failureBoard() };
  }

  @Post('jobs/:jobId/review')
  @HttpCode(200)
  async review(
    @Param('jobId') jobId: string,
    @Body() body: { reviewerId?: string; decision?: ReviewDecision; note?: string },
  ) {
    try {
      return await this.admin.review({
        jobId,
        reviewerId: body.reviewerId ?? 'system',
        decision: body.decision ?? ReviewDecision.RESUME,
        note: body.note ?? '',
      });
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  @Get('jobs/:jobId/review-history')
  async reviewHistory(@Param('jobId') jobId: string) {
    return { reviews: await this.admin.reviewHistory(jobId) };
  }

  @Get('rights')
  async rights() {
    return { registrations: await this.admin.rightsRegistry() };
  }

  @Get('scripts')
  async scripts() {
    return { scripts: await this.admin.publishedScripts() };
  }
}
