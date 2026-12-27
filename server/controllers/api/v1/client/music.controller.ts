import crypto from 'crypto';
import { Request, Response } from 'express';
import Song from '../../../../models/song.model';
import Topic from '../../../../models/topic.model';
import Singer from '../../../../models/singer.model';
import Album from '../../../../models/album.model';
import Playlist from '../../../../models/playlist.model';
import FavoriteSong from '../../../../models/favorite-song.model';
import SongLike from '../../../../models/song-like.model';
import ListenLog from '../../../../models/listen-log.model';
import ListeningHistory from '../../../../models/listening-history.model';
import SingerFollow from '../../../../models/singer-follow.model';
import SettingGeneral from '../../../../models/setting-general.model';
import { ok, ApiError, str } from '../../../../helpers/response';
import { escapeRegex } from '../../../../helpers/escapeRegex';
import { convertToSlug } from '../../../../helpers/convertToSlug';
import { attachSingers } from '../../../../helpers/songRelations';
import { decorateSongMedia } from '../../../../services/mediaAccess.service';
import { validObjectIds } from '../../../../helpers/adminList';
import paginationHelper from '../../../../helpers/pagination';
import type { FavoriteType, LikeType } from '../../../../types/api';

const LISTEN_COOLDOWN_MS = 30 * 1000;

const parsePage = (raw: unknown): string | undefined => {
    const n = parseInt(str(raw), 10);
    return Number.isFinite(n) && n > 0 ? String(n) : undefined;
};

const parseLimit = (raw: unknown, fallback: number, max = 50): number => {
    const n = parseInt(str(raw), 10);
    return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
};

// [GET] /api/v1/home
export const home = async (req: Request, res: Response) => {
    // fix: lọc status: 'active' cho topics; mở rộng dữ liệu trang chủ (topics, songs top like/listen, newSongs, topSingers, albums)
    const [topics, songs, newSongs, singers, albums] = await Promise.all([
        Topic.find({ status: 'active', deleted: false }).limit(6).sort({ position: -1, createdAt: -1 }),
        Song.find({ status: 'active', deleted: false }).limit(8).sort({ listen: -1, like: -1 }),
        Song.find({ status: 'active', deleted: false }).limit(8).sort({ createdAt: -1 }),
        Singer.find({ status: 'active', deleted: false }).limit(6).sort({ position: -1, createdAt: -1 }),
        Album.find({ status: 'active', deleted: false }).limit(6).sort({ position: -1, createdAt: -1 }),
    ]);

    const singerIds = validObjectIds(albums.map((a) => a.singerId));
    const albumSingers = singerIds.length
        ? await Singer.find({ _id: { $in: singerIds }, status: 'active', deleted: false }).select('fullName avatar slug')
        : [];
    const singerMap = new Map(albumSingers.map((s) => [String(s._id), s]));

    const albumsWithSingers = albums.map((a) => ({
        ...a.toObject(),
        infoSinger: (a.singerId && singerMap.get(a.singerId)) || null,
    }));

    const [songsWithSingers, newSongsWithSingers] = await Promise.all([attachSingers(songs), attachSingers(newSongs)]);

    ok(res, {
        topics,
        songs: songsWithSingers,
        newSongs: newSongsWithSingers,
        topSingers: singers,
        albums: albumsWithSingers,
    });
};

// [GET] /api/v1/topics
export const topics = async (req: Request, res: Response) => {
    // fix: chỉ trả chủ đề đang hoạt động (tránh bấm vào bị 404)
    const records = await Topic.find({ status: 'active', deleted: false }).sort({ position: -1, createdAt: -1 });
    ok(res, records);
};

