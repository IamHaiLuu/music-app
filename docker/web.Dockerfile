# syntax=docker/dockerfile:1.7
# ============================================================
# Music App – React SPA (Vite build) phục vụ bằng nginx + reverse proxy /api, /media
# build context = repo root
# ============================================================
ARG NODE_VERSION=22-alpine

FROM node:${NODE_VERSION} AS build
WORKDIR /app/client
COPY client/package.json client/package-lock.json ./
COPY client/scripts ./scripts
# postinstall copy TinyMCE (self-host) vào public/tinymce
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY shared /app/shared
COPY client/ ./
ARG VITE_API_BASE_URL=/api/v1
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
RUN npm run build

FROM nginx:1.27-alpine AS runtime
# Giá trị mặc định cho template (ghi đè bằng environment trong compose)
ENV API_UPSTREAM=api:3000 \
    MINIO_UPSTREAM=minio:9000 \
    MINIO_BUCKET=music-app \
    CLIENT_MAX_BODY_SIZE=60m
COPY docker/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY docker/nginx/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=build /app/client/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=5 \
    CMD wget -qO- http://127.0.0.1/healthz >/dev/null 2>&1 || exit 1
