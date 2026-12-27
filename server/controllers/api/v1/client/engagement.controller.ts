import { Request, Response } from 'express';
import ListeningHistory from '../../../../models/listening-history.model';
import ListenLog from '../../../../models/listen-log.model';
import Song from '../../../../models/song.model';
import Singer from '../../../../models/singer.model';
import Topic from '../../../../models/topic.model';
import SongLike from '../../../../models/song-like.model';
import SingerFollow from '../../../../models/singer-follow.model';
import FavoriteSong from '../../../../models/favorite-song.model';
import Notification from '../../../../models/notification.model';
import Report from '../../../../models/report.model';
import Comment from '../../../../models/comment.model';
import { ok, created, ApiError, str } from '../../../../helpers/response';
import { validObjectIds } from '../../../../helpers/adminList';
import { attachSingers } from '../../../../helpers/songRelations';
import { listPartyRooms } from '../../../../services/party.service';

// ===================== #1: Personal Music Stats (Wrapped) =====================
const VN_OFFSET_MS = 7 * 3_600_000; // Asia/Ho_Chi_Minh (UTC+7, không có DST)
const vnDayKey = (t: number): string => new Date(t + VN_OFFSET_MS).toISOString().slice(0, 10);

// [GET] /api/v1/me/stats?period=week|month|all 🔒
// Tổng hợp từ ListenLog (mỗi lượt nghe được tính = 1 bản ghi) → playCount thật; fallback ListeningHistory cho dữ liệu cũ.
export const personalStats = async (req: Request, res: Response) => {
    const userId = String(res.locals.user._id);
    const rawPeriod = str(req.query.period);
    const period: 'week' | 'month' | 'all' = rawPeriod === 'week' || rawPeriod === 'month' ? rawPeriod : 'all';

    const since =
        period === 'week'
            ? new Date(Date.now() - 7 * 86_400_000)
            : period === 'month'
              ? new Date(Date.now() - 30 * 86_400_000)
              : null;
    const match: Record<string, unknown> = { userId };
    if (since) match.playedAt = { $gte: since };

    const perSong = await ListenLog.aggregate<{ _id: string; plays: number; lastPlayed: Date }>([
        { $match: match },
        { $group: { _id: '$songId', plays: { $sum: 1 }, lastPlayed: { $max: '$playedAt' } } },
        { $sort: { plays: -1, lastPlayed: -1 } },
        { $limit: 5000 },
    ]);
    const songCountMap = new Map<string, number>(perSong.map((p) => [String(p._id), p.plays]));

    // Fallback: bài có trong lịch sử nghe nhưng chưa có ListenLog (dữ liệu cũ) → tính 1 lượt
    const historyMatch: Record<string, unknown> = { userId };
    if (since) historyMatch.playedAt = { $gte: since };
    const history = await ListeningHistory.find(historyMatch).select('songId').sort({ playedAt: -1 }).limit(1000).lean();
    for (const h of history) {
        if (h.songId && !songCountMap.has(h.songId)) songCountMap.set(h.songId, 1);
    }

    const songIds = validObjectIds([...songCountMap.keys()]);
    const songs = songIds.length
        ? await Song.find({ _id: { $in: songIds }, status: 'active', deleted: false }).select(
              'title slug avatar singerId singerIds topicId duration like listen allowDownload audio audioKey audioVersion lrcLyrics instrumentalAudio instrumentalKey waveformPeaks'
          )
        : [];
    const enrichedSongs = await attachSingers(songs);
    const songMap = new Map(enrichedSongs.map((s) => [String((s as Record<string, unknown>)._id), s as Record<string, unknown>]));

    let totalSeconds = 0;
    let totalPlays = 0;
    const singerCounts = new Map<string, number>();
    const topicCounts = new Map<string, number>();

    for (const [songId, plays] of songCountMap) {
        const s = songMap.get(songId);
        if (!s) continue;
        totalPlays += plays;
        totalSeconds += (Number(s.duration) || 180) * plays;
        const singerSet = new Set<string>(
            [s.singerId, ...(Array.isArray(s.singerIds) ? s.singerIds : [])].filter(Boolean).map(String)
        );
        for (const sid of singerSet) singerCounts.set(sid, (singerCounts.get(sid) || 0) + plays);
        if (s.topicId) topicCounts.set(String(s.topicId), (topicCounts.get(String(s.topicId)) || 0) + plays);
    }

    // Top 5 bài hát theo số lượt nghe thật
    const topSongs = [...songCountMap.entries()]
        .filter(([id]) => songMap.has(id))
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([id, playCount]) => ({ ...songMap.get(id), playCount }));

    // Top 5 nghệ sĩ (chỉ ca sĩ đang hoạt động)
    const singerEntries = [...singerCounts.entries()].sort((a, b) => b[1] - a[1]);
    const singerDocs = singerEntries.length
        ? await Singer.find({
              _id: { $in: validObjectIds(singerEntries.slice(0, 50).map(([id]) => id)) },
              status: 'active',
              deleted: false,
          }).select('fullName slug avatar')
        : [];
    const singerMap = new Map(singerDocs.map((s) => [String(s._id), s]));
    const topSingers = singerEntries
        .filter(([id]) => singerMap.has(id))
        .slice(0, 5)
        .map(([id, playCount]) => {
            const s = singerMap.get(id)!;
            return { _id: String(s._id), fullName: s.fullName || '', slug: s.slug, avatar: s.avatar, playCount };
        });

    // Top chủ đề (%) – chỉ chủ đề đang hoạt động
    const topicEntries = [...topicCounts.entries()].sort((a, b) => b[1] - a[1]);
    const topicDocs = topicEntries.length
        ? await Topic.find({
              _id: { $in: validObjectIds(topicEntries.slice(0, 50).map(([id]) => id)) },
              status: 'active',
              deleted: false,
          }).select('title slug')
        : [];
    const topicMap = new Map(topicDocs.map((t) => [String(t._id), t]));
    const validTopicEntries = topicEntries.filter(([id]) => topicMap.has(id));
    const totalTopicHits = validTopicEntries.reduce((a, [, n]) => a + n, 0) || 1;
    const topTopics = validTopicEntries.slice(0, 6).map(([id, playCount]) => {
        const t = topicMap.get(id)!;
        return {
            _id: String(t._id),
            title: t.title || '',
            slug: t.slug,
            playCount,
            percent: Math.round((playCount / totalTopicHits) * 100),
        };
    });

    // Hoạt động 7 ngày gần nhất theo giờ Việt Nam
    const now = Date.now();
    const dayKeys: string[] = [];
    for (let i = 6; i >= 0; i--) dayKeys.push(vnDayKey(now - i * 86_400_000));
    const dayStart = new Date(`${dayKeys[0]}T00:00:00+07:00`);
    const daily = await ListenLog.aggregate<{ _id: string; count: number }>([
        { $match: { userId, playedAt: { $gte: dayStart } } },
        {
            $group: {
                _id: { $dateToString: { format: '%Y-%m-%d', date: '$playedAt', timezone: '+07:00' } },
                count: { $sum: 1 },
            },
        },
    ]);
    const dailyMap = new Map(daily.map((d) => [d._id, d.count]));
    const dailyActivity = dayKeys.map((date) => ({ date, count: dailyMap.get(date) || 0 }));

    ok(res, {
        period,
        totalPlays,
        totalMinutes: Math.round(totalSeconds / 60),
        uniqueSongs: [...songCountMap.keys()].filter((id) => songMap.has(id)).length,
        topSongs,
        topSingers,
        topTopics,
        dailyActivity,
    });
};

