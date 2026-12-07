const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const { WebSocket } = require('ws');
const { io: connect } = require(path.resolve(path.dirname(require.resolve('socket.io')),
  '../client-dist/socket.io.js'));
const { createSignalingServer } = require('./server');

const ROOM = '01234567-89ab-4def-8123-456789abcdef';
const OTHER = '01234567-89ab-4def-8123-456789abcdee';
const offer = { type: 'offer', sdp: 'v=0\r\n' };
const answer = { ...offer, type: 'answer' };

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

async function fixture(t, options) {
  const accounts = new Map(['host', 'alice', 'bob', 'carol', 'dave', 'outsider']
    .map((name, index) => [name, { id: index + 1, username: `Spring ${name}` }]));
  const members = new Set(['alice', 'bob', 'carol', 'dave']);
  const attendees = new Map([
    [17, new Set(['host', ...members, 'outsider'])], [18, new Set(['alice', 'bob', 'dave'])],
  ]);
  const requests = [];
  const state = { members, attendees, requests, intercept: null, active: true };
  const clients = [];
  const spring = http.createServer(async (req, res) => {
    const token = req.headers.authorization?.slice('Bearer '.length);
    requests.push({ token, url: req.url, method: req.method });
    const account = accounts.get(token);
    function reply(code, json) {
      res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(json));
    }
    if (!account) return reply(401, {});
    const override = await state.intercept?.(token, req.url);
    if (override) return reply(...override);
    if (req.url === '/api/users/me') return reply(200, account);
    if (req.url === '/api/communities/joined') return reply(200, members.has(token) ? [{ id: 7 }] : []);
    if (req.url === '/api/communities/mine') return reply(200, token === 'host' ? [{ id: 7 }] : []);
    for (const [meetingId, id] of [[ROOM, 17], [OTHER, 18]]) {
      if (req.url === `/api/meetings/${meetingId}`) {
        if (token !== 'host' && !members.has(token) && !attendees.get(id).has(token)) return reply(404, {});
        return reply(200, { id, meetingId, communityId: 7, hostId: 1, isActive: state.active });
      }
      if (req.url === `/api/meetings/${id}/attendees`) {
        if (token !== 'host' && !attendees.get(id).has(token)) return reply(403, {});
        return reply(200, [...attendees.get(id)].map((name) => accounts.get(name)));
      }
    }
    reply(404, {});
  });
  const springBaseUrl = await listen(spring);
  const { server, io } = createSignalingServer({ springBaseUrl, ...options });
  state.url = await listen(server);
  t.after(async () => {
    clients.forEach((socket) => socket.disconnect());
    await io.close();
    await new Promise((resolve) => {
      spring.close(resolve);
      spring.closeAllConnections();
    });
  });
  state.client = (token) => {
    const socket = connect(state.url, {
      autoConnect: false, reconnection: false, transports: ['websocket'], auth: { token },
    });
    clients.push(socket);
    return socket;
  };
  state.open = async (token) => {
    const socket = state.client(token);
    const connected = once(socket, 'connect');
    socket.connect();
    await connected;
    return socket;
  };
  return state;
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

const join = (socket, roomID = ROOM) => socket.timeout(2000).emitWithAck('join room', { roomID, username: 'Spoof' });
const sendOffer = (socket, userToSignal) => socket.timeout(2000).emitWithAck('sending signal',
  { userToSignal, signal: offer, callerID: 'spoof', username: 'Spoof' });
const sendAnswer = (socket, callerID) => socket.timeout(2000).emitWithAck('returning signal',
  { callerID, signal: answer });
const fail = (code) => ({ success: false, code });

