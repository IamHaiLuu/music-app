import { Request, Response } from 'express';
import Playlist from '../../../../models/playlist.model';
import Song from '../../../../models/song.model';
import User from '../../../../models/user.model';
import ListeningHistory from '../../../../models/listening-history.model';
import Comment from '../../../../models/comment.model';
import Report from '../../../../models/report.model';
import { ok, created, ApiError, requireFields, str } from '../../../../helpers/response';
import { validObjectIds } from '../../../../helpers/adminList';
import { attachSingers } from '../../../../helpers/songRelations';
import { deleteMedia } from '../../../../services/minio.service';
import { getUploads } from '../../../../middlewares/upload/uploadMedia.middleware';
import { notifyCommentReply } from '../../../../services/notification.service';
import paginationHelper from '../../../../helpers/pagination';

// ===================== Playlists cá nhân =====================

const PLAYLIST_TITLE_MAX = 100;
const PLAYLIST_DESCRIPTION_MAX = 500;
const PLAYLIST_SONGS_MAX = 500;
const REPLIES_PER_ROOT = 20;

const cleanTitle = (raw: unknown): string => {
    const title = String(raw ?? '').trim();
    if (!title) throw new ApiError(400, 'Vui lòng nhập tên playlist!');
    if (title.length > PLAYLIST_TITLE_MAX) throw new ApiError(400, `Tên playlist tối đa ${PLAYLIST_TITLE_MAX} ký tự!`);
    return title;
};

const cleanDescription = (raw: unknown): string => {
    const description = String(raw ?? '').trim();
    if (description.length > PLAYLIST_DESCRIPTION_MAX) {
        throw new ApiError(400, `Mô tả playlist tối đa ${PLAYLIST_DESCRIPTION_MAX} ký tự!`);
    }
    return description;
};

// [GET] /api/v1/playlists?scope=mine|public
export const playlistIndex = async (req: Request, res: Response) => {
    const scope = str(req.query.scope) || (res.locals.user ? 'mine' : 'public');
    let find: Record<string, unknown> = { deleted: false };

    if (scope === 'mine') {
        if (!res.locals.user) throw new ApiError(401, 'Vui lòng đăng nhập');
        find.userId = String(res.locals.user._id);
    } else {
        find.isPublic = true;
    }

    const playlists = await Playlist.find(find).sort({ updatedAt: -1 });
    const ownerIds = validObjectIds(playlists.map((p) => p.userId));
    const owners = ownerIds.length ? await User.find({ _id: { $in: ownerIds }, deleted: false }).select('fullName avatar') : [];
    const ownerMap = new Map(owners.map((o) => [String(o._id), o]));

    ok(
        res,
        playlists.map((p) => ({
            ...p.toObject(),
            owner: ownerMap.get(p.userId) || null,
            songCount: p.songIds?.length || 0,
        }))
    );
};

// [GET] /api/v1/playlists/:idOrSlug
export const playlistDetail = async (req: Request, res: Response) => {
    const param = req.params.idOrSlug;
    const or: Record<string, unknown>[] = [{ slug: param }];
    if (validObjectIds([param]).length) or.push({ _id: param });

    const playlist = await Playlist.findOne({ $or: or, deleted: false });
    if (!playlist) throw new ApiError(404, 'Không tìm thấy playlist');

    const currentUserId = res.locals.user ? String(res.locals.user._id) : null;
    if (!playlist.isPublic && playlist.userId !== currentUserId) {
        throw new ApiError(403, 'Playlist này đang ở chế độ riêng tư');
    }

    const owner = validObjectIds([playlist.userId]).length
        ? await User.findOne({ _id: playlist.userId, deleted: false }).select('fullName avatar')
        : null;

    const songIds = validObjectIds(playlist.songIds || []);
    const rawSongs = songIds.length ? await Song.find({ _id: { $in: songIds }, status: 'active', deleted: false }) : [];
    const withSingers = await attachSingers(rawSongs);
    const map = new Map(withSingers.map((s) => [String((s as Record<string, unknown>)._id), s]));
    const orderedSongs = songIds.map((id) => map.get(id)).filter(Boolean);

    ok(res, {
        ...playlist.toObject(),
        owner,
        songs: orderedSongs,
        songCount: orderedSongs.length,
    });
};

