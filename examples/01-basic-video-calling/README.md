# Example 01: One-to-One Video Calling

A complete video calling app: a NestJS backend using [`nestjs-realtime-sdk`](https://www.npmjs.com/package/nestjs-realtime-sdk) and a browser client in plain HTML, CSS and JavaScript. Two people sign in, one calls the other, and they talk with camera and microphone.

## 1. What this example demonstrates

- Adding `RealtimeCallingModule` to a NestJS app, with the SDK's `InMemoryCallRepository`.
- A simple login whose identity is **verified** in the Socket.IO handshake, so a client cannot pretend to be another user.
- The full call lifecycle from the browser: call, ring, accept or decline, cancel, hang up.
- WebRTC: offer, answer and ICE candidates relayed by the SDK; audio and video sent directly between the browsers.
- Mute / unmute and camera on / off.
- Unavailable users: the app checks "offline" and "busy" before calling, and a call that nobody answers is cancelled after 30 seconds.
- Cleanup: hanging up, declining, closing the tab or losing the connection releases the camera, the microphone and the peer connection, and the SDK ends the call on the server.
- CORS for hosting the frontend on another origin.

## 2. Architecture

```
 Browser A (alice)                    NestJS backend                    Browser B (bob)
 ┌──────────────┐   HTTP: login,      ┌──────────────────────────┐      ┌──────────────┐
 │ index.html   │   status, ICE cfg   │ AuthController           │      │ index.html   │
 │ app.js       │ ──────────────────▶ │ UsersController          │ ◀──  │ app.js       │
 │              │                     │                          │      │              │
 │              │   Socket.IO:        │ AuthenticatedIoAdapter   │      │              │
 │              │   call events,      │  └ verifies token        │      │              │
 │              │   offer/answer/ICE  │ nestjs-realtime-sdk      │      │              │
 │              │ ◀─────────────────▶ │  ├ SignalingGateway      │ ◀──▶ │              │
 │              │                     │  ├ CallService           │      │              │
 │              │                     │  ├ PresenceService       │      │              │
 │              │                     │  └ InMemoryCallRepository│      │              │
 └──────┬───────┘                     └──────────────────────────┘      └──────┬───────┘
        │                                                                      │
        └──────────────── WebRTC: audio + video, peer to peer ─────────────────┘
```

The backend only coordinates (signaling). Audio and video never pass through it.

| Path | What it does |
|---|---|
| `backend/src/app.module.ts` | Registers the SDK with `RealtimeCallingModule.forRoot({ callRepository: new InMemoryCallRepository() })` |
| `backend/src/auth/auth.service.ts` | Demo login: signs and verifies tokens (HMAC-SHA256, no passwords) |
| `backend/src/auth/authenticated-io.adapter.ts` | Socket.IO adapter: CORS, and replaces `handshake.auth.userId` with the verified user before the SDK reads it |
| `backend/src/users/users.controller.ts` | `GET /users/:id/status` (online, in a call) using the SDK's `PresenceService` and repository; `GET /config/ice-servers` |
| `backend/src/config.ts` | Reads and validates environment variables |
| `frontend/app.js` | Socket.IO client, call flow, WebRTC, media controls, cleanup |
| `backend/test/` | Backend tests: real app, real Socket.IO clients |
| `e2e/` | Two-browser Playwright test with real WebRTC |

**SDK APIs used:** `RealtimeCallingModule.forRoot`, `InMemoryCallRepository`, `PresenceService.isOnline`, `CALL_REPOSITORY_TOKEN` + `ICallRepository.findActiveCallsByUserId`; client events `start-call`, `accept-call`, `reject-call`, `end-call`, `offer`, `answer`, `ice-candidate`; server events `outgoing-call`, `incoming-call`, `call-accepted`, `call-rejected`, `call-ended`, `call-error`, `signaling-error`.

## 3. Prerequisites

- Node.js 20.12 or later (`node --version`)
- A browser with WebRTC: Chrome, Edge, Firefox or Safari
- A camera and microphone, or two browsers on one computer sharing them (see [Troubleshooting](#10-common-errors-and-troubleshooting))

## 4. Installation

```bash
git clone https://github.com/khalidhelmyg/nestjs-realtime-sdk-examples.git
cd nestjs-realtime-sdk-examples/examples/01-basic-video-calling/backend
npm install
```

## 5. Environment configuration

From the `01-basic-video-calling` folder:

```bash
cp .env.example .env
```

Then set at least `AUTH_SECRET`. To generate one:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP and Socket.IO port |
| `AUTH_SECRET` | random per start | Signs login tokens; at least 32 characters. Required when `NODE_ENV=production` |
| `TOKEN_TTL_SECONDS` | `43200` | Login token lifetime (12 hours) |
| `CORS_ORIGINS` | empty | Other origins allowed to use the backend, comma-separated |
| `ICE_SERVERS` | `[]` | STUN/TURN servers as JSON, passed to `RTCPeerConnection` |

`.env` is ignored by git. Never commit it.

## 6. Start the backend

```bash
cd backend
npm run build
npm start
```

You should see:

```
[Bootstrap] Open http://localhost:3000 in two browser windows
```

## 7. Start the frontend

Nothing to start: the backend serves the `frontend/` folder at **http://localhost:3000**.

To host the frontend separately instead (for example on port 5500):

```bash
# in .env
CORS_ORIGINS=http://localhost:5500

# restart the backend, then in another terminal
cd frontend
npx http-server -p 5500
```

Open `http://localhost:5500/?server=http://localhost:3000`. The `server` parameter tells the page where the backend is.

## 8. Test with two users

1. Open http://localhost:3000 in a normal window and sign in as `alice`.
2. Open http://localhost:3000 in a **private window** or another browser and sign in as `bob`. (Two tabs of the same window also work: each tab keeps its own sign-in.)
3. As alice, type `bob` and press **Video call**.
4. Bob sees "alice is calling you (video)". Press **Accept**.
5. Both see and hear each other. Try **Mute** and **Camera off**.
6. Either one presses **Hang up**. Both return to the call form.

Also try:

- Bob presses **Decline**: alice sees "bob declined the call."
- Alice presses **Hang up** while it is still ringing: bob's incoming call disappears.
- Close bob's window during a call: alice's call ends.
- Call a name nobody is signed in with: "… is offline."
- Call someone who is already in a call: "… is busy in another call."

### Automated tests

Backend (real app on a random port, real Socket.IO clients):

```bash
cd backend
npm test
```

Two real browsers, real WebRTC, fake camera and microphone:

```bash
cd e2e
npm install
npx playwright install chromium   # once; or set CHROME_PATH to an installed Chrome
npm test
```

## 9. Expected behavior

| Action | Caller sees | Callee sees | Server |
|---|---|---|---|
| Call | "Calling bob…" | Incoming call with Accept / Decline | Call `ringing` |
| Accept | Remote video | Remote video | Call `active`; offer, answer and ICE relayed |
| Decline | "bob declined the call." | Back to the call form | Call `rejected` |
| No answer for 30 s | "bob did not answer." | Incoming call disappears | Call `ended` (the caller sent `end-call`) |
| Hang up | "Call ended." | "Call ended." | Call `ended` |
| Close a tab | "Call ended." | (tab closed) | The SDK ends the call on disconnect |
| Media connection fails | Error message, call ends | Call ends | The failing side sent `end-call` |

After every ending, the camera light turns off and both users can call again immediately.

## 10. Common errors and troubleshooting

| Problem | Cause and fix |
|---|---|
| "Camera access needs https:// or http://localhost." | Browsers allow the camera only on secure pages. Use `http://localhost`, not your LAN IP. To test from another device, serve the backend over HTTPS (for example through a tunnel such as ngrok or cloudflared). |
| "Camera or microphone unavailable: …" | Permission denied, or another app is using the camera. Allow access in the address bar and close other apps. On one computer, Chrome and Firefox can usually share the camera; two windows of the same browser always can. |
| "Cannot reach the backend at … Is it running, and is … in CORS_ORIGINS?" | The backend is not running, or the page's origin is not in `CORS_ORIGINS`. Add it and restart the backend. |
| "Your session expired. Please sign in again." | The token expired or `AUTH_SECRET` changed (without `AUTH_SECRET`, every restart uses a new secret). Sign in again. |
| "… is offline." | Nobody is signed in with that name right now. Names are case-sensitive. |
| Call connects on one network but stays on "Connecting…" or fails between different networks | The browsers cannot reach each other directly. Add a TURN server to `ICE_SERVERS` (for example coturn, or a hosted TURN service). STUN alone is not enough behind many NATs and firewalls. |
| `EADDRINUSE` when starting | Port 3000 is in use. Set another `PORT` in `.env`. |
| `process.loadEnvFile is not a function` | Node.js is older than 20.12. Upgrade Node. |
| Playwright: "Executable doesn't exist" | Run `npx playwright install chromium`, or set `CHROME_PATH=/path/to/chrome`. |

## Limitations of this example

- **Calls are kept in memory.** They are lost on restart, and only one backend instance is supported. Example 02 uses MongoDB.
- **Login has no passwords.** It shows where identity must be verified, not how to manage users. Use your real authentication (JWT, sessions, OAuth) in its place.
- **The ring timeout runs in the caller's browser.** If the caller closes the tab, the SDK ends the call anyway, but a server-side timeout (Example 02) is more robust.
- **No push notifications.** An offline user cannot be reached. Example 02 adds FCM.
