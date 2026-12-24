import { Request, Response } from 'express';
import Account from '../../../../models/account.model';
import User from '../../../../models/user.model';
import Role from '../../../../models/role.model';
import Song from '../../../../models/song.model';
import Topic from '../../../../models/topic.model';
import Singer from '../../../../models/singer.model';
import Album from '../../../../models/album.model';
import Comment from '../../../../models/comment.model';
import ListenLog from '../../../../models/listen-log.model';
import * as generate from '../../../../helpers/generate';
import * as sendMailHelper from '../../../../helpers/sendMail';
import { ok, created, ApiError, requireFields, str } from '../../../../helpers/response';
import { hashPassword, isLegacyHash, verifyPassword, dummyVerify } from '../../../../helpers/password';
import { assertValidEmail, assertPasswordPolicy, normalizeEmail } from '../../../../helpers/validation';
import { buildDateRange, parseAdminLimit, pushAndCondition, validObjectIds } from '../../../../helpers/adminList';
import { attachSingerAndTopic } from '../../../../helpers/songRelations';
import { escapeRegex } from '../../../../helpers/escapeRegex';
import { logAudit } from '../../../../helpers/audit';
import { deleteMedia } from '../../../../services/minio.service';
import { getUploads } from '../../../../middlewares/upload/uploadMedia.middleware';
import {
    ADMIN_COOKIE,
    ADMIN_RESET_COOKIE,
    actorPermissions,
    authCookieOptions,
    isSuperAdmin,
    readCookieToken,
    resetCookieOptions,
} from '../../../../middlewares/api/auth.middleware';
import { revokeAllUserSessions } from '../../../../services/session.service';
import { consumeResetToken, issueOtp, verifyOtpAndIssueResetToken } from '../../../../services/securityOtp.service';
import { scalarStr } from '../../../../helpers/security';
import { assertStatus } from './catalog.factory';
import paginationHelper from '../../../../helpers/pagination';
import type { ChangePasswordBody, ForgotPasswordBody, LoginBody, OtpPasswordBody, ResetPasswordBody } from '../../../../types/api';

const avatarRefs = (doc: { avatar?: string | null; avatarKey?: string | null }) => [
    { key: doc.avatarKey, url: doc.avatar },
];

const ADMIN_RESET_COOKIE_PATH = '/api/v1/admin/auth/password';
const INVALID_LOGIN = 'Email hoặc mật khẩu không đúng';

// ===================== Auth =====================

// [POST] /api/v1/admin/auth/login
export const login = async (req: Request<unknown, unknown, LoginBody>, res: Response) => {
    requireFields(req.body, [
        ['email', 'Vui lòng nhập Email!'],
        ['password', 'Vui lòng nhập mật khẩu!'],
    ]);
    const email = normalizeEmail(req.body.email);

    const account = await Account.findOne({ email, deleted: false });
    if (!account) {
        await dummyVerify(req.body.password);
        throw new ApiError(401, INVALID_LOGIN, { password: INVALID_LOGIN });
    }
    if (!(await verifyPassword(req.body.password, account.password))) {
        throw new ApiError(401, INVALID_LOGIN, { password: INVALID_LOGIN });
    }
    if (account.status === 'inactive') throw new ApiError(403, 'Tài khoản bị khóa');

    if (isLegacyHash(account.password)) {
        await Account.updateOne({ _id: account._id }, { password: await hashPassword(req.body.password) }, { timestamps: false });
    }

    res.cookie(ADMIN_COOKIE, account.token, authCookieOptions());

    // fix: chỉ load role chưa bị xóa mềm
    const role =
        account.role_id && validObjectIds([account.role_id]).length
            ? await Role.findOne({ _id: account.role_id, deleted: false }).select('title permissions')
            : null;
    const safe = await Account.findById(account._id).select('-password -token');

    ok(res, { account: safe, role, isSuperAdmin: isSuperAdmin(account.email) }, 'Đăng nhập thành công');
};

// [POST] /api/v1/admin/auth/logout
export const logout = async (req: Request, res: Response) => {
    const token = readCookieToken(req, ADMIN_COOKIE);
    if (token) {
        await Account.updateOne(
            { token, deleted: false },
            { token: generate.generateRandomString(32) },
            { timestamps: false }
        );
    }
    res.clearCookie(ADMIN_COOKIE, authCookieOptions());
    ok(res, null, 'Đăng xuất thành công');
};