// [POST] /api/v1/playlists 🔒
export const playlistCreate = async (req: Request, res: Response) => {
    requireFields(req.body, [['title', 'Vui lòng nhập tên playlist!']]);
    const title = cleanTitle(req.body.title);
    const description = req.body.description ? cleanDescription(req.body.description) : '';
    const avatar = getUploads(res).avatar;
    const isPublic = req.body.isPublic === undefined ? true : req.body.isPublic === true || req.body.isPublic === 'true';

    const playlist = new Playlist({
        userId: String(res.locals.user._id),
        title,
        description,
        isPublic,
        avatar: avatar?.url,
        avatarKey: avatar?.key,
        songIds: [],
    });
    await playlist.save();
    created(res, playlist, 'Tạo playlist thành công!');
};

const getOwnedPlaylist = async (id: string, userId: string) => {
    if (!validObjectIds([id]).length) throw new ApiError(400, 'ID playlist không hợp lệ');
    const playlist = await Playlist.findOne({ _id: id, deleted: false });
    if (!playlist) throw new ApiError(404, 'Không tìm thấy playlist');
    if (playlist.userId !== userId) throw new ApiError(403, 'Bạn không có quyền sửa playlist này');
    return playlist;
};

// [PATCH] /api/v1/playlists/:id 🔒
export const playlistUpdate = async (req: Request, res: Response) => {
    const playlist = await getOwnedPlaylist(req.params.id, String(res.locals.user._id));
    const avatar = getUploads(res).avatar;
    const removeAvatar = req.body?.removeAvatar === 'true' || req.body?.removeAvatar === true;

    const update: Record<string, unknown> = {};
    if (req.body.title !== undefined) update.title = cleanTitle(req.body.title);
    if (req.body.description !== undefined) update.description = cleanDescription(req.body.description);
    if (req.body.isPublic !== undefined) update.isPublic = req.body.isPublic === true || req.body.isPublic === 'true';
    if (avatar) {
        update.avatar = avatar.url;
        update.avatarKey = avatar.key;
    } else if (removeAvatar) {
        update.avatar = '';
        update.avatarKey = '';
    }

    await Playlist.updateOne({ _id: playlist._id }, update);
    if (avatar || removeAvatar) await deleteMedia({ key: playlist.avatarKey, url: playlist.avatar });

    ok(res, await Playlist.findById(playlist._id), 'Cập nhật playlist thành công!');
};

// [DELETE] /api/v1/playlists/:id 🔒
export const playlistDelete = async (req: Request, res: Response) => {
    const playlist = await getOwnedPlaylist(req.params.id, String(res.locals.user._id));
    await Playlist.updateOne({ _id: playlist._id }, { deleted: true, deleteAt: new Date() });
    await deleteMedia({ key: playlist.avatarKey, url: playlist.avatar });
    ok(res, null, 'Đã xóa playlist');
};

// [POST] /api/v1/playlists/:id/songs 🔒  body: { songId }
export const playlistAddSong = async (req: Request, res: Response) => {
    const playlist = await getOwnedPlaylist(req.params.id, String(res.locals.user._id));
    const songId = String(req.body?.songId || '').trim();
    if (!validObjectIds([songId]).length) throw new ApiError(400, 'ID bài hát không hợp lệ');
    const song = await Song.findOne({ _id: songId, status: 'active', deleted: false });
    if (!song) throw new ApiError(404, 'Không tìm thấy bài hát');

    if (!playlist.songIds.includes(songId)) {
        // $addToSet + điều kiện số lượng: không trùng bài kể cả khi gửi song song, tối đa 500 bài
        const r = await Playlist.updateOne(
            { _id: playlist._id, [`songIds.${PLAYLIST_SONGS_MAX - 1}`]: { $exists: false } },
            { $addToSet: { songIds: songId } }
        );
        if (r.matchedCount === 0) {
            throw new ApiError(400, `Playlist đã đạt giới hạn ${PLAYLIST_SONGS_MAX} bài hát`);
        }
    }
    ok(res, await Playlist.findById(playlist._id), 'Đã thêm bài hát vào playlist');
};

// [DELETE] /api/v1/playlists/:id/songs/:songId 🔒
export const playlistRemoveSong = async (req: Request, res: Response) => {
    const playlist = await getOwnedPlaylist(req.params.id, String(res.locals.user._id));
    await Playlist.updateOne({ _id: playlist._id }, { $pull: { songIds: req.params.songId } });
    ok(res, await Playlist.findById(playlist._id), 'Đã xóa bài hát khỏi playlist');
};

