import { LogLevel } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { AppConfig } from './config';
import { AuthService } from './auth/auth.service';
import { AuthenticatedIoAdapter } from './auth/authenticated-io.adapter';

/** Builds the app without listening, so tests can start it on a random port. */
export async function createApp(
  config: AppConfig,
  logLevels: LogLevel[] | false = ['log', 'warn', 'error'],
): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(config), { logger: logLevels });

  if (config.corsOrigins.length > 0) {
    app.enableCors({ origin: config.corsOrigins });
  }
  app.useWebSocketAdapter(new AuthenticatedIoAdapter(app, app.get(AuthService), config.corsOrigins));
  app.useStaticAssets(config.frontendDir);
  app.enableShutdownHooks();

  return app;
}
