// One-to-one video calling with nestjs-realtime-sdk.
//
// Signaling (who calls whom, offer/answer/ICE) goes through the NestJS server over
// Socket.IO. Audio and video go directly between the two browsers over WebRTC.

// Backend URL: the page's own origin, or ?server=http://host:port when the
// frontend is hosted separately (then add this page's origin to CORS_ORIGINS).
const SERVER_URL = new URLSearchParams(location.search).get('server') ?? location.origin;
const RING_TIMEOUT_MS = 30_000;
const TOKEN_KEY = 'example01.session';

const $ = (id) => document.getElementById(id);
const ui = {
  connection: $('connection'),
  loginForm: $('login-form'),
  username: $('username'),
  me: $('me'),
  signOut: $('sign-out'),
  callForm: $('call-form'),
  callee: $('callee'),
  incomingText: $('incoming-text'),
  accept: $('accept'),
  reject: $('reject'),
  status: $('status'),
  remoteVideo: $('remote-video'),
  localVideo: $('local-video'),
  toggleMic: $('toggle-mic'),
  toggleCamera: $('toggle-camera'),
  hangUp: $('hang-up'),
};

const session = {
  token: null,
  userId: null,
  socket: null,
  iceServers: [],
};

/**
 * The call this tab is part of.
 * role: 'caller' | 'callee'. A callee is "accepted" once this tab pressed Accept;
 * other tabs of the same user see call-accepted too and must step aside.
 */
let call = null;
/** Callee this tab asked to call, until the server answers with outgoing-call. */
let pendingCallee = null;
/** Callee of a call hung up before the server confirmed it; ended as soon as it exists. */
let cancelledCallee = null;
let localStream = null;
let peer = null;
let pendingCandidates = [];
let ringTimer = null;

// UI helpers

function setState(state) {
  document.body.dataset.state = state;
}

function showStatus(message) {
  ui.status.textContent = message;
}

function setConnection(online) {
  ui.connection.dataset.online = String(online);
  ui.connection.textContent = online ? 'Connected' : 'Offline';
}

function setToggle(button, pressed, pressedLabel, normalLabel) {
  button.setAttribute('aria-pressed', String(pressed));
  button.textContent = pressed ? pressedLabel : normalLabel;
}

// HTTP

async function api(path, options = {}) {
  const headers = { 'content-type': 'application/json' };
  if (session.token) {
    headers.authorization = `Bearer ${session.token}`;
  }
  let response;
  try {
    response = await fetch(`${SERVER_URL}${path}`, { ...options, headers });
  } catch {
    throw new Error(`Cannot reach the backend at ${SERVER_URL}. Is it running, and is ${location.origin} in CORS_ORIGINS?`);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body.message ?? `Request failed (${response.status})`);
  }
  return body;
}

// Sign in / out

async function signIn(username) {
  const { token, userId } = await api('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username }),
  });
  // sessionStorage is per tab, so two tabs of one browser can be two users.
  sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ token, userId }));
  await startSession(token, userId);
}

async function startSession(token, userId) {
  session.token = token;
  session.userId = userId;
  ui.me.textContent = userId;
  session.iceServers = (await api('/config/ice-servers')).iceServers;
  connectSocket();
  setState('idle');
  showStatus('');
}

function signOut(message = '') {
  endCallLocally();
  session.socket?.disconnect();
  session.socket = null;
  session.token = null;
  session.userId = null;
  sessionStorage.removeItem(TOKEN_KEY);
  setConnection(false);
  setState('signed-out');
  showStatus(message);
}

// Socket.IO

