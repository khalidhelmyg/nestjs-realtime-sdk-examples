import { createHmac, timingSafeEqual } from 'crypto';
import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config';

export interface IssuedToken {
  token: string;
  userId: string;
  expiresIn: number;
}

interface TokenClaims {
  sub: string;
  exp: number;
}

const USERNAME_PATTERN = /^[a-zA-Z0-9_-]{2,32}$/;

/**
 * Demo login: no passwords, but the server signs who you are.
 *
 * The browser gets a token from POST /auth/login and sends it in the Socket.IO
 * handshake. The socket adapter verifies it and sets `handshake.auth.userId`,
 * so a client cannot pick another user's id. Replace `login` with your real
 * user check (password, OAuth, JWT...) in a real app.
 */
@Injectable()
export class AuthService {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  static isValidUsername(username: unknown): username is string {
    return typeof username === 'string' && USERNAME_PATTERN.test(username);
  }

  login(username: string): IssuedToken {
    const claims: TokenClaims = {
      sub: username,
      exp: Math.floor(Date.now() / 1000) + this.config.tokenTtlSeconds,
    };
    const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
    return { token: `${body}.${this.sign(body)}`, userId: username, expiresIn: this.config.tokenTtlSeconds };
  }

  /** Returns the user id for a valid, unexpired token, otherwise null. */
  verify(token: unknown): string | null {
    if (typeof token !== 'string') {
      return null;
    }
    const [body, signature, ...rest] = token.split('.');
    if (!body || !signature || rest.length > 0 || !this.hasValidSignature(body, signature)) {
      return null;
    }
    const claims = this.decodeClaims(body);
    if (!claims || claims.exp <= Math.floor(Date.now() / 1000)) {
      return null;
    }
    return claims.sub;
  }

  private sign(body: string): string {
    return createHmac('sha256', this.config.authSecret).update(body).digest('base64url');
  }

  private hasValidSignature(body: string, signature: string): boolean {
    const expected = Buffer.from(this.sign(body));
    const actual = Buffer.from(signature);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  private decodeClaims(body: string): TokenClaims | null {
    try {
      const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Partial<TokenClaims>;
      return AuthService.isValidUsername(claims.sub) && typeof claims.exp === 'number'
        ? { sub: claims.sub, exp: claims.exp }
        : null;
    } catch {
      return null;
    }
  }
}
