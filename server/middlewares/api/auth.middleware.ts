import { Request, Response, NextFunction, CookieOptions } from 'express';
import User from '../../models/user.model';
import Account from '../../models/account.model';
import Role from '../../models/role.model';
import { env } from '../../config/env';
import { fail } from '../../helpers/response';
import { cookieStr } from '../../helpers/security';
import { resolveSession } from '../../services/session.service';
import type { Permission } from '../../types/api';

// ---------- Cookie (giữ đúng tên cũ để tương thích phiên & dữ liệu) ----------
export const USER_COOKIE = 'tokenUser';
export const ADMIN_COOKIE = 'token';
/** Cookie reset-token (cấp sau khi xác thực OTP, dùng 1 lần, 10 phút) – tách biệt với cookie phiên. */
export const USER_RESET_COOKIE = 'resetToken';
export const ADMIN_RESET_COOKIE = 'adminResetToken';
export const RESET_TOKEN_TTL_MS = 10 * 60 * 1000;

export const resetCookieOptions = (path: string): CookieOptions => ({
    httpOnly: true,
    sameSite: 'strict',
    secure: env.cookieSecure,
    path,
    maxAge: RESET_TOKEN_TTL_MS,
});

/** Đọc token từ cookie, chỉ chấp nhận chuỗi chữ-số (chặn NoSQL injection qua cookie `j:{...}`). */
export const readCookieToken = (req: { cookies?: Record<string, unknown> }, name: string): string =>
    cookieStr(req.cookies?.[name]);

const USER_SAFE_FIELDS = '-password -tokenUser -verifyToken -verifyTokenExpiresAt';

export const authCookieOptions = (): CookieOptions => ({
    httpOnly: true,
    sameSite: 'lax',
    secure: env.cookieSecure,
    path: '/',
});

const findUserByToken = async (token: string) => {
    const session = await resolveSession(token);
    if (session.status === 'revoked') return null;
    if (session.status === 'active') {
        return User.findOne({ _id: session.userId, deleted: false }).select(USER_SAFE_FIELDS);
    }
    // Fallback cho phiên cũ chưa có bản ghi UserSession (mọi thao tác thu hồi phiên đều xoay tokenUser)
    return User.findOne({ tokenUser: token, deleted: false }).select(USER_SAFE_FIELDS);
};

// ---------- Client ----------
/** Gắn res.locals.user nếu cookie tokenUser hợp lệ & tài khoản đang hoạt động (không chặn request). */
export const attachUser = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const token = readCookieToken(req, USER_COOKIE);
    if (token) {
        const user = await findUserByToken(token);
        if (user && user.status === 'active') res.locals.user = user;
    }
    next();
};

/** Yêu cầu đăng nhập client → 401/403 JSON thay cho redirect /users/login. */
export const requireUser = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!res.locals.user) {
        const token = readCookieToken(req, USER_COOKIE);
        if (token) {
            const user = await findUserByToken(token);
            if (user) {
                if (user.status !== 'active') {
                    res.clearCookie(USER_COOKIE, authCookieOptions());
                    fail(res, 403, 'Tài khoản đã bị khóa');
                    return;
                }
                res.locals.user = user;
            }
        }
    }
    if (!res.locals.user) {
        fail(res, 401, 'Vui lòng đăng nhập');
        return;
    }
    next();
};

// ---------- Admin ----------
export const isSuperAdmin = (email?: string | null): boolean =>
    !!email && env.superAdminEmails.includes(email.toLowerCase());

/** Gắn res.locals.account/role nếu cookie token hợp lệ & tài khoản active (không chặn request). */
export const attachAdmin = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const token = readCookieToken(req, ADMIN_COOKIE);
    if (token) {
        const account = await Account.findOne({ token, deleted: false, status: 'active' }).select('-password -token');
        if (account) {
            res.locals.account = account;
            // fix: Role đã xóa mềm không còn hiệu lực
            res.locals.role = account.role_id
                ? await Role.findOne({ _id: account.role_id, deleted: false }).select('title permissions')
                : null;
        }
    }
    next();
};

