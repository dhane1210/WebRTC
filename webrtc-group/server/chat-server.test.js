const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const path = require('node:path');
const { test } = require('node:test');
const { WebSocket } = require('ws'); // Already installed by Socket.IO.
const { createChatServer } = require('./chat-server');
const { io: connect } = require(path.resolve(path.dirname(require.resolve('socket.io')),
  '../client-dist/socket.io.js'));

const room = 'community-7';
const other = 'community-8';

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

async function fixture(t, upstreamTimeoutMs = 1000) {
  const ids = { alice: 1, bob: 2 };
  const requests = [];
  const sockets = [];
  const members = new Map([[room, new Set(['alice', 'bob'])], [other, new Set(['alice', 'bob'])]]);
  const state = { requests, members, history: null, post: null };
  const spring = http.createServer(async (req, res) => {
    const token = req.headers.authorization?.replace(/^Bearer /, '');
    const parts = [];
    for await (const chunk of req) parts.push(chunk);
    const body = parts.length ? JSON.parse(Buffer.concat(parts)) : undefined;
    requests.push({ method: req.method, url: req.url, token, body });
    function reply(status, data) {
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    }
    if (!Object.hasOwn(ids, token)) return reply(401, {});
    if (req.url === '/api/users/me') return reply(200, { id: ids[token], username: token });
    if (req.url.startsWith('/api/chat/room/')) {
      const key = req.url.split('/').at(-1);
      const override = await state.history?.(token, key);
      if (override) return reply(...override);
      return members.get(key)?.has(token) ? reply(200, []) : reply(403, {});
    }
    if (req.url === '/api/chat/message' && req.method === 'POST') {
      const override = await state.post?.(token, body);
      if (override) return reply(...override);
      if (!members.get(body.roomId)?.has(token)) return reply(403, {});
      return reply(200, {
        id: 42, roomId: body.roomId, userId: ids[token], username: `Spring ${token}`,
        message: body.message, timestamp: '2026-12-07T00:00:00Z', communityId: Number(body.roomId.slice(10)),
      });
    }
    reply(404, {});
  });
  const springBaseUrl = await listen(spring);
  const { server, io } = createChatServer({ springBaseUrl, upstreamTimeoutMs });
  const url = await listen(server);
  t.after(async () => {
    sockets.forEach((socket) => socket.disconnect());
    await io.close();
    await new Promise((resolve) => {
      spring.close(resolve);
      spring.closeAllConnections();
    });
  });
  state.url = url;
  state.io = io;
  state.client = (token) => {
    const socket = connect(url, {
      auth: { token }, autoConnect: false, reconnection: false, transports: ['websocket'],
    });
    sockets.push(socket);
    return socket;
  };
  state.open = async (token) => {
    const socket = state.client(token);
    const ready = once(socket, 'connect');
    socket.connect();
    await ready;
    return socket;
  };
  return state;
}

const join = (socket, roomID = room) => socket.timeout(1500).emitWithAck('join chat room', { roomID });
const send = (socket, payload = { roomID: room, message: 'Hello' }) =>
  socket.timeout(1500).emitWithAck('send chat message', payload);
const fail = (code) => ({ success: false, code });

test('validates handshake JWT and enforces the origin on polling and WebSocket', { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  for (const token of [undefined, 'invalid']) {
    const client = f.client(token);
    const rejected = once(client, 'connect_error');
    client.connect();
    assert.equal((await rejected)[0].data.code, 'UNAUTHORIZED');
  }
  await f.open('alice');
  assert.deepEqual(f.requests.map(({ url, token }) => [url, token]),
    [['/api/users/me', 'invalid'], ['/api/users/me', 'alice']]);
  const polling = `${f.url}/socket.io/?EIO=4&transport=polling`;
  for (const [origin, status] of [['http://localhost:5173', 200], ['https://other.example', 403]]) {
    const response = await fetch(polling, { headers: { Origin: origin } });
    assert.equal(response.status, status);
    await response.text();
  }
  const ws = new WebSocket(`${f.url.replace('http:', 'ws:')}/socket.io/?EIO=4&transport=websocket`,
    { origin: 'https://other.example' });
  const [error] = await once(ws, 'error');
  assert.match(error.message, /Unexpected server response: 400/);
});

