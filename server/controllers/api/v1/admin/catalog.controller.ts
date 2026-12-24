import { Request, Response } from 'express';
import Topic from '../../../../models/topic.model';
import Singer from '../../../../models/singer.model';
import Song from '../../../../models/song.model';
import Album from '../../../../models/album.model';
import { ok, created, ApiError, requireFields, str } from '../../../../helpers/response';
import { buildAdminListQuery } from '../../../../helpers/adminList';
import { escapeRegex } from '../../../../helpers/escapeRegex';
import { logAudit } from '../../../../helpers/audit';
import { deleteMedia } from '../../../../services/minio.service';
import { getUploads } from '../../../../middlewares/upload/uploadMedia.middleware';
import { createCatalogHandlers, resolvePosition, optionalPosition, assertStatus } from './catalog.factory';

interface AvatarDoc {
    avatar?: string | null;
    avatarKey?: string | null;
}

const avatarRefs = (doc: AvatarDoc) => [{ key: doc.avatarKey, url: doc.avatar }];

// ===================== Topics =====================
const topicBase = createCatalogHandlers<AvatarDoc>({
    model: Topic,
    resource: 'topics',
    label: 'chủ đề',
    mediaRefs: avatarRefs,
    beforeDelete: async (ids, force) => {
        if (force) return;
        const count = await Song.countDocuments({
            $or: [{ topicId: { $in: ids } }, { topicIds: { $in: ids } }],
            deleted: false,
        });
        if (count > 0) {
            throw new ApiError(400, `Không thể xóa chủ đề đang có ${count} bài hát. Hãy chuyển hoặc xóa bài hát trước.`);
        }
    },
});
export const topicDetail = topicBase.detail;
export const topicChangeStatus = topicBase.changeStatus;
export const topicChangeMulti = topicBase.changeMulti;
export const topicDelete = topicBase.remove;

// [GET] /api/v1/admin/topics
export const topicIndex = async (req: Request, res: Response) => {
    const keyword = str(req.query.keyword).trim();
    const extraSearchOr = keyword ? [{ description: new RegExp(escapeRegex(keyword), 'i') }] : [];
    const q = await buildAdminListQuery(Topic, req, {
        searchField: 'title',
        sortable: ['position', 'title', 'createdAt'],
        extraSearchOr,
    });
    const items = await Topic.find(q.find).limit(q.pagination.limitItems).skip(q.skip).sort(q.sort);
    ok(res, { items, filterStatus: q.filterStatus, keyword: q.keyword }, 'Thành công', 200, q.pagination);
};

// [POST] /api/v1/admin/topics  (multipart: avatar)
export const topicCreate = async (req: Request, res: Response) => {
    requireFields(req.body, [['title', 'Vui lòng nhập tên chủ đề!']]);
    const avatar = getUploads(res).avatar;
    if (req.body.status) assertStatus(req.body.status);

    const topic = new Topic({
        title: String(req.body.title).trim(),
        description: req.body.description,
        position: await resolvePosition(Topic, req.body.position),
        status: req.body.status || 'active',
        avatar: avatar?.url,
        avatarKey: avatar?.key,
        createdBy: res.locals.account?._id ? String(res.locals.account._id) : undefined,
    });
    await topic.save();
    await logAudit(res, 'create', 'topics', String(topic._id), `Tạo chủ đề "${topic.title}"`);

    created(res, topic, 'Thêm mới chủ đề thành công!');
};

// [PATCH] /api/v1/admin/topics/:id  (multipart: avatar – tùy chọn, hỗ trợ removeAvatar=true)
export const topicEdit = async (req: Request, res: Response) => {
    const topic = await Topic.findOne({ _id: req.params.id, deleted: false });
    if (!topic) throw new ApiError(404, 'Không tìm thấy chủ đề');
    requireFields(req.body, [['title', 'Vui lòng nhập tên chủ đề!']]);
    if (req.body.status) assertStatus(req.body.status);

    const avatar = getUploads(res).avatar;
    const removeAvatar = req.body.removeAvatar === 'true' || req.body.removeAvatar === true;

    const update: Record<string, unknown> = {
        title: String(req.body.title).trim(),
        description: req.body.description ?? topic.description,
        status: req.body.status || topic.status,
        updatedBy: res.locals.account?._id ? String(res.locals.account._id) : undefined,
    };
    const position = optionalPosition(req.body.position);
    if (position) update.position = position;
    if (avatar) Object.assign(update, { avatar: avatar.url, avatarKey: avatar.key });
    else if (removeAvatar) Object.assign(update, { avatar: '', avatarKey: '' });

    await Topic.updateOne({ _id: topic._id }, update);
    if (avatar || removeAvatar) await deleteMedia(...avatarRefs(topic));
    await logAudit(res, 'update', 'topics', String(topic._id), `Sửa chủ đề "${update.title}"`);

    ok(res, await Topic.findById(topic._id), 'Cập nhật thành công!');
};

