import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import type { Express } from 'express';
import { setupApp, teardownApp, resetState, createAdmin, loginAdmin, uploadedKeys, deletedKeys, s3Mock, PNG, WAV } from './helpers';
import Song from '../models/song.model';
import Topic from '../models/topic.model';
import FavoriteSong from '../models/favorite-song.model';

let app: Express;

before(async () => {
    app = await setupApp();
});
after(teardownApp);
beforeEach(resetState);

const createCatalog = async (agent: request.Agent) => {
    const topic = await agent.post('/api/v1/admin/topics').field('title', 'Nhạc Trẻ').attach('avatar', PNG, 'cover.png');
    const singer = await agent.post('/api/v1/admin/singers').field('fullName', 'Sơn Tùng M-TP').attach('avatar', PNG, 'singer.png');
    return { topic: topic.body.data, singer: singer.body.data };
};

const createSong = (agent: request.Agent, topicId: string, singerId: string, title = 'Lạc Trôi') =>
    agent
        .post('/api/v1/admin/songs')
        .field('title', title)
        .field('topicId', topicId)
        .field('singerId', singerId)
        .attach('avatar', PNG, 'cover.png')
        .attach('audio', WAV, { filename: 'song.wav', contentType: 'audio/wav' });

describe('Admin catalog, MinIO, Referential Integrity & Trash', () => {
    it('tạo song trích xuất duration, kiểm tra tham chiếu topic/singer, upload MinIO', async () => {
        const { email, password } = await createAdmin();
        const agent = await loginAdmin(app, email, password);
        const { topic, singer } = await createCatalog(agent);
        assert.ok(topic.avatarKey.startsWith('covers/'));
        assert.ok(singer.avatarKey.startsWith('avatars/'));
        assert.equal(singer.slug, 'son-tung-m-tp');

        // topicId giả → 400
        const badRef = await createSong(agent, '507f1f77bcf86cd799439011', singer._id);
        assert.equal(badRef.status, 400);

        const res = await createSong(agent, topic._id, singer._id);
        assert.equal(res.status, 201);
        const song = res.body.data;
        assert.ok(song.coverKey.startsWith('covers/'));
        assert.ok(song.audioKey.startsWith('songs/'));
        assert.match(song.audio, /^\/api\/v1\/media\/songs\/[^/]+\/audio\?.*scope=admin.*sig=/);
        assert.equal(song.audioVersion, 1);
        assert.ok(uploadedKeys().includes(song.audioKey));

        // Không thể xóa topic/singer khi đang có bài hát tham chiếu
        assert.equal((await agent.delete(`/api/v1/admin/topics/${topic._id}`)).status, 400);
        assert.equal((await agent.delete(`/api/v1/admin/singers/${singer._id}`)).status, 400);
    });

    it('thiếu audio → 400; sai định dạng → 400 và rollback object đã upload', async () => {
        const { email, password } = await createAdmin();
        const agent = await loginAdmin(app, email, password);
        const { topic, singer } = await createCatalog(agent);
        s3Mock.resetHistory();

        const noAudio = await agent.post('/api/v1/admin/songs').field('title', 'X').field('topicId', topic._id).field('singerId', singer._id);
        assert.equal(noAudio.status, 400);

        const bad = await agent
            .post('/api/v1/admin/songs')
            .field('title', 'X')
            .field('topicId', topic._id)
            .field('singerId', singer._id)
            .attach('avatar', PNG, 'cover.png')
            .attach('audio', Buffer.from('not audio'), { filename: 'x.txt', contentType: 'text/plain' });
        assert.equal(bad.status, 400);
        await new Promise((r) => setTimeout(r, 50));
        const [coverKey] = uploadedKeys();
        assert.ok(coverKey?.startsWith('covers/'));
        assert.deepEqual(deletedKeys(), [coverKey]);
    });

    it('sửa song thay audio xóa object cũ; xóa mềm vào thùng rác → khôi phục → xóa vĩnh viễn xóa MinIO', async () => {
        const { email, password } = await createAdmin();
        const agent = await loginAdmin(app, email, password);
        const { topic, singer } = await createCatalog(agent);
        const song = (await createSong(agent, topic._id, singer._id)).body.data;
        s3Mock.resetHistory();

        // Thay audio → xóa ngay object audio cũ
        const edit = await agent.patch(`/api/v1/admin/songs/${song._id}`).field('title', 'Remix').attach('audio', WAV, { filename: 'n.wav', contentType: 'audio/wav' });
        assert.equal(edit.status, 200);
        assert.equal(edit.body.data.title, 'Remix');
        assert.deepEqual(deletedKeys(), [song.audioKey]);

        // Soft delete vào thùng rác → giữ media để khôi phục
        s3Mock.resetHistory();
        assert.equal((await agent.delete(`/api/v1/admin/songs/${song._id}`)).status, 200);
        assert.deepEqual(deletedKeys(), []);
        const doc = await Song.findById(song._id);
        assert.equal(doc!.deleted, true);
        assert.ok(doc!.deleteAt instanceof Date);

        // Thấy trong thùng rác và khôi phục được
        const trash = await agent.get('/api/v1/admin/trash?resource=songs');
        assert.equal(trash.status, 200);
        assert.equal(trash.body.data.length, 1);
        assert.equal((await agent.post(`/api/v1/admin/trash/songs/${song._id}/restore`)).status, 200);
        assert.equal((await Song.findById(song._id))!.deleted, false);

        // Chuyển lại vào thùng rác rồi xóa vĩnh viễn → xóa sạch DB + MinIO
        assert.equal((await agent.delete(`/api/v1/admin/songs/${song._id}`)).status, 200);
        assert.equal((await agent.delete(`/api/v1/admin/trash/songs/${song._id}/permanent`)).status, 200);
        assert.equal(await Song.findById(song._id), null);
        assert.deepEqual(deletedKeys().sort(), [edit.body.data.audioKey, song.coverKey].sort());
    });

    it('list: phân trang 10/trang, tìm không dấu, keyword "(" không lỗi, change-position', async () => {
        const { email, password } = await createAdmin();
        const agent = await loginAdmin(app, email, password);
        const { topic, singer } = await createCatalog(agent);
        for (const t of ['Lạc Trôi', 'Bài 1', 'Bài 2', 'Bài 3', 'Bài 4', 'Bài 5', 'Bài 6', 'Bài 7', 'Bài 8', 'Bài 9', 'Bài 10']) {
            await createSong(agent, topic._id, singer._id, t);
        }

        const page2 = await agent.get('/api/v1/admin/songs?page=2');
        assert.equal(page2.body.pagination.totalItems, 11);
        assert.equal(page2.body.pagination.totalPage, 2);
        assert.equal(page2.body.data.items.length, 1);

        const search = await agent.get('/api/v1/admin/songs').query({ keyword: 'lac' });
        assert.equal(search.body.data.items.length, 1);
        assert.equal((await agent.get('/api/v1/admin/songs').query({ keyword: '(' })).status, 200);

        const id = search.body.data.items[0]._id;
        assert.equal((await agent.patch('/api/v1/admin/songs/change-multi').send({ ids: [`${id}-42`], type: 'change-position' })).status, 200);
        assert.equal((await Song.findById(id))!.position, 42);
    });

    it('phân quyền: thiếu quyền → 403, cấp quyền qua ma trận → 200, lọc quyền không hợp lệ', async () => {
        const admin = await createAdmin();
        const viewer = await createAdmin({ permissions: ['songs_view'] });
        const adminAgent = await loginAdmin(app, admin.email, admin.password);
        const viewerAgent = await loginAdmin(app, viewer.email, viewer.password);

        assert.equal((await viewerAgent.get('/api/v1/admin/songs')).status, 200);
        assert.equal((await viewerAgent.get('/api/v1/admin/topics')).status, 403);

        const res = await adminAgent
            .patch('/api/v1/admin/roles/permissions')
            .send({ permissions: [{ id: String(viewer.role._id), permissions: ['songs_view', 'topics_view', 'hacker'] }] });
        assert.equal(res.status, 200);
        const updated = res.body.data.find((r: { _id: string }) => r._id === String(viewer.role._id));
        assert.deepEqual(updated.permissions, ['songs_view', 'topics_view']);
        assert.equal((await viewerAgent.get('/api/v1/admin/topics')).status, 200);
    });
});

