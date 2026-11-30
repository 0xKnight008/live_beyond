import { Body, Controller, HttpCode, Post, Get, Param, BadRequestException, Inject } from '@nestjs/common';
import { IamService } from './iam.service';
import { I18nService } from '../i18n/i18n.service';
import { Locale } from '../../domain/enums';
import { IAM_SERVICE, I18N_SERVICE } from '../../app.tokens';

@Controller('iam')
export class IamController {
  constructor(
    @Inject(IAM_SERVICE) private readonly iam: IamService,
    @Inject(I18N_SERVICE) private readonly i18n: I18nService,
  ) {}

  @Post('register')
  @HttpCode(201)
  async register(
    @Body() body: { email?: string; displayName?: string; locale?: string },
  ) {
    try {
      const locale = this.i18n.normalize(body.locale);
      const { user } = await this.iam.register({
        email: body.email ?? '',
        displayName: body.displayName,
        locale: locale as Locale,
      });
      return { userId: user.userId, email: user.email, emailVerified: false, locale };
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  @Post('verify-email/:token')
  @HttpCode(200)
  async verify(@Param('token') token: string) {
    try {
      const user = await this.iam.verifyEmail(token);
      return { userId: user.userId, emailVerified: user.emailVerified };
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }
}
