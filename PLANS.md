# Task 8.10.1 Phase A — Socket.IO chat

Phase A restores the independent chat service. Its service tests use real Socket.IO connections and a local HTTP fixture matching Spring's API. Task 8.10.1 is complete. All six service tests and frontend integration against Spring Boot and MySQL passed.

## Run locally

With Node.js 22.22.1 and Spring running on port 8080, run these commands from the repository root.

```sh
nvm use
npm --prefix webrtc-group/server ci
npm --prefix webrtc-group/server run start:chat
npm --prefix webrtc-group/server test
```

Copy `webrtc-group/server/.env.example` to `webrtc-group/server/.env` to override defaults. Shell values take precedence.

| Variable | Default | Purpose |
| --- | --- | --- |
| `CHAT_PORT` | `8001` | Chat listener port |
| `CHAT_BIND_ADDRESS` | `127.0.0.1` | Chat listener interface |
| `SPRING_BASE_URL` | `http://localhost:8080` | Spring origin serving `/api/users/me` and `/api/chat/*` |
| `CHAT_ALLOWED_ORIGIN` | `http://localhost:5173` | Exact browser origin including scheme and port as applicable |

For non-local deployment, serve the frontend over HTTPS and expose Socket.IO via HTTPS polling and WSS upgrades through a TLS-terminating reverse proxy. Keep the Node listener private and set the allowed origin to the frontend's public HTTPS origin. Use an HTTPS Spring URL when bearer tokens cross a network boundary.

## Event contract

| Direction and event | Payload | Success acknowledgement |
| --- | --- | --- |
| Client handshake | `auth: { token }` with the raw JWT | Standard Socket.IO connection |
| Client → server, `join chat room` | `{ roomID }` | `{ success: true, roomID }` |
| Client → server, `send chat message` | `{ roomID, message }` | `{ success: true, message: persistedDto }` |
| Server → client, `chat message` | `persistedDto` | — |

`persistedDto` is Spring's object with numeric `id`, `userId`, and `communityId`, and string `roomId`, `username`, `message`, and `timestamp` (ISO-8601). The sender may receive both an acknowledgement and a live event. Reconcile by persisted message ID. Room IDs use `community-` followed by canonical positive decimal digits up to `9223372036854775807`. Messages must be nonblank and at most 1,000 Unicode code points. Extra input fields are ignored.

Event acknowledgement callbacks are optional. Failures use `{ success: false, code }`. Handshake failures are emitted as `connect_error` with `error.data.code` set to `UNAUTHORIZED` or `UPSTREAM_ERROR`.

| Code | Meaning |
| --- | --- |
| `INVALID_PAYLOAD` | Invalid room ID or message |
| `NOT_JOINED` | Send attempted without an active authorized join for the room |
| `JOIN_SUPERSEDED` | A later join or disconnect invalidated the pending join |
| `UNAUTHORIZED` | Missing or rejected authentication |
| `FORBIDDEN` | Spring denied community access |
| `UPSTREAM_ERROR` | Spring timed out, was unavailable, or returned an unexpected response |

A valid room switch clears the prior room while authorization is pending. Spring checks the caller on connect, verifies access on join, and rechecks the sender during persistence. The chat service checks each recipient with Spring before live delivery and evicts a recipient whose current membership receives a 401 or 403. Other verification failures suppress the delivery. Spring requests time out after five seconds. A write that times out may already have persisted, so the chat service leaves reconciliation to Spring history and does not retry the write.

Read chat history directly from Spring using `GET /api/chat/room/{roomId}` and the caller's bearer token.

# Task 8.10.2 Phase A — WebRTC signaling

Run independently of chat from the repository root with Node.js 22.22.1.

```sh
npm --prefix webrtc-group/server start
npm --prefix webrtc-group/server test
```

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8000` | Signaling listener port |
| `SIGNALING_BIND_ADDRESS` | `127.0.0.1` | Signaling listener interface |
| `SPRING_BASE_URL` | `http://localhost:8080` | Spring HTTP origin |
| `SIGNALING_ALLOWED_ORIGIN` | `http://localhost:5173` | Exact browser origin |

Spring validates the JWT through `GET /api/users/me`. The signaling room uses the canonical lowercase UUID in Spring's `MeetingDto.meetingId`. The service resolves that UUID to the numeric meeting ID for `GET /api/meetings/{id}/attendees`. Every participant, including a host, needs an active meeting, their own active attendee record, and current membership or creator access from `GET /api/communities/joined` or `GET /api/communities/mine`. The client participates through the existing Spring attendance workflow. The signaling service makes read-only Spring requests with five-second timeouts.

The four-person mesh admits one socket per account per meeting and issues a fresh peer ID per subscription. The newcomer sends offers to the roster's peers. Each socket has one meeting subscription. A valid switch clears the previous subscription before authorizing the next one. The server rechecks both peers before relaying SDP and checks idle participants every 30 seconds after the previous check completes. A relay shares an authorization check already in flight for that subscription. The idle timer stops when the last participant leaves. Definitive denial disconnects the evicted socket and emits `user left` to the remaining peers. Mindful treats a server disconnect as an eviction and does not automatically reconnect. Transient failures suppress signaling while access is unverified.

