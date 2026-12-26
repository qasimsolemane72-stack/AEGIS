# Stage 1: Build Air-Gapped React Bundle
FROM node:20-bookworm-slim AS client-builder
WORKDIR /app/client
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
RUN CI=true npm run build

# Stage 2: Production Server + Real Local Analysis Engines (Clang, Rustc, Z3 WASM)
FROM node:20-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    clang \
    rustc \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY server/package*.json ./server/
RUN cd server && npm ci --omit=dev

COPY server/ ./server/
COPY openapi.yaml ./openapi.yaml
COPY --from=client-builder /app/client/build ./client/build

ENV NODE_ENV=production
ENV PORT=5000

RUN chown -R node:node /app
USER node

EXPOSE 5000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:5000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server/server.js"]