// ===================== Singers =====================
const singerBase = createCatalogHandlers<AvatarDoc>({
    model: Singer,
    resource: 'singers',
    label: 'ca sĩ',
    mediaRefs: avatarRefs,
    beforeDelete: async (ids, force) => {
        if (force) return;
        const [songCount, albumCount] = await Promise.all([
            Song.countDocuments({
                $or: [{ singerId: { $in: ids } }, { singerIds: { $in: ids } }],
                deleted: false,
            }),
            Album.countDocuments({ singerId: { $in: ids }, deleted: false }),
        ]);
        if (songCount > 0 || albumCount > 0) {
            throw new ApiError(
                400,
                `Không thể xóa ca sĩ đang có ${songCount} bài hát và ${albumCount} album. Hãy chuyển hoặc xóa chúng trước.`
            );
        }
    },
});
export const singerDetail = singerBase.detail;
export const singerChangeStatus = singerBase.changeStatus;
export const singerChangeMulti = singerBase.changeMulti;
export const singerDelete = singerBase.remove;

// [GET] /api/v1/admin/singers
export const singerIndex = async (req: Request, res: Response) => {
    const keyword = str(req.query.keyword).trim();
    const extraSearchOr = keyword ? [{ description: new RegExp(escapeRegex(keyword), 'i') }] : [];
    const q = await buildAdminListQuery(Singer, req, {
        searchField: 'fullName',
        sortable: ['position', 'fullName', 'createdAt'],
        extraSearchOr,
    });
    if (req.query.sortKey === 'title' && (req.query.sortValue === 'asc' || req.query.sortValue === 'desc')) {
        q.sort = { fullName: req.query.sortValue === 'asc' ? 1 : -1 };
    }
    const items = await Singer.find(q.find).limit(q.pagination.limitItems).skip(q.skip).sort(q.sort);
    ok(res, { items, filterStatus: q.filterStatus, keyword: q.keyword }, 'Thành công', 200, q.pagination);
};

// [POST] /api/v1/admin/singers  (multipart: avatar)
export const singerCreate = async (req: Request, res: Response) => {
    requireFields(req.body, [['fullName', 'Vui lòng nhập tên ca sĩ!']]);
    if (req.body.status) assertStatus(req.body.status);
    const avatar = getUploads(res).avatar;

    const singer = new Singer({
        fullName: String(req.body.fullName).trim(),
        description: req.body.description,
        position: await resolvePosition(Singer, req.body.position),
        status: req.body.status || 'active',
        avatar: avatar?.url,
        avatarKey: avatar?.key,
        createdBy: res.locals.account?._id ? String(res.locals.account._id) : undefined,
    });
    await singer.save();
    await logAudit(res, 'create', 'singers', String(singer._id), `Tạo ca sĩ "${singer.fullName}"`);

    created(res, singer, 'Thêm mới ca sĩ thành công!');
};

// [PATCH] /api/v1/admin/singers/:id
export const singerEdit = async (req: Request, res: Response) => {
    const singer = await Singer.findOne({ _id: req.params.id, deleted: false });
    if (!singer) throw new ApiError(404, 'Không tìm thấy ca sĩ');
    requireFields(req.body, [['fullName', 'Vui lòng nhập tên ca sĩ!']]);
    if (req.body.status) assertStatus(req.body.status);

    const avatar = getUploads(res).avatar;
    const removeAvatar = req.body.removeAvatar === 'true' || req.body.removeAvatar === true;

    const update: Record<string, unknown> = {
        fullName: String(req.body.fullName).trim(),
        description: req.body.description ?? singer.description,
        status: req.body.status || singer.status,
        updatedBy: res.locals.account?._id ? String(res.locals.account._id) : undefined,
    };
    const position = optionalPosition(req.body.position);
    if (position) update.position = position;
    if (avatar) Object.assign(update, { avatar: avatar.url, avatarKey: avatar.key });
    else if (removeAvatar) Object.assign(update, { avatar: '', avatarKey: '' });

    await Singer.updateOne({ _id: singer._id }, update);
    if (avatar || removeAvatar) await deleteMedia(...avatarRefs(singer));
    await logAudit(res, 'update', 'singers', String(singer._id), `Sửa ca sĩ "${update.fullName}"`);

    ok(res, await Singer.findById(singer._id), 'Cập nhật thành công!');
};