describe('Client music fixes (active filter, per-user like, anti-spam listen, search by singer)', () => {
    it('chủ đề inactive không hiện ở /home và /topics; bài inactive không hiện ở favorite', async () => {
        const { email, password } = await createAdmin();
        const agent = await loginAdmin(app, email, password);
        const { topic, singer } = await createCatalog(agent);
        const song = (await createSong(agent, topic._id, singer._id)).body.data;

        await Topic.updateOne({ _id: topic._id }, { status: 'inactive' });
        assert.equal((await request(app).get('/api/v1/topics')).body.data.length, 0);
        assert.equal((await request(app).get('/api/v1/home')).body.data.topics.length, 0);

        const u = request.agent(app);
        await u.post('/api/v1/auth/register').send({ fullName: 'U', email: 'u@test.com', password: 'Password1' });
        await u.patch(`/api/v1/songs/${song._id}/favorite/yes`);
        assert.equal((await u.get('/api/v1/favorite-songs')).body.data.length, 1);

        await Song.updateOne({ _id: song._id }, { status: 'inactive' });
        assert.equal((await u.get('/api/v1/favorite-songs')).body.data.length, 0);
    });

    it('like gắn với user (không spam, không âm), listen chống spam 30s, search tìm được theo tên ca sĩ', async () => {
        const { email, password } = await createAdmin();
        const agent = await loginAdmin(app, email, password);
        const { topic, singer } = await createCatalog(agent);
        const song = (await createSong(agent, topic._id, singer._id)).body.data;

        // Tìm theo tên ca sĩ
        const searchBySinger = await request(app).get('/api/v1/search').query({ keyword: 'Sơn Tùng' });
        assert.equal(searchBySinger.body.data.songs.length, 1);
        assert.equal(searchBySinger.body.data.singers.length, 1);

        // Like cần đăng nhập
        assert.equal((await request(app).patch(`/api/v1/songs/${song._id}/like/yes`)).status, 401);

        const u1 = request.agent(app);
        const u2 = request.agent(app);
        await u1.post('/api/v1/auth/register').send({ fullName: 'U1', email: 'u1@test.com', password: 'Password1' });
        await u2.post('/api/v1/auth/register').send({ fullName: 'U2', email: 'u2@test.com', password: 'Password1' });

        // Bấm like 2 lần vẫn chỉ cộng 1; bỏ like khi chưa like không bao giờ xuống âm
        assert.equal((await u1.patch(`/api/v1/songs/${song._id}/like/yes`)).body.data.like, 1);
        assert.equal((await u1.patch(`/api/v1/songs/${song._id}/like/yes`)).body.data.like, 1);
        assert.equal((await u2.patch(`/api/v1/songs/${song._id}/like/no`)).body.data.like, 1);
        assert.equal((await u1.patch(`/api/v1/songs/${song._id}/like/no`)).body.data.like, 0);
        assert.equal((await u1.patch(`/api/v1/songs/${song._id}/like/no`)).body.data.like, 0);

        // Listen chống spam trong 30s + lưu lịch sử nghe
        const l1 = await u1.patch(`/api/v1/songs/${song._id}/listen`);
        assert.equal(l1.body.data.listen, 1);
        assert.equal(l1.body.data.counted, true);
        const l2 = await u1.patch(`/api/v1/songs/${song._id}/listen`);
        assert.equal(l2.body.data.listen, 1);
        assert.equal(l2.body.data.counted, false);

        const hist = await u1.get('/api/v1/history');
        assert.equal(hist.body.data.length, 1);

        // Favorite per-user
        await u1.patch(`/api/v1/songs/${song._id}/favorite/yes`);
        await u2.patch(`/api/v1/songs/${song._id}/favorite/yes`);
        assert.equal(await FavoriteSong.countDocuments({ songId: song._id }), 2);
    });
});