test('authenticates JWTs and enforces origin for polling and WebSocket', { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  for (const token of [undefined, 'bad']) {
    const client = f.client(token);
    const rejected = once(client, 'connect_error');
    client.connect();
    assert.equal((await rejected)[0].data.code, 'UNAUTHORIZED');
  }
  await f.open('alice');
  assert.deepEqual(f.requests, [
    { token: 'bad', url: '/api/users/me', method: 'GET' },
    { token: 'alice', url: '/api/users/me', method: 'GET' },
  ]);
  const endpoint = `${f.url}/socket.io/?EIO=4&transport=`;
  for (const [origin, status] of [['http://localhost:5173', 200], ['https://elsewhere.example', 403]]) {
    const response = await fetch(endpoint + 'polling', { headers: { Origin: origin } });
    assert.equal(response.status, status);
    await response.text();
  }
  const ws = new WebSocket(endpoint.replace('http:', 'ws:') + 'websocket',
    { origin: 'https://elsewhere.example' });
  assert.match((await once(ws, 'error'))[0].message, /Unexpected server response: 400/);
});

test('requires canonical UUID, active attendance and community access even for hosts', { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  const host = await f.open('host');
  const outsider = await f.open('outsider');
  const alice = await f.open('alice');
  for (const key of ['17', 'community-7', ROOM.toUpperCase(), ROOM + '\n']) {
    assert.deepEqual(await join(alice, key), fail('INVALID_PAYLOAD'));
  }
  f.attendees.get(17).delete('host');
  assert.deepEqual(await join(host), fail('FORBIDDEN'));
  assert.deepEqual(await join(outsider), fail('FORBIDDEN'));
  f.attendees.get(17).add('host');
  f.intercept = (token, url) => token === 'host' && url.endsWith('/mine') ? [200, []] : undefined;
  assert.deepEqual(await join(host), fail('FORBIDDEN'));
  f.intercept = null;
  assert.equal((await join(host)).success, true);
  f.active = false;
  assert.deepEqual(await join(alice), fail('FORBIDDEN'));
  assert(f.requests.some(({ url, token }) => url === '/api/meetings/17/attendees' && token === 'host'));
  assert(f.requests.every(({ method }) => method === 'GET'));
});

test('enforces capacity and one socket per account and frees slots on disconnect', { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  const clients = await Promise.all(['host', 'alice', 'bob', 'carol', 'dave', 'alice'].map(f.open));
  const initial = await Promise.all(clients.slice(0, 4).map((socket) => join(socket)));
  assert(initial.every(({ success }) => success));
  assert.deepEqual(await join(clients[4]), fail('ROOM_FULL'));
  assert.deepEqual(await join(clients[5]), fail('ALREADY_JOINED'));
  const departed = once(clients[0], 'user left');
  clients[1].disconnect();
  assert.deepEqual(await departed, [initial[1].peerID]);
  assert.equal((await join(clients[4])).success, true);
});

test('relays matched SDP using server identity and blocks cross-room targets', { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  const alice = await f.open('alice');
  const bob = await f.open('bob');
  const dave = await f.open('dave');
  const a = await join(alice);
  const roster = once(bob, 'all users');
  const b = await join(bob);
  const d = await join(dave, OTHER);
  assert.notEqual(a.peerID, alice.id);
  assert.deepEqual(await roster, [[{ id: a.peerID, username: 'Spring alice' }]]);
  assert.deepEqual(await sendOffer(bob, d.peerID), fail('INVALID_TARGET'));
  assert.deepEqual(await sendAnswer(alice, b.peerID), fail('NO_PENDING_OFFER'));
  const incoming = once(alice, 'user joined');
  assert.deepEqual(await sendOffer(bob, a.peerID), { success: true });
  assert.deepEqual(await incoming, [{ callerID: b.peerID, username: 'Spring bob', signal: offer }]);
  assert.deepEqual(await sendOffer(bob, a.peerID), fail('INVALID_PAYLOAD'));
  assert.deepEqual(await sendOffer(alice, b.peerID), fail('INVALID_PAYLOAD'));
  const returned = once(bob, 'receiving returned signal');
  assert.deepEqual(await sendAnswer(alice, b.peerID), { success: true });
  assert.deepEqual(await returned, [{ id: a.peerID, signal: answer }]);
  assert.deepEqual(await sendAnswer(alice, b.peerID), fail('NO_PENDING_OFFER'));
});

