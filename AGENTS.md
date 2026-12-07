# Mindful realtime services

`webrtc-group/server/chat-server.js` provides Socket.IO community chat. Spring owns account validation, room authorization, and persisted messages. `webrtc-group/server/server.js` provides meeting signaling with Spring-backed attendance and community authorization.

Use Node.js 22.22.1 from `.nvmrc`. Install each package with `npm ci` in its own directory. Run the chat service with `npm --prefix webrtc-group/server run start:chat` and the signaling service with `npm --prefix webrtc-group/server start`. Run both HTTP-fixture suites with `npm --prefix webrtc-group/server test`. See [PLANS.md](PLANS.md) for configuration and the event contract.

Keep installed dependencies, build output, and local environment files out of Git. Preserve the server and demo client manifests and lockfiles.