// [GET] /api/v1/admin/auth/me
export const me = async (req: Request, res: Response) => {
    const account = res.locals.account;
    if (!account) {
        ok(res, null, 'Chưa đăng nhập');
        return;
    }
    ok(res, { account, role: res.locals.role || null, isSuperAdmin: isSuperAdmin(account.email) });
};

// [PATCH] /api/v1/admin/auth/me (admin tự sửa hồ sơ cá nhân)
export const updateMe = async (req: Request, res: Response) => {
    const account = await Account.findOne({ _id: res.locals.account._id, deleted: false });
    if (!account) throw new ApiError(404, 'Không tìm thấy tài khoản');

    const fullName = String(req.body?.fullName ?? account.fullName ?? '').trim();
    if (!fullName) throw new ApiError(400, 'Vui lòng nhập họ tên!');

    const avatar = getUploads(res).avatar;
    const removeAvatar = req.body?.removeAvatar === 'true' || req.body?.removeAvatar === true;

    const update: Record<string, unknown> = {
        fullName,
        phone: req.body?.phone !== undefined ? String(req.body.phone).trim() : account.phone,
    };
    if (avatar) Object.assign(update, { avatar: avatar.url, avatarKey: avatar.key });
    else if (removeAvatar) Object.assign(update, { avatar: '', avatarKey: '' });

    await Account.updateOne({ _id: account._id }, update);
    if (avatar || removeAvatar) await deleteMedia(...avatarRefs(account));

    const safe = await Account.findById(account._id).select('-password -token');
    ok(res, { account: safe, role: res.locals.role || null, isSuperAdmin: isSuperAdmin(account.email) }, 'Cập nhật hồ sơ thành công');
};

// [PATCH] /api/v1/admin/auth/password/change (admin tự đổi mật khẩu, xoay token)
export const changePassword = async (req: Request<unknown, unknown, ChangePasswordBody>, res: Response) => {
    requireFields(req.body, [
        ['currentPassword', 'Vui lòng nhập mật khẩu hiện tại!'],
        ['confirmPassword', 'Vui lòng xác nhận mật khẩu mới!'],
    ]);
    const newPassword = assertPasswordPolicy(req.body.newPassword, 'newPassword');
    if (newPassword !== req.body.confirmPassword) {
        throw new ApiError(400, 'Mật khẩu xác nhận không khớp!', { confirmPassword: 'Mật khẩu xác nhận không khớp!' });
    }

    const account = await Account.findOne({ _id: res.locals.account._id, deleted: false });
    if (!account) throw new ApiError(404, 'Không tìm thấy tài khoản');
    if (!(await verifyPassword(req.body.currentPassword, account.password))) {
        throw new ApiError(400, 'Mật khẩu hiện tại không đúng!', { currentPassword: 'Mật khẩu hiện tại không đúng!' });
    }

    const nextToken = generate.generateRandomString(32);
    await Account.updateOne({ _id: account._id }, { password: await hashPassword(newPassword), token: nextToken });
    res.cookie(ADMIN_COOKIE, nextToken, authCookieOptions());
    ok(res, null, 'Đổi mật khẩu thành công');
};

// [POST] /api/v1/admin/auth/password/forgot
export const forgotPassword = async (req: Request<unknown, unknown, ForgotPasswordBody>, res: Response) => {
    const email = assertValidEmail(req.body?.email);
    // Phản hồi giống nhau dù email có tồn tại hay không (chống dò tài khoản quản trị)
    const account = await Account.findOne({ email, deleted: false });
    if (account) {
        const otp = await issueOtp(email, 'admin');
        void sendMailHelper.sendMail(
            email,
            'OTP đặt lại mật khẩu Admin - Music App',
            `<h1>Xác thực OTP Quản trị</h1><p>Mã OTP của bạn là: <strong>${otp}</strong> (hiệu lực 3 phút).</p>`
        );
    }
    ok(res, { email }, 'Nếu email tồn tại trong hệ thống, mã OTP đã được gửi đến email quản trị');
};

