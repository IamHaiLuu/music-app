import { Request, Response } from 'express';
import { Model } from 'mongoose';
import { ok, ApiError, str } from '../../../../helpers/response';
import { parseIds, validObjectIds } from '../../../../helpers/adminList';
import { logAudit } from '../../../../helpers/audit';
import { deleteMedia, MediaRef } from '../../../../services/minio.service';
import type { ChangeMultiBody } from '../../../../types/api';

const STATUSES = ['active', 'inactive'];

export const assertStatus = (status: string): void => {
    if (!STATUSES.includes(status)) throw new ApiError(400, 'Trạng thái không hợp lệ');
};

/** position: lấy từ body nếu có, ngược lại = số bản ghi chưa xóa + 1 (logic cũ). */
export const resolvePosition = async (model: Model<any>, value: unknown): Promise<number> => {
    const n = parseInt(str(value) || String(value ?? ''), 10);
    if (Number.isFinite(n) && n > 0) return n;
    return (await model.countDocuments({ deleted: false })) + 1;
};

export const optionalPosition = (value: unknown): number | undefined => {
    const n = parseInt(String(value ?? ''), 10);
    return Number.isFinite(n) && n > 0 ? n : undefined;
};

/**
 * Các handler dùng chung cho topics / singers / songs / albums:
 * detail, change-status, change-multi, delete (soft-delete vào Thùng rác, giữ media để khôi phục;
 * truyền ?permanent=true hoặc xóa vĩnh viễn trong Thùng rác để xóa sạch DB + MinIO).
 */
export const createCatalogHandlers = <D>(options: {
    model: Model<any>;
    resource: string;
    label: string;
    mediaRefs: (doc: D) => MediaRef[];
    beforeDelete?: (ids: string[], force: boolean) => Promise<void>;
}) => {
    const { model, resource, label, mediaRefs, beforeDelete } = options;

    // [GET] /:id
    const detail = async (req: Request, res: Response) => {
        const doc = await model.findOne({ _id: req.params.id, deleted: false });
        if (!doc) throw new ApiError(404, `Không tìm thấy ${label}`);
        ok(res, doc);
    };

    // [PATCH] /:id/status/:status
    const changeStatus = async (req: Request, res: Response) => {
        const status = req.params.status;
        assertStatus(status);
        const result = await model.updateOne(
            { _id: req.params.id, deleted: false },
            { status, updatedBy: res.locals.account?._id ? String(res.locals.account._id) : undefined }
        );
        if (result.matchedCount === 0) throw new ApiError(404, `Không tìm thấy ${label}`);
        await logAudit(res, 'status', resource, req.params.id, `Đổi trạng thái thành ${status}`);
        ok(res, { status }, 'Cập nhật trạng thái thành công!');
    };

    // [PATCH] /change-multi  { ids, type }
    const changeMulti = async (req: Request<unknown, unknown, ChangeMultiBody>, res: Response) => {
        const raw = parseIds(req.body?.ids);
        const type = req.body?.type;
        if (!raw.length) throw new ApiError(400, 'Vui lòng chọn ít nhất một bản ghi!');

        const actorId = res.locals.account?._id ? String(res.locals.account._id) : undefined;

        switch (type) {
            case 'active':
            case 'inactive': {
                const ids = validObjectIds(raw);
                await model.updateMany({ _id: { $in: ids }, deleted: false }, { status: type, updatedBy: actorId });
                await logAudit(res, 'status', resource, ids.join(','), `Đổi trạng thái hàng loạt (${ids.length}) → ${type}`);
                ok(res, null, 'Cập nhật trạng thái thành công!');
                return;
            }
            case 'delete-all': {
                const ids = validObjectIds(raw);
                const force = req.query.force === 'true';
                if (beforeDelete) await beforeDelete(ids, force);
                await model.updateMany(
                    { _id: { $in: ids }, deleted: false },
                    { deleted: true, deleteAt: new Date(), deletedBy: actorId }
                );
                await logAudit(res, 'delete', resource, ids.join(','), `Chuyển vào thùng rác hàng loạt (${ids.length})`);
                ok(res, null, 'Đã chuyển vào thùng rác!');
                return;
            }
            case 'change-position': {
                for (const item of raw) {
                    const [id, position] = item.split('-');
                    const pos = parseInt(position, 10);
                    if (validObjectIds([id]).length && Number.isFinite(pos)) {
                        await model.updateOne({ _id: id, deleted: false }, { position: pos, updatedBy: actorId });
                    }
                }
                await logAudit(res, 'update', resource, undefined, `Đổi vị trí (${raw.length} mục)`);
                ok(res, null, 'Đổi vị trí thành công!');
                return;
            }
            default:
                throw new ApiError(400, 'Hành động không hợp lệ');
        }
    };

    // [DELETE] /:id  (?permanent=true để xóa vĩnh viễn + xóa MinIO ngay)
    const remove = async (req: Request, res: Response) => {
        const doc = (await model.findOne({ _id: req.params.id, deleted: false })) as D | null;
        if (!doc) throw new ApiError(404, `Không tìm thấy ${label}`);

        const force = req.query.force === 'true';
        if (beforeDelete) await beforeDelete([req.params.id], force);

        const permanent = req.query.permanent === 'true';
        if (permanent) {
            await model.deleteOne({ _id: req.params.id });
            await deleteMedia(...mediaRefs(doc));
            await logAudit(res, 'permanent_delete', resource, req.params.id, `Xóa vĩnh viễn ${label}`);
            ok(res, null, 'Đã xóa vĩnh viễn!');
            return;
        }

        const actorId = res.locals.account?._id ? String(res.locals.account._id) : undefined;
        await model.updateOne(
            { _id: req.params.id },
            { deleted: true, deleteAt: new Date(), deletedBy: actorId }
        );
        await logAudit(res, 'delete', resource, req.params.id, `Chuyển ${label} vào thùng rác`);
        ok(res, null, 'Đã chuyển vào thùng rác!');
    };

    return { detail, changeStatus, changeMulti, remove };
};
