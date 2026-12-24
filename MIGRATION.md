# Music App – Migration Guide (Pug SSR → REST API + React + MinIO)

> Hướng dẫn chạy/deploy: xem [README.md](README.md). File này ghi lại những gì đã thay đổi khi migrate.

## Cấu trúc

```
music-app/
├── docker-compose.yml        # full stack: web (nginx) + api + mongo + minio (pgsty/silo)
├── docker-compose.dev.yml    # mở cổng mongo/minio cho dev ngoài Docker
├── docker/                   # api.Dockerfile, web.Dockerfile, nginx/
├── shared/types/api.ts       # contract TypeScript dùng chung backend ↔ frontend
├── server/                   # Express 5 + Mongoose REST API /api/v1
│   ├── services/minio.service.ts, services/bootstrap.service.ts
│   ├── middlewares/{api,upload}/
│   ├── controllers/api/v1/{client,admin}/
│   ├── routes/api/v1/
│   ├── tests/                # node:test + supertest
│   └── scripts/migrate-media-to-minio.ts
├── client/                   # React 19 + Vite + TypeScript SPA
└── e2e/                      # smoke test + seed demo trên stack thật
```

## MinIO

| Prefix | Nội dung | Field Mongo |
|---|---|---|
| `songs/` | file nhạc | `Song.audio` + `Song.audioKey` |
| `covers/` | ảnh bìa bài hát, chủ đề | `Song.avatar` + `coverKey`, `Topic.avatar` + `avatarKey` |
| `avatars/` | ca sĩ, tài khoản admin, khách hàng | `*.avatar` + `avatarKey` |
| `branding/` | logo website | `SettingGeneral.logo` + `logoKey` |

- Bucket tự tạo khi API khởi động, policy **public read chỉ `s3:GetObject`** (không liệt kê được bucket).
- Trong Docker, trình duyệt tải media qua nginx `/media/<key>` (`MINIO_PUBLIC_URL=/media`) → cùng origin, không lộ cổng MinIO, Range/206 vẫn hoạt động.
- Sửa ảnh/nhạc → upload mới, cập nhật DB, xóa object cũ. Xóa bản ghi (kể cả `delete-all`) → xóa object. Request lỗi sau khi upload → rollback object.
- `minio/minio` đã bị gỡ khỏi Docker Hub → dùng `pgsty/silo` (drop-in). Đổi bằng `MINIO_IMAGE`.

### Migrate media cũ (Cloudinary / `public/uploads`) lên MinIO

```powershell
npm run migrate:media -- --dry-run            # dev (ts-node)
npm run migrate:media                         # chạy thật
docker compose exec api npm run migrate:media:prod -- --dry-run   # trong container
```

## Phân quyền admin

API admin kiểm tra `role.permissions` (xem `PERMISSION_GROUPS` trong `shared/types/api.ts`).
Lần đầu chạy, `BOOTSTRAP_ADMIN_EMAIL/PASSWORD` tạo role "Quản trị viên" full quyền + tài khoản admin (chỉ khi DB chưa có admin).
`SUPER_ADMIN_EMAILS` luôn có toàn quyền – dùng khi role cũ chưa được gán permissions.

## Tương thích dữ liệu cũ

- Không đổi tên field nào; chỉ thêm field optional `*Key`.
- Mật khẩu md5 cũ vẫn đăng nhập được (cả API lẫn SSR) và được nâng cấp sang bcrypt ở lần đăng nhập thành công đầu tiên.
- Cookie giữ tên `tokenUser` / `token`.