## Signaling event contract

| Direction and event | Payload |
| --- | --- |
| Client handshake | `auth: { token }` with the raw JWT |
| Client → server, `join room` | `{ roomID }` |
| Server → client, `all users` | `[{ id, username }]` with authorized peers' server-issued IDs and Spring display names |
| Client → server, `sending signal` | `{ userToSignal, signal: { type: "offer", sdp } }` |
| Server → client, `user joined` | `{ callerID, username, signal }` when an offer is relayed |
| Client → server, `returning signal` | `{ callerID, signal: { type: "answer", sdp } }` |
| Server → client, `receiving returned signal` | `{ id, signal }` with the answering peer's server-issued ID |
| Server → client, `user left` | Departing server-issued peer ID as a string |

Join success returns `{ success: true, roomID, peerID }`. A successful relay returns `{ success: true }`. Failed acknowledgements return `{ success: false, code }`. Handshake failures expose `UNAUTHORIZED` or `UPSTREAM_ERROR` in `connect_error.data.code`.

| Code | Meaning |
| --- | --- |
| `INVALID_PAYLOAD` | Invalid room, target ID, or SDP shape, SDP above 64 KiB, or an offer already pending between the peers |
| `NOT_JOINED` | The sending socket lacks a current subscription |
| `JOIN_SUPERSEDED` | A later join or disconnect invalidated the pending join |
| `FORBIDDEN` | Spring denied meeting or community access |
| `ROOM_FULL` | Four participants are already subscribed |
| `ALREADY_JOINED` | This account already has an active subscription in the meeting |
| `INVALID_TARGET` | The target is the sender or lacks a current subscription in the same meeting |
| `NO_PENDING_OFFER` | The target has no outstanding offer for the answering peer |
| `UPSTREAM_ERROR` | Spring timed out, was unavailable, or returned an unexpected response |

## Media and deployment

Use HTTPS for the frontend and HTTPS/WSS for signaling outside local development. Use a TLS-terminating reverse proxy that supports WebSocket upgrades, keep the Node listener private, and use HTTPS to Spring when credentials cross a network boundary.

STUN helps browsers discover a possible direct path. Some NATs and firewalls require a TURN relay with credentials configured in the browser's ICE settings. The signaling process only relays SDP. Blocking signaling cannot forcibly end an established peer-to-peer media connection. The Mindful client closes the corresponding peer connection on `user left` and tears down local connections on departure, eviction, or signaling disconnect. Separate browsers verified real media exchange, restart recovery, and eviction with fake devices. TURN and cross-network connectivity were outside the local verification.

# Task 8.11.1 — Repository cleanup

The server and original demo client install independently from their checked-in lockfiles. From the repository root, use Node.js 22.22.1 and run the demo client build with:

```sh
nvm use
npm --prefix webrtc-group/client ci
npm --prefix webrtc-group/client run build
```

The legacy demo client is preserved for reference. Its optional browser-visible settings are listed in `webrtc-group/client/.env.example`. The restored Mindful frontend lives in its own repository.

The server dependency tree and local `.env` are ignored in the working tree. The recovered versions remain in Git history.

# Task 8.11.3 — Local restoration closure

A clean Node 22.22.1 install passed all 14 service tests. Both containers reached healthy status with no host ports. Two browser profiles exchanged a live message and joined and left a meeting through Nginx, with WebSocket upgrades and Spring attendance cleanup. Earlier verification covers actual audio/video, eviction and cleanup, and proxy recovery after an upstream IP change.

## Dependency review

The locked server tree reports eight production audit entries (one critical, five high, two moderate) and thirteen with development dependencies included. The critical [proxy-addr advisory](https://github.com/advisories/GHSA-jqcg-44mw-7w3h) comes through the unused Express dependency, along with `body-parser`, `path-to-regexp`, and `qs`. Both processes use Node's HTTP server. The [Engine.IO](https://github.com/advisories/GHSA-c8pq-854x-25q2), [Socket.IO parser](https://github.com/advisories/GHSA-2m8v-j782-fhvr), and [ws](https://github.com/advisories/GHSA-37g9-w4hg-h9qr) package paths handle live polling or WebSocket traffic. Room and JWT authorization do not remove transport-level exposure. The adapter entry reflects its `ws` dependency. WebTransport is outside the configured polling and WebSocket workflow.

In a disposable copy, updating only Socket.IO to 4.8.4 left all eight runtime findings. Removing the unused direct Express and CORS declarations reduced that to four, and Socket.IO retained its own CORS dependency. A targeted transitive refresh to Engine.IO 6.6.13, Socket.IO Adapter 2.5.9, Socket.IO Parser 4.2.7, and ws 8.23.1 cleared the runtime audit and passed all 14 tests. Five development audit entries remained, including critical entries for `shell-quote` and its dependent `concurrently`. The runtime image omits those development packages.

The candidate changes require separate approval and Docker/browser regression verification before adoption. Repository manifests and lockfiles were preserved. The local loopback stack is verified, and the shipped dependency findings remain a public-release concern.
