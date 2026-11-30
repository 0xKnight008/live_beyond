import { DynamicModule, Module } from '@nestjs/common';
import { HealthController } from './modules/health/health.controller';
import { I18nService } from './modules/i18n/i18n.service';
import { IamController } from './modules/iam/iam.controller';
import {
  IamService,
  InMemoryUserRepository,
  InMemoryEmailTokenRepository,
} from './modules/iam/iam.service';
import { StoryController } from './modules/story/story.controller';
import { StoryEngine } from './modules/story/story.engine';
import {
  InMemoryScriptRepository,
  InMemorySnapshotRepository,
  InMemoryStoryInstanceRepository,
} from './modules/story/story.repositories';
import { loadConfig } from './config/app-config';
import { APP_CAPABILITIES, I18N_SERVICE, IAM_SERVICE, STORY_ENGINE } from './app.tokens';

/**
 * 组合根：M1 用内存仓储（无外部依赖即可测），通过 token 注入。
 * M2/M3 把仓储替换为 PG 实现、mailer 替换为事务邮件服务、装配真实引擎与交付适配器，
 * 控制器与领域服务、注入令牌保持不变。
 */
@Module({})
export class AppModule {
  static async register(): Promise<DynamicModule> {
    const config = loadConfig();
    const i18n = await I18nService.create();

    // IAM（M3 替换 mailer 与仓储）
    const iam = new IamService(
      new InMemoryUserRepository(),
      new InMemoryEmailTokenRepository(),
      async () => {
        /* 事务邮件服务在 M3 接入；测试用 spy 替换 */
      },
    );

    // Story（M2 替换为 PG 仓储）
    const storyEngine = new StoryEngine(
      new InMemoryScriptRepository(),
      new InMemoryStoryInstanceRepository(),
      new InMemorySnapshotRepository(),
    );

    const capabilities = {
      magi2: Boolean(config.secrets.higgsfieldApiKey),
      libtv: Boolean(config.secrets.libtvAccessKey),
      seedance: Boolean(config.secrets.arkApiKey),
      cloudflare: Boolean(config.secrets.cloudflareStreamToken),
      stripe: Boolean(config.secrets.stripeSecretKey),
    };

    return {
      module: AppModule,
      controllers: [HealthController, IamController, StoryController],
      providers: [
        { provide: I18N_SERVICE, useValue: i18n },
        { provide: IAM_SERVICE, useValue: iam },
        { provide: STORY_ENGINE, useValue: storyEngine },
        { provide: APP_CAPABILITIES, useValue: capabilities },
      ],
    };
  }
}
