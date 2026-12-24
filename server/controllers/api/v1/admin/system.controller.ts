import { Request, Response } from 'express';
import Role from '../../../../models/role.model';
import Account from '../../../../models/account.model';
import SettingGeneral from '../../../../models/setting-general.model';
import { ok, created, ApiError, requireFields, str } from '../../../../helpers/response';
import { validObjectIds } from '../../../../helpers/adminList';
import { escapeRegex } from '../../../../helpers/escapeRegex';
import { logAudit } from '../../../../helpers/audit';
import { deleteMedia } from '../../../../services/minio.service';
import { getUploads } from '../../../../middlewares/upload/uploadMedia.middleware';
import { actorPermissions } from '../../../../middlewares/api/auth.middleware';
import { PERMISSION_GROUPS } from '../../../../types/api';
import type { PermissionsBody, RoleBody } from '../../../../types/api';

const ALL_PERMISSIONS = new Set<string>(PERMISSION_GROUPS.flatMap((g) => g.items.map((i) => i.key)));

// ===================== Roles =====================

// [GET] /api/v1/admin/roles?keyword=
export const roleIndex = async (req: Request, res: Response) => {
    const find: Record<string, unknown> = { deleted: false };
    const keyword = str(req.query.keyword).trim();
    if (keyword) {
        const regex = new RegExp(escapeRegex(keyword), 'i');
        find.$or = [{ title: regex }, { description: regex }];
    }
    ok(res, await Role.find(find).sort({ createdAt: -1 }), 'Nhóm quyền');
};

// [POST] /api/v1/admin/roles
export const roleCreate = async (req: Request<unknown, unknown, RoleBody>, res: Response) => {
    requireFields(req.body, [['title', 'Vui lòng nhập tiêu đề!']]);
    const record = new Role({ title: String(req.body.title).trim(), description: req.body.description });
    await record.save();
    await logAudit(res, 'create', 'roles', String(record._id), `Tạo nhóm quyền "${record.title}"`);
    created(res, record, 'Thêm mới thành công!');
};

// [GET] /api/v1/admin/roles/:id
export const roleDetail = async (req: Request, res: Response) => {
    const record = await Role.findOne({ _id: req.params.id, deleted: false });
    if (!record) throw new ApiError(404, 'Không tìm thấy nhóm quyền');
    ok(res, record);
};

// [PATCH] /api/v1/admin/roles/:id
export const roleEdit = async (req: Request, res: Response) => {
    requireFields(req.body, [['title', 'Vui lòng nhập tiêu đề!']]);
    const result = await Role.updateOne(
        { _id: req.params.id, deleted: false },
        { title: String(req.body.title).trim(), description: req.body.description }
    );
    if (result.matchedCount === 0) throw new ApiError(404, 'Không tìm thấy nhóm quyền');
    await logAudit(res, 'update', 'roles', req.params.id, `Sửa nhóm quyền "${req.body.title}"`);
    ok(res, await Role.findById(req.params.id), 'Cập nhật thành công!');
};

// [DELETE] /api/v1/admin/roles/:id
export const roleDelete = async (req: Request, res: Response) => {
    // fix: chặn xóa role đang có tài khoản sử dụng
    const inUse = await Account.countDocuments({ role_id: req.params.id, deleted: false });
    if (inUse > 0) {
        throw new ApiError(400, `Không thể xóa nhóm quyền đang được gán cho ${inUse} tài khoản quản trị!`);
    }

    const result = await Role.updateOne({ _id: req.params.id, deleted: false }, { deleted: true, deleteAt: new Date() });
    if (result.matchedCount === 0) throw new ApiError(404, 'Không tìm thấy nhóm quyền');
    await logAudit(res, 'delete', 'roles', req.params.id, 'Chuyển nhóm quyền vào thùng rác');
    ok(res, null, 'Đã chuyển vào thùng rác!');
};

// [PATCH] /api/v1/admin/roles/permissions
export const rolePermissions = async (req: Request, res: Response) => {
    let items: PermissionsBody['permissions'] = [];
    if (Array.isArray(req.body?.permissions)) {
        items = req.body.permissions;
    } else if (typeof req.body?.permission === 'string') {
        try {
            items = JSON.parse(req.body.permission);
        } catch {
            throw new ApiError(400, 'Dữ liệu phân quyền không hợp lệ');
        }
    }
    if (!Array.isArray(items) || !items.length) throw new ApiError(400, 'Dữ liệu phân quyền không hợp lệ');

    // [Security] admin thường: không tự sửa quyền nhóm của chính mình, không cấp quyền mình không có
    const actorPerms = actorPermissions(res);
    const ownRoleId = String(res.locals.account?.role_id || '');
    const planned: Array<{ id: string; permissions: string[] }> = [];
    for (const item of items) {
        if (!validObjectIds([item?.id]).length) continue;
        const id = String(item.id);
        const permissions = [
            ...new Set(
                (Array.isArray(item.permissions) ? item.permissions : [])
                    .filter((p): p is string => typeof p === 'string')
                    .filter((p) => ALL_PERMISSIONS.has(p))
            ),
        ];
        if (actorPerms) {
            const current = await Role.findOne({ _id: id, deleted: false }).select('permissions');
            if (!current) continue;
            const before = new Set(((current.permissions || []) as unknown[]).map(String));
            const changed = before.size !== permissions.length || permissions.some((p) => !before.has(p));
            if (id === ownRoleId && changed) {
                throw new ApiError(403, 'Không thể tự thay đổi quyền của nhóm quyền bạn đang thuộc');
            }
            const added = permissions.filter((p) => !before.has(p));
            if (added.some((p) => !actorPerms.has(p))) {
                throw new ApiError(403, 'Không thể cấp quyền mà bạn không có');
            }
        }
        planned.push({ id, permissions });
    }

    for (const { id, permissions } of planned) {
        await Role.updateOne({ _id: id, deleted: false }, { permissions });
    }
    await logAudit(res, 'permissions', 'roles', undefined, `Cập nhật phân quyền cho ${items.length} nhóm`);

    ok(res, await Role.find({ deleted: false }), 'Cập nhật phân quyền thành công!');
};

// ===================== Settings =====================

// [GET] /api/v1/admin/settings/general
export const settingGeneral = async (req: Request, res: Response) => {
    ok(res, await SettingGeneral.findOne({}), 'Trang cài đặt');
};

// [PATCH] /api/v1/admin/settings/general
export const settingGeneralPatch = async (req: Request, res: Response) => {
    const logo = getUploads(res).logo;
    const removeLogo = req.body.removeLogo === 'true' || req.body.removeLogo === true;
    const update: Record<string, unknown> = {};
    for (const field of ['webSiteName', 'phone', 'email', 'address', 'copyRight'] as const) {
        if (req.body[field] !== undefined) update[field] = req.body[field];
    }
    if (logo) Object.assign(update, { logo: logo.url, logoKey: logo.key });
    else if (removeLogo) Object.assign(update, { logo: '', logoKey: '' });

    const setting = await SettingGeneral.findOne({});
    if (setting) {
        await SettingGeneral.updateOne({ _id: setting._id }, update);
        if (logo || removeLogo) await deleteMedia({ key: setting.logoKey, url: setting.logo });
    } else {
        await new SettingGeneral(update).save();
    }
    await logAudit(res, 'update', 'settings', undefined, 'Cập nhật cài đặt chung');

    ok(res, await SettingGeneral.findOne({}), 'Cập nhật thành công');
};
