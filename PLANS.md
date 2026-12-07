# Task 8.10.1 Phase A — Socket.IO chat

Phase A restores the independent chat service. Its service tests use real Socket.IO connections and a local HTTP fixture matching Spring's API. Phase B owns live Spring Boot and browser integration. Task 8.10.2 owns WebRTC signaling.

## Run locally

With Node.js 22.22.1 and Spring running on port 8080, run these commands from the repository root.

```sh
node --version
npm --prefix webrtc-group/server run start:chat
npm --prefix webrtc-group/server test
```

Set environment variables in the shell or in `webrtc-group/server/.env`. A shell value takes precedence.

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