// [POST] /api/v1/admin/auth/password/otp
export const otpPassword = async (req: Request<unknown, unknown, OtpPasswordBody>, res: Response) => {
    requireFields(req.body, [
        ['email', 'Vui lòng nhập email!'],
        ['otp', 'Vui lòng nhập mã OTP!'],
    ]);
    const email = normalizeEmail(req.body.email);
    const otp = scalarStr(req.body.otp).trim();

    // Không cấp cookie phiên admin ở bước này – chỉ cấp reset-token dùng 1 lần (10 phút)
    const resetToken = await verifyOtpAndIssueResetToken(email, otp, 'admin');
    res.cookie(ADMIN_RESET_COOKIE, resetToken, resetCookieOptions(ADMIN_RESET_COOKIE_PATH));
    ok(res, { email }, 'Xác thực OTP thành công');
};

// [POST] /api/v1/admin/auth/password/reset
export const resetPassword = async (req: Request<unknown, unknown, ResetPasswordBody>, res: Response) => {
    const password = assertPasswordPolicy(req.body?.password, 'password');
    requireFields(req.body, [['confirmPassword', 'Vui lòng xác nhận mật khẩu!']]);
    if (password !== req.body.confirmPassword) {
        throw new ApiError(400, 'Mật khẩu không khớp!', { confirmPassword: 'Mật khẩu không khớp!' });
    }

    const resetToken = readCookieToken(req, ADMIN_RESET_COOKIE);
    const email = resetToken ? await consumeResetToken(resetToken, 'admin') : null;
    res.clearCookie(ADMIN_RESET_COOKIE, resetCookieOptions(ADMIN_RESET_COOKIE_PATH));
    if (!email) throw new ApiError(401, 'Phiên đặt lại mật khẩu đã hết hạn, vui lòng xác thực OTP lại');

    const account = await Account.findOne({ email, deleted: false });
    if (!account) throw new ApiError(404, 'Không tìm thấy tài khoản');
    if (account.status === 'inactive') throw new ApiError(403, 'Tài khoản bị khóa');

    // Xoay token → mọi phiên cũ mất hiệu lực; đăng nhập bằng token mới
    const nextToken = generate.generateRandomString(32);
    await Account.updateOne({ _id: account._id }, { password: await hashPassword(password), token: nextToken });

    res.cookie(ADMIN_COOKIE, nextToken, authCookieOptions());
    ok(res, null, 'Đặt lại mật khẩu thành công');
};

// ===================== Dashboard (thống kê thực tế) =====================

// [GET] /api/v1/admin/dashboard
export const dashboard = async (req: Request, res: Response) => {
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setHours(0, 0, 0, 0);
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);

    const [
        totalSongs,
        totalTopics,
        totalSingers,
        totalAlbums,
        totalUsers,
        totalAccounts,
        totalComments,
        songSums,
        dailyAgg,
        topSongDocs,
        topSingerAgg,
        recentUsers,
    ] = await Promise.all([
        Song.countDocuments({ deleted: false }),
        Topic.countDocuments({ deleted: false }),
        Singer.countDocuments({ deleted: false }),
        Album.countDocuments({ deleted: false }),
        User.countDocuments({ deleted: false }),
        Account.countDocuments({ deleted: false }),
        Comment.countDocuments({ deleted: false }),
        Song.aggregate<{ totalListens: number; totalLikes: number }>([
            { $match: { deleted: false } },
            { $group: { _id: null, totalListens: { $sum: '$listen' }, totalLikes: { $sum: '$like' } } },
        ]),
        ListenLog.aggregate<{ _id: string; count: number }>([
            { $match: { playedAt: { $gte: sevenDaysAgo } } },
            { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$playedAt' } }, count: { $sum: 1 } } },
            { $sort: { _id: 1 } },
        ]),
        Song.find({ deleted: false }).sort({ listen: -1, like: -1 }).limit(5),
        Song.aggregate<{ _id: string; totalListens: number; songCount: number }>([
            { $match: { deleted: false, singerId: { $exists: true, $nin: [null, ''] } } },
            { $group: { _id: '$singerId', totalListens: { $sum: '$listen' }, songCount: { $sum: 1 } } },
            { $sort: { totalListens: -1 } },
            { $limit: 5 },
        ]),
        User.find({ deleted: false }).select('-password -tokenUser -verifyToken').sort({ createdAt: -1 }).limit(5),
    ]);

    // Điền đủ 7 ngày liên tiếp kể cả ngày 0 lượt nghe
    const dailyMap = new Map(dailyAgg.map((d) => [d._id, d.count]));
    const dailyListens: Array<{ date: string; count: number }> = [];
    for (let i = 0; i < 7; i++) {
        const d = new Date(sevenDaysAgo);
        d.setDate(sevenDaysAgo.getDate() + i);
        const key = d.toISOString().slice(0, 10);
        dailyListens.push({ date: key, count: dailyMap.get(key) ?? 0 });
    }

    const singerIds = validObjectIds(topSingerAgg.map((s) => s._id));
    const singerDocs = singerIds.length ? await Singer.find({ _id: { $in: singerIds }, deleted: false }).select('fullName avatar') : [];
    const singerMap = new Map(singerDocs.map((s) => [String(s._id), s]));

    const topSingers = topSingerAgg
        .map((s) => {
            const doc = singerMap.get(s._id);
            if (!doc) return null;
            return {
                _id: s._id,
                fullName: doc.fullName || '',
                avatar: doc.avatar || undefined,
                totalListens: s.totalListens,
                songCount: s.songCount,
            };
        })
        .filter(Boolean);

    ok(
        res,
        {
            totalSongs,
            totalTopics,
            totalSingers,
            totalAlbums,
            totalUsers,
            totalAccounts,
            totalComments,
            totalListens: songSums[0]?.totalListens ?? 0,
            totalLikes: songSums[0]?.totalLikes ?? 0,
            dailyListens,
            topSongs: await attachSingerAndTopic(topSongDocs),
            topSingers,
            recentUsers,
        },
        'Tổng quan'
    );
};

