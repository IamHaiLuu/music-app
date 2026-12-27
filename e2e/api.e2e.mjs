// ============================================================
// E2E smoke test chạy trên stack thật (Docker: nginx → api → mongo + minio)
//   npm run e2e:api                                  (mặc định http://localhost:8080)
//   E2E_BASE_URL=http://localhost:5173 npm run e2e:api  (dev qua Vite proxy)
// Đăng nhập bằng BOOTSTRAP_ADMIN_EMAIL/PASSWORD trong .env gốc (hoặc E2E_ADMIN_EMAIL/E2E_ADMIN_PASSWORD).
// Dữ liệu test được tạo với hậu tố ngẫu nhiên và được dọn sau khi chạy.
// ============================================================
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dotenv = existsSync(resolve(root, '.env'))
    ? Object.fromEntries(
          readFileSync(resolve(root, '.env'), 'utf8')
              .split(/\r?\n/)
              .filter((l) => /^[A-Z0-9_]+=/.test(l))
              .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])
      )
    : {};

const BASE = (process.env.E2E_BASE_URL || `http://localhost:${dotenv.HTTP_PORT || 8080}`).replace(/\/$/, '');
const API = `${BASE}/api/v1`;
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || dotenv.BOOTSTRAP_ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || dotenv.BOOTSTRAP_ADMIN_PASSWORD;
const RUN = Date.now().toString(36);

let passed = 0;
let failed = 0;
const check = (name, cond, extra = '') => {
    cond ? passed++ : failed++;
    console.log(`${cond ? '✔' : '✘'} ${name}${extra ? `  — ${extra}` : ''}`);
};

class Client {
    cookies = {};
    async req(method, path, body, isForm = false) {
        const headers = { Cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ') };
        if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
        const res = await fetch(API + path, { method, headers, body: isForm ? body : body === undefined ? undefined : JSON.stringify(body) });
        for (const c of res.headers.getSetCookie?.() || []) {
            const [pair, ...attrs] = c.split(';');
            const [k, v] = pair.split('=');
            if (!v || attrs.some((a) => /expires=thu, 01 jan 1970/i.test(a))) delete this.cookies[k.trim()];
            else this.cookies[k.trim()] = v;
        }
        return { status: res.status, headers: res.headers, json: await res.json().catch(() => null) };
    }
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const wav = (seconds = 2, rate = 22050) => {
    const n = seconds * rate, b = Buffer.alloc(44 + n * 2);
    b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
    b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * 2 * Math.PI * 440) * 3000), 44 + i * 2);
    return b;
};
const form = (fields, files = {}) => {
    const fd = new FormData();
    Object.entries(fields).forEach(([k, v]) => fd.append(k, v));
    Object.entries(files).forEach(([k, [buf, name, type]]) => fd.append(k, new Blob([buf], { type }), name));
    return fd;
};
const media = (url) => (url?.startsWith('http') ? url : BASE + url);
const fetchMedia = async (url, headers = {}) => {
    const res = await fetch(media(url), { headers });
    const size = (await res.arrayBuffer()).byteLength;
    return { status: res.status, headers: res.headers, size };
};

