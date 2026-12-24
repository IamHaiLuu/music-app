import { Request, Response } from 'express';
import { Model } from 'mongoose';
import Album from '../../../../models/album.model';
import Singer from '../../../../models/singer.model';
import Song from '../../../../models/song.model';
import Topic from '../../../../models/topic.model';
import Account from '../../../../models/account.model';
import User from '../../../../models/user.model';
import Role from '../../../../models/role.model';
import Comment from '../../../../models/comment.model';
import Report from '../../../../models/report.model';
import AuditLog from '../../../../models/audit-log.model';
import { ok, created, ApiError, requireFields, str } from '../../../../helpers/response';
import { buildAdminListQuery, buildDateRange, parseAdminLimit, pushAndCondition, validObjectIds } from '../../../../helpers/adminList';
import { convertToSlug } from '../../../../helpers/convertToSlug';
import { escapeRegex } from '../../../../helpers/escapeRegex';
import { logAudit } from '../../../../helpers/audit';
import { notifySingerFollowers } from '../../../../services/notification.service';
import { deleteMedia, MediaRef } from '../../../../services/minio.service';
import { getUploads } from '../../../../middlewares/upload/uploadMedia.middleware';
import { createCatalogHandlers, resolvePosition, optionalPosition, assertStatus } from './catalog.factory';
import paginationHelper from '../../../../helpers/pagination';
import {
    purgeAlbumRelations,
    purgeSingerRelations,
    purgeSongRelations,
    purgeTopicRelations,
} from '../../../../services/purge.service';
import { songMediaRefs } from './song.controller';
import type { TrashResource } from '../../../../types/api';

// ===================== Albums =====================

interface AlbumDoc {
    avatar?: string | null;
    avatarKey?: string | null;
}
const avatarRefs = (doc: AlbumDoc): MediaRef[] => [{ key: doc.avatarKey, url: doc.avatar }];

const albumBase = createCatalogHandlers<AlbumDoc>({
    model: Album,
    resource: 'albums',
    label: 'album',
    mediaRefs: avatarRefs,
    beforeDelete: async (ids, force) => {
        // force: cho phép chuyển album vào thùng rác dù còn bài hát – KHÔNG gỡ albumId của bài (để khôi phục được);
        // chỉ gỡ liên kết khi xóa vĩnh viễn (purgeAlbumRelations).
        if (force) return;
        const count = await Song.countDocuments({ albumId: { $in: ids }, deleted: false });
        if (count > 0) {
            throw new ApiError(400, `Không thể xóa album đang chứa ${count} bài hát. Hãy gỡ bài hát khỏi album trước.`);
        }
    },
});
export const albumDetail = albumBase.detail;
export const albumChangeStatus = albumBase.changeStatus;
export const albumChangeMulti = albumBase.changeMulti;
/** [DELETE] /albums/:id – ?permanent=true thì gỡ albumId khỏi các bài hát sau khi xóa. */
export const albumDelete = async (req: Request, res: Response) => {
    const permanent = req.query.permanent === 'true';
    const id = String(req.params.id || '');
    const snapshot =
        permanent && validObjectIds([id]).length ? await Album.findOne({ _id: id, deleted: false }).select('slug') : null;
    await albumBase.remove(req, res);
    if (permanent && snapshot) {
        try {
            await purgeAlbumRelations([{ _id: snapshot._id, slug: snapshot.slug }]);
        } catch (error) {
            console.error('[albums] purge relations failed:', error instanceof Error ? error.message : error);
        }
    }
};

