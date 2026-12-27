import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import { Readable } from 'stream';
import request from 'supertest';
import { io as ioClient, type Socket as ClientSocket } from 'socket.io-client';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import type { Express } from 'express';
import { setupApp, teardownApp, resetState, createAdmin, loginAdmin, s3Mock, PNG, WAV } from './helpers';
import { attachPartySocket } from '../services/party.service';
import { publicReadPolicy } from '../services/minio.service';
import { signSongMediaUrl } from '../services/mediaAccess.service';
import { generateLrcWithWorker } from '../services/lrc.service';
import { env } from '../config/env';
import Song from '../models/song.model';
import User from '../models/user.model';

let app: Express;

before(async () => {
    app = await setupApp();
});
after(teardownApp);
beforeEach(() => {
    s3Mock.reset();
    s3Mock.onAnyCommand().resolves({});
    return resetState();
});

const createSongFixture = async (
    agent: request.Agent,
    extra: { lrcLyrics?: string; allowDownload?: boolean } = {}
) => {
    const topic = (await agent.post('/api/v1/admin/topics').field('title', 'Pop').attach('avatar', PNG, 't.png')).body.data;
    const singer = (await agent.post('/api/v1/admin/singers').field('fullName', 'Singer A').attach('avatar', PNG, 's.png')).body.data;
    const req = agent
        .post('/api/v1/admin/songs')
        .field('title', 'Test Song')
        .field('topicId', topic._id)
        .field('singerId', singer._id)
        .field('allowDownload', String(Boolean(extra.allowDownload)))
        .attach('avatar', PNG, 'c.png')
        .attach('audio', WAV, { filename: 'song.wav', contentType: 'audio/wav' });
    if (extra.lrcLyrics) req.field('lrcLyrics', extra.lrcLyrics);
    const res = await req;
    assert.equal(res.status, 201);
    return { topic, singer, song: res.body.data };
};

describe('Listening Party Socket.IO hardening', () => {
    let httpServer: http.Server;
    let ioServer: ReturnType<typeof attachPartySocket>;
    let port: number;
    const clients: ClientSocket[] = [];

    before(async () => {
        httpServer = http.createServer();
        ioServer = attachPartySocket(httpServer);
        await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
        const addr = httpServer.address();
        port = typeof addr === 'object' && addr ? addr.port : 0;
    });

    after(async () => {
        for (const c of clients) c.disconnect();
        await new Promise<void>((resolve) => ioServer.close(() => resolve()));
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    });

    const connectClient = async (): Promise<ClientSocket> => {
        const c = ioClient(`http://127.0.0.1:${port}`, {
            path: '/socket.io',
            transports: ['websocket'],
            forceNew: true,
        });
        clients.push(c);
        await new Promise<void>((resolve, reject) => {
            c.once('connect', () => resolve());
            c.once('connect_error', reject);
        });
        return c;
    };

    it('không crash tiến trình khi party:join/party:create nhận callback không phải function hoặc payload sai kiểu', async () => {
        const host = await connectClient();
        const guest = await connectClient();

        const created = await new Promise<{ ok: boolean; state?: { code: string } }>((resolve) => {
            host.emit('party:create', { roomName: 'Safe Room', userName: 'Host' }, resolve);
        });
        assert.equal(created.ok, true);
        const code = created.state!.code;

        // Gửi payload hỏng và tham số thứ 2 không phải function (trước đây làm throw TypeError chưa bắt ở party:join)
        guest.emit('party:join', { code, userName: 'Guest' }, 'not-a-function');
        guest.emit('party:join', 'invalid-payload', 12345);
        guest.emit('party:create', 999, { not: 'a-fn' });
        guest.emit('party:sync', null);
        guest.emit('party:chat', { code, text: { malicious: true } });
        guest.emit('party:queue:play', { code, index: '0' });

        await new Promise((r) => setTimeout(r, 80));

        // Server vẫn sống và xử lý join hợp lệ bình thường
        const joined = await new Promise<{ ok: boolean; state?: { code: string } }>((resolve) => {
            guest.emit('party:join', { code, userName: 'Guest Valid' }, resolve);
        });
        assert.equal(joined.ok, true);
        assert.equal(joined.state?.code, code);
    });

    it('party:sync phát gói party:playback nhẹ và bị giới hạn tần suất (không flood party:state)', async () => {
        const host = await connectClient();
        const guest = await connectClient();

        const created = await new Promise<{ ok: boolean; state?: { code: string } }>((resolve) => {
            host.emit('party:create', { roomName: 'Sync Room', userName: 'Host' }, resolve);
        });
        const code = created.state!.code;

        await new Promise((resolve) => guest.emit('party:join', { code, userName: 'Listener' }, resolve));

        let playbackEvents = 0;
        let stateEventsAfterJoin = 0;
        guest.on('party:playback', () => playbackEvents++);
        guest.on('party:state', () => stateEventsAfterJoin++);

        // Gửi dồn 20 sự kiện party:sync liên tiếp
        for (let i = 0; i < 20; i++) {
            host.emit('party:sync', { code, isPlaying: true, position: i * 1.5 });
        }

        await new Promise((r) => setTimeout(r, 150));
        assert.equal(stateEventsAfterJoin, 0, 'party:sync không được phát lại toàn bộ party:state');
        assert.ok(playbackEvents > 0 && playbackEvents <= 10, `expected 1..10 playback events, got ${playbackEvents}`);
    });
});