// [GET] /api/v1/topics/:slugTopic/songs?page=&limit=
export const songsByTopic = async (req: Request, res: Response) => {
    const topic = await Topic.findOne({ slug: req.params.slugTopic, status: 'active', deleted: false });
    if (!topic) throw new ApiError(404, 'Không tìm thấy chủ đề');

    const topicIdStr = String(topic._id);
    const find = {
        $or: [{ topicId: topicIdStr }, { topicIds: topicIdStr }],
        status: 'active',
        deleted: false,
    };

    const totalItems = await Song.countDocuments(find);
    const limitItems = parseLimit(req.query.limit, 12);
    const p = paginationHelper({ currentPage: 1, limitItems }, { page: parsePage(req.query.page) }, totalItems);

    const songs = await Song.find(find)
        .select(
            'avatar title slug singerId singerIds topicId albumId duration like listen allowDownload audio audioKey audioVersion lrcLyrics instrumentalAudio instrumentalKey waveformPeaks updatedAt'
        )
        .sort({ position: -1, createdAt: -1 })
        .skip(p.skip)
        .limit(p.limitItems);

    ok(
        res,
        { topic, songs: await attachSingers(songs) },
        topic.title || 'Thành công',
        200,
        { currentPage: p.currentPage, limitItems: p.limitItems, totalPage: p.totalPage ?? 0, totalItems }
    );
};

// [GET] /api/v1/songs/:slugSong
export const songDetail = async (req: Request, res: Response) => {
    const song = await Song.findOne({ slug: req.params.slugSong, status: 'active', deleted: false });
    if (!song) throw new ApiError(404, 'Không tìm thấy bài hát');

    const singerIds = validObjectIds([song.singerId, ...(song.singerIds || [])]);
    const topicIds = validObjectIds([song.topicId, ...(song.topicIds || [])]);

    const [singers, topicsList, album] = await Promise.all([
        singerIds.length
            ? Singer.find({ _id: { $in: singerIds }, status: 'active', deleted: false }).select('fullName avatar slug')
            : [],
        topicIds.length
            ? Topic.find({ _id: { $in: topicIds }, status: 'active', deleted: false }).select('title slug')
            : [],
        validObjectIds([song.albumId]).length
            ? Album.findOne({ _id: song.albumId, status: 'active', deleted: false }).select('title slug avatar')
            : null,
    ]);

    const primarySinger = singers.find((s) => String(s._id) === song.singerId) || singers[0] || null;
    const primaryTopic = topicsList.find((t) => String(t._id) === song.topicId) || topicsList[0] || null;

    let isFavoriteSong = false;
    let isLikedSong = false;
    if (res.locals.user) {
        const userId = String(res.locals.user._id);
        const songId = String(song._id);
        const [favRecord, likeRecord] = await Promise.all([
            FavoriteSong.findOne({ songId, userId }),
            SongLike.findOne({ songId, userId }),
        ]);
        isFavoriteSong = !!favRecord;
        isLikedSong = !!likeRecord;
    }

    ok(
        res,
        {
            song: decorateSongMedia(song, 'client'),
            singer: primarySinger,
            singers,
            topic: primaryTopic,
            topics: topicsList,
            album,
            isFavoriteSong,
            isLikedSong,
        },
        song.title || 'Thành công'
    );
};

// [GET] /api/v1/songs/:idSong/related
export const relatedSongs = async (req: Request, res: Response) => {
    const song = await findActiveSong(req.params.idSong);
    const or: Record<string, unknown>[] = [];
    if (song.topicId) or.push({ topicId: song.topicId }, { topicIds: song.topicId });
    if (song.singerId) or.push({ singerId: song.singerId }, { singerIds: song.singerId });

    const limit = parseLimit(req.query.limit, 6, 20);
    let songs = or.length
        ? await Song.find({ _id: { $ne: song._id }, status: 'active', deleted: false, $or: or })
              .sort({ listen: -1, like: -1 })
              .limit(limit)
        : [];

    if (songs.length < limit) {
        const existingIds = [song._id, ...songs.map((s) => s._id)];
        const extra = await Song.find({ _id: { $nin: existingIds }, status: 'active', deleted: false })
            .sort({ listen: -1 })
            .limit(limit - songs.length);
        songs = [...songs, ...extra];
    }

    ok(res, await attachSingers(songs));
};

