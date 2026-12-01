import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { loadConfig } from './config/app-config';

async function bootstrap() {
  const config = loadConfig();
  const app = await NestFactory.create<NestExpressApplication>(
    await AppModule.register(),
    { bufferLogs: true, rawBody: true },
  );

  // 启用 Nest 生命周期钩子（触发 PgLifecycle.onModuleDestroy → 只关一次连接池）
  app.enableShutdownHooks();

  // 显式优雅关停：停止接收新连接，等待在途请求，再由 shutdown hooks 关闭 PG 池
  const shutdown = async (signal: string) => {
    // eslint-disable-next-line no-console
    console.log(`[interactive-film] received ${signal}, draining and shutting down...`);
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('graceful shutdown failed', err);
      process.exit(1);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen(config.port);
  // eslint-disable-next-line no-console
  console.log(
    `[interactive-film] listening on :${config.port} (env=${config.env}, persistence=${config.persistence})`,
  );
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('bootstrap failed', err);
  process.exit(1);
});