// [GET] /api/v1/admin/albums
//   Hỗ trợ lọc: status, keyword (tên album/slug/tên ca sĩ), singerId ('none'|id), releaseYear, dateFrom, dateTo, sortKey, sortValue, limit, page
export const albumIndex = async (req: Request, res: Response) => {
    const extraAnd: Record<string, unknown>[] = [];
    const extraSearchOr: Record<string, unknown>[] = [];

    const singerId = str(req.query.singerId).trim();
    if (singerId === 'none') {
        extraAnd.push({ $or: [{ singerId: { $exists: false } }, { singerId: null }, { singerId: '' }] });
    } else if (singerId) {
        if (!validObjectIds([singerId]).length) {
            ok(res, { items: [], filterStatus: [], keyword: str(req.query.keyword).trim() }, 'Thành công', 200, {
                currentPage: 1,
                limitItems: 10,
                totalPage: 0,
                totalItems: 0,
            });
            return;
        }
        extraAnd.push({ singerId });
    }

    const rawYear = parseInt(str(req.query.releaseYear), 10);
    if (Number.isFinite(rawYear) && rawYear > 1900) {
        extraAnd.push({ releaseYear: rawYear });
    }

    const keyword = str(req.query.keyword).trim();
    if (keyword) {
        const regex = new RegExp(escapeRegex(keyword), 'i');
        const slugText = convertToSlug(keyword);
        const slugOr = slugText ? [{ slug: new RegExp(escapeRegex(slugText), 'i') }] : [];
        const matchedSingers = await Singer.find({ deleted: false, $or: [{ fullName: regex }, ...slugOr] }).distinct('_id');
        if (matchedSingers.length) {
            extraSearchOr.push({ singerId: { $in: matchedSingers.map(String) } });
        }
    }

    const q = await buildAdminListQuery(Album, req, {
        searchField: 'title',
        sortable: ['position', 'title', 'releaseYear', 'createdAt'],
        extraAnd,
        extraSearchOr,
    });
    const albums = await Album.find(q.find).limit(q.pagination.limitItems).skip(q.skip).sort(q.sort);
    const singerIds = validObjectIds(albums.map((a) => a.singerId));
    const singers = singerIds.length ? await Singer.find({ _id: { $in: singerIds }, deleted: false }).select('fullName') : [];
    const singerMap = new Map(singers.map((s) => [String(s._id), s]));

    const items = albums.map((a) => ({
        ...a.toObject(),
        infoSinger: (a.singerId && singerMap.get(a.singerId)) || null,
    }));
    ok(res, { items, filterStatus: q.filterStatus, keyword: q.keyword }, 'Thành công', 200, q.pagination);
};

// [POST] /api/v1/admin/albums
export const albumCreate = async (req: Request, res: Response) => {
    requireFields(req.body, [['title', 'Vui lòng nhập tên album!']]);
    if (req.body.status) assertStatus(req.body.status);

    const singerId = req.body.singerId ? String(req.body.singerId).trim() : undefined;
    if (singerId) {
        if (!validObjectIds([singerId]).length || !(await Singer.exists({ _id: singerId, deleted: false }))) {
            throw new ApiError(400, 'Ca sĩ không tồn tại');
        }
    }

    const avatar = getUploads(res).avatar;
    const releaseYear = parseInt(String(req.body.releaseYear ?? ''), 10);

    const album = new Album({
        title: String(req.body.title).trim(),
        description: req.body.description,
        singerId,
        releaseYear: Number.isFinite(releaseYear) && releaseYear > 1900 ? releaseYear : undefined,
        position: await resolvePosition(Album, req.body.position),
        status: req.body.status || 'active',
        avatar: avatar?.url,
        avatarKey: avatar?.key,
        createdBy: res.locals.account?._id ? String(res.locals.account._id) : undefined,
    });
    await album.save();
    if (album.status === 'active' && album.singerId) {
        void notifySingerFollowers({
            singerId: album.singerId,
            type: 'new_album',
            title: 'Album mới phát hành',
            message: `Vừa phát hành album "${album.title}"`,
            link: `/albums/${album.slug || album._id}`,
            image: album.avatar || undefined,
        });
    }
    await logAudit(res, 'create', 'albums', String(album._id), `Tạo album "${album.title}"`);
    created(res, album, 'Thêm mới album thành công!');
};

