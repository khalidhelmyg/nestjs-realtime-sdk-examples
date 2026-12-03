# nestjs-realtime-sdk examples

Runnable applications that show how to build calling features with [`nestjs-realtime-sdk`](https://www.npmjs.com/package/nestjs-realtime-sdk), a NestJS module for one-to-one audio and video calls over WebRTC with Socket.IO signaling.

Every example is a complete app with its own README, configuration and tests, and uses the published npm package.

## Examples

| Example | What it shows | Status |
|---|---|---|
| [01 · Basic video calling](./examples/01-basic-video-calling) | NestJS backend + browser client: sign in, call, accept or decline, WebRTC video, mute, camera, hang up, cleanup | Ready |
| 02 · MongoDB + FCM | MongoDB persistence, JWT, push notifications for offline users, call history, server-side ring timeout | Planned |
| 03 · Multi-device calling | One user on several devices: ringing everywhere, answering on one, device disconnects | Planned |
| 04 · Scaled calling | Several NestJS instances with the Socket.IO Redis adapter, and what still needs a shared store | Planned |

**Start with Example 01.** It runs with no database and no external accounts, and the others build on it.

## Quick start

```bash
git clone https://github.com/khalidhelmyg/nestjs-realtime-sdk-examples.git
cd nestjs-realtime-sdk-examples/examples/01-basic-video-calling/backend
npm install
npm run build
npm start
```

Open http://localhost:3000 in two browser windows (one of them private), sign in as two different names, and call.

## How the pieces fit

- **Signaling** (who calls whom, offer, answer, ICE candidates) goes through your NestJS server. The SDK handles it.
- **Media** (audio and video) goes directly between the browsers over WebRTC. It never passes through the server.
- **Your app** provides identity (login), storage (`ICallRepository`) and, optionally, push notifications (`INotificationService`).

## Requirements

- Node.js 20.12 or later
- A WebRTC browser (Chrome, Edge, Firefox, Safari)

## License

[MIT](./LICENSE)
