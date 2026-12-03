import { Browser, expect, Page, test } from '@playwright/test';

/**
 * Two users in two isolated browser contexts (like two different browsers).
 * Everything is real: backend, SDK, Socket.IO and the WebRTC connection.
 * Only the camera and microphone are Chrome's built-in fake devices.
 */

interface Track {
  kind: string;
  enabled: boolean;
  readyState: string;
}

let counter = 0;
function uniqueName(base: string): string {
  counter += 1;
  return `${base}${Date.now() % 100000}${counter}`;
}

async function signIn(browser: Browser, name: string): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', (error) => console.error(`[${name}] page error:`, error.message));
  await page.goto('/');
  await page.fill('#username', name);
  await page.click('#login-form button');
  await expect(page.locator('#connection')).toHaveText('Connected');
  await expectState(page, 'idle');
  return page;
}

async function expectState(page: Page, state: string, timeout = 15_000): Promise<void> {
  await expect(page.locator('body')).toHaveAttribute('data-state', state, { timeout });
}

async function call(caller: Page, calleeId: string): Promise<void> {
  await caller.fill('#callee', calleeId);
  await caller.click('#call-button');
}

function localTracks(page: Page): Promise<Track[]> {
  return page.evaluate(() => (window as any).demo.localTracks());
}

function inboundBytes(page: Page): Promise<{ audio: number; video: number }> {
  return page.evaluate(() => (window as any).demo.inboundBytes());
}

/** Remembers this page's camera/mic tracks and peer connection; see expectMediaReleased. */
function holdMedia(page: Page): Promise<void> {
  return page.evaluate(() => (window as any).demo.holdMediaForCheck());
}

/** The tracks remembered by holdMedia are stopped and the peer connection is closed. */
async function expectMediaReleased(page: Page): Promise<void> {
  const held = await page.evaluate(() => {
    const { tracks, peer } = (window as any).heldMedia;
    return { trackStates: tracks.map((t: MediaStreamTrack) => t.readyState), peerState: peer?.signalingState ?? null };
  });
  expect(held.trackStates.length).toBeGreaterThan(0);
  expect(held.trackStates.every((state: string) => state === 'ended')).toBe(true);
  expect(held.peerState).toBe('closed');
}

/** Asks the backend, as this page's signed-in user, whether `userId` is online / in a call. */
function backendStatus(page: Page, userId: string): Promise<{ online: boolean; inCall: boolean }> {
  return page.evaluate(async (id) => {
    const { token } = JSON.parse(sessionStorage.getItem('example01.session') ?? '{}');
    const response = await fetch(`/users/${id}/status`, { headers: { authorization: `Bearer ${token}` } });
    return response.json();
  }, userId);
}

async function startConnectedCall(browser: Browser): Promise<{ alice: Page; bob: Page; aliceId: string; bobId: string }> {
  const aliceId = uniqueName('alice');
  const bobId = uniqueName('bob');
  const alice = await signIn(browser, aliceId);
  const bob = await signIn(browser, bobId);

  await call(alice, bobId);
  await expectState(bob, 'incoming');
  await expect(bob.locator('#incoming-text')).toHaveText(`${aliceId} is calling you (video).`);
  await bob.click('#accept');

  await expectState(alice, 'in-call');
  await expectState(bob, 'in-call');
  return { alice, bob, aliceId, bobId };
}

test('two users complete a video call with real media both ways', async ({ browser }) => {
  const { alice, bob, aliceId, bobId } = await startConnectedCall(browser);

  // Media really flows: received audio and video bytes grow on both sides.
  const before = { alice: await inboundBytes(alice), bob: await inboundBytes(bob) };
  await alice.waitForTimeout(2000);
  const after = { alice: await inboundBytes(alice), bob: await inboundBytes(bob) };
  for (const side of ['alice', 'bob'] as const) {
    expect(after[side].video).toBeGreaterThan(before[side].video);
    expect(after[side].audio).toBeGreaterThan(before[side].audio);
  }
  for (const page of [alice, bob]) {
    expect(await page.locator('#remote-video').evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
  }

  // Mute and camera toggles switch the local tracks off and on.
  await alice.click('#toggle-mic');
  await expect(alice.locator('#toggle-mic')).toHaveText('Unmute');
  expect((await localTracks(alice)).find((t) => t.kind === 'audio')?.enabled).toBe(false);
  await alice.click('#toggle-camera');
  await expect(alice.locator('#toggle-camera')).toHaveText('Camera on');
  expect((await localTracks(alice)).find((t) => t.kind === 'video')?.enabled).toBe(false);
  await alice.click('#toggle-mic');
  expect((await localTracks(alice)).find((t) => t.kind === 'audio')?.enabled).toBe(true);

  // Bob hangs up: both sides release camera, mic and peer connection, and the backend has no call left.
  await holdMedia(alice);
  await holdMedia(bob);
  await bob.click('#hang-up');
  await expectState(alice, 'idle');
  await expectState(bob, 'idle');
  await expect(alice.locator('#status')).toHaveText('Call ended.');
  for (const page of [alice, bob]) {
    await expectMediaReleased(page);
    expect(await page.evaluate(() => (window as any).demo.connectionState)).toBeNull();
  }
  expect(await backendStatus(alice, aliceId)).toMatchObject({ inCall: false });
  expect(await backendStatus(alice, bobId)).toMatchObject({ inCall: false });

  // They can call again right away.
  await call(bob, aliceId);
  await expectState(alice, 'incoming');
});

test('the callee declines', async ({ browser }) => {
  const aliceId = uniqueName('alice');
  const bobId = uniqueName('bob');
  const alice = await signIn(browser, aliceId);
  const bob = await signIn(browser, bobId);

  await call(alice, bobId);
  await expectState(bob, 'incoming');
  await bob.click('#reject');

  await expectState(alice, 'idle');
  await expect(alice.locator('#status')).toHaveText(`${bobId} declined the call.`);
  expect(await localTracks(alice)).toEqual([]);
  expect(await backendStatus(alice, bobId)).toMatchObject({ inCall: false });
});

test('the caller cancels while it is ringing', async ({ browser }) => {
  const alice = await signIn(browser, uniqueName('alice'));
  const bobId = uniqueName('bob');
  const bob = await signIn(browser, bobId);

  await call(alice, bobId);
  await expectState(bob, 'incoming');
  await alice.click('#hang-up');

  await expectState(bob, 'idle');
  await expect(bob.locator('#status')).toHaveText('Call ended.');
  await expectState(alice, 'idle');
});

test('closing a browser during a call ends it for the other user', async ({ browser }) => {
  const { alice, bob, aliceId, bobId } = await startConnectedCall(browser);

  await holdMedia(alice);
  await bob.context().close();

  await expectState(alice, 'idle');
  await expect(alice.locator('#status')).toHaveText('Call ended.');
  await expectMediaReleased(alice);
  expect(await backendStatus(alice, bobId)).toEqual({ userId: bobId, online: false, inCall: false });
  expect(await backendStatus(alice, aliceId)).toMatchObject({ online: true, inCall: false });
});

test('calling an offline or busy user shows a message and starts nothing', async ({ browser }) => {
  const { bobId } = await startConnectedCall(browser);
  const carol = await signIn(browser, uniqueName('carol'));

  await call(carol, 'nobody-online-here');
  await expect(carol.locator('#status')).toHaveText('nobody-online-here is offline.');
  await expectState(carol, 'idle');

  await call(carol, bobId);
  await expect(carol.locator('#status')).toHaveText(`${bobId} is busy in another call.`);
  await expectState(carol, 'idle');
  expect(await localTracks(carol)).toEqual([]);
});