function connectSocket() {
  // `io` comes from /socket.io/socket.io.js, served by the backend.
  const socket = io(SERVER_URL, { auth: { token: session.token } });
  session.socket = socket;

  socket.on('connect', () => setConnection(true));
  socket.on('disconnect', () => {
    setConnection(false);
    if (call || pendingCallee) {
      endCallLocally('Connection to the server was lost, so the call ended.');
    }
  });
  socket.on('connect_error', (error) => {
    setConnection(false);
    if (error.message === 'unauthorized') {
      signOut('Your session expired. Please sign in again.');
    }
  });

  socket.on('outgoing-call', onOutgoingCall);
  socket.on('incoming-call', onIncomingCall);
  socket.on('call-accepted', onCallAccepted);
  socket.on('call-rejected', ({ callId }) => {
    if (isCurrentCall(callId)) endCallLocally(`${call.peerId} declined the call.`);
  });
  socket.on('call-ended', ({ callId }) => {
    if (isCurrentCall(callId)) endCallLocally('Call ended.');
  });
  socket.on('offer', onOffer);
  socket.on('answer', onAnswer);
  socket.on('ice-candidate', onRemoteCandidate);
  socket.on('call-error', onCallError);
  socket.on('signaling-error', onSignalingError);
}

function emit(event, payload) {
  session.socket?.emit(event, payload);
}

function isCurrentCall(callId) {
  return call !== null && call.callId === callId;
}

// Starting a call

async function startCall(calleeId) {
  if (calleeId === session.userId) {
    showStatus('You cannot call yourself. Open another window and sign in as someone else.');
    return;
  }
  try {
    const status = await api(`/users/${encodeURIComponent(calleeId)}/status`);
    if (!status.online) {
      showStatus(`${calleeId} is offline.`);
      return;
    }
    if (status.inCall) {
      showStatus(`${calleeId} is busy in another call.`);
      return;
    }
    await openLocalMedia();
  } catch (error) {
    showStatus(error.message);
    return;
  }

  pendingCallee = calleeId;
  setState('calling');
  showStatus(`Calling ${calleeId}…`);
  emit('start-call', { calleeId, callType: 'video' });
}

function onOutgoingCall({ callId, calleeId }) {
  if (cancelledCallee === calleeId) {
    cancelledCallee = null;
    emit('end-call', { callId });
    return;
  }
  // Every tab of the caller gets this event; only the tab that pressed "Call" owns it.
  if (pendingCallee !== calleeId || call) return;
  pendingCallee = null;
  call = { callId, peerId: calleeId, role: 'caller' };
  ringTimer = setTimeout(() => {
    emit('end-call', { callId });
    endCallLocally(`${calleeId} did not answer.`);
  }, RING_TIMEOUT_MS);
}

// Receiving a call

function onIncomingCall({ callId, callerId, callType }) {
  if (call || pendingCallee) return; // this tab is busy; the server already rejects real overlaps
  call = { callId, peerId: callerId, role: 'callee', accepted: false };
  ui.incomingText.textContent = `${callerId} is calling you (${callType}).`;
  setState('incoming');
  showStatus('');
}

async function acceptIncomingCall() {
  if (!call || call.role !== 'callee') return;
  try {
    await openLocalMedia();
  } catch (error) {
    emit('reject-call', { callId: call.callId });
    endCallLocally(error.message);
    return;
  }
  call.accepted = true;
  setState('connecting');
  showStatus('Connecting…');
  emit('accept-call', { callId: call.callId });
}

function rejectIncomingCall() {
  if (!call || call.role !== 'callee') return;
  emit('reject-call', { callId: call.callId });
  endCallLocally('');
}

// WebRTC

async function onCallAccepted({ callId }) {
  if (!isCurrentCall(callId)) return;

  if (call.role === 'callee' && !call.accepted) {
    endCallLocally('Answered on another device.');
    return;
  }

  clearTimeout(ringTimer);
  setState('connecting');
  showStatus('Connecting…');
  createPeerConnection();

  // The caller makes the offer; the callee waits for it.
  if (call.role === 'caller') {
    try {
      await peer.setLocalDescription(await peer.createOffer());
      emit('offer', { callId, sdp: toInit(peer.localDescription) });
    } catch (error) {
      failCall(`Could not start the media connection: ${error.message}`);
    }
  }
}