// [PATCH] /api/v1/playlists/:id/reorder 🔒  body: { songIds: string[] }
export const playlistReorder = async (req: Request, res: Response) => {
    const playlist = await getOwnedPlaylist(req.params.id, String(res.locals.user._id));
    const nextIds: unknown = req.body?.songIds;
    if (!Array.isArray(nextIds)) throw new ApiError(400, 'songIds phải là mảng');

    // Chỉ giữ các id hiện có trong playlist theo thứ tự mới (khử trùng → playlist không bị phình)
    const existingSet = new Set(playlist.songIds);
    const cleanedSet = new Set<string>();
    for (const id of nextIds.map(String)) {
        if (existingSet.has(id)) cleanedSet.add(id);
    }
    const missing = [...existingSet].filter((id) => !cleanedSet.has(id));

    await Playlist.updateOne({ _id: playlist._id }, { songIds: [...cleanedSet, ...missing] });
    ok(res, await Playlist.findById(playlist._id), 'Đã sắp xếp lại playlist');
};

// ===================== Lịch sử nghe nhạc =====================

// [GET] /api/v1/history 🔒
export const historyIndex = async (req: Request, res: Response) => {
    const records = await ListeningHistory.find({ userId: String(res.locals.user._id) })
        .sort({ playedAt: -1 })
        .limit(50);

    const songIds = validObjectIds(records.map((r) => r.songId));
    const rawSongs = songIds.length ? await Song.find({ _id: { $in: songIds }, status: 'active', deleted: false }) : [];
    const songs = await attachSingers(rawSongs);
    const songMap = new Map(songs.map((s) => [String((s as Record<string, unknown>)._id), s]));

    const items = records
        .map((r) => {
            const infoSong = songMap.get(r.songId);
            if (!infoSong) return null;
            return { _id: String(r._id), songId: r.songId, playedAt: r.playedAt, infoSong };
        })
        .filter(Boolean);

    ok(res, items);
};

// [DELETE] /api/v1/history 🔒
export const historyClear = async (req: Request, res: Response) => {
    await ListeningHistory.deleteMany({ userId: String(res.locals.user._id) });
    ok(res, null, 'Đã xóa lịch sử nghe nhạc');
};

// ===================== Bình luận bài hát =====================

