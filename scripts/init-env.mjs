// Tạo file môi trường từ các .env.example, thay mọi CHANGE_ME bằng secret ngẫu nhiên:
//   .env          (Docker Compose)
//   server/.env   (chạy API ngoài Docker – khớp mật khẩu MinIO/admin với .env gốc)
// Không ghi đè file đã có (trừ khi --force, hoặc server/.env vẫn y hệt bản example cũ).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const force = process.argv.includes('--force');

const readEnv = (text) =>
    Object.fromEntries(
        text
            .split(/\r?\n/)
            .filter((l) => /^[A-Z0-9_]+=/.test(l))
            .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])
    );

const fill = (template, values) =>
    template.replace(/^([A-Z0-9_]+)=CHANGE_ME$/gm, (_, key) => `${key}=${values[key] ?? randomBytes(32).toString('hex')}`);

// ---------- .env gốc (Docker) ----------
const rootTarget = resolve(root, '.env');
let rootValues;
if (existsSync(rootTarget) && !force) {
    rootValues = readEnv(readFileSync(rootTarget, 'utf8'));
    console.log('• .env đã tồn tại – giữ nguyên.');
} else {
    const tpl = readFileSync(resolve(root, '.env.example'), 'utf8');
    const content = fill(tpl, { BOOTSTRAP_ADMIN_PASSWORD: randomBytes(9).toString('base64url') });
    writeFileSync(rootTarget, content, 'utf8');
    rootValues = readEnv(content);
    console.log('• Đã tạo .env với secret ngẫu nhiên.');
}

// ---------- server/.env (dev ngoài Docker) ----------
const beExample = resolve(root, 'server', '.env.example');
const beTarget = resolve(root, 'server', '.env');
const beTemplate = readFileSync(beExample, 'utf8');
const beUnchanged = existsSync(beTarget) && /MINIO_SECRET_KEY=minioadmin123/.test(readFileSync(beTarget, 'utf8'));
if (!existsSync(beTarget) || force || beUnchanged) {
    const content = fill(beTemplate, {
        MINIO_SECRET_KEY: rootValues.MINIO_ROOT_PASSWORD,
        BOOTSTRAP_ADMIN_PASSWORD: rootValues.BOOTSTRAP_ADMIN_PASSWORD,
    })
        .replace(/^MINIO_ACCESS_KEY=.*$/m, `MINIO_ACCESS_KEY=${rootValues.MINIO_ROOT_USER || 'musicapp'}`)
        .replace(/^BOOTSTRAP_ADMIN_EMAIL=.*$/m, `BOOTSTRAP_ADMIN_EMAIL=${rootValues.BOOTSTRAP_ADMIN_EMAIL || 'admin@example.com'}`);
    writeFileSync(beTarget, content, 'utf8');
    console.log('• Đã tạo server/.env (khớp thông tin MinIO/admin với .env gốc).');
} else {
    console.log('• server/.env đã tồn tại – giữ nguyên.');
}

console.log(`\nTài khoản admin lần đầu: ${rootValues.BOOTSTRAP_ADMIN_EMAIL} / ${rootValues.BOOTSTRAP_ADMIN_PASSWORD}`);
console.log('→ Docker: docker compose up -d --build  → http://localhost:' + (rootValues.HTTP_PORT || '8080'));
console.log('→ Dev:    npm run infra:up && npm run dev → http://localhost:5173');