function createPeerConnection() {
  peer = new RTCPeerConnection({ iceServers: session.iceServers });
  pendingCandidates = [];

  for (const track of localStream.getTracks()) {
    peer.addTrack(track, localStream);
  }

  peer.ontrack = ({ streams }) => {
    ui.remoteVideo.srcObject = streams[0];
  };
  peer.onicecandidate = ({ candidate }) => {
    if (candidate && call) {
      emit('ice-candidate', { callId: call.callId, candidate: candidate.toJSON() });
    }
  };
  peer.onconnectionstatechange = () => {
    if (!peer) return;
    switch (peer.connectionState) {
      case 'connected':
        setState('in-call');
        showStatus(`In a call with ${call.peerId}.`);
        break;
      case 'disconnected':
        showStatus('Media connection interrupted, trying to recover…');
        break;
      case 'failed':
        failCall('The media connection failed. The two browsers could not reach each other (see TURN in the README).');
        break;
    }
  };
}

async function onOffer({ callId, sdp }) {
  if (!isCurrentCall(callId) || call.role !== 'callee' || !peer) return;
  try {
    await peer.setRemoteDescription(sdp);
    await flushPendingCandidates();
    await peer.setLocalDescription(await peer.createAnswer());
    emit('answer', { callId, sdp: toInit(peer.localDescription) });
  } catch (error) {
    failCall(`Could not answer the media offer: ${error.message}`);
  }
}

async function onAnswer({ callId, sdp }) {
  if (!isCurrentCall(callId) || call.role !== 'caller' || !peer) return;
  try {
    await peer.setRemoteDescription(sdp);
    await flushPendingCandidates();
  } catch (error) {
    failCall(`Could not apply the media answer: ${error.message}`);
  }
}

async function onRemoteCandidate({ callId, candidate }) {
  if (!isCurrentCall(callId) || !peer) return;
  // Candidates can arrive before the remote description; keep them until it is set.
  if (!peer.remoteDescription) {
    pendingCandidates.push(candidate);
    return;
  }
  try {
    await peer.addIceCandidate(candidate);
  } catch (error) {
    console.warn('Ignoring ICE candidate:', error);
  }
}

async function flushPendingCandidates() {
  const candidates = pendingCandidates;
  pendingCandidates = [];
  for (const candidate of candidates) {
    await peer.addIceCandidate(candidate).catch((error) => console.warn('Ignoring ICE candidate:', error));
  }
}

function toInit(description) {
  return { type: description.type, sdp: description.sdp };
}

// Media

async function openLocalMedia() {
  if (localStream) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Camera access needs https:// or http://localhost.');
  }
  try {
    localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
  } catch (error) {
    throw new Error(`Camera or microphone unavailable: ${error.message}`);
  }
  ui.localVideo.srcObject = localStream;
}

function toggleTrack(kind, button, pressedLabel, normalLabel) {
  const track = localStream?.getTracks().find((t) => t.kind === kind);
  if (!track) return;
  track.enabled = !track.enabled;
  setToggle(button, !track.enabled, pressedLabel, normalLabel);
}

// Ending a call

function hangUp() {
  if (call) {
    emit('end-call', { callId: call.callId });
  } else if (pendingCallee) {
    cancelledCallee = pendingCallee; // the server has not sent the callId yet
  }
  endCallLocally('Call ended.');
}

/** Tells the server to end the call (the other side gets call-ended), then cleans up here. */
function failCall(message) {
  if (call) {
    emit('end-call', { callId: call.callId });
  }
  endCallLocally(message);
}