async function main() {
    console.log(`E2E target: ${BASE}\n`);
    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) throw new Error('Thiếu BOOTSTRAP_ADMIN_EMAIL/PASSWORD (.env) hoặc E2E_ADMIN_*');

    const admin = new Client();
    const anon = new Client();
    const user = new Client();
    const viewer = new Client();
    const cleanup = [];

    // ---------- Hạ tầng ----------
    let r = await anon.req('GET', '/health/ready');
    check('API ready (Mongo + MinIO)', r.status === 200 && r.json?.data?.mongo && r.json?.data?.storage);
    const page = await fetch(BASE + '/songs/detail/khong-ton-tai');
    const html = await page.text();
    check('nginx SPA fallback trả index.html cho deep link', page.status === 200 && html.includes('<div id="root">'));
    check('Security headers (CSP, nosniff)', !!page.headers.get('content-security-policy') && page.headers.get('x-content-type-options') === 'nosniff');

    // ---------- Admin ----------
    r = await admin.req('POST', '/admin/auth/login', { email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    check('Admin bootstrap đăng nhập được', r.status === 200, ADMIN_EMAIL);
    if (r.status !== 200) throw new Error('Không đăng nhập được admin – dừng');

    r = await admin.req('POST', '/admin/topics', form({ title: `E2E Topic ${RUN}`, status: 'active' }, { avatar: [PNG, 't.png', 'image/png'] }), true);
    const topic = r.json?.data;
    check('Tạo topic + ảnh bìa', r.status === 201 && topic?.avatar?.includes('/media/covers/'), topic?.avatar);
    if (topic) cleanup.push(() => admin.req('DELETE', `/admin/topics/${topic._id}`));

    r = await admin.req('POST', '/admin/singers', form({ fullName: `E2E Singer ${RUN}`, status: 'active' }, { avatar: [PNG, 's.png', 'image/png'] }), true);
    const singer = r.json?.data;
    check('Tạo singer', r.status === 201);
    if (singer) cleanup.push(() => admin.req('DELETE', `/admin/singers/${singer._id}`));

    const audioBuf = wav(2);
    r = await admin.req('POST', '/admin/songs', form({ title: `E2E Song ${RUN}`, topicId: topic._id, singerId: singer._id, status: 'active' }, { avatar: [PNG, 'c.png', 'image/png'], audio: [audioBuf, 'e2e.wav', 'audio/wav'] }), true);
    let song = r.json?.data;
    check('Upload bài hát (cover + audio) lên MinIO', r.status === 201 && song?.audioKey?.startsWith('songs/'));

    let m = await fetchMedia(song.avatar);
    check('Ảnh bìa tải qua nginx /media (public read)', m.status === 200 && m.headers.get('content-type') === 'image/png');
    m = await fetchMedia(`/media/${song.audioKey}`);
    check('Audio gốc /media/songs/* bị chặn truy cập trực tiếp (403)', m.status === 403, String(m.status));

    const detailRes = await anon.req('GET', `/songs/${song.slug}`);
    const clientAudioUrl = detailRes.json?.data?.song?.audio;
    check('Client nhận URL phát audio có chữ ký ngắn hạn', typeof clientAudioUrl === 'string' && clientAudioUrl.includes('/api/v1/media/songs/'));
    m = await fetchMedia(clientAudioUrl, { Range: 'bytes=0-1023' });
    check('Audio có chữ ký hỗ trợ Range → 206', m.status === 206 && m.size === 1024 && /bytes 0-1023\//.test(m.headers.get('content-range') || ''), m.headers.get('content-range'));
    m = await fetchMedia(clientAudioUrl, { Range: `bytes=${audioBuf.length - 100}-` });
    check('Tua tới cuối file → 206', m.status === 206 && m.size === 100);
    await admin.req('PATCH', `/admin/songs/${song._id}/status/inactive`);
    check('Ẩn bài hát → thu hồi ngay URL phát cũ (404)', (await fetchMedia(clientAudioUrl)).status === 404);
    await admin.req('PATCH', `/admin/songs/${song._id}/status/active`);
    m = await fetch(BASE + '/media/');
    check('Không liệt kê được bucket (/media/ → 403/404)', [403, 404].includes(m.status), String(m.status));

    const oldAudioUrl = clientAudioUrl;
    r = await admin.req('PATCH', `/admin/songs/${song._id}`, form({ title: `E2E Song ${RUN} v2` }, { audio: [wav(1), 'v2.wav', 'audio/wav'] }), true);
    song = r.json?.data;
    const detailV2 = await anon.req('GET', `/songs/${song.slug}`);
    const clientAudioV2 = detailV2.json?.data?.song?.audio;
    check('Sửa bài + thay audio', r.status === 200 && clientAudioV2 !== oldAudioUrl);
    check('Link audio bản cũ không còn hợp lệ sau khi thay audio', [403, 404].includes((await fetchMedia(oldAudioUrl)).status));

    // ---------- Client ----------
    r = await anon.req('GET', '/search', undefined);
    check('Search không keyword → 200', r.status === 200);
    r = await anon.req('GET', `/search?keyword=${encodeURIComponent(`e2e song ${RUN}`)}`);
    check('Tìm kiếm bài vừa tạo', r.status === 200 && r.json.data.songs.length === 1);
    r = await user.req('POST', '/auth/register', { fullName: 'E2E User', email: `e2e-${RUN}@example.com`, password: 'Passw0rd!' });
    check('Đăng ký user', r.status === 201);
    r = await user.req('PATCH', `/songs/${song._id}/favorite/yes`);
    r = await user.req('GET', '/favorite-songs');
    check('Yêu thích bài hát', r.status === 200 && r.json.data.some((f) => f.songId === song._id));
    r = await user.req('PATCH', `/songs/${song._id}/listen`);
    check('Tăng lượt nghe', r.status === 200 && r.json.data.listen === 1);

    // ---------- Phân quyền ----------
    r = await admin.req('POST', '/admin/roles', { title: `E2E Viewer ${RUN}` });
    const role = r.json?.data;
    if (role) cleanup.push(() => admin.req('DELETE', `/admin/roles/${role._id}`));
    await admin.req('PATCH', '/admin/roles/permissions', { permissions: [{ id: role._id, permissions: ['songs_view'] }] });
    r = await admin.req('POST', '/admin/accounts', form({ fullName: 'E2E Viewer', email: `viewer-${RUN}@example.com`, password: 'Passw0rd!', role_id: role._id }), true);
    const acc = r.json?.data;
    if (acc) cleanup.push(() => admin.req('DELETE', `/admin/accounts/${acc._id}`));
    await viewer.req('POST', '/admin/auth/login', { email: `viewer-${RUN}@example.com`, password: 'Passw0rd!' });
    check('Viewer xem bài hát → 200', (await viewer.req('GET', '/admin/songs')).status === 200);
    check('Viewer xóa bài hát → 403', (await viewer.req('DELETE', `/admin/songs/${song._id}`)).status === 403);

    // ---------- Xóa mềm vào thùng rác → khôi phục → xóa vĩnh viễn đồng bộ MinIO ----------
    r = await admin.req('DELETE', `/admin/songs/${song._id}`);
    check('Xóa mềm bài hát vào thùng rác → thu hồi ngay URL phát (404)', r.status === 200 && (await fetchMedia(clientAudioV2)).status === 404);
    r = await admin.req('POST', `/admin/trash/songs/${song._id}/restore`);
    check('Khôi phục bài hát từ thùng rác', r.status === 200 && (await fetchMedia(clientAudioV2)).status === 200);
    r = await admin.req('DELETE', `/admin/songs/${song._id}`);
    r = await admin.req('DELETE', `/admin/trash/songs/${song._id}/permanent`);
    check('Xóa vĩnh viễn → audio + cover bị xóa khỏi MinIO', r.status === 200 && [403, 404].includes((await fetchMedia(clientAudioV2)).status) && [403, 404].includes((await fetchMedia(song.avatar)).status));

    for (const fn of cleanup.reverse()) await fn().catch(() => undefined);
    // Dọn thùng rác test để không để lại rác
    await admin.req('DELETE', '/admin/trash/empty').catch(() => undefined);
}

main()
    .catch((e) => {
        failed++;
        console.log(`✘ Exception: ${e.message}`);
    })
    .finally(() => {
        console.log(`\nTOTAL: ${passed} passed, ${failed} failed`);
        process.exit(failed ? 1 : 0);
    });
