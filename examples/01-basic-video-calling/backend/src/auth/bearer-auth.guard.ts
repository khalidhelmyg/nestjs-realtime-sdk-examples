import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';

/** The parts of the HTTP request this example reads and sets. */
export interface AuthenticatedRequest {
  headers: { authorization?: string };
  userId?: string;
}

/** Protects REST routes with the same token the browser uses for Socket.IO. */
@Injectable()
export class BearerAuthGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const [scheme, token] = (request.headers.authorization ?? '').split(' ');
    const userId = scheme === 'Bearer' ? this.authService.verify(token) : null;
    if (!userId) {
      throw new UnauthorizedException('Missing or invalid token');
    }
    request.userId = userId;
    return true;
  }
}