/** Yêu cầu đăng nhập admin (cookie token) → res.locals.account + res.locals.role. */
export const requireAdmin = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const token = readCookieToken(req, ADMIN_COOKIE);
    if (!token) {
        fail(res, 401, 'Vui lòng đăng nhập trang quản trị');
        return;
    }

    const account = await Account.findOne({ token, deleted: false }).select('-password -token');
    if (!account) {
        fail(res, 401, 'Phiên đăng nhập không hợp lệ');
        return;
    }
    if (account.status !== 'active') {
        res.clearCookie(ADMIN_COOKIE, authCookieOptions());
        fail(res, 403, 'Tài khoản quản trị đã bị khóa');
        return;
    }

    // fix: chỉ áp dụng role chưa bị xóa
    const role = account.role_id
        ? await Role.findOne({ _id: account.role_id, deleted: false }).select('title permissions')
        : null;

    res.locals.account = account;
    res.locals.role = role;
    next();
};

/** Kiểm tra quyền theo role.permissions (403 nếu thiếu). SUPER_ADMIN_EMAILS luôn được phép. */
export const hasPermission = (res: Response, permission: string): boolean => {
    if (isSuperAdmin(res.locals.account?.email)) return true;
    const granted: string[] = res.locals.role?.permissions || [];
    return granted.includes(permission);
};

/** Quyền của admin đang đăng nhập (super admin → null = toàn quyền). */
export const actorPermissions = (res: Response): Set<string> | null =>
    isSuperAdmin(res.locals.account?.email) ? null : new Set<string>(res.locals.role?.permissions || []);

/** Kiểm tra quyền (ANY-of) theo role.permissions → 403 nếu thiếu. */
export const requirePermission = (...permissions: Permission[]) => {
    return (req: Request, res: Response, next: NextFunction): void => {
        if (isSuperAdmin(res.locals.account?.email)) {
            next();
            return;
        }
        const granted: string[] = res.locals.role?.permissions || [];
        const allowed = permissions.some((p) => granted.includes(p));
        if (!allowed) {
            fail(res, 403, 'Bạn không có quyền thực hiện thao tác này');
            return;
        }
        next();
    };
};


/**
 * change-multi: quyền theo từng `type` (thay cho ANY-of edit/delete).
 * delete-all → `${resource}_delete`; active/inactive/change-position... → `${resource}_edit`.
 */
export const requireChangeMultiPermission = (resource: string) => {
    return (req: Request, res: Response, next: NextFunction): void => {
        const type = typeof req.body?.type === 'string' ? req.body.type : '';
        const needed = type === 'delete-all' ? `${resource}_delete` : `${resource}_edit`;
        if (!hasPermission(res, needed)) {
            fail(res, 403, 'Bạn không có quyền thực hiện thao tác này');
            return;
        }
        next();
    };
};

/** Các loại dữ liệu trong Thùng rác → quyền xóa tương ứng (khớp TRASH_MODELS). */
const TRASH_DELETE_PERMISSION: Record<string, string> = {
    songs: 'songs_delete',
    topics: 'topics_delete',
    singers: 'singers_delete',
    albums: 'albums_delete',
    accounts: 'accounts_delete',
    users: 'users_delete',
    roles: 'roles_delete',
};

/**
 * Thùng rác (restore / xóa vĩnh viễn / dọn sạch): yêu cầu `trash` VÀ `${resource}_delete`.
 * Resource lấy từ :resource hoặc ?resource=; thiếu/không hợp lệ → 400 (không cho dọn sạch mọi loại cùng lúc).
 */
export const requireTrashResourcePermission = (req: Request, res: Response, next: NextFunction): void => {
    const fromParams = typeof req.params?.resource === 'string' ? req.params.resource : '';
    const fromQuery = typeof req.query?.resource === 'string' ? req.query.resource : '';
    const resource = fromParams || fromQuery;
    if (!resource) {
        fail(res, 400, 'Vui lòng chọn loại dữ liệu cần thao tác trong thùng rác');
        return;
    }
    const permission = Object.prototype.hasOwnProperty.call(TRASH_DELETE_PERMISSION, resource)
        ? TRASH_DELETE_PERMISSION[resource]
        : '';
    if (!permission) {
        fail(res, 400, 'Loại dữ liệu thùng rác không hợp lệ');
        return;
    }
    if (!hasPermission(res, 'trash') || !hasPermission(res, permission)) {
        fail(res, 403, 'Bạn không có quyền thực hiện thao tác này');
        return;
    }
    next();
};