/** Releases everything this tab holds for the call: timer, peer connection, camera and mic. */
function endCallLocally(message) {
  clearTimeout(ringTimer);
  ringTimer = null;
  if (peer) {
    peer.onconnectionstatechange = null;
    peer.close();
    peer = null;
  }
  pendingCandidates = [];
  localStream?.getTracks().forEach((track) => track.stop());
  localStream = null;
  ui.localVideo.srcObject = null;
  ui.remoteVideo.srcObject = null;
  setToggle(ui.toggleMic, false, 'Unmute', 'Mute');
  setToggle(ui.toggleCamera, false, 'Camera on', 'Camera off');
  call = null;
  pendingCallee = null;
  if (session.userId) {
    setState('idle');
  }
  if (message !== undefined) {
    showStatus(message);
  }
}

// Server errors

const CALL_ERROR_TEXT = {
  'caller-busy': 'You are already in a call.',
  'callee-busy': 'That user is busy in another call.',
  'call-not-found': 'That call no longer exists.',
  'invalid-call-state': 'That call already ended or was answered.',
  unauthorized: 'You are not allowed to do that.',
  'concurrent-modification': 'The call changed at the same time. Please try again.',
  'invalid-payload': 'The request was not valid.',
};

function onCallError({ callId, reason, message }) {
  console.warn('call-error', reason, message);
  const text = CALL_ERROR_TEXT[reason] ?? message;
  // start-call errors have no callId; they belong to the call this tab is starting.
  if ((!callId && pendingCallee) || isCurrentCall(callId)) {
    endCallLocally(text);
  } else {
    showStatus(text);
  }
}

function onSignalingError({ callId, reason, message }) {
  console.warn('signaling-error', reason, message);
  if (isCurrentCall(callId)) {
    endCallLocally(`Signaling failed: ${message}`);
  }
}

// Wiring

ui.loginForm.addEventListener('submit', (event) => {
  event.preventDefault();
  signIn(ui.username.value.trim()).catch((error) => showStatus(error.message));
});
ui.signOut.addEventListener('click', () => signOut(''));
ui.callForm.addEventListener('submit', (event) => {
  event.preventDefault();
  startCall(ui.callee.value.trim());
});
ui.accept.addEventListener('click', acceptIncomingCall);
ui.reject.addEventListener('click', rejectIncomingCall);
ui.hangUp.addEventListener('click', hangUp);
ui.toggleMic.addEventListener('click', () => toggleTrack('audio', ui.toggleMic, 'Unmute', 'Mute'));
ui.toggleCamera.addEventListener('click', () => toggleTrack('video', ui.toggleCamera, 'Camera on', 'Camera off'));
window.addEventListener('pagehide', () => session.socket?.disconnect());

// Read-only hooks for the automated browser test (e2e/). Not needed by the app.
window.demo = {
  get state() {
    return document.body.dataset.state;
  },
  get connectionState() {
    return peer?.connectionState ?? null;
  },
  localTracks() {
    return localStream?.getTracks().map((t) => ({ kind: t.kind, enabled: t.enabled, readyState: t.readyState })) ?? [];
  },
  /** The live camera/microphone tracks and peer connection, so a test can check they are released later. */
  holdMediaForCheck() {
    window.heldMedia = { tracks: localStream?.getTracks() ?? [], peer };
  },
  async inboundBytes() {
    const totals = { audio: 0, video: 0 };
    if (!peer) return totals;
    (await peer.getStats()).forEach((report) => {
      if (report.type === 'inbound-rtp' && report.kind in totals) {
        totals[report.kind] += report.bytesReceived ?? 0;
      }
    });
    return totals;
  },
};

// Start

async function loadSocketIoClient() {
  if (window.io) return;
  await new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `${SERVER_URL}/socket.io/socket.io.js`;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Cannot reach the backend at ${SERVER_URL}`));
    document.head.append(script);
  });
}

async function main() {
  try {
    await loadSocketIoClient();
  } catch (error) {
    showStatus(error.message);
    return;
  }
  const saved = JSON.parse(sessionStorage.getItem(TOKEN_KEY) ?? 'null');
  if (saved) {
    await startSession(saved.token, saved.userId).catch(() => signOut('Please sign in again.'));
  }
}

main();
