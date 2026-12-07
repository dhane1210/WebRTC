const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { Server } = require('socket.io');

const ROOM_LIMIT = 4;
const ROOM_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_SDP_BYTES = 64 * 1024;

function validKey(value) {
  return typeof value === 'string' && value.length === 36 && ROOM_KEY.test(value);
}

function readId(source) {
  return typeof source === 'string' && /^[1-9][0-9]{0,18}$/.test(source) && BigInt(source) <= 9223372036854775807n
    ? source : null;
}

function createSignalingServer({
  springBaseUrl = 'http://localhost:8080',
  allowedOrigin = 'http://localhost:5173',
  upstreamTimeoutMs = 5000,
  authorizationIntervalMs = 30000,
} = {}) {
  const spring = new URL(springBaseUrl);
  if (!['http:', 'https:'].includes(spring.protocol) || spring.username || spring.password) {
    throw new Error('Invalid SPRING_BASE_URL');
  }
  const frontend = new URL(allowedOrigin);
  if (!['http:', 'https:'].includes(frontend.protocol) || frontend.origin !== allowedOrigin) {
    throw new Error('Invalid SIGNALING_ALLOWED_ORIGIN');
  }

  const server = http.createServer((request, response) => {
    if (request.method === 'GET' && request.url === '/healthz') {
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('ok\n');
      return;
    }
    response.writeHead(404).end();
  });
  const io = new Server(server, {
    cors: { origin: allowedOrigin, methods: ['GET', 'POST'], credentials: true },
    allowRequest: (request, callback) => {
      const { origin } = request.headers;
      callback(null, origin === undefined || origin === allowedOrigin);
    },
  });
  const rooms = new Map();
  let authorizationTimer;
  let sweepRunning = false;

  async function getSpring(path, token) {
    try {
      const response = await fetch(new URL(path, spring), {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(upstreamTimeoutMs),
        redirect: 'error',
      });
      if (response.status !== 200) {
        await response.body?.cancel();
        if (response.status === 401) return { code: 'UNAUTHORIZED' };
        if ([403, 404].includes(response.status)) return { code: 'FORBIDDEN' };
        return { code: 'UPSTREAM_ERROR' };
      }
      // Use Spring's exact Long IDs for comparisons and numeric route segments.
      const data = JSON.parse(await response.text(), (key, value, context) => {
        if (!['id', 'communityId'].includes(key)) return value;
        return typeof value === 'number' ? readId(context.source) : null;
      });
      return { data };
    } catch {
      return { code: 'UPSTREAM_ERROR' };
    }
  }

  async function authorizeMeeting(roomID, { token, accountId }) {
    const meeting = await getSpring(`/api/meetings/${roomID}`, token);
    if (meeting.code) return meeting;
    const dto = meeting.data;
    if (dto?.meetingId !== roomID || !readId(dto.id) || !readId(dto.communityId) ||
        typeof dto.isActive !== 'boolean') return { code: 'UPSTREAM_ERROR' };
    if (!dto.isActive) return { code: 'FORBIDDEN' };

    const results = await Promise.all([
      getSpring(`/api/meetings/${dto.id}/attendees`, token),
      getSpring('/api/communities/joined', token),
      getSpring('/api/communities/mine', token),
    ]);
    const [attendees, joined, created] = results.map(({ data, code }) => {
      if (code) return { code };
      return Array.isArray(data) && data.every((row) => readId(row?.id))
        ? { data } : { code: 'UPSTREAM_ERROR' };
    });
    const attendee = attendees.data?.find(({ id }) => accountId === id);
    if (attendees.code === 'FORBIDDEN' || (attendees.data && !attendee) ||
        results.some(({ code }) => code === 'UNAUTHORIZED')) return { code: 'FORBIDDEN' };

    const hasCommunity = [joined, created].some(({ data }) =>
      data?.some(({ id }) => id === dto.communityId));
    if (!hasCommunity && [joined, created].every(({ data, code }) => data || code === 'FORBIDDEN')) {
      return { code: 'FORBIDDEN' };
    }
    if (!attendee || !hasCommunity || typeof attendee.username !== 'string') {
      return { code: 'UPSTREAM_ERROR' };
    }
    return { username: attendee.username };
  }

  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    const result = typeof token === 'string' && /^[\x21-\x7e]+$/.test(token)
      ? await getSpring('/api/users/me', token) : { code: 'UNAUTHORIZED' };
    const accountId = readId(result.data?.id);
    if (!accountId) {
      const code = ['UNAUTHORIZED', 'FORBIDDEN'].includes(result.code) ? 'UNAUTHORIZED' : 'UPSTREAM_ERROR';
      const error = new Error(code);
      error.data = { code };
      return next(error);
    }
    Object.assign(socket.data, { token, accountId, generation: 0, peer: null });
    next();
  });

  function current(peer) {
    return peer.socket.connected && peer.socket.data.peer === peer;
  }

  function leave(socket) {
    const peer = socket.data.peer;
    socket.data.generation++;
    socket.data.peer = null;
    if (!peer) return;

    const room = rooms.get(peer.roomID);
    room.delete(peer.id);
    peer.offers.clear();
    for (const other of room.values()) {
      other.offers.delete(peer.id);
      other.socket.emit('user left', peer.id);
    }
    if (!room.size) rooms.delete(peer.roomID);
    if (!rooms.size) {
      clearTimeout(authorizationTimer);
      authorizationTimer = undefined;
    }
  }

  function recheck(peer) {
    if (!peer.authorization) {
      peer.authorization = authorizeMeeting(peer.roomID, peer.socket.data)
        .then((result) => {
          if (current(peer) && ['FORBIDDEN', 'UNAUTHORIZED'].includes(result.code)) {
            peer.socket.disconnect(true);
          }
          return result;
        })
        .finally(() => { peer.authorization = null; });
    }
    return peer.authorization;
  }

  function scheduleSweep() {
    if (!rooms.size || authorizationTimer || sweepRunning) return;
    authorizationTimer = setTimeout(async () => {
      authorizationTimer = undefined;
      sweepRunning = true;
      try {
        const peers = [...rooms.values()].flatMap((room) => [...room.values()]);
        await Promise.all(peers.map(recheck));
      } finally {
        sweepRunning = false;
        scheduleSweep();
      }
    }, authorizationIntervalMs);
    authorizationTimer.unref();
  }

  function ack(callback, result) {
    if (typeof callback === 'function') callback(result);
  }

  function fail(callback, code) {
    ack(callback, { success: false, code });
  }

  io.on('connection', (socket) => {
    socket.on('join room', async (payload, callback) => {
      const roomID = payload?.roomID;
      if (!validKey(roomID)) return fail(callback, 'INVALID_PAYLOAD');
      if (socket.data.peer?.roomID === roomID) return fail(callback, 'ALREADY_JOINED');
      leave(socket);
      const { generation, accountId } = socket.data;
      const stillJoining = () => socket.connected && socket.data.generation === generation;
      const access = await authorizeMeeting(roomID, socket.data);
      if (!stillJoining()) return fail(callback, 'JOIN_SUPERSEDED');
      if (access.code) return fail(callback, access.code === 'UNAUTHORIZED' ? 'FORBIDDEN' : access.code);

      // Verify roster entries before exposing them. If a concurrent join changes
      // the room, check the newcomers too before admitting this socket.
      const checked = new Map();
      let existing;
      while (true) {
        existing = [...(rooms.get(roomID)?.values() ?? [])];
        const unchecked = existing.filter((peer) => !checked.has(peer));
        if (!unchecked.length) break;
        await Promise.all(unchecked.map(async (peer) => checked.set(peer, await recheck(peer))));
        if (!stillJoining()) return fail(callback, 'JOIN_SUPERSEDED');
      }
      if (existing.some((peer) => peer.socket.data.accountId === accountId)) {
        return fail(callback, 'ALREADY_JOINED');
      }
      if (existing.length >= ROOM_LIMIT) return fail(callback, 'ROOM_FULL');
      if (existing.some((peer) => checked.get(peer).code)) return fail(callback, 'UPSTREAM_ERROR');

      const peer = { id: randomUUID(), username: access.username, roomID, socket, offers: new Set() };
      const room = rooms.get(roomID) ?? new Map();
      room.set(peer.id, peer);
      rooms.set(roomID, room);
      socket.data.peer = peer;
      scheduleSweep();
      socket.emit('all users', existing.map(({ id, username }) => ({ id, username })));
      ack(callback, { success: true, roomID, peerID: peer.id });
    });

    async function relay(targetID, input, type, callback) {
      if (!validKey(targetID) || input?.type !== type || typeof input.sdp !== 'string' ||
          !input.sdp.trim() || Buffer.byteLength(input.sdp) > MAX_SDP_BYTES) {
        return fail(callback, 'INVALID_PAYLOAD');
      }
      const sender = socket.data.peer;
      if (!sender) return fail(callback, 'NOT_JOINED');
      const target = rooms.get(sender.roomID)?.get(targetID);
      if (!target || target === sender) return fail(callback, 'INVALID_TARGET');
      const answer = type === 'answer';
      if (answer && !target.offers.has(sender.id)) return fail(callback, 'NO_PENDING_OFFER');

      const checks = await Promise.all([recheck(sender), recheck(target)]);
      if (checks.some(({ code }) => code === 'FORBIDDEN' || code === 'UNAUTHORIZED')) {
        return fail(callback, 'FORBIDDEN');
      }
      if (checks.some(({ code }) => code)) return fail(callback, 'UPSTREAM_ERROR');
      if (!current(sender)) return fail(callback, 'NOT_JOINED');
      if (!current(target)) return fail(callback, 'INVALID_TARGET');

      const signal = { type, sdp: input.sdp };
      if (answer) {
        if (!target.offers.delete(sender.id)) return fail(callback, 'NO_PENDING_OFFER');
        target.socket.emit('receiving returned signal', { id: sender.id, signal });
      } else {
        if (sender.offers.has(target.id) || target.offers.has(sender.id)) {
          return fail(callback, 'INVALID_PAYLOAD');
        }
        sender.offers.add(target.id);
        target.socket.emit('user joined', {
          callerID: sender.id, username: checks[0].username, signal,
        });
      }
      ack(callback, { success: true });
    }

    socket.on('sending signal', (payload, callback) =>
      relay(payload?.userToSignal, payload?.signal, 'offer', callback));
    socket.on('returning signal', (payload, callback) =>
      relay(payload?.callerID, payload?.signal, 'answer', callback));
    socket.on('disconnect', () => leave(socket));
  });

  return { server, io };
}

if (require.main === module) {
  require('dotenv').config({ quiet: true });
  const { server } = createSignalingServer({
    springBaseUrl: process.env.SPRING_BASE_URL,
    allowedOrigin: process.env.SIGNALING_ALLOWED_ORIGIN,
  });
  const port = Number(process.env.PORT ?? 8000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
  const host = process.env.SIGNALING_BIND_ADDRESS || '127.0.0.1';
  server.listen(port, host, () => console.log(`Signaling server listening on ${host}:${port}`));
}

module.exports = { createSignalingServer };
