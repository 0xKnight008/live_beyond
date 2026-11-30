import { Body, Controller, Inject, Param, Post, BadRequestException, HttpCode } from '@nestjs/common';
import { ConsentService } from './consent.service';
import { CONSENT_SERVICE } from '../../app.tokens';
import { ConsentJurisdiction } from '../../domain/enums';

@Controller('consent')
export class ConsentController {
  constructor(@Inject(CONSENT_SERVICE) private readonly consent: ConsentService) {}

  @Post()
  @HttpCode(201)
  async start(
    @Body()
    body: {
      userId?: string;
      characterId?: string;
      jurisdiction?: string;
      scopes?: string[];
      redirectUrl?: string;
    },
  ) {
    try {
      const jurisdiction = (body.jurisdiction as ConsentJurisdiction) ?? ConsentJurisdiction.US;
      return await this.consent.startConsent({
        userId: body.userId ?? '',
        characterId: body.characterId ?? '',
        jurisdiction,
        scopes: body.scopes ?? ['compose'],
        redirectUrl: body.redirectUrl ?? '',
      });
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  @Post(':consentId/complete')
  @HttpCode(200)
  async complete(@Param('consentId') consentId: string, @Body() payload: unknown) {
    try {
      return await this.consent.completeConsent(consentId, payload);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  @Post(':consentId/revoke')
  @HttpCode(200)
  async revoke(@Param('consentId') consentId: string) {
    try {
      return await this.consent.revoke(consentId);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }
}