// [PATCH] /api/v1/admin/albums/:id
export const albumEdit = async (req: Request, res: Response) => {
    const album = await Album.findOne({ _id: req.params.id, deleted: false });
    if (!album) throw new ApiError(404, 'Không tìm thấy album');
    requireFields(req.body, [['title', 'Vui lòng nhập tên album!']]);
    if (req.body.status) assertStatus(req.body.status);

    const singerId = req.body.singerId !== undefined ? String(req.body.singerId).trim() : undefined;
    if (singerId) {
        if (!validObjectIds([singerId]).length || !(await Singer.exists({ _id: singerId, deleted: false }))) {
            throw new ApiError(400, 'Ca sĩ không tồn tại');
        }
    }

    const avatar = getUploads(res).avatar;
    const removeAvatar = req.body.removeAvatar === 'true' || req.body.removeAvatar === true;
    const releaseYear = parseInt(String(req.body.releaseYear ?? ''), 10);

    const update: Record<string, unknown> = {
        title: String(req.body.title).trim(),
        description: req.body.description ?? album.description,
        status: req.body.status || album.status,
        updatedBy: res.locals.account?._id ? String(res.locals.account._id) : undefined,
    };
    if (singerId !== undefined) update.singerId = singerId || '';
    if (Number.isFinite(releaseYear) && releaseYear > 1900) update.releaseYear = releaseYear;
    const position = optionalPosition(req.body.position);
    if (position) update.position = position;
    if (avatar) Object.assign(update, { avatar: avatar.url, avatarKey: avatar.key });
    else if (removeAvatar) Object.assign(update, { avatar: '', avatarKey: '' });

    await Album.updateOne({ _id: album._id }, update);
    if (avatar || removeAvatar) await deleteMedia(...avatarRefs(album));
    await logAudit(res, 'update', 'albums', String(album._id), `Sửa album "${update.title}"`);

    ok(res, await Album.findById(album._id), 'Cập nhật thành công!');
};

// ===================== Comments moderation =====================

