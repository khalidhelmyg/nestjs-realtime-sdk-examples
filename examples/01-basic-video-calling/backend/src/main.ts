import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { createApp } from './app.factory';
import { loadConfig, loadEnvFile } from './config';

async function bootstrap(): Promise<void> {
  loadEnvFile();
  const config = loadConfig();
  const app = await createApp(config);
  await app.listen(config.port);

  const logger = new Logger('Bootstrap');
  logger.log(`Open http://localhost:${config.port} in two browser windows`);
  logger.log(`CORS origins: ${config.corsOrigins.length > 0 ? config.corsOrigins.join(', ') : 'same origin only'}`);
  logger.log(`ICE servers: ${config.iceServers.length}`);
}

bootstrap().catch((err: unknown) => {
  new Logger('Bootstrap').error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