describe('Google OAuth account linking requires re-authentication', () => {
    const origFetch = globalThis.fetch;
    const origGoogleClientId = env.googleClientId;

    after(() => {
        globalThis.fetch = origFetch;
        env.googleClientId = origGoogleClientId;
    });

    const mockGoogleTokenInfo = (payload: Record<string, unknown>) => {
        env.googleClientId = 'test-google-client-id';
        globalThis.fetch = (async (input: string | URL | Request) => {
            const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
            if (url.startsWith('https://oauth2.googleapis.com/tokeninfo')) {
                return new Response(JSON.stringify(payload), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                });
            }
            return origFetch(input);
        }) as typeof fetch;
    };

    it('không tự liên kết tài khoản local trùng email khi chưa xác thực mật khẩu; xác thực đúng mới liên kết và dùng sub về sau', async () => {
        // Tạo tài khoản local đã tồn tại (địa chỉ email bên thứ ba)
        const reg = await request(app)
            .post('/api/v1/auth/register')
            .send({ fullName: 'Local Owner', email: 'owner@company.example', password: 'Password1!' });
        assert.equal(reg.status, 201);

        mockGoogleTokenInfo({
            aud: 'test-google-client-id',
            iss: 'https://accounts.google.com',
            sub: 'google-sub-12345',
            email: 'owner@company.example',
            email_verified: 'true',
            name: 'Google User',
            exp: Math.floor(Date.now() / 1000) + 3600,
        });

        // 1. Đăng nhập Google không kèm mật khẩu → 409 GOOGLE_LINK_REQUIRED, không gắn googleId
        const blocked = await request(app).post('/api/v1/auth/google').send({ idToken: 'fake-id-token' });
        assert.equal(blocked.status, 409);
        assert.equal(blocked.body.errors?.code, 'GOOGLE_LINK_REQUIRED');
        const userBefore = await User.findOne({ email: 'owner@company.example' });
        assert.equal(userBefore?.googleId, undefined);

        // 2. Nhập sai mật khẩu xác nhận → 401, vẫn không gắn googleId
        const wrongPw = await request(app)
            .post('/api/v1/auth/google')
            .send({ idToken: 'fake-id-token', password: 'WrongPassword!' });
        assert.equal(wrongPw.status, 401);
        assert.equal((await User.findOne({ email: 'owner@company.example' }))?.googleId, undefined);

        // 3. Nhập đúng mật khẩu xác nhận → 200, gắn googleId (sub) và đăng nhập
        const linked = await request(app)
            .post('/api/v1/auth/google')
            .send({ idToken: 'fake-id-token', password: 'Password1!' });
        assert.equal(linked.status, 200);
        assert.equal(linked.body.data.googleLinked, true);
        assert.equal(linked.body.data.googleId, undefined);
        assert.equal((await User.findOne({ email: 'owner@company.example' }))?.googleId, 'google-sub-12345');

        // 4. Các lần đăng nhập sau dùng sub (không cần mật khẩu, kể cả khi Google trả email mới)
        mockGoogleTokenInfo({
            aud: 'test-google-client-id',
            iss: 'https://accounts.google.com',
            sub: 'google-sub-12345',
            email: 'new-alias@company.example',
            email_verified: true,
            exp: Math.floor(Date.now() / 1000) + 3600,
        });
        const repeat = await request(app).post('/api/v1/auth/google').send({ idToken: 'fake-id-token-2' });
        assert.equal(repeat.status, 200);
        assert.equal(repeat.body.data.email, 'owner@company.example');
    });

    it('endpoint /auth/google/link yêu cầu xác thực mật khẩu hiện tại và chặn gắn trùng googleId', async () => {
        const agent = request.agent(app);
        await agent
            .post('/api/v1/auth/register')
            .send({ fullName: 'User One', email: 'u1@example.com', password: 'Password1!' });

        mockGoogleTokenInfo({
            aud: 'test-google-client-id',
            iss: 'https://accounts.google.com',
            sub: 'google-sub-999',
            email: 'u1@example.com',
            email_verified: true,
            exp: Math.floor(Date.now() / 1000) + 3600,
        });

        assert.equal(
            (await agent.post('/api/v1/auth/google/link').send({ idToken: 'tok', currentPassword: 'bad' })).status,
            401
        );
        const okLink = await agent
            .post('/api/v1/auth/google/link')
            .send({ idToken: 'tok', currentPassword: 'Password1!' });
        assert.equal(okLink.status, 200);
        assert.equal(okLink.body.data.googleLinked, true);

        // User khác không thể gắn cùng Google sub này
        const agent2 = request.agent(app);
        await agent2
            .post('/api/v1/auth/register')
            .send({ fullName: 'User Two', email: 'u2@example.com', password: 'Password2!' });
        const conflict = await agent2
            .post('/api/v1/auth/google/link')
            .send({ idToken: 'tok', currentPassword: 'Password2!' });
        assert.equal(conflict.status, 409);
    });
});

