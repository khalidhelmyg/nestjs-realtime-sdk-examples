import { loadConfig } from '../src/config';

describe('loadConfig', () => {
  const secret = 'a'.repeat(32);

  it('uses defaults', () => {
    const config = loadConfig({ AUTH_SECRET: secret });
    expect(config).toMatchObject({ port: 3000, authSecret: secret, corsOrigins: [], iceServers: [] });
  });

  it('parses CORS origins and ICE servers', () => {
    const config = loadConfig({
      AUTH_SECRET: secret,
      CORS_ORIGINS: 'http://localhost:5500, https://app.example.com',
      ICE_SERVERS: '[{"urls":"stun:stun.l.google.com:19302"},{"urls":["turn:t.example.com"],"username":"u","credential":"c"}]',
    });
    expect(config.corsOrigins).toEqual(['http://localhost:5500', 'https://app.example.com']);
    expect(config.iceServers).toHaveLength(2);
  });

  it('rejects bad values with a clear message', () => {
    expect(() => loadConfig({ AUTH_SECRET: secret, PORT: 'abc' })).toThrow('PORT');
    expect(() => loadConfig({ AUTH_SECRET: secret, PORT: '70000' })).toThrow('PORT');
    expect(() => loadConfig({ AUTH_SECRET: secret, ICE_SERVERS: 'not json' })).toThrow('ICE_SERVERS');
    expect(() => loadConfig({ AUTH_SECRET: secret, ICE_SERVERS: '[{"url":"x"}]' })).toThrow('ICE_SERVERS');
  });

  it('requires a real secret in production', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow('AUTH_SECRET');
    expect(() => loadConfig({ NODE_ENV: 'production', AUTH_SECRET: 'short' })).toThrow('AUTH_SECRET');
  });

  it('generates a temporary secret in development', () => {
    expect(loadConfig({}).authSecret).toHaveLength(64);
  });
});