// ===================== #1: Personalized Daily Mix ("Dành riêng cho bạn") =====================
// [GET] /api/v1/recommendations
export const recommendations = async (req: Request, res: Response) => {
    const userId = res.locals.user ? String(res.locals.user._id) : null;

    if (!userId) {
        const popular = await Song.find({ status: 'active', deleted: false })
            .select(
                'avatar title slug singerId singerIds topicId albumId duration like listen allowDownload audio audioKey audioVersion lrcLyrics instrumentalAudio instrumentalKey waveformPeaks'
            )
            .sort({ listen: -1, like: -1 })
            .limit(8);
        ok(res, {
            reason: 'Tuyển chọn phổ biến nhất trên Music App',
            songs: await attachSingers(popular),
        });
        return;
    }

    const [history, likes, favs, follows] = await Promise.all([
        ListeningHistory.find({ userId }).sort({ playedAt: -1 }).limit(30).select('songId'),
        SongLike.find({ userId }).select('songId'),
        FavoriteSong.find({ userId }).select('songId'),
        SingerFollow.find({ userId }).select('singerId'),
    ]);

    const interactedIds = validObjectIds([
        ...history.map((h) => h.songId),
        ...likes.map((l) => l.songId),
        ...favs.map((f) => f.songId),
    ]);

    const seedSongs = interactedIds.length
        ? await Song.find({ _id: { $in: interactedIds }, deleted: false }).select('topicId singerId')
        : [];

    const preferredTopicIds = [...new Set(seedSongs.map((s) => s.topicId).filter(Boolean) as string[])];
    const preferredSingerIds = [
        ...new Set([...follows.map((f) => f.singerId), ...seedSongs.map((s) => s.singerId).filter(Boolean) as string[]]),
    ];

    const or: Record<string, unknown>[] = [];
    if (preferredSingerIds.length) or.push({ singerId: { $in: preferredSingerIds } }, { singerIds: { $in: preferredSingerIds } });
    if (preferredTopicIds.length) or.push({ topicId: { $in: preferredTopicIds } }, { topicIds: { $in: preferredTopicIds } });

    const seenSet = new Set(interactedIds);
    const SELECT =
        'avatar title slug singerId singerIds topicId albumId duration like listen allowDownload audio audioKey audioVersion lrcLyrics instrumentalAudio instrumentalKey waveformPeaks';
    let picked = or.length
        ? await Song.find({
              status: 'active',
              deleted: false,
              $or: or,
              ...(seenSet.size ? { _id: { $nin: validObjectIds([...seenSet]) } } : {}),
          })
              .select(SELECT)
              .sort({ listen: -1, createdAt: -1 })
              .limit(8)
        : [];

    // Bổ sung nếu chưa đủ 8 bài: ưu tiên bài chưa tương tác, sau đó mới cho phép bài đã nghe
    if (picked.length < 8) {
        const excludeIds = validObjectIds([...picked.map((p) => String(p._id)), ...seenSet]);
        const fill = await Song.find({
            status: 'active',
            deleted: false,
            ...(excludeIds.length ? { _id: { $nin: excludeIds } } : {}),
        })
            .select(SELECT)
            .sort({ listen: -1, like: -1 })
            .limit(8 - picked.length);
        picked = [...picked, ...fill];
    }
    if (picked.length < 8) {
        const excludeIds = validObjectIds(picked.map((p) => String(p._id)));
        const fill = await Song.find({
            status: 'active',
            deleted: false,
            ...(excludeIds.length ? { _id: { $nin: excludeIds } } : {}),
        })
            .select(SELECT)
            .sort({ listen: -1, like: -1 })
            .limit(8 - picked.length);
        picked = [...picked, ...fill];
    }

    ok(res, {
        reason: or.length
            ? 'Gợi ý dựa trên nghệ sĩ theo dõi, bài yêu thích & lịch sử nghe gần đây của bạn'
            : 'Khám phá những ca khúc nổi bật dành cho bạn',
        songs: await attachSingers(picked),
    });
};

