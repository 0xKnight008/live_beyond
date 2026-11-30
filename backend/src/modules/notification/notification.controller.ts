import { Body, Controller, Inject, Post, HttpCode, BadRequestException } from '@nestjs/common';
import { NotificationService } from './notification.service';
import { NOTIFICATION_SERVICE } from '../../app.tokens';
import { Locale } from '../../domain/enums';

@Controller('notifications')
export class NotificationController {
  constructor(@Inject(NOTIFICATION_SERVICE) private readonly notifications: NotificationService) {}

  /** 生成到期提醒（定时任务按 T-14/T-7/T-1 调用，自动去重）。 */
  @Post('expiry-reminders')
  @HttpCode(201)
  async reminder(
    @Body()
    body: { userId?: string; jobId?: string; locale?: string; playEntryUrl?: string; daysLeft?: number },
  ) {
    try {
      const msg = await this.notifications.scheduleExpiryReminders({
        userId: body.userId ?? '',
        jobId: body.jobId ?? '',
        locale: (body.locale as Locale) ?? Locale.EN_US,
        playEntryUrl: body.playEntryUrl ?? '',
        daysLeft: body.daysLeft ?? 0,
      });
      return msg ? { messageId: msg.messageId, purpose: msg.purpose } : { created: false, reason: '非提醒日或已存在' };
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  /** 重试队列排空（运维/定时任务）。 */
  @Post('drain')
  @HttpCode(200)
  async drain() {
    return this.notifications.drainRetriable();
  }
}