const findActiveSong = async (id: string) => {
    if (!validObjectIds([id]).length) throw new ApiError(400, 'ID bài hát không hợp lệ');
    const song = await Song.findOne({ _id: id, status: 'active', deleted: false });
    if (!song) throw new ApiError(404, 'Không tìm thấy bài hát');
    return song;
};

/** Dùng cho thao tác "gỡ" (unlike / bỏ yêu thích): cho phép cả khi bài đã bị ẩn / xóa mềm. */
const findAnySong = async (id: string) => {
    if (!validObjectIds([id]).length) throw new ApiError(400, 'ID bài hát không hợp lệ');
    const song = await Song.findOne({ _id: id }).select('_id like');
    if (!song) throw new ApiError(404, 'Không tìm thấy bài hát');
    return song;
};

const isDuplicateKey = (err: unknown) => (err as { code?: number })?.code === 11000;

// [PATCH] /api/v1/songs/:idSong/like/:typeLike 🔒 (gắn user, atomic $inc, không bao giờ âm)
export const like = async (req: Request, res: Response) => {
    const typeLike = req.params.typeLike as LikeType;
    if (typeLike !== 'yes' && typeLike !== 'no') throw new ApiError(400, 'typeLike phải là yes | no');

    const song = typeLike === 'yes' ? await findActiveSong(req.params.idSong) : await findAnySong(req.params.idSong);
    const userId = String(res.locals.user._id);
    const songId = String(song._id);

    if (typeLike === 'yes') {
        const exists = await SongLike.findOne({ userId, songId });
        if (!exists) {
            try {
                await new SongLike({ userId, songId }).save();
                await Song.updateOne({ _id: song._id }, { $inc: { like: 1 } });
            } catch (err) {
                // Race condition duplicate key 11000 → bỏ qua, không cộng trùng
                if ((err as { code?: number })?.code !== 11000) throw err;
            }
        }
    } else {
        const del = await SongLike.deleteOne({ userId, songId });
        if (del.deletedCount > 0) {
            // Chỉ giảm nếu > 0 để không bao giờ bị số âm
            await Song.updateOne({ _id: song._id, like: { $gt: 0 } }, { $inc: { like: -1 } });
        }
    }

    const updated = await Song.findById(song._id).select('like');
    ok(res, { like: Math.max(0, updated?.like ?? 0), isLikedSong: typeLike === 'yes' }, 'Like successfully');
};

// [PATCH] /api/v1/songs/:idSong/favorite/:typeFavorite 🔒
export const favorite = async (req: Request, res: Response) => {
    const typeFavorite = req.params.typeFavorite as FavoriteType;
    if (typeFavorite !== 'yes' && typeFavorite !== 'no') throw new ApiError(400, 'typeFavorite phải là yes | no');

    const song = typeFavorite === 'yes' ? await findActiveSong(req.params.idSong) : await findAnySong(req.params.idSong);
    const idSong = String(song._id);
    const userId = String(res.locals.user._id);

    if (typeFavorite === 'yes') {
        try {
            // Upsert + unique index {userId, songId} → bấm liên tục / song song không tạo bản ghi trùng
            await FavoriteSong.updateOne(
                { userId, songId: idSong },
                { $set: { deleted: false }, $unset: { deleteAt: 1 } },
                { upsert: true }
            );
        } catch (err) {
            if (!isDuplicateKey(err)) throw err;
        }
    } else {
        await FavoriteSong.deleteMany({ songId: idSong, userId });
    }

    ok(res, { isFavoriteSong: typeFavorite === 'yes' }, 'Favorite successfully');
};

