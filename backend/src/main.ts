import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { loadConfig } from './config/app-config';

async function bootstrap() {
  const config = loadConfig();
  const app = await NestFactory.create(await AppModule.register(), { bufferLogs: true, rawBody: true });
  app.enableShutdownHooks();
  await app.listen(config.port);
  // eslint-disable-next-line no-console
  console.log(`[interactive-film] M1 listening on :${config.port} (env=${config.env})`);
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('bootstrap failed', err);
  process.exit(1);
});
