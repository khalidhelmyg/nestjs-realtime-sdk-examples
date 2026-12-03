import { randomBytes } from 'crypto';
import { existsSync } from 'fs';
import { resolve } from 'path';
import { Logger } from '@nestjs/common';

export const APP_CONFIG = 'APP_CONFIG';

/** Shape of one entry of RTCPeerConnection's `iceServers` option. */
export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface AppConfig {
  port: number;
  /** Secret used to sign login tokens. */
  authSecret: string;
  tokenTtlSeconds: number;
  /** Extra browser origins allowed to call the API and Socket.IO. Empty = same origin only. */
  corsOrigins: string[];
  /** STUN/TURN servers handed to the browser for WebRTC. */
  iceServers: IceServer[];
  /** Folder with the static frontend served at `/`. */
  frontendDir: string;
}

const logger = new Logger('Config');

/** Example folder (01-basic-video-calling/), the same from src/ and dist/. */
const EXAMPLE_DIR = resolve(__dirname, '..', '..');

/** Loads the example's `.env` file when present (Node >= 20.12, no dotenv needed). */
export function loadEnvFile(path = resolve(EXAMPLE_DIR, '.env')): void {
  if (existsSync(path)) {
    process.loadEnvFile(path);
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return {
    port: parsePort(env.PORT),
    authSecret: resolveAuthSecret(env),
    tokenTtlSeconds: parsePositiveInt(env.TOKEN_TTL_SECONDS, 'TOKEN_TTL_SECONDS', 12 * 60 * 60),
    corsOrigins: parseList(env.CORS_ORIGINS),
    iceServers: parseIceServers(env.ICE_SERVERS),
    frontendDir: env.FRONTEND_DIR ? resolve(env.FRONTEND_DIR) : resolve(EXAMPLE_DIR, 'frontend'),
  };
}

function resolveAuthSecret(env: NodeJS.ProcessEnv): string {
  if (env.AUTH_SECRET && env.AUTH_SECRET.length >= 32) {
    return env.AUTH_SECRET;
  }
  if (env.NODE_ENV === 'production') {
    throw new Error('AUTH_SECRET must be set to at least 32 characters in production');
  }
  logger.warn('AUTH_SECRET is missing or shorter than 32 characters: using a random secret, so tokens stop working after a restart');
  return randomBytes(32).toString('hex');
}

function parsePort(value: string | undefined): number {
  const port = parsePositiveInt(value, 'PORT', 3000);
  if (port > 65535) {
    throw new Error(`PORT must be between 1 and 65535, got ${value}`);
  }
  return port;
}

function parsePositiveInt(value: string | undefined, name: string, fallback: number): number {
  if (value === undefined || value === '') {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer, got "${value}"`);
  }
  return parsed;
}

function parseList(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function parseIceServers(value: string | undefined): IceServer[] {
  if (!value) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new Error('ICE_SERVERS must be a JSON array, e.g. [{"urls":"stun:stun.l.google.com:19302"}]');
  }
  if (!Array.isArray(parsed) || !parsed.every(isIceServer)) {
    throw new Error('ICE_SERVERS must be a JSON array of objects with a "urls" field');
  }
  return parsed;
}

function isIceServer(value: unknown): value is IceServer {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const urls = (value as { urls?: unknown }).urls;
  return typeof urls === 'string' || (Array.isArray(urls) && urls.every((url) => typeof url === 'string'));
}
