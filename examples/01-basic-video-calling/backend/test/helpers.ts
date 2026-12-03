import { AddressInfo } from 'net';
import { resolve } from 'path';
import { INestApplication } from '@nestjs/common';
import { io, Socket } from 'socket.io-client';
import { createApp } from '../src/app.factory';
import { AppConfig } from '../src/config';

export const TEST_CONFIG: AppConfig = {
  port: 0,
  authSecret: 'test-secret-that-is-at-least-32-characters',
  tokenTtlSeconds: 3600,
  corsOrigins: [],
  iceServers: [{ urls: 'stun:stun.example.test:3478' }],
  frontendDir: resolve(__dirname, '..', '..', 'frontend'),
};

export interface TestServer {
  app: INestApplication;
  url: string;
}

export async function startServer(config: AppConfig = TEST_CONFIG): Promise<TestServer> {
  const app = await createApp(config, false);
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  return { app, url: `http://127.0.0.1:${port}` };
}

export async function request(
  url: string,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
): Promise<{ status: number; body: any }> {
  const response = await fetch(`${url}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      'content-type': 'application/json',
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

export async function login(url: string, username: string): Promise<string> {
  const { status, body } = await request(url, '/auth/login', { method: 'POST', body: { username } });
  if (status !== 200) {
    throw new Error(`login failed for ${username}: ${status}`);
  }
  return body.token;
}

/** Connects a Socket.IO client and resolves once connected, or rejects with the connect error. */
export function connect(url: string, auth: Record<string, unknown>): Promise<Socket> {
  const socket = io(url, { auth, transports: ['websocket'], reconnection: false, forceNew: true });
  return new Promise((resolvePromise, reject) => {
    socket.once('connect', () => resolvePromise(socket));
    socket.once('connect_error', (error) => {
      socket.close();
      reject(error);
    });
  });
}

export async function connectAs(url: string, username: string): Promise<Socket> {
  return connect(url, { token: await login(url, username) });
}

/** Resolves with the next payload of `event`; always removes its listener and timer. */
export function waitFor<T = any>(socket: Socket, event: string, timeoutMs = 2000): Promise<T> {
  return new Promise((resolvePromise, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timed out waiting for "${event}"`));
    }, timeoutMs);
    const handler = (payload: T) => {
      clearTimeout(timer);
      resolvePromise(payload);
    };
    socket.once(event, handler);
  });
}

/** Resolves true if `event` arrives within `ms`, false otherwise. */
export function receives(socket: Socket, event: string, ms = 300): Promise<boolean> {
  return waitFor(socket, event, ms).then(
    () => true,
    () => false,
  );
}