// [GET] /api/v1/songs/:idSong/comments?page=
export const commentsBySong = async (req: Request, res: Response) => {
    const songId = req.params.idSong;
    if (!validObjectIds([songId]).length) throw new ApiError(400, 'ID bài hát không hợp lệ');
    const songExists = await Song.exists({ _id: songId, status: 'active', deleted: false });
    if (!songExists) throw new ApiError(404, 'Không tìm thấy bài hát');

    const rootFilter = { songId, parentId: null, status: 'active', deleted: false };
    const totalItems = await Comment.countDocuments(rootFilter);
    const rawPage = parseInt(str(req.query.page), 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? String(rawPage) : undefined;
    const p = paginationHelper({ currentPage: 1, limitItems: 10 }, { page }, totalItems);

    const roots = await Comment.find(rootFilter).sort({ createdAt: -1 }).skip(p.skip).limit(p.limitItems);
    const rootIds = roots.map((r) => String(r._id));
    // Tối đa 20 phản hồi (cũ nhất trước) cho mỗi bình luận gốc
    const grouped = rootIds.length
        ? await Comment.aggregate<{ _id: string; replies: Array<Record<string, any>>; total: number }>([
              { $match: { parentId: { $in: rootIds }, status: 'active', deleted: false } },
              { $sort: { createdAt: 1 } },
              { $group: { _id: '$parentId', replies: { $push: '$$ROOT' }, total: { $sum: 1 } } },
              { $project: { replies: { $slice: ['$replies', REPLIES_PER_ROOT] }, total: 1 } },
          ])
        : [];
    const replies = grouped.flatMap((g) => g.replies);
    const replyTotals = new Map(grouped.map((g) => [String(g._id), g.total]));

    const allUserIds = validObjectIds([...roots.map((r) => r.userId), ...replies.map((r) => String(r.userId))]);
    const users = allUserIds.length ? await User.find({ _id: { $in: allUserIds }, deleted: false }).select('fullName avatar') : [];
    const userMap = new Map(users.map((u) => [String(u._id), u]));

    const repliesByParent = new Map<string, Record<string, unknown>[]>();
    for (const rep of replies) {
        const key = String(rep.parentId || '');
        const list = repliesByParent.get(key) || [];
        list.push({ ...rep, _id: String(rep._id), user: userMap.get(String(rep.userId)) || null });
        repliesByParent.set(key, list);
    }

    const items = roots.map((r) => ({
        ...r.toObject(),
        user: userMap.get(r.userId) || null,
        replies: repliesByParent.get(String(r._id)) || [],
        replyCount: replyTotals.get(String(r._id)) || 0,
    }));

    ok(res, items, 'Thành công', 200, {
        currentPage: p.currentPage,
        limitItems: p.limitItems,
        totalPage: p.totalPage ?? 0,
        totalItems,
    });
};

// [POST] /api/v1/songs/:idSong/comments 🔒  body: { content, parentId? }
export const commentCreate = async (req: Request, res: Response) => {
    const songId = req.params.idSong;
    if (!validObjectIds([songId]).length) throw new ApiError(400, 'ID bài hát không hợp lệ');
    const song = await Song.findOne({ _id: songId, status: 'active', deleted: false });
    if (!song) throw new ApiError(404, 'Không tìm thấy bài hát');

    const content = String(req.body?.content || '').trim();
    if (!content) throw new ApiError(400, 'Vui lòng nhập nội dung bình luận!');
    if (content.length > 1000) throw new ApiError(400, 'Bình luận tối đa 1000 ký tự!');

    let parentId: string | null = null;
    let parentOwnerId: string | null = null;
    if (req.body?.parentId) {
        const pid = String(req.body.parentId);
        if (!validObjectIds([pid]).length) throw new ApiError(400, 'ID bình luận cha không hợp lệ');
        const parent = await Comment.findOne({ _id: pid, songId, status: 'active', deleted: false });
        if (!parent) throw new ApiError(404, 'Không tìm thấy bình luận cha (hoặc bình luận đã bị ẩn)');
        if (parent.parentId) {
            // Trả lời vào một phản hồi → gắn vào bình luận gốc, bình luận gốc cũng phải còn hiển thị
            const root = validObjectIds([parent.parentId]).length
                ? await Comment.findOne({ _id: parent.parentId, songId, status: 'active', deleted: false }).select('_id')
                : null;
            if (!root) throw new ApiError(404, 'Bình luận gốc không còn tồn tại hoặc đã bị ẩn');
            parentId = String(root._id);
        } else {
            parentId = String(parent._id);
        }
        parentOwnerId = parent.userId;
    }

    const comment = new Comment({
        songId,
        userId: String(res.locals.user._id),
        parentId,
        content,
        status: 'active',
    });
    await comment.save();

    if (parentOwnerId) {
        void notifyCommentReply({
            parentUserId: parentOwnerId,
            replierUserId: String(res.locals.user._id),
            replierName: res.locals.user.fullName || 'Người dùng',
            songTitle: song.title || 'bài hát',
            songSlug: song.slug || songId,
            songAvatar: song.avatar || undefined,
        });
    }

    created(
        res,
        {
            ...comment.toObject(),
            user: {
                _id: String(res.locals.user._id),
                fullName: res.locals.user.fullName,
                avatar: res.locals.user.avatar,
            },
            replies: [],
        },
        'Đã đăng bình luận'
    );
};

// [DELETE] /api/v1/comments/:id 🔒 (chính chủ xóa)
export const commentDelete = async (req: Request, res: Response) => {
    const id = req.params.id;
    if (!validObjectIds([id]).length) throw new ApiError(400, 'ID bình luận không hợp lệ');
    const comment = await Comment.findOne({ _id: id, deleted: false });
    if (!comment) throw new ApiError(404, 'Không tìm thấy bình luận');
    if (comment.userId !== String(res.locals.user._id)) {
        throw new ApiError(403, 'Bạn chỉ có thể xóa bình luận của mình');
    }

    const now = new Date();
    await Comment.updateOne({ _id: comment._id }, { deleted: true, deleteAt: now });
    // Xóa bình luận gốc → xóa mềm luôn các phản hồi (tránh reply mồ côi) + đóng báo cáo đang chờ
    const replyIds = comment.parentId
        ? []
        : (await Comment.find({ parentId: String(comment._id), deleted: false }).distinct('_id')).map(String);
    if (replyIds.length) {
        await Comment.updateMany({ _id: { $in: replyIds } }, { deleted: true, deleteAt: now });
    }
    await Report.updateMany(
        { targetType: 'comment', targetId: { $in: [String(comment._id), ...replyIds] }, status: 'pending' },
        { $set: { status: 'dismissed', resolutionNote: 'Bình luận đã bị người viết xóa', resolvedAt: now } }
    );
    ok(res, null, 'Đã xóa bình luận');
};
