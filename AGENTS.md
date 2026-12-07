# Mindful realtime services

`webrtc-group/server/chat-server.js` provides Socket.IO community chat. Spring owns account validation, room authorization, and persisted messages. `webrtc-group/server/server.js` provides meeting signaling with Spring-backed attendance and community authorization.

Use Node.js 22.22.1. Run the chat service with `npm --prefix webrtc-group/server run start:chat` and the signaling service with `npm --prefix webrtc-group/server start`. Run both HTTP-fixture suites with `npm --prefix webrtc-group/server test`. See [PLANS.md](PLANS.md) for configuration and the event contract.

The server's `node_modules` is tracked in the recovered repository. Leave the tracked dependency tree intact during restoration. Use a disposable copy for a clean `npm ci` and handle dependency-tree cleanup separately.
