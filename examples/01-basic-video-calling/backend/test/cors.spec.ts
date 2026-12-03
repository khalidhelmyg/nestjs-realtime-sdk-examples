import { startServer, TEST_CONFIG, TestServer } from './helpers';

/** CORS matters only when the frontend is served from another origin (see README). */
describe('CORS', () => {
  const allowed = 'http://localhost:5500';
  let server: TestServer;

  beforeAll(async () => {
    server = await startServer({ ...TEST_CONFIG, corsOrigins: [allowed] });
  });

  afterAll(async () => {
    await server.app.close();
  });

  async function allowOriginHeader(path: string, origin: string): Promise<string | null> {
    const response = await fetch(`${server.url}${path}`, { headers: { origin } });
    await response.arrayBuffer();
    return response.headers.get('access-control-allow-origin');
  }

  it('allows the configured origin on the API and on Socket.IO', async () => {
    expect(await allowOriginHeader('/config/ice-servers', allowed)).toBe(allowed);
    expect(await allowOriginHeader('/socket.io/?EIO=4&transport=polling', allowed)).toBe(allowed);
  });

  it('does not allow other origins', async () => {
    expect(await allowOriginHeader('/config/ice-servers', 'https://evil.example')).toBeNull();
    expect(await allowOriginHeader('/socket.io/?EIO=4&transport=polling', 'https://evil.example')).toBeNull();
  });
});
