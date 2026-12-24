/**
 * Seed dữ liệu âm nhạc THẬT FULL BÀI (2–5 phút, file MP3 đầy đủ lưu trên MinIO):
 *   1) Chế độ mặc định (npm run seed:real hoặc npm run seed:full):
 *      - Lấy bài hát FULL (2:15 – 5:00 phút) từ Audius Official Open API (Skrillex, Zedd, Steve Aoki,
 *        Alina Baraz, Masego, RUSS, LOLO ZOUAÏ, Miquela, Purrple Cat...).
 *      - Tải toàn bộ file MP3 đầy đủ + ảnh bìa + ảnh chân dung nghệ sĩ lưu trực tiếp vào MinIO nội bộ.
 *      - Tự tra cứu lời bài hát đồng bộ LRC từ LRCLIB (lrclib.net).
 *      - Chống trùng lặp, giữ nguyên 100% bài hát full bạn đã tự upload (vd SECRET 5:05).
 *      - Cờ --clean-previews: dọn các bài preview <= 35 giây cũ (xóa sạch object rác trên MinIO).
 *   2) Chế độ nhập file nhạc FULL từ máy tính (npm run seed:real -- --dir "D:\Music" --topic "V-Pop"):
 *      - Quét mọi file .mp3/.m4a/.flac/.wav, đọc ID3 tags (tên bài, ca sĩ, album, ảnh bìa nhúng, thời lượng)
 *        + tra LRC từ LRCLIB + upload thẳng lên MinIO & MongoDB.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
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

const BASE = (process.env.SEED_BASE_URL || `http://localhost:${env.HTTP_PORT || 8080}`).replace(/\/$/, '');
const API = `${BASE}/api/v1`;
const EMAIL = process.env.SEED_ADMIN_EMAIL || env.BOOTSTRAP_ADMIN_EMAIL || 'admin@example.com';
const PASSWORD = process.env.SEED_ADMIN_PASSWORD || env.BOOTSTRAP_ADMIN_PASSWORD || '';

const args = process.argv.slice(2);
const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
};
const localDir = getArg('--dir');
const defaultTopicName = getArg('--topic') || 'Nhạc Tuyển Chọn';
const cleanPreviews = args.includes('--clean-previews');

// ===================== HTTP Client (Cookie Auth) =====================
let cookie = '';
const apiCall = async (method, path, body, isForm = false) => {
    const res = await fetch(API + path, {
        method,
        headers: {
            ...(cookie ? { Cookie: cookie } : {}),
            ...(isForm || body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: isForm ? body : body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
    });
    const sc = res.headers.getSetCookie?.() || [];
    if (sc.length) {
        const jar = new Map(
            cookie
                .split('; ')
                .filter(Boolean)
                .map((p) => p.split('='))
        );
        for (const c of sc) {
            const [k, v] = c.split(';')[0].split('=');
            if (k) jar.set(k, v ?? '');
        }
        cookie = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    }
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${json?.message || res.statusText}`);
    return json;
};

const makeForm = (fields, files = {}) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) {
        if (v !== undefined && v !== null) f.append(k, String(v));
    }
    for (const [k, spec] of Object.entries(files)) {
        if (!spec) continue;
        const [buf, name, type] = spec;
        f.append(k, new Blob([buf], { type }), name);
    }
    return f;
};

const downloadBinary = async (url, fallbackType = 'application/octet-stream') => {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(90_000) });
    if (!res.ok) throw new Error(`Tải thất bại ${url} (${res.status})`);
    const contentType = res.headers.get('content-type')?.split(';')[0] || fallbackType;
    return { buffer: Buffer.from(await res.arrayBuffer()), contentType };
};

const normKey = (s) =>
    String(s || '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();

const plainToHtml = (text) =>
    String(text || '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => `<p>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`)
        .join('');

const fmtDur = (sec) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;

const lookupLrcViaApi = async (title, artist, duration) => {
    try {
        const qs = new URLSearchParams({ title });
        if (artist) qs.set('artist', artist);
        if (duration > 0) qs.set('duration', String(Math.round(duration)));
        const r = await apiCall('GET', `/admin/songs/lookup-lrc?${qs.toString()}`);
        return r.data || { found: false };
    } catch {
        return { found: false };
    }
};

// ===================== Existing Catalog Cache =====================
const loadExistingCatalog = async () => {
    const opts = (await apiCall('GET', '/admin/songs/form-options')).data;
    const topics = new Map(opts.topics.map((t) => [normKey(t.title), t]));
    const singers = new Map(opts.singers.map((s) => [normKey(s.fullName), s]));
    const albums = new Map(opts.albums.map((a) => [normKey(a.title), a]));

    const songs = new Map();
    const songList = [];
    let page = 1;
    while (true) {
        const res = await apiCall('GET', `/admin/songs?page=${page}`);
        const items = res.data?.items || [];
        for (const s of items) {
            songs.set(normKey(s.title), s);
            songList.push(s);
        }
        const totalPages = res.pagination?.totalPage || 1;
        if (page >= totalPages || !items.length) break;
        page++;
    }
    return { topics, singers, albums, songs, songList };
};

// ===================== Clean Old 30s Preview Songs =====================
async function removeShortPreviews(catalog) {
    const shortSongs = catalog.songList.filter((s) => s.duration > 0 && s.duration <= 35);
    if (!shortSongs.length) {
        console.log('• Không có bài preview <= 35s nào cần dọn.');
        return;
    }
    console.log(`\n[Dọn preview 30s] Tìm thấy ${shortSongs.length} bài preview ngắn (giữ nguyên mọi bài full > 35s)...`);
    for (const s of shortSongs) {
        await apiCall('DELETE', `/admin/songs/${s._id}`);
        await apiCall('DELETE', `/admin/trash/songs/${s._id}/permanent`);
        catalog.songs.delete(normKey(s.title));
    }
    console.log(`  ✔ Đã xóa sạch ${shortSongs.length} bài preview 30s (và giải phóng object cũ trên MinIO).`);
}

// ===================== Mode 1: Audius Official Open API (FULL 2–5 MIN MP3) =====================
const AUDIUS_BUCKETS = [
    {
        topicTitle: 'Pop & Indie Quốc Tế',
        topicDesc: 'Những bản Pop & Indie bản đầy đủ thịnh hành nhất trên Audius.',
        genre: 'Pop',
        time: 'allTime',
        take: 4,
    },
    {
        topicTitle: 'R&B / Soul',
        topicDesc: 'Giai điệu R&B và Soul đầy cảm xúc từ Alina Baraz, Masego và nhiều nghệ sĩ khác.',
        genre: 'R&B/Soul',
        time: 'allTime',
        take: 4,
    },
    {
        topicTitle: 'EDM & Electronic',
        topicDesc: 'Bùng nổ năng lượng với các bản Electronic bản đầy đủ từ Skrillex, Zedd, Steve Aoki.',
        genre: 'Electronic',
        time: 'allTime',
        take: 4,
    },
    {
        topicTitle: 'Hip-Hop & Rap',
        topicDesc: 'Tuyển tập Hip-Hop / Rap bản full chất lượng cao.',
        genre: 'Hip-Hop/Rap',
        time: 'allTime',
        take: 4,
    },
    {
        topicTitle: 'Lo-Fi & Chill',
        topicDesc: 'Nhạc Lo-Fi thư giãn bản đầy đủ cho tập trung học tập và làm việc.',
        genre: 'Lo-Fi',
        time: 'week',
        take: 4,
    },
];

async function fetchAudiusTrending(genre, time, limit = 15) {
    const qs = new URLSearchParams({ genre, time, limit: String(limit) });
    const res = await fetch(`https://api.audius.co/v1/tracks/trending?${qs.toString()}`, {
        signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return [];
    const json = await res.json();
    return (json.data || []).filter(
        (t) =>
            t.id &&
            t.title &&
            t.user?.name &&
            t.is_streamable !== false &&
            t.duration >= 120 &&
            t.duration <= 360 &&
            (t.artwork?.['480x480'] || t.artwork?.['1000x1000'])
    );
}

async function seedFullFromAudius(catalog) {
    const stats = { topics: 0, singers: 0, albums: 0, songs: 0, lrcMatched: 0, skipped: 0 };

    for (const bucket of AUDIUS_BUCKETS) {
        console.log(`\n=== Thể loại: ${bucket.topicTitle} (Audius ${bucket.genre}) ===`);
        const tracks = await fetchAudiusTrending(bucket.genre, bucket.time, 15);
        if (!tracks.length) {
            console.log(`  ⚠ Không lấy được danh sách ${bucket.genre}`);
            continue;
        }

        // Tạo chủ đề với ảnh bìa thật từ track #1 của thể loại
        let topicDoc = catalog.topics.get(normKey(bucket.topicTitle));
        if (!topicDoc) {
            const coverUrl = tracks[0].artwork['480x480'] || tracks[0].artwork['1000x1000'];
            const files = {};
            try {
                const img = await downloadBinary(coverUrl, 'image/jpeg');
                files.avatar = [img.buffer, 'topic.jpg', img.contentType];
            } catch {
                // fallback không ảnh
            }
            topicDoc = (
                await apiCall(
                    'POST',
                    '/admin/topics',
                    makeForm({ title: bucket.topicTitle, description: `<p>${bucket.topicDesc}</p>`, status: 'active' }, files),
                    true
                )
            ).data;
            catalog.topics.set(normKey(bucket.topicTitle), topicDoc);
            stats.topics++;
            console.log(`  ✔ Chủ đề mới: ${bucket.topicTitle}`);
        }

        let addedInBucket = 0;
        for (const t of tracks) {
            if (addedInBucket >= bucket.take) break;
            const title = t.title.trim();
            if (catalog.songs.has(normKey(title))) {
                stats.skipped++;
                console.log(`  • Đã có: ${title}`);
                continue;
            }

            const artistName = t.user.name.trim();
            const coverUrl = t.artwork['480x480'] || t.artwork['1000x1000'];
            const artistAvatarUrl = t.user.profile_picture?.['480x480'] || t.user.profile_picture?.['150x150'] || coverUrl;
            const streamUrl = `https://api.audius.co/v1/tracks/${t.id}/stream`;

            let img, audio;
            try {
                [img, audio] = await Promise.all([
                    downloadBinary(coverUrl, 'image/jpeg'),
                    downloadBinary(streamUrl, 'audio/mpeg'),
                ]);
                // Kiểm tra file MP3 đủ lớn (> 500KB) để đảm bảo là bản full thật
                if (audio.buffer.length < 500_000) {
                    console.log(`  ⚠ Bỏ qua (file quá nhỏ ${audio.buffer.length}B): ${title}`);
                    continue;
                }
            } catch (e) {
                console.log(`  ⚠ Lỗi tải "${title}": ${e instanceof Error ? e.message : e}`);
                continue;
            }

            // Tạo nghệ sĩ nếu chưa có
            let singerDoc = catalog.singers.get(normKey(artistName));
            if (!singerDoc) {
                const sFiles = {};
                try {
                    const aImg = artistAvatarUrl === coverUrl ? img : await downloadBinary(artistAvatarUrl, 'image/jpeg');
                    sFiles.avatar = [aImg.buffer, 'artist.jpg', aImg.contentType];
                } catch {
                    sFiles.avatar = [img.buffer, 'artist.jpg', img.contentType];
                }
                const bio = (t.user.bio || `Nghệ sĩ ${artistName} thuộc dòng nhạc ${bucket.genre}.`).slice(0, 400);
                singerDoc = (
                    await apiCall(
                        'POST',
                        '/admin/singers',
                        makeForm({ fullName: artistName, description: plainToHtml(bio), status: 'active' }, sFiles),
                        true
                    )
                ).data;
                catalog.singers.set(normKey(artistName), singerDoc);
                stats.singers++;
                console.log(`  🎤 Nghệ sĩ: ${artistName}`);
            }

            // Tạo Album (nhóm theo nghệ sĩ + thể loại)
            const year = (t.release_date || '').slice(0, 4) || '2024';
            const albumTitle = `${artistName} — ${bucket.genre} Essentials`;
            let albumDoc = catalog.albums.get(normKey(albumTitle));
            if (!albumDoc) {
                albumDoc = (
                    await apiCall(
                        'POST',
                        '/admin/albums',
                        makeForm(
                            {
                                title: albumTitle,
                                singerId: singerDoc._id,
                                releaseYear: year,
                                description: `<p>Tuyển tập các bản nhạc full của <b>${artistName}</b> (${bucket.genre}).</p>`,
                                status: 'active',
                            },
                            { avatar: [img.buffer, 'album.jpg', img.contentType] }
                        ),
                        true
                    )
                ).data;
                catalog.albums.set(normKey(albumTitle), albumDoc);
                stats.albums++;
                console.log(`  💿 Album: ${albumTitle}`);
            }

            // Tra cứu LRC đồng bộ từ LRCLIB (khớp với thời lượng bài full!)
            const cleanSearchTitle = title.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
            const lrc = await lookupLrcViaApi(cleanSearchTitle || title, artistName, t.duration);
            if (lrc.lrcLyrics) stats.lrcMatched++;

            const desc = t.description
                ? plainToHtml(t.description.slice(0, 600))
                : `<p>Bản đầy đủ <b>${title}</b> (${fmtDur(t.duration)}) trình bày bởi <b>${artistName}</b>.</p>`;

            const songRes = await apiCall(
                'POST',
                '/admin/songs',
                makeForm(
                    {
                        title,
                        topicId: topicDoc._id,
                        singerId: singerDoc._id,
                        albumId: albumDoc._id,
                        description: desc,
                        lyrics: lrc.plainLyrics ? plainToHtml(lrc.plainLyrics) : '',
                        lrcLyrics: lrc.lrcLyrics || '',
                        allowDownload: 'true',
                        status: 'active',
                    },
                    {
                        avatar: [img.buffer, 'cover.jpg', img.contentType],
                        audio: [audio.buffer, `${normKey(title).replace(/\s+/g, '-').slice(0, 60) || t.id}.mp3`, 'audio/mpeg'],
                    }
                ),
                true
            );

            catalog.songs.set(normKey(title), songRes.data);
            stats.songs++;
            addedInBucket++;
            const mb = (audio.buffer.length / (1024 * 1024)).toFixed(1);
            console.log(
                `  🎵 ${title} — ${artistName} (${fmtDur(songRes.data.duration || t.duration)}, ${mb}MB)${lrc.lrcLyrics ? ' + LRC' : ''}`
            );
        }
    }

    console.log(
        `\nHOÀN TẤT SEED NHẠC FULL BÀI tại ${BASE}:\n` +
            `  • Chủ đề mới: ${stats.topics}\n` +
            `  • Nghệ sĩ mới: ${stats.singers}\n` +
            `  • Album mới: ${stats.albums}\n` +
            `  • Bài hát FULL mới: ${stats.songs} (có LRC: ${stats.lrcMatched}, bỏ qua trùng: ${stats.skipped})`
    );
}

// ===================== Mode 2: Bulk Import Full Songs from Local Folder =====================
const AUDIO_EXTS = new Set(['.mp3', '.m4a', '.wav', '.flac', '.ogg', '.aac', '.opus', '.webm']);

async function seedFromLocalFolder(dirPath, catalog) {
    const abs = resolve(dirPath);
    if (!existsSync(abs)) throw new Error(`Không tìm thấy thư mục: ${abs}`);
    const audioFiles = [];
    const walk = (d) => {
        for (const entry of readdirSync(d)) {
            const p = join(d, entry);
            const st = statSync(p);
            if (st.isDirectory()) walk(p);
            else if (AUDIO_EXTS.has(extname(entry).toLowerCase())) audioFiles.push(p);
        }
    };
    walk(abs);
    if (!audioFiles.length) {
        console.log(`Không có file nhạc (.mp3/.m4a/.flac/.wav) nào trong ${abs}`);
        return;
    }

    let topicDoc = catalog.topics.get(normKey(defaultTopicName));
    if (!topicDoc) {
        topicDoc = (
            await apiCall(
                'POST',
                '/admin/topics',
                makeForm({ title: defaultTopicName, description: `<p>Danh sách nhập từ thư mục cục bộ.</p>`, status: 'active' }),
                true
            )
        ).data;
        catalog.topics.set(normKey(defaultTopicName), topicDoc);
    }

    let imported = 0;
    for (const filePath of audioFiles) {
        const buf = readFileSync(filePath);
        const filename = basename(filePath);
        const metaRes = await apiCall(
            'POST',
            '/admin/songs/parse-metadata',
            makeForm({}, { audio: [buf, filename, 'audio/mpeg'] }),
            true
        );
        const meta = metaRes.data || {};
        const title = (meta.title || filename.replace(/\.[^.]+$/, '')).trim();
        const artistName = (meta.artist || 'Nghệ sĩ chưa rõ').trim();
        const albumName = (meta.album || '').trim();

        if (catalog.songs.has(normKey(title))) {
            console.log(`  • Bỏ qua (đã có): ${title}`);
            continue;
        }

        let coverSpec = null;
        if (meta.coverDataUrl) {
            const m = /^data:([^;]+);base64,(.+)$/.exec(meta.coverDataUrl);
            if (m) coverSpec = [Buffer.from(m[2], 'base64'), 'cover.jpg', m[1]];
        }

        let singerDoc = catalog.singers.get(normKey(artistName));
        if (!singerDoc) {
            singerDoc = (
                await apiCall(
                    'POST',
                    '/admin/singers',
                    makeForm({ fullName: artistName, status: 'active' }, coverSpec ? { avatar: coverSpec } : {}),
                    true
                )
            ).data;
            catalog.singers.set(normKey(artistName), singerDoc);
        }

        let albumDoc = albumName ? catalog.albums.get(normKey(albumName)) : null;
        if (albumName && !albumDoc) {
            albumDoc = (
                await apiCall(
                    'POST',
                    '/admin/albums',
                    makeForm({ title: albumName, singerId: singerDoc._id, status: 'active' }, coverSpec ? { avatar: coverSpec } : {}),
                    true
                )
            ).data;
            catalog.albums.set(normKey(albumName), albumDoc);
        }

        let lrcLyrics = meta.lrcLyrics || '';
        let plainLyrics = meta.plainLyrics || '';
        if (!lrcLyrics) {
            const lrclib = await lookupLrcViaApi(title, artistName, meta.duration || 0);
            if (lrclib.lrcLyrics) lrcLyrics = lrclib.lrcLyrics;
            if (!plainLyrics && lrclib.plainLyrics) plainLyrics = lrclib.plainLyrics;
        }

        const songRes = await apiCall(
            'POST',
            '/admin/songs',
            makeForm(
                {
                    title,
                    topicId: topicDoc._id,
                    singerId: singerDoc._id,
                    ...(albumDoc ? { albumId: albumDoc._id } : {}),
                    lyrics: plainLyrics ? plainToHtml(plainLyrics) : '',
                    lrcLyrics,
                    allowDownload: 'true',
                    status: 'active',
                },
                {
                    ...(coverSpec ? { avatar: coverSpec } : {}),
                    audio: [buf, filename, 'audio/mpeg'],
                }
            ),
            true
        );
        catalog.songs.set(normKey(title), songRes.data);
        imported++;
        console.log(`  🎵 Đã nhập: ${title} — ${artistName} (${fmtDur(meta.duration || 0)})${lrcLyrics ? ' + LRC' : ''}`);
    }
    console.log(`\nHoàn tất nhập ${imported}/${audioFiles.length} bài hát FULL từ ${abs}!`);
}

// ===================== Main =====================
try {
    console.log(`Kết nối tới ${BASE} với tài khoản ${EMAIL}...`);
    await apiCall('POST', '/admin/auth/login', { email: EMAIL, password: PASSWORD });
    const catalog = await loadExistingCatalog();

    if (cleanPreviews) {
        await removeShortPreviews(catalog);
    }

    if (localDir) {
        await seedFromLocalFolder(localDir, catalog);
    } else {
        await seedFullFromAudius(catalog);
    }
} catch (err) {
    console.error('Lỗi seed dữ liệu:', err instanceof Error ? err.message : err);
    process.exit(1);
}
