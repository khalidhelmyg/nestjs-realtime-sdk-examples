import { DynamicModule, Module } from '@nestjs/common';
import { InMemoryCallRepository, RealtimeCallingModule } from 'nestjs-realtime-sdk';
import { APP_CONFIG, AppConfig } from './config';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { UsersController } from './users/users.controller';

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        // Calls are kept in memory: fine for a demo, lost on restart, single instance only.
        // Example 02 replaces this with a MongoDB repository.
        RealtimeCallingModule.forRoot({ callRepository: new InMemoryCallRepository() }),
      ],
      controllers: [AuthController, UsersController],
      providers: [{ provide: APP_CONFIG, useValue: config }, AuthService],
      exports: [AuthService],
    };
  }
}
