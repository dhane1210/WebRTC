FROM node:22.22.1-bookworm-slim
RUN install -d -o node -g node /app
WORKDIR /app
COPY --chown=node:node package.json package-lock.json ./
USER node
RUN npm ci --omit=dev
COPY --chown=node:node chat-server.js server.js ./
EXPOSE 8000 8001
CMD ["node", "server.js"]
