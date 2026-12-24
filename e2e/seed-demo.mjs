// Tạo dữ liệu demo (2 chủ đề, 2 ca sĩ, 1 album, 4 bài hát có LRC lyrics & allowDownload) qua REST API.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = existsSync(resolve(root, '.env'))
    ? Object.fromEntries(
          readFileSync(resolve(root, '.env'), 'utf8')
              .split(/\r?\n/)
              .filter((l) => /^[A-Z0-9_]+=/.test(l))
              .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])
      )
    : {};
const BASE = (process.env.E2E_BASE_URL || `http://localhost:${env.HTTP_PORT || 8080}`).replace(/\/$/, '');
const API = `${BASE}/api/v1`;
const EMAIL = process.env.E2E_ADMIN_EMAIL || env.BOOTSTRAP_ADMIN_EMAIL;
const PASSWORD = process.env.E2E_ADMIN_PASSWORD || env.BOOTSTRAP_ADMIN_PASSWORD;

let cookie = '';
const call = async (method, path, body, isForm) => {
    const res = await fetch(API + path, {
        method,
        headers: { Cookie: cookie, ...(isForm || body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: isForm ? body : body === undefined ? undefined : JSON.stringify(body),
    });
    const sc = res.headers.getSetCookie?.() || [];
    if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${json?.message || ''}`);
    return json;
};

const cover = (hue, text) =>
    Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},70%,55%)"/><stop offset="1" stop-color="hsl(${(hue + 60) % 360},70%,30%)"/></linearGradient></defs><rect width="512" height="512" fill="url(#g)"/><text x="50%" y="54%" font-family="Arial" font-size="52" fill="#fff" text-anchor="middle">${text}</text></svg>`
    );
const tone = (seconds, freqs, rate = 22050) => {
    const n = seconds * rate, b = Buffer.alloc(44 + n * 2);
    b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
    b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) {
        const t = i / rate, f = freqs[Math.floor(t) % freqs.length];
        const env = Math.min(1, (t % 1) * 20) * Math.exp(-3 * (t % 1));
        b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * f * t) * 6000 * env), 44 + i * 2);
    }
    return b;
};
const fd = (fields, files) => {
    const f = new FormData();
    Object.entries(fields).forEach(([k, v]) => f.append(k, v));
    Object.entries(files).forEach(([k, [buf, name, type]]) => f.append(k, new Blob([buf], { type }), name));
    return f;
};

await call('POST', '/admin/auth/login', { email: EMAIL, password: PASSWORD });

const topics = [];
for (const [i, [title, desc]] of [['Nhạc Trẻ', 'Những bản hit V-Pop sôi động'], ['Lofi Chill', 'Nhạc nhẹ để học và làm việc']].entries()) {
    const t = await call('POST', '/admin/topics', fd({ title, description: `<p>${desc}</p>`, status: 'active' }, { avatar: [cover(200 + i * 80, title), 'topic.svg', 'image/svg+xml'] }), true);
    topics.push(t.data);
}
const singer = (await call('POST', '/admin/singers', fd({ fullName: 'Demo Artist', description: '<p>Nghệ sĩ demo với các giai điệu nhẹ nhàng.</p>', status: 'active' }, { avatar: [cover(320, 'Artist'), 'artist.svg', 'image/svg+xml'] }), true)).data;
const album = (await call('POST', '/admin/albums', fd({ title: 'Tuyển Tập Bốn Mùa', singerId: singer._id, releaseYear: '2026', description: '<p>Album demo gồm 4 ca khúc.</p>', status: 'active' }, { avatar: [cover(150, '4 Mùa'), 'album.svg', 'image/svg+xml'] }), true)).data;

const songs = [
    ['Bình Minh', [262, 330, 392, 523]],
    ['Hoàng Hôn', [220, 277, 330, 440]],
    ['Mưa Đêm', [196, 247, 294, 392]],
    ['Gió Xuân', [294, 370, 440, 587]],
];
for (const [i, [title, freqs]] of songs.entries()) {
    const lrc = `[00:01.00] Giai điệu đầu tiên của ${title}\n[00:06.00] Lắng nghe từng nhịp cảm xúc trôi qua\n[00:12.00] Giữa không gian yên bình của âm nhạc\n[00:18.00] Khép lại ngày dài cùng ${title}`;
    await call(
        'POST',
        '/admin/songs',
        fd(
            {
                title,
                topicId: topics[i % 2]._id,
                singerId: singer._id,
                albumId: album._id,
                description: `<p>Bài hát demo <b>${title}</b>.</p>`,
                lyrics: `<p>Lời bài hát ${title}...</p>`,
                lrcLyrics: lrc,
                allowDownload: 'true',
                status: 'active',
            },
            { avatar: [cover(i * 70, title), 'cover.svg', 'image/svg+xml'], audio: [tone(30, freqs), `${i}.wav`, 'audio/wav'] }
        ),
        true
    );
}
console.log(`Đã seed ${topics.length} chủ đề, 1 ca sĩ, 1 album, ${songs.length} bài hát (có LRC) tại ${BASE}`);
