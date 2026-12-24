import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import type { Express } from 'express';
import { setupApp, teardownApp, resetState, createAdmin, loginAdmin, PNG, WAV } from './helpers';

let app: Express;

before(async () => {
    app = await setupApp();
});
after(teardownApp);
beforeEach(resetState);

describe('New Business Features (Playlist, Album, Singer Follow, Comments, Charts, Audit Log, Dashboard)', () => {
    it('end-to-end: album, playlist CRUD+reorder+privacy, singer follow, comments+moderation, charts, dashboard, audit log', async () => {
        const { email, password } = await createAdmin();
        const admin = await loginAdmin(app, email, password);

        const topic = (await admin.post('/api/v1/admin/topics').field('title', 'Pop').attach('avatar', PNG, 't.png')).body.data;
        const singer = (await admin.post('/api/v1/admin/singers').field('fullName', 'Mỹ Tâm').attach('avatar', PNG, 's.png')).body.data;
        const album = (
            await admin
                .post('/api/v1/admin/albums')
                .field('title', 'Tâm 9')
                .field('singerId', singer._id)
                .field('releaseYear', '2017')
                .attach('avatar', PNG, 'a.png')
        ).body.data;
        assert.ok(album._id);

        const s1 = (
            await admin
                .post('/api/v1/admin/songs')
                .field('title', 'Đừng Hỏi Em')
                .field('topicId', topic._id)
                .field('singerId', singer._id)
                .field('albumId', album._id)
                .field('lrcLyrics', '[00:01.00] Line 1\n[00:05.00] Line 2')
                .field('allowDownload', 'true')
                .attach('audio', WAV, { filename: 's1.wav', contentType: 'audio/wav' })
        ).body.data;
        const s2 = (
            await admin
                .post('/api/v1/admin/songs')
                .field('title', 'Người Hãy Quên Em Đi')
                .field('topicId', topic._id)
                .field('singerId', singer._id)
                .field('albumId', album._id)
                .attach('audio', WAV, { filename: 's2.wav', contentType: 'audio/wav' })
        ).body.data;

        // Parse metadata endpoint
        const meta = await admin
            .post('/api/v1/admin/songs/parse-metadata')
            .attach('audio', WAV, { filename: 'meta.wav', contentType: 'audio/wav' });
        assert.equal(meta.status, 200);
        assert.equal(typeof meta.body.data.duration, 'number');

        // Album client detail
        const albumRes = await request(app).get(`/api/v1/albums/${album.slug}`);
        assert.equal(albumRes.status, 200);
        assert.equal(albumRes.body.data.songs.length, 2);

        // User 1 & User 2
        const u1 = request.agent(app);
        const u2 = request.agent(app);
        await u1.post('/api/v1/auth/register').send({ fullName: 'Fan 1', email: 'fan1@test.com', password: 'Password1' });
        await u2.post('/api/v1/auth/register').send({ fullName: 'Fan 2', email: 'fan2@test.com', password: 'Password1' });

        // Singer detail + follow toggle
        const follow = await u1.patch(`/api/v1/singers/${singer._id}/follow`);
        assert.equal(follow.status, 200);
        assert.equal(follow.body.data.isFollowing, true);
        assert.equal(follow.body.data.followerCount, 1);

        const singerDetail = await u1.get(`/api/v1/singers/${singer.slug}`);
        assert.equal(singerDetail.body.data.songs.length, 2);
        assert.equal(singerDetail.body.data.albums.length, 1);
        assert.equal(singerDetail.body.data.isFollowing, true);

        // Personal Playlist: create private → u2 blocked (403) → add 2 songs → reorder → make public → u2 views
        const pl = (
            await u1
                .post('/api/v1/playlists')
                .field('title', 'Nhạc Chill Của Tôi')
                .field('isPublic', 'false')
        ).body.data;
        assert.equal((await u2.get(`/api/v1/playlists/${pl._id}`)).status, 403);
        await u1.post(`/api/v1/playlists/${pl._id}/songs`).send({ songId: s1._id });
        await u1.post(`/api/v1/playlists/${pl._id}/songs`).send({ songId: s2._id });
        await u1.patch(`/api/v1/playlists/${pl._id}/reorder`).send({ songIds: [s2._id, s1._id] });
        const plMine = await u1.get(`/api/v1/playlists/${pl._id}`);
        assert.deepEqual(
            plMine.body.data.songs.map((x: { _id: string }) => x._id),
            [s2._id, s1._id]
        );
        await u1.patch(`/api/v1/playlists/${pl._id}`).field('isPublic', 'true');
        assert.equal((await u2.get(`/api/v1/playlists/${pl._id}`)).status, 200);

        // Comments + reply + admin hide + owner delete
        const c1 = (await u1.post(`/api/v1/songs/${s1._id}/comments`).send({ content: 'Bài hay quá!' })).body.data;
        await u2.post(`/api/v1/songs/${s1._id}/comments`).send({ content: 'Đồng ý!', parentId: c1._id });
        const listC = await request(app).get(`/api/v1/songs/${s1._id}/comments`);
        assert.equal(listC.body.data.length, 1);
        assert.equal(listC.body.data[0].replies.length, 1);

        // u2 không xóa được bình luận của u1
        assert.equal((await u2.delete(`/api/v1/comments/${c1._id}`)).status, 403);
        // Admin ẩn bình luận → client không thấy nữa
        assert.equal((await admin.patch(`/api/v1/admin/comments/${c1._id}/status/hidden`)).status, 200);
        assert.equal((await request(app).get(`/api/v1/songs/${s1._id}/comments`)).body.data.length, 0);

        // Charts & related songs
        await u1.patch(`/api/v1/songs/${s1._id}/listen`);
        const charts = await request(app).get('/api/v1/charts?period=week');
        assert.equal(charts.status, 200);
        assert.equal(charts.body.data.topListen[0]._id, s1._id);

        const related = await request(app).get(`/api/v1/songs/${s1._id}/related`);
        assert.equal(related.status, 200);
        assert.equal(related.body.data[0]._id, s2._id);

        // Dashboard analytics + Audit logs
        const dash = await admin.get('/api/v1/admin/dashboard');
        assert.equal(dash.status, 200);
        assert.equal(dash.body.data.totalAlbums, 1);
        assert.equal(dash.body.data.dailyListens.length, 7);
        assert.ok(dash.body.data.topSongs.length >= 1);

        const logs = await admin.get('/api/v1/admin/audit-logs');
        assert.equal(logs.status, 200);
        assert.ok(logs.body.data.length >= 4);

        // LRC endpoints: status + validation (missing title / missing audio+songId)
        const workerStatus = await admin.get('/api/v1/admin/songs/lrc-worker/status');
        assert.equal(workerStatus.status, 200);
        assert.equal(typeof workerStatus.body.data.available, 'boolean');

        const missingTitle = await admin.get('/api/v1/admin/songs/lookup-lrc');
        assert.equal(missingTitle.status, 400);

        const missingAudio = await admin.post('/api/v1/admin/songs/generate-lrc');
        assert.equal(missingAudio.status, 400);

        // Chuyển bài hát sang chủ đề mới → không còn xuất hiện ở chủ đề cũ
        const topic2 = (await admin.post('/api/v1/admin/topics').field('title', 'Rock').attach('avatar', PNG, 't2.png')).body.data;
        const moveRes = await admin.patch(`/api/v1/admin/songs/${s1._id}`).field('topicId', topic2._id);
        assert.equal(moveRes.status, 200);
        assert.deepEqual(moveRes.body.data.topicIds, [topic2._id]);
        const oldTopicSongs = await request(app).get(`/api/v1/topics/${topic.slug}/songs`);
        assert.equal(oldTopicSongs.status, 200);
        assert.equal(
            oldTopicSongs.body.data.songs.some((x: { _id: string }) => x._id === s1._id),
            false
        );

        // #1: Personal stats & recommendations
        const stats = await u1.get('/api/v1/me/stats?period=all');
        assert.equal(stats.status, 200);
        assert.ok(stats.body.data.totalPlays >= 1);
        assert.equal(stats.body.data.topSongs[0]._id, s1._id);

        const recs = await u1.get('/api/v1/recommendations');
        assert.equal(recs.status, 200);
        assert.ok(typeof recs.body.data.reason === 'string');
        assert.ok(Array.isArray(recs.body.data.songs));

        // #5: Notifications (u1 got notified when u2 replied to comment; also when followed singer drops new song)
        await admin
            .post('/api/v1/admin/songs')
            .field('title', 'Bản Hit Mới')
            .field('topicId', topic._id)
            .field('singerId', singer._id)
            .attach('audio', WAV, { filename: 's3.wav', contentType: 'audio/wav' });
        const notifs = await u1.get('/api/v1/notifications');
        assert.equal(notifs.status, 200);
        assert.ok(notifs.body.data.items.length >= 2);
        assert.ok(notifs.body.data.unreadCount >= 2);
        const readAll = await u1.patch('/api/v1/notifications/read-all');
        assert.equal(readAll.status, 200);
        const notifsAfter = await u1.get('/api/v1/notifications');
        assert.equal(notifsAfter.body.data.unreadCount, 0);

        // #6: Content Reports + Admin Moderation
        const rep = await u1
            .post('/api/v1/reports')
            .send({ targetType: 'song', targetId: s1._id, reason: 'wrong_lyrics', details: 'Lệch 1 giây' });
        assert.equal(rep.status, 201);
        const repList = await admin.get('/api/v1/admin/reports?status=pending');
        assert.equal(repList.status, 200);
        assert.equal(repList.body.data.length, 1);
        const repResolve = await admin
            .patch(`/api/v1/admin/reports/${rep.body.data._id}`)
            .send({ status: 'resolved', resolutionNote: 'Đã căn lại LRC' });
        assert.equal(repResolve.status, 200);
        assert.equal(repResolve.body.data.status, 'resolved');

        // #4: Party rooms listing
        const rooms = await request(app).get('/api/v1/party/rooms');
        assert.equal(rooms.status, 200);
        assert.ok(Array.isArray(rooms.body.data));

        // #11: Auth config + Multi-device sessions & remote revoke
        const authCfg = await request(app).get('/api/v1/auth/config');
        assert.equal(authCfg.status, 200);
        assert.equal(typeof authCfg.body.data.googleClientId, 'string');

        const u1Device2 = request.agent(app);
        const login2 = await u1Device2
            .post('/api/v1/auth/login')
            .set('User-Agent', 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1')
            .send({ email: 'fan1@test.com', password: 'Password1' });
        assert.equal(login2.status, 200);

        const sessList = await u1Device2.get('/api/v1/auth/sessions');
        assert.equal(sessList.status, 200);
        assert.ok(sessList.body.data.length >= 2);
        assert.ok(sessList.body.data.some((s: { isCurrent: boolean }) => s.isCurrent));

        // Revoke all other devices from device 2 → device 1 should be logged out (401 on protected endpoint)
        const revokeOthers = await u1Device2.delete('/api/v1/auth/sessions');
        assert.equal(revokeOthers.status, 200);
        assert.ok(revokeOthers.body.data.revokedCount >= 1);
        const u1AfterRevoke = await u1.get('/api/v1/auth/sessions');
        assert.equal(u1AfterRevoke.status, 401);
        // Device 2 remains authenticated
        const u1Device2Check = await u1Device2.get('/api/v1/auth/sessions');
        assert.equal(u1Device2Check.status, 200);
        assert.equal(u1Device2Check.body.data.length, 1);

        // Admin Advanced Search & Multi-Criteria Filtering
        // 1. Songs: cross-table search by singer name + topicId + hasLrc + allowDownload + limit
        const songsBySingerKw = await admin.get('/api/v1/admin/songs?keyword=Mỹ%20Tâm');
        assert.equal(songsBySingerKw.status, 200);
        assert.ok(songsBySingerKw.body.data.items.length >= 2);

        const songsWithLrc = await admin.get(`/api/v1/admin/songs?topicId=${topic2._id}&hasLrc=yes&allowDownload=yes`);
        assert.equal(songsWithLrc.status, 200);
        assert.equal(songsWithLrc.body.data.items.length, 1);
        assert.equal(songsWithLrc.body.data.items[0]._id, s1._id);

        const songsNoLrc = await admin.get('/api/v1/admin/songs?hasLrc=no&limit=1');
        assert.equal(songsNoLrc.status, 200);
        assert.equal(songsNoLrc.body.data.items.length, 1);
        assert.equal(songsNoLrc.body.pagination.limitItems, 1);

        // 2. Albums: filter by releaseYear & search by singer name
        const albumsFilter = await admin.get('/api/v1/admin/albums?keyword=Mỹ%20Tâm&releaseYear=2017');
        assert.equal(albumsFilter.status, 200);
        assert.equal(albumsFilter.body.data.items.length, 1);

        // 3. Comments: cross-table search by user name + filter type=reply
        const commentReplies = await admin.get('/api/v1/admin/comments?keyword=Fan%202&type=reply');
        assert.equal(commentReplies.status, 200);
        assert.equal(commentReplies.body.data.length, 1);

        // 4. Reports: filter by targetType + reason + keyword
        const repFiltered = await admin.get('/api/v1/admin/reports?targetType=song&reason=wrong_lyrics&keyword=Lệch');
        assert.equal(repFiltered.status, 200);
        assert.equal(repFiltered.body.data.length, 1);

        // 5. Users: filter by emailVerified & authProvider + AuditLogs keyword search
        const unverifiedUsers = await admin.get('/api/v1/admin/users?emailVerified=no&authProvider=local');
        assert.equal(unverifiedUsers.status, 200);
        assert.ok(unverifiedUsers.body.data.length >= 2);

        const auditFiltered = await admin.get('/api/v1/admin/audit-logs?resource=reports&keyword=resolved');
        assert.equal(auditFiltered.status, 200);
        assert.ok(auditFiltered.body.data.length >= 1);
    });
});
