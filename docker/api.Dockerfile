# syntax=docker/dockerfile:1.7
# ============================================================
# Music App – REST API (Express 5 + Mongoose), build context = repo root
# ============================================================
ARG NODE_VERSION=22-alpine

# ---------- deps: cài toàn bộ dependency (kể cả dev để build TS) ----------
FROM node:${NODE_VERSION} AS deps
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

# ---------- build: TypeScript → dist/, sau đó bỏ devDependencies ----------
FROM deps AS build
COPY shared /app/shared
COPY server/ ./
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

# ---------- runtime: image tối giản, chạy bằng user non-root ----------
FROM node:${NODE_VERSION} AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    APP_ROOT=/app/server
WORKDIR /app/server
RUN apk add --no-cache tini
COPY --from=build --chown=node:node /app/server/package.json ./package.json
COPY --from=build --chown=node:node /app/server/node_modules ./node_modules
COPY --from=build --chown=node:node /app/server/dist ./dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s --retries=5 \
    CMD wget -qO- http://127.0.0.1:3000/api/v1/health >/dev/null 2>&1 || exit 1
# tini: chuyển SIGTERM cho node → graceful shutdown, dọn zombie process
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/server/index.js"]
