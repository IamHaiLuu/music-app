import crypto from 'crypto';
import type { Request } from 'express';
import UserSession from '../models/user-session.model';
import User from '../models/user.model';
import { generateRandomString } from '../helpers/generate';

export const hashSessionToken = (token: string): string =>
    crypto.createHash('sha256').update(token).digest('hex');

export const parseUserAgent = (ua = ''): { device: string; browser: string; os: string } => {
    const s = String(ua || '');
    const os = /Windows NT/i.test(s)
        ? 'Windows'
        : /Mac OS X|Macintosh/i.test(s)
          ? 'macOS'
          : /Android/i.test(s)
            ? 'Android'
            : /iPhone|iPad|iOS/i.test(s)
              ? 'iOS'
              : /Linux/i.test(s)
                ? 'Linux'
                : 'Không rõ';

    const browser = /Edg\//i.test(s)
        ? 'Microsoft Edge'
        : /OPR\//i.test(s)
          ? 'Opera'
          : /Chrome\//i.test(s)
            ? 'Chrome'
            : /Firefox\//i.test(s)
              ? 'Firefox'
              : /Safari\//i.test(s)
                ? 'Safari'
                : 'Trình duyệt web';

    const device = /iPhone|Android.*Mobile/i.test(s)
        ? 'Điện thoại'
        : /iPad|Tablet/i.test(s)
          ? 'Máy tính bảng'
          : 'Máy tính';

    return { device, browser, os };
};

export const createUserSession = async (
    userId: string,
    token: string,
    req: Pick<Request, 'headers' | 'ip' | 'socket'>
): Promise<void> => {
    try {
        const info = parseUserAgent(String(req.headers['user-agent'] || ''));
        const ip = String(req.ip || req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
        await new UserSession({
            userId,
            tokenHash: hashSessionToken(token),
            ...info,
            ip,
            lastActiveAt: new Date(),
            revoked: false,
        }).save();
    } catch {
        // không chặn đăng nhập nếu ghi session lỗi
    }
};

export const revokeSessionByToken = async (token: string): Promise<void> => {
    if (!token) return;
    await UserSession.updateMany({ tokenHash: hashSessionToken(token) }, { revoked: true });
};

/**
 * Thu hồi TẤT CẢ phiên của user (đổi/reset mật khẩu, admin khóa/xóa/đổi mật khẩu).
 * Đồng thời xoay tokenUser để cơ chế fallback phiên cũ (không có bản ghi UserSession) cũng mất hiệu lực.
 */
export const revokeAllUserSessions = async (userId: string, options: { rotateLegacy?: boolean } = {}): Promise<void> => {
    if (!userId) return;
    await UserSession.updateMany({ userId: String(userId), revoked: false }, { revoked: true });
    if (options.rotateLegacy !== false) {
        await User.updateOne({ _id: userId }, { tokenUser: generateRandomString(32) }, { timestamps: false });
    }
};

/** Tìm userId từ session token đang hoạt động; trả về 'revoked' nếu phiên đã bị thu hồi từ xa. */
export const resolveSession = async (token: string): Promise<{ status: 'active'; userId: string } | { status: 'revoked' } | { status: 'none' }> => {
    const session = await UserSession.findOne({ tokenHash: hashSessionToken(token) }).select('userId revoked lastActiveAt');
    if (!session) return { status: 'none' };
    if (session.revoked) return { status: 'revoked' };
    // Cập nhật lastActiveAt tối đa mỗi 5 phút để giảm ghi DB
    if (!session.lastActiveAt || Date.now() - session.lastActiveAt.getTime() > 5 * 60_000) {
        void UserSession.updateOne({ _id: session._id }, { lastActiveAt: new Date() }).catch(() => undefined);
    }
    return { status: 'active', userId: session.userId };
};