test('validates rooms, gates sends and supersedes a delayed join', { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  const alice = await f.open('alice');
  for (const key of ['community-0', 'community-07', 'community-7\n', 'COMMUNITY-7',
    'community-9223372036854775808', 'private']) {
    assert.deepEqual(await join(alice, key), fail('INVALID_PAYLOAD'));
  }
  assert.deepEqual(await join(alice, 'community-9223372036854775807'), fail('FORBIDDEN'));
  assert.deepEqual(await send(alice), fail('NOT_JOINED'));

  const entered = deferred();
  const release = deferred();
  f.history = async (_token, key) => {
    if (key !== room) return;
    entered.resolve();
    await release.promise;
  };
  const first = join(alice);
  await entered.promise;
  assert.deepEqual(await join(alice, other), { success: true, roomID: other });
  release.resolve();
  assert.deepEqual(await first, fail('JOIN_SUPERSEDED'));
  assert.deepEqual(await send(alice), fail('NOT_JOINED'));
  assert.deepEqual(await join(alice, 'community-9'), fail('FORBIDDEN'));
  assert.deepEqual(await send(alice, { roomID: other, message: 'Hello' }), fail('NOT_JOINED'));
  assert.equal(f.requests.some(({ method }) => method === 'POST'), false);
});

test('persists once using the caller JWT and returns the Spring DTO to verified sockets', { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  const alice = await f.open('alice');
  const bob = await f.open('bob');
  await join(alice);
  await join(bob);
  const echo = once(alice, 'chat message');
  const live = once(bob, 'chat message');
  const message = '  Hello 🌱  ';
  const result = await send(alice, { roomID: room, message, userId: 2, username: 'Forged' });
  const expected = {
    id: 42, roomId: room, userId: 1, username: 'Spring alice',
    message, timestamp: '2026-12-07T00:00:00Z', communityId: 7,
  };
  assert.deepEqual(result, { success: true, message: expected });
  assert.deepEqual(await echo, [expected]);
  assert.deepEqual(await live, [expected]);
  assert.deepEqual(f.requests.filter(({ method }) => method === 'POST'), [
    { method: 'POST', url: '/api/chat/message', token: 'alice', body: { roomId: room, message } },
  ]);
  assert.equal(f.requests.filter(({ url, token }) => url.endsWith(room) && token === 'bob').length, 2);
  const oldHistory = await fetch(`${f.url}/api/chat/${room}`);
  assert.equal(oldHistory.status, 404);
  await oldHistory.text();
});

test('returns acknowledgement failures without delivery or automatic write retries', { timeout: 5000 }, async (t) => {
  const f = await fixture(t, 300);
  const alice = await f.open('alice');
  await join(alice);
  const seen = [];
  alice.on('chat message', (message) => seen.push(message));
  for (const message of ['', ' \t', '🌱'.repeat(1001), 1]) {
    assert.deepEqual(await send(alice, { roomID: room, message }), fail('INVALID_PAYLOAD'));
  }
  f.post = () => [503, {}];
  assert.deepEqual(await send(alice), fail('UPSTREAM_ERROR'));
  f.post = () => [200, { id: 42 }];
  assert.deepEqual(await send(alice), fail('UPSTREAM_ERROR'));
  const release = deferred();
  f.post = () => release.promise;
  assert.deepEqual(await send(alice), fail('UPSTREAM_ERROR'));
  release.resolve([503, {}]);
  f.post = null;
  f.members.get(room).delete('alice');
  assert.deepEqual(await send(alice), fail('FORBIDDEN'));
  assert.deepEqual(await send(alice), fail('NOT_JOINED'));
  assert.equal(f.requests.filter(({ method }) => method === 'POST').length, 4);
  assert.deepEqual(seen, []);
});

test('evicts removed members and suppresses unverified live delivery', { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  const alice = await f.open('alice');
  const bob = await f.open('bob');
  await join(alice);
  await join(bob);
  const seen = [];
  bob.on('chat message', (message) => seen.push(message));

  const failedCheck = deferred();
  f.history = (token) => {
    if (token === 'bob') {
      failedCheck.resolve();
      return [200, {}];
    }
  };
  const echo = once(alice, 'chat message');
  assert.equal((await send(alice)).success, true);
  await failedCheck.promise;
  await echo;

  f.history = null;
  f.members.get(room).delete('bob');
  const evicted = once(f.io.sockets.adapter, 'leave-room');
  assert.equal((await send(alice)).success, true);
  assert.deepEqual(await evicted, [room, bob.id]);
  assert.deepEqual(await send(bob), fail('NOT_JOINED'));
  assert.deepEqual(await join(bob), fail('FORBIDDEN'));
  assert.deepEqual(seen, []);
});

test('a delayed recipient check cannot deliver after the socket switches rooms', { timeout: 5000 }, async (t) => {
  const f = await fixture(t, 300);
  const alice = await f.open('alice');
  const bob = await f.open('bob');
  await join(alice);
  await join(bob);
  const started = deferred();
  const release = deferred();
  f.history = async (token, key) => {
    if (token !== 'bob' || key !== room) return;
    started.resolve();
    await release.promise;
    return [200, []];
  };
  const seen = [];
  bob.on('chat message', (message) => seen.push(message));
  assert.equal((await send(alice)).success, true);
  await started.promise;
  assert.equal((await join(bob, other)).success, true);
  release.resolve();
  // Let the successful stale HTTP response complete before checking for leakage.
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.deepEqual(seen, []);
});