// ===================== Accounts (admin) =====================

const forbidden = (message = 'Bạn không có quyền thực hiện thao tác này') => new ApiError(403, message);

const rolePermissionsOf = async (roleId?: string | null): Promise<string[]> => {
    if (!roleId || !validObjectIds([roleId]).length) return [];
    const role = await Role.findOne({ _id: roleId, deleted: false }).select('permissions');
    return ((role?.permissions || []) as unknown[]).map(String);
};

/**
 * Admin thường (không phải SUPER_ADMIN_EMAILS) không được sửa/khóa/xóa tài khoản Super Admin
 * hoặc tài khoản có nhóm quyền nhiều quyền hơn mình.
 */
const assertCanManageAccount = async (res: Response, target: { email?: string | null; role_id?: string | null }) => {
    const perms = actorPermissions(res);
    if (!perms) return; // super admin
    if (isSuperAdmin(target.email)) throw forbidden('Không thể thao tác trên tài khoản Super Admin');
    const targetPerms = await rolePermissionsOf(target.role_id);
    if (targetPerms.some((p) => !perms.has(p))) {
        throw forbidden('Không thể thao tác trên tài khoản có nhiều quyền hơn bạn');
    }
};

/**
 * Kiểm tra role_id được gán: undefined = không đổi; '' = bỏ nhóm quyền;
 * ngược lại phải là Role tồn tại (chưa xóa) và (nếu không phải super admin) có quyền ⊆ quyền của người thao tác.
 */
const resolveAssignableRole = async (res: Response, raw: unknown): Promise<string | undefined> => {
    if (raw === undefined || raw === null) return undefined;
    if (typeof raw !== 'string') throw new ApiError(400, 'Nhóm quyền không hợp lệ', { role_id: 'Nhóm quyền không hợp lệ' });
    const roleId = raw.trim();
    if (!roleId) return '';
    if (!validObjectIds([roleId]).length) {
        throw new ApiError(400, 'Nhóm quyền không hợp lệ', { role_id: 'Nhóm quyền không hợp lệ' });
    }
    const role = await Role.findOne({ _id: roleId, deleted: false }).select('permissions');
    if (!role) throw new ApiError(400, 'Nhóm quyền không tồn tại', { role_id: 'Nhóm quyền không tồn tại' });
    const perms = actorPermissions(res);
    if (perms && ((role.permissions || []) as unknown[]).map(String).some((p) => !perms.has(p))) {
        throw forbidden('Không thể gán nhóm quyền có nhiều quyền hơn quyền của bạn');
    }
    return roleId;
};

const attachRole = async <T extends { role_id?: string | null; toObject: () => Record<string, unknown> }>(records: T[]) => {
    const ids = validObjectIds(records.map((r) => r.role_id));
    const roles = ids.length ? await Role.find({ _id: { $in: ids }, deleted: false }) : [];
    const map = new Map(roles.map((r) => [String(r._id), r]));
    return records.map((r) => ({ ...r.toObject(), role: (r.role_id && map.get(r.role_id)) || null }));
};