// [PATCH] /api/v1/songs/:idSong/listen (chống spam cooldown 30s bằng upsert atomic theo bucket + lưu ListeningHistory)
export const listen = async (req: Request, res: Response) => {
    const song = await findActiveSong(req.params.idSong);
    const songId = String(song._id);
    const userId = res.locals.user ? String(res.locals.user._id) : undefined;
    const ipRaw = req.ip || req.socket.remoteAddress || 'unknown';
    const actorKey = userId
        ? `u:${userId}`
        : `ip:${crypto.createHash('sha256').update(ipRaw).digest('hex').slice(0, 16)}`;

    // Luôn cập nhật lịch sử nghe nếu user đã đăng nhập
    if (userId) {
        try {
            await ListeningHistory.updateOne(
                { userId, songId },
                { $set: { playedAt: new Date() } },
                { upsert: true }
            );
        } catch (err) {
            if (!isDuplicateKey(err)) throw err;
        }
    }

    const now = Date.now();
    const cutoff = new Date(now - LISTEN_COOLDOWN_MS);
    const bucket = Math.floor(now / LISTEN_COOLDOWN_MS);
    const recent = await ListenLog.exists({ songId, actorKey, playedAt: { $gte: cutoff } });

    let counted = false;
    if (!recent) {
        try {
            // Chỉ request tạo được bản ghi (upsert) mới được cộng lượt nghe → không đếm trùng khi gửi song song
            const r = await ListenLog.updateOne(
                { songId, actorKey, bucket },
                { $setOnInsert: { playedAt: new Date(now), ...(userId ? { userId } : {}) } },
                { upsert: true }
            );
            if (r.upsertedCount > 0) {
                await Song.updateOne({ _id: song._id }, { $inc: { listen: 1 } });
                counted = true;
            }
        } catch (err) {
            if (!isDuplicateKey(err)) throw err;
        }
    }

    const songNow = await Song.findById(song._id).select('listen');
    ok(res, { listen: songNow?.listen ?? song.listen ?? 0, counted }, 'Listen successfully');
};

// [GET] /api/v1/favorite-songs 🔒 (batch $in – không N+1)
export const favoriteSongs = async (req: Request, res: Response) => {
    const favorites = await FavoriteSong.find({ userId: String(res.locals.user._id), deleted: false })
        .sort({ createdAt: -1 })
        .limit(1000);

    const songIds = validObjectIds(favorites.map((f) => f.songId));
    // fix: chỉ trả bài đang hoạt động (tránh bấm vào bị 404)
    const songs = songIds.length ? await Song.find({ _id: { $in: songIds }, status: 'active', deleted: false }) : [];
    const singerIds = validObjectIds(songs.map((s) => s.singerId));
    const singerDocs = singerIds.length
        ? await Singer.find({ _id: { $in: singerIds }, status: 'active', deleted: false })
        : [];
    const songMap = new Map(songs.map((s) => [String(s._id), s]));
    const singerMap = new Map(singerDocs.map((s) => [String(s._id), s]));

    const seen = new Set<string>();
    const data: Record<string, unknown>[] = [];
    for (const item of favorites) {
        const infoSong = item.songId ? songMap.get(item.songId) : undefined;
        if (!infoSong || seen.has(item.songId as string)) continue;
        seen.add(item.songId as string);
        const infoSinger = (infoSong.singerId && singerMap.get(infoSong.singerId)) || null;
        data.push({ ...item.toObject(), infoSong: decorateSongMedia(infoSong, 'client'), infoSinger });
    }

    ok(res, data, 'Favorite Songs');
};

