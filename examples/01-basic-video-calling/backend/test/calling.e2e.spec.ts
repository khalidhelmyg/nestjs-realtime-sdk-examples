import { Socket } from 'socket.io-client';
import { connect, connectAs, login, receives, request, startServer, TestServer, waitFor } from './helpers';

/**
 * Runs the real Example 01 app (real SDK, real Socket.IO) on a random port
 * and drives it with real Socket.IO clients.
 */
describe('Example 01 backend', () => {
  let server: TestServer;
  const sockets: Socket[] = [];

  async function user(name: string): Promise<Socket> {
    const socket = await connectAs(server.url, name);
    sockets.push(socket);
    return socket;
  }

  async function status(name: string, asUser = 'observer'): Promise<{ online: boolean; inCall: boolean }> {
    const token = await login(server.url, asUser);
    return (await request(server.url, `/users/${name}/status`, { token })).body;
  }

  /** alice calls bob and bob accepts; resolves with the callId. */
  async function activeCall(alice: Socket, bob: Socket, calleeId: string): Promise<string> {
    const outgoing = waitFor(alice, 'outgoing-call');
    const incoming = waitFor(bob, 'incoming-call');
    alice.emit('start-call', { calleeId, callType: 'video' });
    const { callId } = await outgoing;
    await incoming;
    const accepted = Promise.all([waitFor(alice, 'call-accepted'), waitFor(bob, 'call-accepted')]);
    bob.emit('accept-call', { callId });
    await accepted;
    return callId;
  }

  beforeAll(async () => {
    server = await startServer();
  });

  afterEach(() => {
    sockets.splice(0).forEach((socket) => socket.close());
  });

  afterAll(async () => {
    await server.app.close();
  });

  describe('login and identity', () => {
    it('issues a token for a valid username', async () => {
      const { status: code, body } = await request(server.url, '/auth/login', { method: 'POST', body: { username: 'alice' } });
      expect(code).toBe(200);
      expect(body.userId).toBe('alice');
      expect(typeof body.token).toBe('string');
    });

    it('rejects invalid usernames', async () => {
      for (const username of ['', 'a', 'has space', '<script>', 'x'.repeat(33), 42]) {
        const { status: code } = await request(server.url, '/auth/login', { method: 'POST', body: { username } });
        expect(code).toBe(400);
      }
    });

    it('refuses sockets without a valid token', async () => {
      await expect(connect(server.url, {})).rejects.toThrow('unauthorized');
      await expect(connect(server.url, { token: 'forged.token' })).rejects.toThrow('unauthorized');
      const token = await login(server.url, 'mallory');
      const tampered = token.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
      await expect(connect(server.url, { token: tampered })).rejects.toThrow('unauthorized');
    });

    it('ignores a userId sent by the client and uses the token identity', async () => {
      const token = await login(server.url, 'mallory2');
      const mallory = await connect(server.url, { token, userId: 'victim' });
      sockets.push(mallory);
      const victim = await user('victim');

      const incoming = waitFor(victim, 'incoming-call');
      mallory.emit('start-call', { calleeId: 'victim', callType: 'video' });
      expect((await incoming).callerId).toBe('mallory2');
    });

    it('protects REST routes with the token', async () => {
      expect((await request(server.url, '/users/alice/status')).status).toBe(401);
      expect((await request(server.url, '/config/ice-servers', { token: 'nope' })).status).toBe(401);
      const token = await login(server.url, 'alice');
      const { status: code, body } = await request(server.url, '/config/ice-servers', { token });
      expect(code).toBe(200);
      expect(body.iceServers).toEqual([{ urls: 'stun:stun.example.test:3478' }]);
    });
  });

  describe('call lifecycle', () => {
    it('runs a full call: ring, accept, relay signaling, end', async () => {
      const alice = await user('life-alice');
      const bob = await user('life-bob');
      expect(await status('life-bob')).toEqual({ userId: 'life-bob', online: true, inCall: false });

      const callId = await activeCall(alice, bob, 'life-bob');
      expect((await status('life-bob')).inCall).toBe(true);

      const offer = { callId, sdp: { type: 'offer', sdp: 'v=0 offer' } };
      const relayedOffer = waitFor(bob, 'offer');
      alice.emit('offer', offer);
      expect(await relayedOffer).toEqual(offer);

      const answer = { callId, sdp: { type: 'answer', sdp: 'v=0 answer' } };
      const relayedAnswer = waitFor(alice, 'answer');
      bob.emit('answer', answer);
      expect(await relayedAnswer).toEqual(answer);

      const ice = { callId, candidate: { candidate: 'candidate:1 1 udp 1 127.0.0.1 9 typ host', sdpMid: '0', sdpMLineIndex: 0 } };
      const relayedIce = waitFor(alice, 'ice-candidate');
      bob.emit('ice-candidate', ice);
      expect(await relayedIce).toEqual(ice);

      const ended = Promise.all([waitFor(alice, 'call-ended'), waitFor(bob, 'call-ended')]);
      bob.emit('end-call', { callId });
      await ended;
      expect(await status('life-alice')).toMatchObject({ online: true, inCall: false });
      expect(await status('life-bob')).toMatchObject({ online: true, inCall: false });
    });

    it('lets the callee reject', async () => {
      const alice = await user('rej-alice');
      const bob = await user('rej-bob');
      const outgoing = waitFor(alice, 'outgoing-call');
      const incoming = waitFor(bob, 'incoming-call');
      alice.emit('start-call', { calleeId: 'rej-bob', callType: 'video' });
      const { callId } = await outgoing;
      await incoming;

      const rejected = waitFor(alice, 'call-rejected');
      bob.emit('reject-call', { callId });
      expect((await rejected).status).toBe('rejected');
      expect((await status('rej-alice')).inCall).toBe(false);
    });

    it('lets the caller cancel a ringing call (the frontend ring timeout uses this)', async () => {
      const alice = await user('cancel-alice');
      const bob = await user('cancel-bob');
      const outgoing = waitFor(alice, 'outgoing-call');
      alice.emit('start-call', { calleeId: 'cancel-bob', callType: 'video' });
      const { callId } = await outgoing;

      const ended = waitFor(bob, 'call-ended');
      alice.emit('end-call', { callId });
      expect((await ended).callId).toBe(callId);
    });
  });

  describe('unavailable users and invalid actions', () => {
    it('reports offline users through the status endpoint', async () => {
      expect(await status('nobody-here')).toEqual({ userId: 'nobody-here', online: false, inCall: false });
    });

    it('reports a busy callee', async () => {
      const alice = await user('busy-alice');
      const bob = await user('busy-bob');
      const carol = await user('busy-carol');
      await activeCall(alice, bob, 'busy-bob');

      expect((await status('busy-bob')).inCall).toBe(true);
      const error = waitFor(carol, 'call-error');
      carol.emit('start-call', { calleeId: 'busy-bob', callType: 'video' });
      expect((await error).reason).toBe('callee-busy');
    });

    it('returns invalid-call-state for a second accept', async () => {
      const alice = await user('twice-alice');
      const bob = await user('twice-bob');
      const callId = await activeCall(alice, bob, 'twice-bob');

      const error = waitFor(bob, 'call-error');
      bob.emit('accept-call', { callId });
      expect(await error).toMatchObject({ callId, reason: 'invalid-call-state' });
    });

    it('does not relay signaling before the call is accepted', async () => {
      const alice = await user('early-alice');
      const bob = await user('early-bob');
      const outgoing = waitFor(alice, 'outgoing-call');
      alice.emit('start-call', { calleeId: 'early-bob', callType: 'video' });
      const { callId } = await outgoing;

      const error = waitFor(alice, 'signaling-error');
      const relayed = receives(bob, 'offer');
      alice.emit('offer', { callId, sdp: { type: 'offer', sdp: 'x' } });
      expect((await error).reason).toBe('call-not-active');
      expect(await relayed).toBe(false);
    });
  });

  describe('disconnects', () => {
    it('ends the call when a participant disconnects and frees both users', async () => {
      const alice = await user('dc-alice');
      const bob = await user('dc-bob');
      await activeCall(alice, bob, 'dc-bob');

      const ended = waitFor(alice, 'call-ended');
      bob.close();
      await ended;

      expect(await status('dc-bob')).toMatchObject({ online: false, inCall: false });
      expect(await status('dc-alice')).toMatchObject({ online: true, inCall: false });

      // alice can immediately call someone else
      const carol = await user('dc-carol');
      const incoming = waitFor(carol, 'incoming-call');
      alice.emit('start-call', { calleeId: 'dc-carol', callType: 'video' });
      expect((await incoming).callerId).toBe('dc-alice');
    });
  });
});