test('fails closed on upstream errors and cannot relay to a superseded subscription', { timeout: 5000 }, async (t) => {
  const f = await fixture(t, { upstreamTimeoutMs: 300 });
  const alice = await f.open('alice');
  const bob = await f.open('bob');
  const a = await join(alice);
  await join(bob);
  const seen = [];
  alice.on('user joined', (signal) => seen.push(signal));
  f.intercept = (token, url) => token === 'alice' && url.endsWith('/attendees') ? [200, {}] : undefined;
  assert.deepEqual(await sendOffer(bob, a.peerID), fail('UPSTREAM_ERROR'));
  const entered = deferred();
  const release = deferred();
  f.intercept = async (token, url) => {
    if (token === 'alice' && url.endsWith(ROOM)) {
      entered.resolve();
      await release.promise;
    }
  };
  const pending = sendOffer(bob, a.peerID);
  await entered.promise;
  assert.equal((await join(alice, OTHER)).success, true);
  release.resolve();
  assert.deepEqual(await pending, fail('INVALID_TARGET'));
  assert.deepEqual(seen, []);
});

test('a delayed join cannot overwrite a newer room', { timeout: 5000 }, async (t) => {
  const f = await fixture(t);
  const alice = await f.open('alice');
  const entered = deferred();
  const release = deferred();
  f.intercept = async (_token, url) => {
    if (url.endsWith(ROOM)) {
      entered.resolve();
      await release.promise;
    }
  };
  const first = join(alice);
  await entered.promise;
  const second = await join(alice, OTHER);
  assert.equal(second.success, true);
  release.resolve();
  assert.deepEqual(await first, fail('JOIN_SUPERSEDED'));
  // The newer subscription produces the roster entry in OTHER.
  const dave = await f.open('bob');
  const otherRoster = once(dave, 'all users');
  await join(dave, OTHER);
  assert.deepEqual(await otherRoster, [[{ id: second.peerID, username: 'Spring alice' }]]);
});

test('idle sweeps share in-flight checks, evict revoked peers, and stop when empty', { timeout: 5000 }, async (t) => {
  const f = await fixture(t, { authorizationIntervalMs: 35 });
  const host = await f.open('host');
  const alice = await f.open('alice');
  await join(host);
  const aliceJoin = await join(alice);
  const entered = deferred();
  const release = deferred();
  let aliceChecks = 0;
  f.intercept = async (token, url) => {
    if (token === 'alice' && url.endsWith(ROOM)) {
      aliceChecks++;
      entered.resolve();
      await release.promise;
    }
  };
  await entered.promise;
  const evicted = once(host, 'user left');
  const disconnected = once(alice, 'disconnect');
  const pending = sendOffer(host, aliceJoin.peerID);
  await delay(80);
  assert.equal(aliceChecks, 1);
  f.members.delete('alice');
  release.resolve();
  assert.deepEqual(await pending, fail('FORBIDDEN'));
  assert.deepEqual(await evicted, [aliceJoin.peerID]);
  assert.deepEqual(await disconnected, ['io server disconnect', undefined]);
  assert.deepEqual(await sendOffer(host, aliceJoin.peerID), fail('INVALID_TARGET'));
  host.disconnect();
  alice.disconnect();
  await delay(80);
  const count = f.requests.length;
  await delay(100);
  assert.equal(f.requests.length, count);
});

test('definitive attendance eviction disconnects the affected socket and notifies remaining peers', { timeout: 5000 }, async (t) => {
  const f = await fixture(t, { authorizationIntervalMs: 50 });
  const host = await f.open('host');
  const alice = await f.open('alice');
  assert.equal((await join(host)).success, true);
  const joined = await join(alice);
  assert.equal(joined.success, true);

  const disconnected = once(alice, 'disconnect');
  const peerLeft = once(host, 'user left');
  f.attendees.get(17).delete('alice');
  assert.equal((await disconnected)[0], 'io server disconnect');
  assert.deepEqual(await peerLeft, [joined.peerID]);
  assert.equal(host.connected, true);
});