// [GET] /api/v1/search?keyword=&topicId=&sort=newest|listen|like&page=&limit=
export const search = async (req: Request, res: Response) => {
    const keyword = str(req.query.keyword).trim();
    const topicId = str(req.query.topicId).trim();
    const sortParam = str(req.query.sort).trim();

    const find: Record<string, unknown> = { status: 'active', deleted: false };

    let matchedSingers: any[] = [];
    let matchedTopics: any[] = [];
    let matchedAlbums: any[] = [];
    let matchedPlaylists: any[] = [];

    if (keyword) {
        const keywordRegex = new RegExp(escapeRegex(keyword), 'i');
        const keywordSlug = new RegExp(escapeRegex(convertToSlug(keyword)), 'i');

        [matchedSingers, matchedTopics, matchedAlbums, matchedPlaylists] = await Promise.all([
            Singer.find({
                $or: [{ fullName: keywordRegex }, { slug: keywordSlug }],
                status: 'active',
                deleted: false,
            }).limit(10),
            Topic.find({
                $or: [{ title: keywordRegex }, { slug: keywordSlug }],
                status: 'active',
                deleted: false,
            }).limit(10),
            Album.find({
                $or: [{ title: keywordRegex }, { slug: keywordSlug }],
                status: 'active',
                deleted: false,
            }).limit(10),
            Playlist.find({
                $or: [{ title: keywordRegex }, { slug: keywordSlug }],
                isPublic: true,
                deleted: false,
            }).limit(10),
        ]);

        const singerIdMatches = matchedSingers.map((s) => String(s._id));
        const songOr: Record<string, unknown>[] = [{ title: keywordRegex }, { slug: keywordSlug }];
        if (singerIdMatches.length) {
            // fix: tìm kiếm bài hát theo cả tên ca sĩ
            songOr.push({ singerId: { $in: singerIdMatches } }, { singerIds: { $in: singerIdMatches } });
        }
        find.$or = songOr;
    }

    if (topicId) {
        // topicId sai định dạng → không trả về toàn bộ bài hát
        find.$and = validObjectIds([topicId]).length
            ? [{ $or: [{ topicId }, { topicIds: topicId }] }]
            : [{ _id: { $in: [] } }];
    }

    const sort: Record<string, 1 | -1> =
        sortParam === 'listen'
            ? { listen: -1 }
            : sortParam === 'like'
              ? { like: -1 }
              : { createdAt: -1 };

    const totalItems = keyword || topicId ? await Song.countDocuments(find) : 0;
    const limitItems = parseLimit(req.query.limit, 12);
    const p = paginationHelper({ currentPage: 1, limitItems }, { page: parsePage(req.query.page) }, totalItems);

    const songs =
        keyword || topicId
            ? await Song.find(find).sort(sort).skip(p.skip).limit(p.limitItems)
            : [];

    ok(
        res,
        {
            keyword,
            songs: await attachSingers(songs),
            singers: matchedSingers,
            topics: matchedTopics,
            albums: matchedAlbums,
            playlists: matchedPlaylists,
        },
        `Tìm kiếm: ${keyword}`,
        200,
        { currentPage: p.currentPage, limitItems: p.limitItems, totalPage: p.totalPage ?? 0, totalItems }
    );
};

// [GET] /api/v1/search/suggest?keyword=
export const suggest = async (req: Request, res: Response) => {
    const keyword = str(req.query.keyword).trim();
    if (!keyword) {
        ok(res, { keyword, songs: [], singers: [] }, 'success');
        return;
    }
    const keywordRegex = new RegExp(escapeRegex(keyword), 'i');
    const keywordSlug = new RegExp(escapeRegex(convertToSlug(keyword)), 'i');

    const singers = await Singer.find({
        $or: [{ fullName: keywordRegex }, { slug: keywordSlug }],
        status: 'active',
        deleted: false,
    }).limit(5);
    const singerIds = singers.map((s) => String(s._id));

    const songOr: Record<string, unknown>[] = [{ title: keywordRegex }, { slug: keywordSlug }];
    if (singerIds.length) songOr.push({ singerId: { $in: singerIds } }, { singerIds: { $in: singerIds } });

    const songs = await Song.find({ $or: songOr, status: 'active', deleted: false }).limit(8);
    ok(res, { keyword, songs: await attachSingers(songs), singers }, 'success');
};