// [GET] /api/v1/admin/comments?status=&keyword=&songId=&type=root|reply&dateFrom=&dateTo=&sort=newest|oldest&limit=&page=
export const commentIndex = async (req: Request, res: Response) => {
    const find: Record<string, unknown> = { deleted: false };
    const status = str(req.query.status);
    if (status === 'active' || status === 'hidden') find.status = status;

    const songId = str(req.query.songId).trim();
    if (songId) {
        if (!validObjectIds([songId]).length) {
            ok(res, [], 'Bình luận', 200, { currentPage: 1, limitItems: 20, totalPage: 0, totalItems: 0 });
            return;
        }
        find.songId = songId;
    }

    const type = str(req.query.type);
    if (type === 'root') pushAndCondition(find, { $or: [{ parentId: { $exists: false } }, { parentId: null }, { parentId: '' }] });
    else if (type === 'reply') pushAndCondition(find, { parentId: { $exists: true, $nin: ['', null] } });

    const dateRange = buildDateRange(req);
    if (dateRange) pushAndCondition(find, { createdAt: dateRange });

    const keyword = str(req.query.keyword).trim();
    if (keyword) {
        const regex = new RegExp(escapeRegex(keyword), 'i');
        const slugText = convertToSlug(keyword);
        const slugOr = slugText ? [{ slug: new RegExp(escapeRegex(slugText), 'i') }] : [];
        const [matchedUsers, matchedSongs] = await Promise.all([
            User.find({ $or: [{ fullName: regex }, { email: regex }] }).distinct('_id'),
            Song.find({ $or: [{ title: regex }, ...slugOr] }).distinct('_id'),
        ]);
        const orClauses: Record<string, unknown>[] = [{ content: regex }];
        if (matchedUsers.length) orClauses.push({ userId: { $in: matchedUsers.map(String) } });
        if (matchedSongs.length) orClauses.push({ songId: { $in: matchedSongs.map(String) } });
        pushAndCondition(find, { $or: orClauses });
    }

    const totalItems = await Comment.countDocuments(find);
    const rawPage = parseInt(str(req.query.page), 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? String(rawPage) : undefined;
    const limitItems = parseAdminLimit(req, 20, 100);
    const p = paginationHelper({ currentPage: 1, limitItems }, { page }, totalItems);
    const sortDir = str(req.query.sort) === 'oldest' ? 1 : -1;

    const records = await Comment.find(find).sort({ createdAt: sortDir }).skip(p.skip).limit(p.limitItems);
    const userIds = validObjectIds(records.map((c) => c.userId));
    const songIds = validObjectIds(records.map((c) => c.songId));

    const [users, songs] = await Promise.all([
        userIds.length ? User.find({ _id: { $in: userIds } }).select('fullName avatar') : [],
        songIds.length ? Song.find({ _id: { $in: songIds } }).select('title slug') : [],
    ]);
    const userMap = new Map(users.map((u) => [String(u._id), u]));
    const songMap = new Map(songs.map((s) => [String(s._id), s]));

    const items = records.map((c) => ({
        ...c.toObject(),
        user: userMap.get(c.userId) || null,
        song: songMap.get(c.songId) || null,
    }));

    ok(res, items, 'Bình luận', 200, {
        currentPage: p.currentPage,
        limitItems: p.limitItems,
        totalPage: p.totalPage ?? 0,
        totalItems,
    });
};

// [PATCH] /api/v1/admin/comments/:id/status/:status  (active | hidden)
export const commentChangeStatus = async (req: Request, res: Response) => {
    const status = req.params.status;
    if (status !== 'active' && status !== 'hidden') throw new ApiError(400, 'Trạng thái bình luận phải là active | hidden');
    const result = await Comment.updateOne({ _id: req.params.id, deleted: false }, { status });
    if (result.matchedCount === 0) throw new ApiError(404, 'Không tìm thấy bình luận');
    await logAudit(res, 'status', 'comments', req.params.id, `Đổi trạng thái bình luận → ${status}`);
    ok(res, { status }, 'Cập nhật trạng thái bình luận thành công');
};

// [DELETE] /api/v1/admin/comments/:id  (xóa mềm cả các phản hồi + đóng các báo cáo đang chờ)
export const commentDelete = async (req: Request, res: Response) => {
    if (!validObjectIds([req.params.id]).length) throw new ApiError(400, 'ID bình luận không hợp lệ');
    const actorId = res.locals.account?._id ? String(res.locals.account._id) : undefined;
    const result = await Comment.updateOne(
        { _id: req.params.id, deleted: false },
        { deleted: true, deleteAt: new Date(), deletedBy: actorId }
    );
    if (result.matchedCount === 0) throw new ApiError(404, 'Không tìm thấy bình luận');
    const replyIds = (await Comment.find({ parentId: req.params.id, deleted: false }).distinct('_id')).map(String);
    if (replyIds.length) {
        await Comment.updateMany(
            { _id: { $in: replyIds } },
            { deleted: true, deleteAt: new Date(), deletedBy: actorId }
        );
    }
    await Report.updateMany(
        { targetType: 'comment', targetId: { $in: [req.params.id, ...replyIds] }, status: 'pending' },
        {
            status: 'dismissed',
            resolutionNote: 'Bình luận đã bị xóa',
            resolvedBy: actorId,
            resolvedAt: new Date(),
        }
    );
    await logAudit(
        res,
        'delete',
        'comments',
        req.params.id,
        replyIds.length ? `Xóa bình luận (kèm ${replyIds.length} phản hồi)` : 'Xóa bình luận'
    );
    ok(res, null, 'Đã xóa bình luận');
};

// ===================== Trash & Restore =====================

const TRASH_MODELS: Record<
    TrashResource,
    { model: Model<any>; labelField: string; mediaRefs: (d: any) => MediaRef[] }
> = {
    songs: {
        model: Song,
        labelField: 'title',
        // gồm cả bản beat Karaoke (instrumentalKey) để không để lại rác trên MinIO
        mediaRefs: (d) => songMediaRefs(d),
    },
    topics: { model: Topic, labelField: 'title', mediaRefs: (d) => [{ key: d.avatarKey, url: d.avatar }] },
    singers: { model: Singer, labelField: 'fullName', mediaRefs: (d) => [{ key: d.avatarKey, url: d.avatar }] },
    albums: { model: Album, labelField: 'title', mediaRefs: (d) => [{ key: d.avatarKey, url: d.avatar }] },
    accounts: { model: Account, labelField: 'fullName', mediaRefs: (d) => [{ key: d.avatarKey, url: d.avatar }] },
    users: { model: User, labelField: 'fullName', mediaRefs: (d) => [{ key: d.avatarKey, url: d.avatar }] },
    roles: { model: Role, labelField: 'title', mediaRefs: () => [] },
};

const getTrashMeta = (resource: string) => {
    const meta = TRASH_MODELS[resource as TrashResource];
    if (!meta) throw new ApiError(400, 'Loại dữ liệu thùng rác không hợp lệ');
    return meta;
};

// [GET] /api/v1/admin/trash?resource=&keyword=&sort=newest|oldest
export const trashIndex = async (req: Request, res: Response) => {
    const only = str(req.query.resource) as TrashResource | '';
    const keyword = str(req.query.keyword).trim();
    const sortOldest = str(req.query.sort) === 'oldest';
    const resources: TrashResource[] = only && TRASH_MODELS[only] ? [only] : (Object.keys(TRASH_MODELS) as TrashResource[]);

    const regex = keyword ? new RegExp(escapeRegex(keyword), 'i') : null;
    const slugRe = keyword && convertToSlug(keyword) ? new RegExp(escapeRegex(convertToSlug(keyword)), 'i') : null;

    const lists = await Promise.all(
        resources.map(async (resource) => {
            const { model, labelField } = TRASH_MODELS[resource];
            const find: Record<string, unknown> = { deleted: true };
            if (regex) {
                const or: Record<string, unknown>[] = [{ [labelField]: regex }];
                if (slugRe) or.push({ slug: slugRe });
                if (resource === 'accounts' || resource === 'users') or.push({ email: regex });
                find.$or = or;
            }
            const docs = await model.find(find).sort({ deleteAt: sortOldest ? 1 : -1 }).limit(100).lean<Record<string, any>[]>();
            return docs.map((d) => ({
                _id: String(d._id),
                resource,
                label: d[labelField] || d.email || String(d._id),
                avatar: d.avatar || undefined,
                deleteAt: d.deleteAt || d.updatedAt || null,
                deletedBy: d.deletedBy || undefined,
            }));
        })
    );

    const items = lists
        .flat()
        .sort((a, b) => {
            const diff = new Date(b.deleteAt || 0).getTime() - new Date(a.deleteAt || 0).getTime();
            return sortOldest ? -diff : diff;
        });

    ok(res, items, 'Thùng rác');
};

/** Dọn dữ liệu liên quan sau khi XÓA VĨNH VIỄN (best-effort, không làm lỗi request). */
const purgeRelationsFor = async (resource: TrashResource, docs: Array<{ _id: unknown; slug?: string | null }>) => {
    if (!docs.length) return;
    const ids = docs.map((d) => String(d._id));
    try {
        switch (resource) {
            case 'songs':
                await purgeSongRelations(docs);
                break;
            case 'albums':
                await purgeAlbumRelations(docs);
                break;
            case 'topics':
                await purgeTopicRelations(ids);
                break;
            case 'singers':
                await purgeSingerRelations(ids);
                break;
            default:
                break;
        }
    } catch (error) {
        console.error(`[trash] purge ${resource} failed:`, error instanceof Error ? error.message : error);
    }
};

const escapeEmailRegex = (email: string) => new RegExp(`^${escapeRegex(email.trim())}$`, 'i');

/** Kiểm tra tham chiếu trước khi khôi phục; ném 409 kèm thông báo rõ ràng nếu không hợp lệ. */
const assertRestorable = async (resource: TrashResource, doc: Record<string, any>) => {
    const id = String(doc._id);
    if (resource === 'songs') {
        const missing: string[] = [];
        const check = async (model: Model<any>, refId: unknown, label: string, labelField: string, required: boolean) => {
            const ref = refId ? String(refId) : '';
            if (!ref) {
                if (required) missing.push(`${label} (chưa được gán)`);
                return;
            }
            if (!validObjectIds([ref]).length) {
                missing.push(`${label} (ID không hợp lệ)`);
                return;
            }
            const parent = await model.findById(ref).select(`${labelField} deleted`).lean<Record<string, any> | null>();
            if (!parent) missing.push(`${label} (đã bị xóa vĩnh viễn)`);
            else if (parent.deleted) missing.push(`${label} "${parent[labelField] || ref}" (đang trong thùng rác)`);
        };
        await check(Topic, doc.topicId, 'Chủ đề', 'title', true);
        await check(Singer, doc.singerId, 'Ca sĩ', 'fullName', true);
        if (doc.albumId) await check(Album, doc.albumId, 'Album', 'title', false);
        if (missing.length) {
            throw new ApiError(
                409,
                `Không thể khôi phục bài hát vì thiếu dữ liệu liên quan: ${missing.join('; ')}. Hãy khôi phục hoặc gán lại trước.`
            );
        }
        return;
    }
    if (resource === 'albums' && doc.singerId && validObjectIds([doc.singerId]).length) {
        const singer = await Singer.findById(doc.singerId).select('fullName deleted').lean<Record<string, any> | null>();
        if (!singer || singer.deleted) {
            throw new ApiError(
                409,
                `Không thể khôi phục album vì ca sĩ${singer ? ` "${singer.fullName}"` : ''} ${
                    singer ? 'đang trong thùng rác' : 'đã bị xóa vĩnh viễn'
                }. Hãy khôi phục ca sĩ trước.`
            );
        }
        return;
    }
    if (resource === 'users' || resource === 'accounts') {
        const model: Model<any> = resource === 'users' ? User : Account;
        if (doc.email) {
            const dup = await model.exists({ _id: { $ne: id }, email: escapeEmailRegex(String(doc.email)), deleted: false });
            if (dup) {
                throw new ApiError(
                    409,
                    `Không thể khôi phục vì email "${doc.email}" đã được một ${
                        resource === 'users' ? 'người dùng' : 'tài khoản quản trị'
                    } khác sử dụng.`
                );
            }
        }
        if (resource === 'accounts' && doc.role_id) {
            const role = validObjectIds([doc.role_id]).length
                ? await Role.findById(doc.role_id).select('title deleted').lean<Record<string, any> | null>()
                : null;
            if (!role || role.deleted) {
                throw new ApiError(
                    409,
                    `Không thể khôi phục tài khoản vì nhóm quyền${role ? ` "${role.title}"` : ''} ${
                        role ? 'đang trong thùng rác' : 'đã bị xóa vĩnh viễn'
                    }. Hãy khôi phục nhóm quyền hoặc tạo lại trước.`
                );
            }
        }
    }
};

// [POST] /api/v1/admin/trash/:resource/:id/restore
export const trashRestore = async (req: Request, res: Response) => {
    const resource = req.params.resource as TrashResource;
    const { model } = getTrashMeta(resource);
    if (!validObjectIds([req.params.id]).length) throw new ApiError(400, 'ID không hợp lệ');
    const doc = await model.findOne({ _id: req.params.id, deleted: true }).lean<Record<string, any> | null>();
    if (!doc) throw new ApiError(404, 'Không tìm thấy mục trong thùng rác');
    await assertRestorable(resource, doc);

    const result = await model.updateOne(
        { _id: req.params.id, deleted: true },
        { $set: { deleted: false, deleteAt: null }, $unset: { deletedBy: 1 } }
    );
    if (result.matchedCount === 0) throw new ApiError(404, 'Không tìm thấy mục trong thùng rác');
    await logAudit(res, 'restore', resource, req.params.id, `Khôi phục từ thùng rác`);
    ok(res, null, 'Khôi phục thành công!');
};

// [DELETE] /api/v1/admin/trash/:resource/:id/permanent  (xóa khỏi DB + xóa sạch object trên MinIO + dữ liệu liên quan)
export const trashPermanentDelete = async (req: Request, res: Response) => {
    const resource = req.params.resource as TrashResource;
    const { model, mediaRefs } = getTrashMeta(resource);
    const doc = await model.findOne({ _id: req.params.id, deleted: true });
    if (!doc) throw new ApiError(404, 'Không tìm thấy mục trong thùng rác');

    await model.deleteOne({ _id: doc._id });
    await deleteMedia(...mediaRefs(doc));
    await purgeRelationsFor(resource, [{ _id: doc._id, slug: doc.slug }]);
    await logAudit(res, 'permanent_delete', resource, req.params.id, 'Xóa vĩnh viễn từ thùng rác');
    ok(res, null, 'Đã xóa vĩnh viễn!');
};

// [DELETE] /api/v1/admin/trash/empty?resource=
export const trashEmpty = async (req: Request, res: Response) => {
    const only = str(req.query.resource) as TrashResource | '';
    const resources: TrashResource[] = only && TRASH_MODELS[only] ? [only] : (Object.keys(TRASH_MODELS) as TrashResource[]);
    let total = 0;

    for (const resource of resources) {
        const { model, mediaRefs } = TRASH_MODELS[resource];
        const docs = await model.find({ deleted: true });
        if (!docs.length) continue;
        total += docs.length;
        await model.deleteMany({ _id: { $in: docs.map((d) => d._id) } });
        await deleteMedia(...docs.flatMap(mediaRefs));
        await purgeRelationsFor(
            resource,
            docs.map((d) => ({ _id: d._id, slug: d.slug }))
        );
    }

    await logAudit(res, 'permanent_delete', 'trash', undefined, `Dọn sạch thùng rác (${total} mục)`);
    ok(res, { deletedCount: total }, `Đã dọn sạch ${total} mục trong thùng rác!`);
};

// ===================== Audit Logs =====================

// [GET] /api/v1/admin/audit-logs?resource=&action=&keyword=&dateFrom=&dateTo=&limit=&page=
export const auditLogIndex = async (req: Request, res: Response) => {
    const find: Record<string, unknown> = {};
    if (req.query.resource) find.resource = str(req.query.resource);
    if (req.query.action) find.action = str(req.query.action);

    const dateRange = buildDateRange(req);
    if (dateRange) pushAndCondition(find, { createdAt: dateRange });

    const keyword = str(req.query.keyword).trim();
    if (keyword) {
        const regex = new RegExp(escapeRegex(keyword), 'i');
        pushAndCondition(find, {
            $or: [{ accountName: regex }, { accountEmail: regex }, { details: regex }, { resourceId: regex }],
        });
    }

    const totalItems = await AuditLog.countDocuments(find);
    const rawPage = parseInt(str(req.query.page), 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? String(rawPage) : undefined;
    const limitItems = parseAdminLimit(req, 25, 100);
    const p = paginationHelper({ currentPage: 1, limitItems }, { page }, totalItems);

    const items = await AuditLog.find(find).sort({ createdAt: -1 }).skip(p.skip).limit(p.limitItems);
    ok(res, items, 'Nhật ký thao tác', 200, {
        currentPage: p.currentPage,
        limitItems: p.limitItems,
        totalPage: p.totalPage ?? 0,
        totalItems,
    });
};
