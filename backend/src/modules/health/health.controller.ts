import { Controller, Get } from '@nestjs/common';
import { EngineProvider, DeliveryProvider, SUPPORTED_LOCALES } from '../../domain/enums';
import { Inject } from '@nestjs/common';
import { APP_CAPABILITIES } from '../../app.tokens';

/** 健康检查：进程存活 + V2 关键装配能力可见性（不泄露密钥，只报是否配置）。 */
@Controller('health')
export class HealthController {
  constructor(@Inject(APP_CAPABILITIES) private readonly caps: Record<string, boolean>) {}

  @Get()
  check() {
    return {
      status: 'ok',
      ts: new Date().toISOString(),
      locales: SUPPORTED_LOCALES,
      engines: [EngineProvider.MAGI2_HIGGSFIELD, EngineProvider.LIBTV, EngineProvider.SEEDANCE],
      delivery: [DeliveryProvider.CLOUDFLARE_STREAM],
      capabilities: this.caps, // 例如 { magi2: true, libtv: false, stripe: false }
    };
  }
}