describe('Private song audio storage, signed URLs & revocation', () => {
    it('MinIO bucket policy chỉ công khai covers/avatars/branding, giữ songs/ riêng tư', () => {
        const policy = JSON.parse(publicReadPolicy()) as {
            Statement: Array<{ Resource: string[] }>;
        };
        const resources = policy.Statement.flatMap((s) => s.Resource);
        assert.deepEqual(resources, [
            `arn:aws:s3:::${env.minio.bucket}/covers/*`,
            `arn:aws:s3:::${env.minio.bucket}/avatars/*`,
            `arn:aws:s3:::${env.minio.bucket}/branding/*`,
        ]);
    });

    it('URL phát có chữ ký hỗ trợ Range 206, kiểm tra allowDownload, và bị thu hồi ngay khi ẩn bài hát', async () => {
        const { email, password } = await createAdmin();
        const admin = await loginAdmin(app, email, password);
        const { song } = await createSongFixture(admin, { allowDownload: false });

        s3Mock.on(GetObjectCommand).callsFake((input: { Range?: string }) => {
            if (input.Range) {
                const slice = WAV.subarray(0, 100);
                return {
                    Body: Readable.from([slice]),
                    ContentType: 'audio/wav',
                    ContentLength: slice.length,
                    ContentRange: `bytes 0-99/${WAV.length}`,
                    AcceptRanges: 'bytes',
                };
            }
            return {
                Body: Readable.from([WAV]),
                ContentType: 'audio/wav',
                ContentLength: WAV.length,
                AcceptRanges: 'bytes',
            };
        });

        // Client lấy chi tiết bài active → nhận URL có chữ ký ngắn hạn, không có downloadUrl vì allowDownload=false
        const detail = await request(app).get(`/api/v1/songs/${song.slug}`);
        assert.equal(detail.status, 200);
        const signedAudio: string = detail.body.data.song.audio;
        assert.match(signedAudio, /^\/api\/v1\/media\/songs\/[^/]+\/audio\?.*scope=client.*sig=/);
        assert.equal(detail.body.data.song.downloadUrl, undefined);

        // Stream thường → 200 + Cache-Control: private, no-store
        const streamOk = await request(app).get(signedAudio);
        assert.equal(streamOk.status, 200);
        assert.equal(streamOk.headers['cache-control'], 'private, no-store');

        // Stream với Range → 206
        const rangeOk = await request(app).get(signedAudio).set('Range', 'bytes=0-99');
        assert.equal(rangeOk.status, 206);
        assert.match(String(rangeOk.headers['content-range']), /^bytes 0-99\//);

        // Sửa chữ ký hoặc link hết hạn → 403
        assert.equal((await request(app).get(signedAudio.replace(/sig=[^&]+/, 'sig=tampered'))).status, 403);
        const expired = signSongMediaUrl({
            songId: song._id,
            kind: 'audio',
            key: song.audioKey,
            audioVersion: 1,
            scope: 'client',
            ttlSec: -10,
        }).replace(/exp=\d+/, `exp=${Math.floor(Date.now() / 1000) - 60}`);
        assert.equal((await request(app).get(expired)).status, 403);

        // Ép dl=1 khi allowDownload=false → 403
        const dlUrl = signSongMediaUrl({
            songId: song._id,
            kind: 'audio',
            key: song.audioKey,
            audioVersion: 1,
            scope: 'client',
            download: true,
        });
        assert.equal((await request(app).get(dlUrl)).status, 403);

        // Bật allowDownload=true → downloadUrl trả về Content-Disposition: attachment
        await admin.patch(`/api/v1/admin/songs/${song._id}`).field('allowDownload', 'true');
        const detailDl = await request(app).get(`/api/v1/songs/${song.slug}`);
        assert.ok(detailDl.body.data.song.downloadUrl);
        const dlOk = await request(app).get(detailDl.body.data.song.downloadUrl);
        assert.equal(dlOk.status, 200);
        assert.match(String(dlOk.headers['content-disposition']), /attachment;/);

        // Admin ẩn bài hát (inactive) → URL client đã cấp trước đó lập tức bị thu hồi (404)
        await admin.patch(`/api/v1/admin/songs/${song._id}/status/inactive`);
        assert.equal((await request(app).get(signedAudio)).status, 404);
        assert.equal((await request(app).get(`/api/v1/songs/${song._id}/stream-url`)).status, 404);

        // URL scope=admin trên bài inactive: thiếu cookie admin → 401; có cookie admin → 200
        const adminDetail = await admin.get(`/api/v1/admin/songs/${song._id}`);
        const adminAudio: string = adminDetail.body.data.audio;
        assert.equal((await request(app).get(adminAudio)).status, 401);
        assert.equal((await admin.get(adminAudio)).status, 200);
    });
});

describe('Audio version guards for LRC & Waveform', () => {
    const origFetch = globalThis.fetch;

    after(() => {
        globalThis.fetch = origFetch;
    });

    it('thay audio tăng audioVersion và xóa LRC cũ trừ khi xác nhận lrcForNewAudio=true; lưu LRC với audioVersion cũ → 409', async () => {
        const { email, password } = await createAdmin();
        const admin = await loginAdmin(app, email, password);
        const { song } = await createSongFixture(admin, { lrcLyrics: '[00:01.00] Old LRC' });
        assert.equal(song.audioVersion, 1);

        // Thay audio nhưng form vẫn gửi lrcLyrics cũ (không có lrcForNewAudio) → xóa LRC cũ
        const v2 = await admin
            .patch(`/api/v1/admin/songs/${song._id}`)
            .field('lrcLyrics', '[00:01.00] Old LRC')
            .attach('audio', WAV, { filename: 'v2.wav', contentType: 'audio/wav' });
        assert.equal(v2.status, 200);
        assert.equal(v2.body.data.audioVersion, 2);
        assert.equal(v2.body.data.lrcLyrics, '');

        // Gửi edit với audioVersion cũ (=1) và sửa LRC → 409 Conflict
        const staleSave = await admin
            .patch(`/api/v1/admin/songs/${song._id}`)
            .field('audioVersion', '1')
            .field('lrcLyrics', '[00:01.00] Stale LRC');
        assert.equal(staleSave.status, 409);

        // Thay audio kèm lrcForNewAudio=true → giữ LRC mới cho bản v3
        const v3 = await admin
            .patch(`/api/v1/admin/songs/${song._id}`)
            .field('lrcLyrics', '[00:02.00] New LRC')
            .field('lrcForNewAudio', 'true')
            .attach('audio', WAV, { filename: 'v3.wav', contentType: 'audio/wav' });
        assert.equal(v3.status, 200);
        assert.equal(v3.body.data.audioVersion, 3);
        assert.equal(v3.body.data.lrcLyrics, '[00:02.00] New LRC');
    });

    it('generate-waveform không ghi đè peaks của bản audio cũ nếu audio đã đổi trong lúc xử lý (409)', async () => {
        const { email, password } = await createAdmin();
        const admin = await loginAdmin(app, email, password);
        const { song } = await createSongFixture(admin);

        s3Mock.on(GetObjectCommand).resolves({
            Body: Readable.from([WAV]) as never,
            ContentType: 'audio/wav',
        });

        // Giả lập audio bị thay đổi trong DB đúng lúc worker đang tính waveform
        globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
            const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
            if (url.endsWith('/waveform')) {
                const headers = new Headers(init?.headers);
                assert.ok(Number(headers.get('X-Job-Timeout-Ms')) > 0);
                await Song.updateOne(
                    { _id: song._id },
                    { $set: { audioKey: 'songs/2026/12/newer.wav', audioVersion: 2 } }
                );
                return new Response(JSON.stringify({ peaks: [10, 20, 30] }), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                });
            }
            return origFetch(input, init);
        }) as typeof fetch;

        const res = await admin.post(`/api/v1/admin/songs/${song._id}/generate-waveform`);
        assert.equal(res.status, 409);
        const latest = await Song.findById(song._id).lean();
        assert.equal(latest?.waveformPeaks, undefined);
    });

    it('lrc.service gửi X-Job-Timeout-Ms, chặn file vượt dung lượng và giữ nguyên mã lỗi 429/504 từ worker', async () => {
        const oversized = Buffer.alloc(env.upload.maxAudioBytes + 1);
        await assert.rejects(
            () => generateLrcWithWorker({ buffer: oversized, filename: 'big.mp3', mimetype: 'audio/mpeg' }),
            (err: { status?: number }) => err.status === 413
        );

        let capturedTimeoutHeader = '';
        globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
            capturedTimeoutHeader = new Headers(init?.headers).get('X-Job-Timeout-Ms') || '';
            return new Response(JSON.stringify({ detail: 'Hàng đợi đầy' }), {
                status: 429,
                headers: { 'Content-Type': 'application/json' },
            });
        }) as typeof fetch;

        await assert.rejects(
            () => generateLrcWithWorker({ buffer: WAV, filename: 'song.wav', mimetype: 'audio/wav' }),
            (err: { status?: number }) => err.status === 429
        );
        assert.equal(capturedTimeoutHeader, '450000');
    });

    it('generate-lrc truyền aligner=ctc và giữ nguyên báo cáo trung thực (missing/ambiguous/null matchRate khi transcribe)', async () => {
        const { email, password } = await createAdmin();
        const admin = await loginAdmin(app, email, password);
        let capturedAligner = '';

        globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
            const fd = init?.body as FormData;
            capturedAligner = String(fd.get('aligner') || '');
            return new Response(
                JSON.stringify({
                    lrcLyrics: '[00:01.00] Dòng một\nDòng thiếu mốc',
                    plainLyrics: 'Dòng một\nDòng thiếu mốc',
                    language: 'vi',
                    duration: 10,
                    mode: 'align',
                    model: 'mms-fa-ctc',
                    aligner: 'ctc-mms-fa',
                    segments: 2,
                    totalLines: 2,
                    alignedLines: 1,
                    ambiguousLines: 0,
                    missingLines: 1,
                    matchedLines: 1,
                    matchRate: 50,
                    needsReviewCount: 1,
                    needsReviewRate: 50,
                    lowConfidenceIndices: [1],
                    reviewIndices: [1],
                    missingIndices: [1],
                    lines: [
                        { lineId: 0, text: 'Dòng một', startSec: 1.0, confidence: 0.9, status: 'aligned' },
                        { lineId: 1, text: 'Dòng thiếu mốc', startSec: null, confidence: 0.05, status: 'missing', reason: 'no_clear_vocal_signal' },
                    ],
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
        }) as typeof fetch;

        const res = await admin
            .post('/api/v1/admin/songs/generate-lrc')
            .field('plainLyrics', 'Dòng một\nDòng thiếu mốc')
            .field('aligner', 'ctc')
            .attach('audio', WAV, { filename: 'song.wav', contentType: 'audio/wav' });
        assert.equal(res.status, 200);
        assert.equal(capturedAligner, 'ctc');
        assert.equal(res.body.data.aligner, 'ctc-mms-fa');
        assert.equal(res.body.data.alignedLines, 1);
        assert.equal(res.body.data.missingLines, 1);
        assert.deepEqual(res.body.data.missingIndices, [1]);
        assert.equal(res.body.data.lines[1].startSec, null);
    });
});
