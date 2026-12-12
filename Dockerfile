FROM node:24-slim AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json tsconfig.build.json ./
COPY scripts ./scripts
COPY src ./src
RUN npm run build

FROM node:24-slim AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
RUN mkdir -p /app/data/media && chown -R node:node /app/data

USER node

ENV SOCIAL_MCP_HOST=0.0.0.0 \
    SOCIAL_MCP_PORT=8794 \
    SOCIAL_MCP_DB=/app/data/social.db \
    SOCIAL_MCP_MEDIA_DIR=/app/data/media

EXPOSE 8794

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.SOCIAL_MCP_PORT || 8794) + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "dist/server.js"]
