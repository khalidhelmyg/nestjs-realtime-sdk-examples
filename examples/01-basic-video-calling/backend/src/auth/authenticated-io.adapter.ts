import { INestApplicationContext, Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { Server, ServerOptions } from 'socket.io';
import { AuthService } from './auth.service';

const logger = new Logger('AuthenticatedIoAdapter');

/**
 * Socket.IO adapter that adds CORS and verifies the login token before any
 * SDK code runs.
 *
 * nestjs-realtime-sdk reads the caller's identity from `handshake.auth.userId`
 * and trusts it. Here that value is overwritten with the user id from the
 * verified token, so clients cannot impersonate someone else.
 */
export class AuthenticatedIoAdapter extends IoAdapter {
  constructor(
    app: INestApplicationContext,
    private readonly authService: AuthService,
    private readonly corsOrigins: string[],
  ) {
    super(app);
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    const cors = this.corsOrigins.length > 0 ? { origin: this.corsOrigins } : undefined;
    const server: Server = super.createIOServer(port, { ...options, cors });

    server.use((socket, next) => {
      const userId = this.authService.verify(socket.handshake.auth?.token);
      if (!userId) {
        logger.warn(`Rejected socket ${socket.id}: missing or invalid token`);
        next(new Error('unauthorized'));
        return;
      }
      socket.handshake.auth = { ...socket.handshake.auth, userId };
      next();
    });

    return server;
  }
}
