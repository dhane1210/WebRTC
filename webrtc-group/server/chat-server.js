const http = require('node:http');
const { Server } = require('socket.io');

const ROOM_PATTERN = /^community-([1-9][0-9]{0,18})$/;
const MAX_ID = 9223372036854775807n;

function validRoom(roomID) {
  const match = typeof roomID === 'string' && ROOM_PATTERN.exec(roomID);
  return Boolean(match && match[0] === roomID && BigInt(match[1]) <= MAX_ID);
}

function validMessage(message) {
  // Match Java String.isBlank(), including its exclusions for nonbreaking spaces.
  const javaBlank = /^[\t-\r\x1c-\x1f \u1680\u2000-\u2006\u2008-\u200a\u2028\u2029\u205f\u3000]*$/u;
  return typeof message === 'string' && !javaBlank.test(message) && [...message].length <= 1000;
}

function readId(value) {
  if (typeof value !== 'number' && !JSON.isRawJSON(value)) return null;
  const source = JSON.isRawJSON(value) ? value.rawJSON : String(value);
  return /^[1-9][0-9]{0,18}$/.test(source) && BigInt(source) <= MAX_ID ? source : null;
}

function validDto(dto, roomID, accountId, message) {
  return dto && readId(dto.id) && dto.roomId === roomID &&
    readId(dto.communityId) === roomID.slice('community-'.length) &&
    readId(dto.userId) === accountId && typeof dto.username === 'string' &&
    dto.message === message && typeof dto.timestamp === 'string' &&
    Number.isFinite(Date.parse(dto.timestamp));
}

function createChatServer({
  springBaseUrl = 'http://localhost:8080',
  allowedOrigin = 'http://localhost:5173',
  upstreamTimeoutMs = 5000,
} = {}) {
  const spring = new URL(springBaseUrl);
  if (!['http:', 'https:'].includes(spring.protocol) || spring.username || spring.password) {
    throw new Error('Invalid SPRING_BASE_URL');
  }
  const frontend = new URL(allowedOrigin);
  if (!['http:', 'https:'].includes(frontend.protocol) || frontend.origin !== allowedOrigin) {
    throw new Error('Invalid CHAT_ALLOWED_ORIGIN');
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

  async function requestSpring(path, token, body) {
    try {
      const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
      if (body) headers['Content-Type'] = 'application/json';
      const response = await fetch(new URL(path, spring), {
        method: body ? 'POST' : 'GET',
        headers,
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(upstreamTimeoutMs),
        redirect: 'error',
      });
      if (response.status !== 200) {
        await response.body?.cancel();
        if (response.status === 401) return { code: 'UNAUTHORIZED' };
        if (response.status === 403) return { code: 'FORBIDDEN' };
        return { code: 'UPSTREAM_ERROR' };
      }
      // Preserve Spring Long IDs on the wire even beyond JavaScript's safe integer range.
      const data = JSON.parse(await response.text(), (key, value, context) => {
        if (['id', 'userId', 'communityId'].includes(key) &&
            typeof value === 'number' && !Number.isSafeInteger(value) &&
            /^[1-9][0-9]{0,18}$/.test(context.source)) {
          return JSON.rawJSON(context.source);
        }
        return value;
      });
      return { data };
    } catch {
      return { code: 'UPSTREAM_ERROR' };
    }
  }

  async function checkRoom(roomID, token) {
    const { data, code } = await requestSpring(`/api/chat/room/${roomID}`, token);
    return code || (Array.isArray(data) ? null : 'UPSTREAM_ERROR');
  }

  function rejectConnection(next, code) {
    const error = new Error(code);
    error.data = { code };
    next(error);
  }

  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (typeof token !== 'string' || !token || /[^\x21-\x7e]/.test(token)) {
      return rejectConnection(next, 'UNAUTHORIZED');
    }
    const { data, code } = await requestSpring('/api/users/me', token);
    if (code) return rejectConnection(next, code === 'FORBIDDEN' ? 'UNAUTHORIZED' : code);
    const accountId = data && readId(data.id);
    if (!accountId) return rejectConnection(next, 'UPSTREAM_ERROR');
    Object.assign(socket.data, { token, accountId, generation: 0, roomID: null });
    next();
  });

  function clearRoom(socket) {
    const { roomID } = socket.data;
    socket.data.generation++;
    socket.data.roomID = null;
    if (roomID) socket.leave(roomID);
  }

  function isCurrent(socket, generation, roomID) {
    return socket.connected && socket.data.generation === generation && socket.data.roomID === roomID;
  }

  function evictIfDenied(socket, generation, roomID, code) {
    if ((code === 'UNAUTHORIZED' || code === 'FORBIDDEN') && isCurrent(socket, generation, roomID)) {
      clearRoom(socket);
    }
  }

  async function deliver(recipient, roomID, message) {
    const { generation, token } = recipient.data;
    if (!isCurrent(recipient, generation, roomID)) return;
    const code = await checkRoom(roomID, token);
    if (code) {
      evictIfDenied(recipient, generation, roomID, code);
    } else if (isCurrent(recipient, generation, roomID)) {
      recipient.emit('chat message', message);
    }
  }

  function acknowledge(callback, result) {
    if (typeof callback === 'function') callback(result);
  }

  function fail(callback, code) {
    acknowledge(callback, { success: false, code });
  }

  io.on('connection', (socket) => {
    socket.on('join chat room', async (payload, callback) => {
      const roomID = payload?.roomID;
      if (!validRoom(roomID)) return fail(callback, 'INVALID_PAYLOAD');

      clearRoom(socket);
      const { generation, token } = socket.data;
      const code = await checkRoom(roomID, token);
      if (!isCurrent(socket, generation, null)) return fail(callback, 'JOIN_SUPERSEDED');
      if (code) return fail(callback, code);

      socket.join(roomID);
      socket.data.roomID = roomID;
      acknowledge(callback, { success: true, roomID });
    });

    socket.on('send chat message', async (payload, callback) => {
      const { roomID, message } = payload ?? {};
      if (!validRoom(roomID) || !validMessage(message)) return fail(callback, 'INVALID_PAYLOAD');
      const { accountId, generation, token } = socket.data;
      if (!isCurrent(socket, generation, roomID)) return fail(callback, 'NOT_JOINED');

      const { data, code } = await requestSpring('/api/chat/message', token, { roomId: roomID, message });
      if (code) {
        evictIfDenied(socket, generation, roomID, code);
        return fail(callback, code);
      }
      if (!validDto(data, roomID, accountId, message)) return fail(callback, 'UPSTREAM_ERROR');

      acknowledge(callback, { success: true, message: data });
      const members = io.sockets.adapter.rooms.get(roomID);
      for (const id of members ?? []) {
        const recipient = io.sockets.sockets.get(id);
        if (recipient) void deliver(recipient, roomID, data);
      }
    });
  });

  return { server, io };
}

if (require.main === module) {
  require('dotenv').config({ quiet: true });
  const { server } = createChatServer({
    springBaseUrl: process.env.SPRING_BASE_URL,
    allowedOrigin: process.env.CHAT_ALLOWED_ORIGIN,
  });
  const port = Number(process.env.CHAT_PORT ?? 8001);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid CHAT_PORT');
  const host = process.env.CHAT_BIND_ADDRESS || '127.0.0.1';
  server.listen(port, host, () => console.log(`Chat server listening on ${host}:${port}`));
}

module.exports = { createChatServer };