// [GET] /api/v1/charts?period=week|month|all
export const charts = async (req: Request, res: Response) => {
    const rawPeriod = str(req.query.period);
    const period: 'week' | 'month' | 'all' = rawPeriod === 'week' || rawPeriod === 'month' ? rawPeriod : 'all';

    let topListenDocs: any[] = [];
    if (period !== 'all') {
        const days = period === 'week' ? 7 : 30;
        const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
        const agg = await ListenLog.aggregate<{ _id: string; count: number }>([
            { $match: { playedAt: { $gte: since } } },
            { $group: { _id: '$songId', count: { $sum: 1 } } },
            { $sort: { count: -1 } },
            // Lấy dư rồi mới lọc bài inactive/đã xóa → vẫn đủ 20 bài
            { $limit: 100 },
        ]);
        const ids = validObjectIds(agg.map((a) => a._id));
        if (ids.length) {
            const found = await Song.find({ _id: { $in: ids }, status: 'active', deleted: false });
            const map = new Map(found.map((s) => [String(s._id), s]));
            topListenDocs = agg.map((a) => map.get(a._id)).filter(Boolean).slice(0, 20);
        }
    }

    if (!topListenDocs.length) {
        topListenDocs = await Song.find({ status: 'active', deleted: false }).sort({ listen: -1, like: -1 }).limit(20);
    }

    const [topLikeDocs, newReleaseDocs] = await Promise.all([
        Song.find({ status: 'active', deleted: false }).sort({ like: -1, listen: -1 }).limit(20),
        Song.find({ status: 'active', deleted: false }).sort({ createdAt: -1 }).limit(20),
    ]);

    const [topListen, topLike, newReleases] = await Promise.all([
        attachSingers(topListenDocs),
        attachSingers(topLikeDocs),
        attachSingers(newReleaseDocs),
    ]);

    ok(res, { period, topListen, topLike, newReleases });
};

// [GET] /api/v1/singers
export const singers = async (req: Request, res: Response) => {
    const records = await Singer.find({ status: 'active', deleted: false }).sort({ position: -1, createdAt: -1 });
    const ids = records.map((r) => String(r._id));

    const [followCounts, songCounts] = await Promise.all([
        SingerFollow.aggregate<{ _id: string; count: number }>([
            { $match: { singerId: { $in: ids } } },
            { $group: { _id: '$singerId', count: { $sum: 1 } } },
        ]),
        Song.aggregate<{ _id: string; count: number }>([
            { $match: { status: 'active', deleted: false, singerId: { $in: ids } } },
            { $group: { _id: '$singerId', count: { $sum: 1 } } },
        ]),
    ]);

    const followMap = new Map(followCounts.map((f) => [f._id, f.count]));
    const songMap = new Map(songCounts.map((s) => [s._id, s.count]));

    ok(
        res,
        records.map((r) => ({
            ...r.toObject(),
            followerCount: followMap.get(String(r._id)) ?? 0,
            songCount: songMap.get(String(r._id)) ?? 0,
        }))
    );
};

// [GET] /api/v1/singers/:slugOrId
export const singerDetail = async (req: Request, res: Response) => {
    const param = req.params.slugOrId;
    const or: Record<string, unknown>[] = [{ slug: param }];
    if (validObjectIds([param]).length) or.push({ _id: param });

    const singer = await Singer.findOne({ $or: or, status: 'active', deleted: false });
    if (!singer) throw new ApiError(404, 'Không tìm thấy ca sĩ');

    const singerId = String(singer._id);
    const [songs, albums, followerCount, followDoc] = await Promise.all([
        Song.find({
            $or: [{ singerId }, { singerIds: singerId }],
            status: 'active',
            deleted: false,
        }).sort({ listen: -1, createdAt: -1 }),
        Album.find({ singerId, status: 'active', deleted: false }).sort({ releaseYear: -1, createdAt: -1 }),
        SingerFollow.countDocuments({ singerId }),
        res.locals.user ? SingerFollow.findOne({ singerId, userId: String(res.locals.user._id) }) : null,
    ]);

    ok(res, {
        singer,
        songs: await attachSingers(songs),
        albums,
        followerCount,
        isFollowing: !!followDoc,
    });
};