const buildPersonFilter = (req: Request): Record<string, unknown> => {
    const find: Record<string, unknown> = { deleted: false };
    const status = str(req.query.status);
    if (status === 'active' || status === 'inactive') find.status = status;

    const dateRange = buildDateRange(req);
    if (dateRange) pushAndCondition(find, { createdAt: dateRange });

    const keyword = str(req.query.keyword).trim();
    if (keyword) {
        const regex = new RegExp(escapeRegex(keyword), 'i');
        pushAndCondition(find, { $or: [{ fullName: regex }, { email: regex }, { phone: regex }] });
    }
    return find;
};

const buildPersonSort = (req: Request): Record<string, 1 | -1> => {
    const sortKey = str(req.query.sortKey);
    const sortValue = str(req.query.sortValue);
    if (['createdAt', 'fullName', 'email'].includes(sortKey) && (sortValue === 'asc' || sortValue === 'desc')) {
        return { [sortKey]: sortValue === 'asc' ? 1 : -1 };
    }
    return { createdAt: -1 };
};

// [GET] /api/v1/admin/accounts?keyword=&status=&role_id=&dateFrom=&dateTo=&sortKey=&sortValue=&limit=&page=
export const accountIndex = async (req: Request, res: Response) => {
    const find = buildPersonFilter(req);
    const roleId = str(req.query.role_id).trim();
    if (roleId === 'none') {
        pushAndCondition(find, { $or: [{ role_id: { $exists: false } }, { role_id: null }, { role_id: '' }] });
    } else if (roleId) {
        if (!validObjectIds([roleId]).length) {
            ok(res, [], 'Tài khoản', 200, { currentPage: 1, limitItems: 20, totalPage: 0, totalItems: 0 });
            return;
        }
        pushAndCondition(find, { role_id: roleId });
    }

    const totalItems = await Account.countDocuments(find);
    const rawPage = parseInt(str(req.query.page), 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? String(rawPage) : undefined;
    const limitItems = parseAdminLimit(req, 20, 100);
    const p = paginationHelper({ currentPage: 1, limitItems }, { page }, totalItems);

    const records = await Account.find(find)
        .select('-password -token')
        .sort(buildPersonSort(req))
        .skip(p.skip)
        .limit(p.limitItems);
    ok(res, await attachRole(records), 'Tài khoản', 200, {
        currentPage: p.currentPage,
        limitItems: p.limitItems,
        totalPage: p.totalPage ?? 0,
        totalItems,
    });
};

// [GET] /api/v1/admin/accounts/:id
export const accountDetail = async (req: Request, res: Response) => {
    const record = await Account.findOne({ _id: req.params.id, deleted: false }).select('-password -token');
    if (!record) throw new ApiError(404, 'Không tìm thấy tài khoản!');
    const [withRole] = await attachRole([record]);
    ok(res, withRole);
};

// [POST] /api/v1/admin/accounts
export const accountCreate = async (req: Request, res: Response) => {
    requireFields(req.body, [['fullName', 'Vui lòng nhập họ tên!']]);
    const email = assertValidEmail(req.body.email);
    const password = assertPasswordPolicy(req.body.password);
    if (req.body.status) assertStatus(req.body.status);

    const emailExist = await Account.findOne({ email, deleted: false });
    if (emailExist) throw new ApiError(409, 'Email đã tồn tại!', { email: 'Email đã tồn tại!' });
    if (actorPermissions(res) && isSuperAdmin(email)) throw forbidden('Không thể tạo tài khoản với email Super Admin');
    const roleId = await resolveAssignableRole(res, req.body.role_id);

    const avatar = getUploads(res).avatar;
    const record = new Account({
        fullName: String(req.body.fullName).trim(),
        email,
        password: await hashPassword(password),
        phone: req.body.phone,
        role_id: roleId || undefined,
        status: req.body.status || 'active',
        avatar: avatar?.url,
        avatarKey: avatar?.key,
    });
    await record.save();
    await logAudit(res, 'create', 'accounts', String(record._id), `Tạo tài khoản admin ${email}`);

    const safe = await Account.findById(record._id).select('-password -token');
    created(res, safe, 'Thêm mới thành công!');
};

// [PATCH] /api/v1/admin/accounts/:id
export const accountEdit = async (req: Request, res: Response) => {
    const record = await Account.findOne({ _id: req.params.id, deleted: false });
    if (!record) throw new ApiError(404, 'Không tìm thấy tài khoản!');
    requireFields(req.body, [['fullName', 'Vui lòng nhập họ tên!']]);
    const email = assertValidEmail(req.body.email);
    if (req.body.status) assertStatus(req.body.status);

    const selfId = String(res.locals.account?._id || '');
    if (String(record._id) === selfId && req.body.status === 'inactive') {
        throw new ApiError(400, 'Không thể tự khóa tài khoản của chính mình!');
    }

    // [Security] chống leo thang đặc quyền
    await assertCanManageAccount(res, record);
    if (actorPermissions(res) && isSuperAdmin(email)) throw forbidden('Không thể đặt email Super Admin cho tài khoản');
    const roleId = await resolveAssignableRole(res, req.body.role_id);
    if (String(record._id) === selfId && roleId !== undefined && roleId !== (record.role_id || '')) {
        throw forbidden('Không thể tự thay đổi nhóm quyền của chính mình');
    }

    const emailExist = await Account.findOne({ _id: { $ne: record._id }, email, deleted: false });
    if (emailExist) throw new ApiError(409, 'Email đã tồn tại!', { email: 'Email đã tồn tại!' });

    const avatar = getUploads(res).avatar;
    const removeAvatar = req.body.removeAvatar === 'true' || req.body.removeAvatar === true;
    const update: Record<string, unknown> = {
        fullName: String(req.body.fullName).trim(),
        email,
        phone: req.body.phone ?? record.phone,
        role_id: roleId === undefined ? record.role_id : roleId,
        status: req.body.status || record.status,
        updatedBy: selfId || undefined,
    };
    if (req.body.password) {
        update.password = await hashPassword(assertPasswordPolicy(req.body.password));
        update.token = generate.generateRandomString(32);
    }
    if (req.body.status === 'inactive') update.token = generate.generateRandomString(32);
    if (avatar) Object.assign(update, { avatar: avatar.url, avatarKey: avatar.key });
    else if (removeAvatar) Object.assign(update, { avatar: '', avatarKey: '' });

    await Account.updateOne({ _id: record._id }, update);
    if (avatar || removeAvatar) await deleteMedia(...avatarRefs(record));
    await logAudit(res, 'update', 'accounts', String(record._id), `Sửa tài khoản admin ${email}`);

    ok(res, await Account.findById(record._id).select('-password -token'), 'Cập nhật thành công!');
};

// [PATCH] /api/v1/admin/accounts/:id/status/:status
export const accountChangeStatus = async (req: Request, res: Response) => {
    assertStatus(req.params.status);
    const selfId = String(res.locals.account?._id || '');
    if (req.params.id === selfId && req.params.status === 'inactive') {
        throw new ApiError(400, 'Không thể tự khóa tài khoản đang đăng nhập!');
    }
    if (req.params.status === 'inactive') {
        const otherActive = await Account.countDocuments({
            _id: { $ne: req.params.id },
            status: 'active',
            deleted: false,
        });
        if (otherActive === 0) throw new ApiError(400, 'Không thể khóa tài khoản quản trị hoạt động cuối cùng!');
    }

    const target = await Account.findOne({ _id: req.params.id, deleted: false }).select('email role_id');
    if (!target) throw new ApiError(404, 'Không tìm thấy tài khoản!');
    await assertCanManageAccount(res, target);

    const update: Record<string, unknown> = { status: req.params.status, updatedBy: selfId || undefined };
    // Khóa tài khoản → hủy phiên ngay lập tức
    if (req.params.status === 'inactive') update.token = generate.generateRandomString(32);

    const result = await Account.updateOne({ _id: req.params.id, deleted: false }, update);
    if (result.matchedCount === 0) throw new ApiError(404, 'Không tìm thấy tài khoản!');
    await logAudit(res, 'status', 'accounts', req.params.id, `Đổi trạng thái admin → ${req.params.status}`);
    ok(res, { status: req.params.status }, 'Cập nhật trạng thái thành công!');
};

// [DELETE] /api/v1/admin/accounts/:id
export const accountDelete = async (req: Request, res: Response) => {
    const selfId = String(res.locals.account?._id || '');
    if (req.params.id === selfId) {
        throw new ApiError(400, 'Không thể tự xóa tài khoản đang đăng nhập!');
    }
    const record = await Account.findOne({ _id: req.params.id, deleted: false });
    if (!record) throw new ApiError(404, 'Không tìm thấy tài khoản!');
    await assertCanManageAccount(res, record);

    const otherActive = await Account.countDocuments({
        _id: { $ne: record._id },
        status: 'active',
        deleted: false,
    });
    if (otherActive === 0) throw new ApiError(400, 'Không thể xóa tài khoản quản trị cuối cùng!');

    if (req.query.permanent === 'true') {
        await Account.deleteOne({ _id: record._id });
        await deleteMedia(...avatarRefs(record));
        await logAudit(res, 'permanent_delete', 'accounts', String(record._id), `Xóa vĩnh viễn admin ${record.email}`);
        ok(res, null, 'Đã xóa vĩnh viễn!');
        return;
    }

    await Account.updateOne(
        { _id: record._id },
        { deleted: true, deleteAt: new Date(), deletedBy: selfId || undefined, token: generate.generateRandomString(32) }
    );
    await logAudit(res, 'delete', 'accounts', String(record._id), `Chuyển admin ${record.email} vào thùng rác`);
    ok(res, null, 'Đã chuyển vào thùng rác!');
};

// ===================== Users (khách hàng) =====================
const USER_SAFE = '-password -tokenUser -verifyToken -verifyTokenExpiresAt';

// [GET] /api/v1/admin/users?keyword=&status=&emailVerified=yes|no&authProvider=google|local&dateFrom=&dateTo=&sortKey=&sortValue=&limit=&page=
export const userIndex = async (req: Request, res: Response) => {
    const find = buildPersonFilter(req);
    const emailVerified = str(req.query.emailVerified);
    if (emailVerified === 'yes') pushAndCondition(find, { emailVerified: true });
    else if (emailVerified === 'no') pushAndCondition(find, { emailVerified: { $ne: true } });

    const authProvider = str(req.query.authProvider);
    if (authProvider === 'google') pushAndCondition(find, { googleId: { $exists: true, $nin: ['', null] } });
    else if (authProvider === 'local') {
        pushAndCondition(find, { $or: [{ googleId: { $exists: false } }, { googleId: null }, { googleId: '' }] });
    }

    const totalItems = await User.countDocuments(find);
    const rawPage = parseInt(str(req.query.page), 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? String(rawPage) : undefined;
    const limitItems = parseAdminLimit(req, 20, 100);
    const p = paginationHelper({ currentPage: 1, limitItems }, { page }, totalItems);

    const records = await User.find(find)
        .select(USER_SAFE)
        .sort(buildPersonSort(req))
        .skip(p.skip)
        .limit(p.limitItems);

    ok(res, records, 'Tài khoản client', 200, {
        currentPage: p.currentPage,
        limitItems: p.limitItems,
        totalPage: p.totalPage ?? 0,
        totalItems,
    });
};

// [GET] /api/v1/admin/users/:id
export const userDetail = async (req: Request, res: Response) => {
    const record = await User.findOne({ _id: req.params.id, deleted: false }).select(USER_SAFE);
    if (!record) throw new ApiError(404, 'Không tìm thấy tài khoản!');
    ok(res, record);
};

// [POST] /api/v1/admin/users
export const userCreate = async (req: Request, res: Response) => {
    requireFields(req.body, [['fullName', 'Vui lòng nhập họ tên!']]);
    const email = assertValidEmail(req.body.email);
    const password = assertPasswordPolicy(req.body.password);
    if (req.body.status) assertStatus(req.body.status);

    const emailExist = await User.findOne({ email, deleted: false });
    if (emailExist) throw new ApiError(409, 'Email đã tồn tại!', { email: 'Email đã tồn tại!' });

    const avatar = getUploads(res).avatar;
    const record = new User({
        fullName: String(req.body.fullName).trim(),
        email,
        password: await hashPassword(password),
        phone: req.body.phone,
        status: req.body.status || 'active',
        emailVerified: true,
        avatar: avatar?.url,
        avatarKey: avatar?.key,
    });
    await record.save();
    await logAudit(res, 'create', 'users', String(record._id), `Tạo khách hàng ${email}`);

    created(res, await User.findById(record._id).select(USER_SAFE), 'Thêm mới thành công!');
};

// [PATCH] /api/v1/admin/users/:id
export const userEdit = async (req: Request, res: Response) => {
    const record = await User.findOne({ _id: req.params.id, deleted: false });
    if (!record) throw new ApiError(404, 'Không tìm thấy tài khoản!');
    requireFields(req.body, [['fullName', 'Vui lòng nhập họ tên!']]);
    const email = assertValidEmail(req.body.email);
    if (req.body.status) assertStatus(req.body.status);

    const emailExist = await User.findOne({ _id: { $ne: record._id }, email, deleted: false });
    if (emailExist) throw new ApiError(409, 'Email đã tồn tại!', { email: 'Email đã tồn tại!' });

    const avatar = getUploads(res).avatar;
    const removeAvatar = req.body.removeAvatar === 'true' || req.body.removeAvatar === true;
    const update: Record<string, unknown> = {
        fullName: String(req.body.fullName).trim(),
        email,
        phone: req.body.phone ?? record.phone,
        status: req.body.status || record.status,
        updatedBy: res.locals.account?._id ? String(res.locals.account._id) : undefined,
    };
    if (req.body.password) {
        update.password = await hashPassword(assertPasswordPolicy(req.body.password));
        update.tokenUser = generate.generateRandomString(32);
    }
    if (req.body.status === 'inactive') update.tokenUser = generate.generateRandomString(32);
    if (avatar) Object.assign(update, { avatar: avatar.url, avatarKey: avatar.key });
    else if (removeAvatar) Object.assign(update, { avatar: '', avatarKey: '' });

    await User.updateOne({ _id: record._id }, update);
    // [Security] admin đổi mật khẩu / khóa user → thu hồi toàn bộ phiên
    if (req.body.password || req.body.status === 'inactive') await revokeAllUserSessions(String(record._id));
    if (avatar || removeAvatar) await deleteMedia(...avatarRefs(record));
    await logAudit(res, 'update', 'users', String(record._id), `Sửa khách hàng ${email}`);

    ok(res, await User.findById(record._id).select(USER_SAFE), 'Cập nhật thành công!');
};

// [PATCH] /api/v1/admin/users/:id/status/:status
export const userChangeStatus = async (req: Request, res: Response) => {
    assertStatus(req.params.status);
    const update: Record<string, unknown> = {
        status: req.params.status,
        updatedBy: res.locals.account?._id ? String(res.locals.account._id) : undefined,
    };
    if (req.params.status === 'inactive') update.tokenUser = generate.generateRandomString(32);

    const result = await User.updateOne({ _id: req.params.id, deleted: false }, update);
    if (result.matchedCount === 0) throw new ApiError(404, 'Không tìm thấy tài khoản!');
    if (req.params.status === 'inactive') await revokeAllUserSessions(String(req.params.id));
    await logAudit(res, 'status', 'users', req.params.id, `Đổi trạng thái khách hàng → ${req.params.status}`);
    ok(res, { status: req.params.status }, 'Cập nhật trạng thái thành công!');
};

// [DELETE] /api/v1/admin/users/:id
export const userDelete = async (req: Request, res: Response) => {
    const record = await User.findOne({ _id: req.params.id, deleted: false });
    if (!record) throw new ApiError(404, 'Không tìm thấy tài khoản!');
    await revokeAllUserSessions(String(record._id));

    if (req.query.permanent === 'true') {
        await User.deleteOne({ _id: record._id });
        await deleteMedia(...avatarRefs(record));
        await logAudit(res, 'permanent_delete', 'users', String(record._id), `Xóa vĩnh viễn khách hàng ${record.email}`);
        ok(res, null, 'Đã xóa vĩnh viễn!');
        return;
    }

    await User.updateOne(
        { _id: record._id },
        {
            deleted: true,
            deleteAt: new Date(),
            deletedBy: res.locals.account?._id ? String(res.locals.account._id) : undefined,
            tokenUser: generate.generateRandomString(32),
        }
    );
    await logAudit(res, 'delete', 'users', String(record._id), `Chuyển khách hàng ${record.email} vào thùng rác`);
    ok(res, null, 'Đã chuyển vào thùng rác!');
};
