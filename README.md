# 🎵 Music App

Ứng dụng nghe nhạc: **React 19 + Vite (SPA)** · **Express 5 REST API + Mongoose** · **MinIO (S3) lưu nhạc/ảnh** · **faster-whisper AI tạo LRC** · **nginx** · đóng gói hoàn toàn bằng **Docker Compose**.

```mermaid
flowchart LR
    B["Trình duyệt"] -->|":8080"| W["web (nginx)<br/>SPA + gzip + CSP"]
    W -->|"/api/*"| A["api (Node 22)<br/>Express REST /api/v1"]
    W -->|"/media/* (Range → 206)"| M["minio (pgsty/silo)<br/>bucket music-app"]
    A --> D[("mongo:7")]
    A -->|"S3 SDK: upload / delete"| M
    A -->|"Whisper AI → LRC"| L["lrc-worker (Python)<br/>faster-whisper"]
```

## Chạy bằng Docker (khuyến nghị)

Yêu cầu: Docker Desktop (Compose v2), Node ≥ 20 (chỉ để chạy script tạo `.env`).

```powershell
npm run docker:init          # tạo .env với secret ngẫu nhiên + in mật khẩu admin lần đầu
docker compose up -d --build # hoặc: npm run docker:up
npm run seed:demo            # (tuỳ chọn) dữ liệu demo: 2 chủ đề, 4 bài hát
```

| URL | |
|---|---|
| http://localhost:8080 | Trang nghe nhạc |
| http://localhost:8080/admin | Quản trị (tài khoản `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` trong `.env`) |
| http://localhost:9001 | MinIO Console (`MINIO_ROOT_USER` / `MINIO_ROOT_PASSWORD`, chỉ mở trên localhost) |

Lệnh hữu ích: `npm run docker:logs` · `npm run docker:ps` · `npm run docker:down` · `npm run e2e:api` (smoke test trên stack đang chạy).

Dữ liệu nằm trong named volume `mongo_data` và `minio_data` → không mất khi restart/rebuild. Xóa sạch: `docker compose down -v`.

### Đưa lên server thật

1. Trỏ domain về server, đặt HTTPS phía trước (Caddy/Traefik/nginx/Cloudflare) proxy tới cổng `HTTP_PORT`.
2. Trong `.env`: `PUBLIC_URL=https://your-domain`, `COOKIE_SECURE=true`, đổi `BOOTSTRAP_ADMIN_EMAIL`, cấu hình `EMAIL_USER`/`EMAIL_PASS` (Gmail App Password) để gửi OTP.
3. `docker compose up -d --build`. Đổi mật khẩu admin sau lần đăng nhập đầu.
4. Sao lưu: `docker compose exec mongo mongodump --archive > backup.archive` và volume `minio_data`.

## Phát triển (hot reload)

```powershell
npm run install:all
npm run docker:init   # tạo cả server/.env khớp mật khẩu MinIO
npm run infra:up      # chỉ mongo + minio (mở cổng 27017/9000 trên localhost)
npm run dev           # API :3000 (nodemon) + Vite :5173 (proxy /api, /media)
```

## Kiểm thử

| Lệnh | Nội dung |
|---|---|
| `npm run typecheck` | TypeScript backend + frontend |
| `npm test` | 23 test tích hợp backend (node:test + supertest + MongoDB in-memory + S3 mock): auth, bcrypt/md5 migration, OTP, upload/xóa MinIO, rollback, phân quyền, rate limit, headers |
| `npm run e2e:api` | 22 kiểm tra trên stack Docker thật (nginx → api → mongo/minio, Range 206, đồng bộ xóa object) |
| GitHub Actions | `.github/workflows/ci.yml`: typecheck → test → build → docker compose up --wait → e2e |

## Cấu trúc

```
├── docker-compose.yml / docker-compose.dev.yml / .env.example
├── docker/                 api.Dockerfile, web.Dockerfile, lrc-worker.Dockerfile, nginx/
├── lrc-worker/             FastAPI + faster-whisper (tạo LRC từ file nhạc & căn lời có sẵn)
├── shared/types/api.ts     contract TypeScript dùng chung
├── server/                 Express API (controllers/api, routes/api, services, middlewares, tests)
├── client/                 React SPA (components, contexts, pages, services, styles)
├── e2e/                    smoke test + seed demo
└── scripts/init-env.mjs
```

## Bảo mật & vận hành đã có

- **Tạo LRC đồng bộ lời bài hát (Admin → Bài hát):** tự đọc thẻ LRC nhúng trong file nhạc, tra cứu miễn phí **LRCLIB**, tạo tự động bằng AI nội bộ **faster-whisper** (hỗ trợ cả tự nghe & căn mốc theo lời văn bản có sẵn; cấu hình qua `WHISPER_MODEL=tiny|base|small|medium`, cache trong volume `whisper_cache`), **Studio căn thủ công (Tap-to-Sync)** bằng phím `Space`, và nhập/xuất file `.lrc`.
- Mật khẩu **bcrypt** (tự nâng cấp hash md5 cũ khi đăng nhập), token/OTP sinh bằng `crypto`, OTP dùng 1 lần.
- Rate limit: chung 600 req/phút/IP, đăng nhập 10 lần sai/15 phút, OTP 5 lần/15 phút.
- helmet + CSP/nosniff/frame-options ở nginx, cookie `httpOnly` + `sameSite`, `trust proxy`, giới hạn body.
- Phân quyền admin theo `role.permissions` ở cả API (403) và UI.
- Healthcheck `/api/v1/health` (live) và `/api/v1/health/ready` (Mongo + MinIO), graceful shutdown, retry kết nối Mongo/MinIO, container non-root, image multi-stage.

Chi tiết quá trình migrate từ Pug SSR: [MIGRATION.md](MIGRATION.md).