// [PATCH] /api/v1/singers/:idSinger/follow 🔒
export const toggleFollowSinger = async (req: Request, res: Response) => {
    const singerId = req.params.idSinger;
    if (!validObjectIds([singerId]).length) throw new ApiError(400, 'ID ca sĩ không hợp lệ');

    const userId = String(res.locals.user._id);
    const existing = await SingerFollow.findOne({ singerId, userId });
    let isFollowing = false;
    if (existing) {
        // Bỏ theo dõi luôn được phép (kể cả khi ca sĩ đã bị ẩn / xóa)
        await SingerFollow.deleteOne({ _id: existing._id });
    } else {
        const singer = await Singer.findOne({ _id: singerId, status: 'active', deleted: false });
        if (!singer) throw new ApiError(404, 'Không tìm thấy ca sĩ');
        try {
            await new SingerFollow({ singerId, userId }).save();
        } catch (err) {
            // Bấm song song → đã theo dõi rồi, không trả 500
            if (!isDuplicateKey(err)) throw err;
        }
        isFollowing = true;
    }

    const followerCount = await SingerFollow.countDocuments({ singerId });
    ok(res, { isFollowing, followerCount }, isFollowing ? 'Đã theo dõi ca sĩ' : 'Đã bỏ theo dõi ca sĩ');
};

// [GET] /api/v1/albums
export const albums = async (req: Request, res: Response) => {
    const records = await Album.find({ status: 'active', deleted: false }).sort({ releaseYear: -1, position: -1, createdAt: -1 });
    const singerIds = validObjectIds(records.map((a) => a.singerId));
    const albumIds = records.map((a) => String(a._id));

    const [singerDocs, songCounts] = await Promise.all([
        singerIds.length
            ? Singer.find({ _id: { $in: singerIds }, status: 'active', deleted: false }).select('fullName avatar slug')
            : [],
        Song.aggregate<{ _id: string; count: number }>([
            { $match: { status: 'active', deleted: false, albumId: { $in: albumIds } } },
            { $group: { _id: '$albumId', count: { $sum: 1 } } },
        ]),
    ]);

    const singerMap = new Map(singerDocs.map((s) => [String(s._id), s]));
    const countMap = new Map(songCounts.map((c) => [c._id, c.count]));

    ok(
        res,
        records.map((a) => ({
            ...a.toObject(),
            infoSinger: (a.singerId && singerMap.get(a.singerId)) || null,
            songCount: countMap.get(String(a._id)) ?? 0,
        }))
    );
};

// [GET] /api/v1/albums/:slugOrId
export const albumDetail = async (req: Request, res: Response) => {
    const param = req.params.slugOrId;
    const or: Record<string, unknown>[] = [{ slug: param }];
    if (validObjectIds([param]).length) or.push({ _id: param });

    const album = await Album.findOne({ $or: or, status: 'active', deleted: false });
    if (!album) throw new ApiError(404, 'Không tìm thấy album');

    const [singer, songs] = await Promise.all([
        validObjectIds([album.singerId]).length
            ? Singer.findOne({ _id: album.singerId, status: 'active', deleted: false }).select('fullName avatar slug')
            : null,
        Song.find({ albumId: String(album._id), status: 'active', deleted: false }).sort({ position: 1, createdAt: 1 }),
    ]);

    ok(res, { album, singer, songs: await attachSingers(songs) });
};

// [GET] /api/v1/settings/general
export const settingGeneral = async (req: Request, res: Response) => {
    const setting = await SettingGeneral.findOne({});
    ok(res, setting);
};