// ===================== #5: Notifications Center =====================
// [GET] /api/v1/notifications 🔒
export const notificationsIndex = async (req: Request, res: Response) => {
    const userId = String(res.locals.user._id);
    const items = await Notification.find({ userId }).sort({ createdAt: -1 }).limit(30);
    const unreadCount = await Notification.countDocuments({ userId, read: false });
    ok(res, { items, unreadCount });
};

// [PATCH] /api/v1/notifications/:id/read 🔒
export const notificationRead = async (req: Request, res: Response) => {
    const userId = String(res.locals.user._id);
    const id = req.params.id;
    if (!validObjectIds([id]).length) throw new ApiError(400, 'ID thông báo không hợp lệ');
    await Notification.updateOne({ _id: id, userId }, { read: true });
    ok(res, null, 'Đã đánh dấu đã đọc');
};

// [PATCH] /api/v1/notifications/read-all 🔒
export const notificationsReadAll = async (req: Request, res: Response) => {
    const userId = String(res.locals.user._id);
    await Notification.updateMany({ userId, read: false }, { read: true });
    ok(res, null, 'Đã đánh dấu đọc tất cả thông báo');
};

// ===================== #6: Client Content Report =====================
const VALID_REASONS = new Set(['broken_audio', 'wrong_lyrics', 'copyright', 'spam', 'inappropriate', 'other']);

// [POST] /api/v1/reports 🔒
export const reportCreate = async (req: Request, res: Response) => {
    const userId = String(res.locals.user._id);
    const targetType = req.body?.targetType === 'comment' ? 'comment' : req.body?.targetType === 'song' ? 'song' : null;
    const targetId = String(req.body?.targetId || '').trim();
    const reason = String(req.body?.reason || '').trim();
    const details = String(req.body?.details || '').trim().slice(0, 600);

    if (!targetType) throw new ApiError(400, 'Loại đối tượng báo cáo không hợp lệ');
    if (!validObjectIds([targetId]).length) throw new ApiError(400, 'ID đối tượng không hợp lệ');
    if (!VALID_REASONS.has(reason)) throw new ApiError(400, 'Lý do báo cáo không hợp lệ');

    if (targetType === 'song') {
        const exists = await Song.exists({ _id: targetId, status: 'active', deleted: false });
        if (!exists) throw new ApiError(404, 'Không tìm thấy bài hát');
    } else {
        const comment = await Comment.findOne({ _id: targetId, status: 'active', deleted: false }).select('userId');
        if (!comment) throw new ApiError(404, 'Không tìm thấy bình luận');
        if (comment.userId === userId) throw new ApiError(400, 'Bạn không thể báo cáo bình luận của chính mình');
    }

    const duplicate = await Report.exists({ userId, targetType, targetId, status: 'pending' });
    if (duplicate) throw new ApiError(409, 'Bạn đã báo cáo nội dung này và báo cáo đang chờ xử lý');

    let report;
    try {
        report = await new Report({ userId, targetType, targetId, reason, details, status: 'pending' }).save();
    } catch (err) {
        if ((err as { code?: number })?.code === 11000) {
            throw new ApiError(409, 'Bạn đã báo cáo nội dung này và báo cáo đang chờ xử lý');
        }
        throw err;
    }
    created(res, report, 'Cảm ơn bạn đã gửi báo cáo. Quản trị viên sẽ kiểm tra sớm!');
};

// ===================== #4: Public Party Rooms List =====================
// [GET] /api/v1/party/rooms
export const partyRooms = async (_req: Request, res: Response) => {
    ok(res, listPartyRooms());
};
