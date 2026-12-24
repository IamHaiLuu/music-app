import { Request, Response } from 'express';
import User from '../../../../models/user.model';
import UserSession from '../../../../models/user-session.model';
import * as generate from '../../../../helpers/generate';
import * as sendMailHelper from '../../../../helpers/sendMail';
import { hashPassword, isLegacyHash, verifyPassword, dummyVerify } from '../../../../helpers/password';
import { assertValidEmail, assertPasswordPolicy, normalizeEmail } from '../../../../helpers/validation';
import { ok, created, ApiError, requireFields } from '../../../../helpers/response';
import { validObjectIds } from '../../../../helpers/adminList';
import { scalarStr } from '../../../../helpers/security';
import {
    USER_COOKIE,
    USER_RESET_COOKIE,
    authCookieOptions,
    resetCookieOptions,
    readCookieToken,
} from '../../../../middlewares/api/auth.middleware';
import { consumeResetToken, issueOtp, verifyOtpAndIssueResetToken } from '../../../../services/securityOtp.service';
import { deleteMedia } from '../../../../services/minio.service';
import {
    createUserSession,
    hashSessionToken,
    revokeAllUserSessions,
    revokeSessionByToken,
} from '../../../../services/session.service';
import { getUploads } from '../../../../middlewares/upload/uploadMedia.middleware';
import { env } from '../../../../config/env';
import type {
    LoginBody,
    RegisterBody,
    ForgotPasswordBody,
    OtpPasswordBody,
    ResetPasswordBody,
    ChangePasswordBody,
} from '../../../../types/api';

const publicUser = (user: { toObject: () => Record<string, unknown> }) => {
    const { password, tokenUser, verifyToken, verifyTokenExpiresAt, ...rest } = user.toObject();
    void password;
    void tokenUser;
    void verifyToken;
    void verifyTokenExpiresAt;
    return rest;
};

const RESET_COOKIE_PATH = '/api/v1/auth/password';
const VERIFY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const INVALID_LOGIN = 'Email hoặc mật khẩu không đúng';
const FORGOT_SENT = 'Nếu email tồn tại trong hệ thống, mã OTP đã được gửi đến email của bạn';

const sendVerificationEmail = (email: string, fullName: string, token: string) => {
    const baseUrl = env.clientUrls[0] || 'http://localhost:5173';
    const link = `${baseUrl}/users/verify-email?token=${encodeURIComponent(token)}`;
    const html = `
        <h1>Xác thực email tài khoản</h1>
        <p>Xin chào <strong>${fullName}</strong>,</p>
        <p>Vui lòng nhấn vào liên kết bên dưới để xác thực email của bạn:</p>
        <p><a href="${link}">${link}</a></p>
    `;
    void sendMailHelper.sendMail(email, 'Xác thực email tài khoản Music App', html);
};

// [POST] /api/v1/auth/register
export const register = async (req: Request<unknown, unknown, RegisterBody>, res: Response) => {
    requireFields(req.body, [['fullName', 'Vui lòng nhập họ tên!']]);
    const email = assertValidEmail(req.body.email);
    const password = assertPasswordPolicy(req.body.password);

    const exitsEmail = await User.findOne({ email, deleted: false });
    if (exitsEmail) throw new ApiError(409, 'Email đã tồn tại', { email: 'Email đã tồn tại' });

    const verifyToken = generate.generateRandomString(40);
    const user = new User({
        fullName: req.body.fullName.trim(),
        email,
        password: await hashPassword(password),
        emailVerified: false,
        verifyToken,
        verifyTokenExpiresAt: new Date(Date.now() + VERIFY_TOKEN_TTL_MS),
    });
    await user.save();

    sendVerificationEmail(email, user.fullName || '', verifyToken);

    const sessionToken = user.tokenUser || generate.generateRandomString(32);
    await createUserSession(String(user._id), sessionToken, req);
    res.cookie(USER_COOKIE, sessionToken, authCookieOptions());
    created(res, publicUser(user), 'Đăng ký thành công');
};

// [POST] /api/v1/auth/verify-email
export const verifyEmail = async (req: Request, res: Response) => {
    const token = scalarStr(req.body?.token) || scalarStr(req.query?.token);
    const trimmed = token.trim();
    if (!trimmed) throw new ApiError(400, 'Thiếu mã xác thực email');

    const user = await User.findOne({ verifyToken: trimmed, deleted: false });
    if (!user) throw new ApiError(400, 'Mã xác thực email không hợp lệ hoặc đã được sử dụng');
    if (user.verifyTokenExpiresAt && user.verifyTokenExpiresAt.getTime() < Date.now()) {
        throw new ApiError(400, 'Mã xác thực email đã hết hạn, vui lòng gửi lại email xác thực');
    }

    await User.updateOne({ _id: user._id }, { emailVerified: true, $unset: { verifyToken: 1, verifyTokenExpiresAt: 1 } });
    const updated = await User.findById(user._id);
    ok(res, updated ? publicUser(updated) : null, 'Xác thực email thành công');
};

// [POST] /api/v1/auth/resend-verification 🔒
export const resendVerification = async (req: Request, res: Response) => {
    const user = await User.findOne({ _id: res.locals.user._id, deleted: false });
    if (!user) throw new ApiError(404, 'Không tìm thấy tài khoản');
    if (user.emailVerified) {
        ok(res, null, 'Email của bạn đã được xác thực trước đó');
        return;
    }

    const verifyToken = generate.generateRandomString(40);
    await User.updateOne({ _id: user._id }, { verifyToken, verifyTokenExpiresAt: new Date(Date.now() + VERIFY_TOKEN_TTL_MS) });
    sendVerificationEmail(user.email || '', user.fullName || '', verifyToken);
    ok(res, null, 'Đã gửi lại email xác thực');
};

// [POST] /api/v1/auth/login
export const login = async (req: Request<unknown, unknown, LoginBody>, res: Response) => {
    requireFields(req.body, [
        ['email', 'Vui lòng nhập email!'],
        ['password', 'Vui lòng nhập mật khẩu!'],
    ]);
    const email = normalizeEmail(req.body.email);

    const user = await User.findOne({ email, deleted: false });
    if (!user) {
        await dummyVerify(req.body.password); // thời gian phản hồi đồng đều → không dò được email
        throw new ApiError(401, INVALID_LOGIN, { password: INVALID_LOGIN });
    }
    if (!(await verifyPassword(req.body.password, user.password))) {
        throw new ApiError(401, INVALID_LOGIN, { password: INVALID_LOGIN });
    }
    if (user.status === 'inactive') throw new ApiError(403, 'Tài khoản đã bị khóa');

    // Tạo phiên đăng nhập mới cho thiết bị hiện tại (hỗ trợ đa thiết bị & quản lý phiên từ xa)
    const sessionToken = generate.generateRandomString(32);
    const updates: Record<string, unknown> = { tokenUser: sessionToken };
    if (isLegacyHash(user.password)) {
        updates.password = await hashPassword(req.body.password);
    }
    await User.updateOne({ _id: user._id }, updates, { timestamps: false });
    await createUserSession(String(user._id), sessionToken, req);

    res.cookie(USER_COOKIE, sessionToken, authCookieOptions());
    ok(res, publicUser(user), 'Đăng nhập thành công');
};

// [GET] /api/v1/auth/config (trả cấu hình OAuth công khai cho frontend)
export const authConfig = async (_req: Request, res: Response) => {
    ok(res, { googleClientId: env.googleClientId });
};

// [POST] /api/v1/auth/google  body: { idToken }
export const googleLogin = async (req: Request, res: Response) => {
    if (!env.googleClientId) {
        throw new ApiError(503, 'Đăng nhập Google chưa được cấu hình (thiếu GOOGLE_CLIENT_ID trên server)');
    }
    const idToken = String(req.body?.idToken || '').trim();
    if (!idToken) throw new ApiError(400, 'Thiếu Google ID token');

    const verifyRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`, {
        signal: AbortSignal.timeout(10_000),
    });
    if (!verifyRes.ok) throw new ApiError(401, 'Token Google không hợp lệ hoặc đã hết hạn');

    const payload = (await verifyRes.json()) as {
        aud?: string;
        sub?: string;
        email?: string;
        email_verified?: string | boolean;
        name?: string;
        picture?: string;
    };
    if (payload.aud !== env.googleClientId || !payload.email || !payload.sub) {
        throw new ApiError(401, 'Xác thực Google không khớp ứng dụng');
    }
    // Bắt buộc email Google đã xác thực → không liên kết/tạo tài khoản theo email chưa được chứng minh sở hữu
    if (payload.email_verified !== true && payload.email_verified !== 'true') {
        throw new ApiError(401, 'Email Google chưa được xác thực');
    }

    const email = normalizeEmail(payload.email);
    const googleId = String(payload.sub);
    let user = await User.findOne({ googleId, deleted: false });
    if (!user) {
        user = await User.findOne({ email, deleted: false });
        // Tài khoản đã gắn với một Google ID khác → không ghi đè
        if (user && user.googleId && user.googleId !== googleId) {
            throw new ApiError(409, 'Email này đã được liên kết với một tài khoản Google khác');
        }
    }
    if (user && user.status === 'inactive') throw new ApiError(403, 'Tài khoản đã bị khóa');

    const sessionToken = generate.generateRandomString(32);
    if (!user) {
        user = await new User({
            fullName: payload.name || email.split('@')[0],
            email,
            googleId,
            avatar: payload.picture,
            password: await hashPassword(generate.generateRandomString(24)),
            tokenUser: sessionToken,
            emailVerified: true,
            status: 'active',
        }).save();
    } else {
        const update: Record<string, unknown> = {
            googleId,
            tokenUser: sessionToken,
            emailVerified: true,
            ...(!user.avatar && payload.picture ? { avatar: payload.picture } : {}),
        };
        // Liên kết theo email với tài khoản local CHƯA xác thực email (có thể do kẻ gian đăng ký trước):
        // vô hiệu hóa mật khẩu cũ + thu hồi toàn bộ phiên trước khi liên kết.
        if (!user.googleId && !user.emailVerified) {
            update.password = await hashPassword(generate.generateRandomString(32));
            await revokeAllUserSessions(String(user._id));
        }
        await User.updateOne({ _id: user._id }, update, { timestamps: false });
    }

    await createUserSession(String(user._id), sessionToken, req);
    res.cookie(USER_COOKIE, sessionToken, authCookieOptions());
    ok(res, publicUser(user), 'Đăng nhập bằng Google thành công');
};

// [GET] /api/v1/auth/sessions 🔒
export const sessionsIndex = async (req: Request, res: Response) => {
    const userId = String(res.locals.user._id);
    const currentToken = readCookieToken(req, USER_COOKIE);
    const currentHash = currentToken ? hashSessionToken(currentToken) : '';
    const list = await UserSession.find({ userId, revoked: false }).sort({ lastActiveAt: -1 }).limit(30);
    const items = list.map((s) => ({
        _id: String(s._id),
        device: s.device,
        browser: s.browser,
        os: s.os,
        ip: s.ip,
        lastActiveAt: s.lastActiveAt,
        createdAt: s.createdAt,
        isCurrent: s.tokenHash === currentHash,
    }));
    ok(res, items);
};

// [DELETE] /api/v1/auth/sessions/:id 🔒
export const sessionRevoke = async (req: Request, res: Response) => {
    const userId = String(res.locals.user._id);
    const id = req.params.id;
    if (!validObjectIds([id]).length) throw new ApiError(400, 'ID phiên không hợp lệ');
    const session = await UserSession.findOne({ _id: id, userId });
    if (!session) throw new ApiError(404, 'Không tìm thấy phiên đăng nhập');
    await UserSession.updateOne({ _id: id }, { revoked: true });
    ok(res, null, 'Đã đăng xuất thiết bị thành công');
};

// [DELETE] /api/v1/auth/sessions 🔒 (đăng xuất tất cả thiết bị khác)
export const sessionsRevokeOthers = async (req: Request, res: Response) => {
    const userId = String(res.locals.user._id);
    const currentToken = readCookieToken(req, USER_COOKIE);
    const currentHash = currentToken ? hashSessionToken(currentToken) : '';
    const result = await UserSession.updateMany(
        { userId, revoked: false, ...(currentHash ? { tokenHash: { $ne: currentHash } } : {}) },
        { revoked: true }
    );
    ok(res, { revokedCount: result.modifiedCount }, 'Đã đăng xuất khỏi tất cả các thiết bị khác');
};

// [POST] /api/v1/auth/logout
export const logout = async (req: Request, res: Response) => {
    // Hủy session hiện tại & xoay tokenUser cũ để cookie không thể tái sử dụng
    const token = readCookieToken(req, USER_COOKIE);
    if (token) {
        await revokeSessionByToken(token);
        await User.updateOne(
            { tokenUser: token, deleted: false },
            { tokenUser: generate.generateRandomString(32) },
            { timestamps: false }
        );
    }
    res.clearCookie(USER_COOKIE, authCookieOptions());
    ok(res, null, 'Đăng xuất thành công');
};

// [POST] /api/v1/auth/password/forgot
export const forgotPassword = async (req: Request<unknown, unknown, ForgotPasswordBody>, res: Response) => {
    const email = assertValidEmail(req.body?.email);

    // Luôn trả về cùng một phản hồi (không tiết lộ email có tồn tại hay không)
    const user = await User.findOne({ email, deleted: false });
    if (user) {
        const otp = await issueOtp(email, 'user');
        const html = `
        <h1>Xác thực OTP</h1>
        <p>Mã OTP của bạn là: <strong>${otp}</strong></p>
        <p>Mã có hiệu lực trong 3 phút. Vui lòng không chia sẻ mã OTP này với bất kỳ ai.</p>
    `;
        void sendMailHelper.sendMail(email, 'Xác thực OTP', html);
    }

    ok(res, { email }, FORGOT_SENT);
};

// [POST] /api/v1/auth/password/otp
export const otpPassword = async (req: Request<unknown, unknown, OtpPasswordBody>, res: Response) => {
    requireFields(req.body, [
        ['email', 'Vui lòng nhập email!'],
        ['otp', 'Vui lòng nhập mã OTP!'],
    ]);
    const email = normalizeEmail(req.body.email);
    const otp = scalarStr(req.body.otp).trim();

    // Không cấp cookie phiên ở bước này: chỉ cấp reset-token dùng 1 lần cho bước đặt lại mật khẩu
    const resetToken = await verifyOtpAndIssueResetToken(email, otp, 'user');
    res.cookie(USER_RESET_COOKIE, resetToken, resetCookieOptions(RESET_COOKIE_PATH));
    ok(res, { email }, 'Xác thực OTP thành công');
};

// [POST] /api/v1/auth/password/reset
export const resetPassword = async (req: Request<unknown, unknown, ResetPasswordBody>, res: Response) => {
    const password = assertPasswordPolicy(req.body?.password, 'password');
    requireFields(req.body, [['confirmPassword', 'Vui lòng xác nhận lại mật khẩu!']]);
    if (password !== req.body.confirmPassword) {
        throw new ApiError(400, 'Mật khẩu không khớp!', { confirmPassword: 'Mật khẩu không khớp!' });
    }

    const resetToken = readCookieToken(req, USER_RESET_COOKIE);
    const email = resetToken ? await consumeResetToken(resetToken, 'user') : null;
    res.clearCookie(USER_RESET_COOKIE, { ...resetCookieOptions(RESET_COOKIE_PATH), maxAge: undefined });
    if (!email) throw new ApiError(401, 'Phiên đặt lại mật khẩu đã hết hạn, vui lòng xác thực OTP lại');

    const user = await User.findOne({ email, deleted: false });
    if (!user) throw new ApiError(404, 'Không tìm thấy tài khoản');
    if (user.status === 'inactive') throw new ApiError(403, 'Tài khoản đã bị khóa');

    // Đổi mật khẩu → thu hồi TẤT CẢ phiên cũ, tạo phiên mới cho thiết bị hiện tại
    const userId = String(user._id);
    await revokeAllUserSessions(userId);
    const nextToken = generate.generateRandomString(32);
    await User.updateOne({ _id: user._id }, { password: await hashPassword(password), tokenUser: nextToken });
    await createUserSession(userId, nextToken, req);

    res.cookie(USER_COOKIE, nextToken, authCookieOptions());
    ok(res, null, 'Đặt lại mật khẩu thành công');
};

// [GET] /api/v1/auth/me
export const me = async (req: Request, res: Response) => {
    ok(res, res.locals.user || null);
};

// [PATCH] /api/v1/auth/me 🔒  (user tự sửa hồ sơ: fullName, phone, avatar, removeAvatar)
export const updateMe = async (req: Request, res: Response) => {
    const user = await User.findOne({ _id: res.locals.user._id, deleted: false });
    if (!user) throw new ApiError(404, 'Không tìm thấy tài khoản');

    const fullName = String(req.body?.fullName ?? user.fullName ?? '').trim();
    if (!fullName) throw new ApiError(400, 'Vui lòng nhập họ tên!', { fullName: 'Vui lòng nhập họ tên!' });

    const avatar = getUploads(res).avatar;
    const removeAvatar = req.body?.removeAvatar === 'true' || req.body?.removeAvatar === true;

    const update: Record<string, unknown> = {
        fullName,
        phone: req.body?.phone !== undefined ? String(req.body.phone).trim() : user.phone,
    };

    if (avatar) {
        update.avatar = avatar.url;
        update.avatarKey = avatar.key;
    } else if (removeAvatar) {
        update.avatar = '';
        update.avatarKey = '';
    }

    await User.updateOne({ _id: user._id }, update);
    if (avatar || removeAvatar) {
        await deleteMedia({ key: user.avatarKey, url: user.avatar });
    }

    const updated = await User.findById(user._id);
    ok(res, updated ? publicUser(updated) : null, 'Cập nhật hồ sơ thành công');
};

// [PATCH] /api/v1/auth/password/change 🔒
export const changePassword = async (req: Request<unknown, unknown, ChangePasswordBody>, res: Response) => {
    requireFields(req.body, [
        ['currentPassword', 'Vui lòng nhập mật khẩu hiện tại!'],
        ['confirmPassword', 'Vui lòng xác nhận mật khẩu mới!'],
    ]);
    const newPassword = assertPasswordPolicy(req.body.newPassword, 'newPassword');
    if (newPassword !== req.body.confirmPassword) {
        throw new ApiError(400, 'Mật khẩu xác nhận không khớp!', { confirmPassword: 'Mật khẩu xác nhận không khớp!' });
    }

    const user = await User.findOne({ _id: res.locals.user._id, deleted: false });
    if (!user) throw new ApiError(404, 'Không tìm thấy tài khoản');

    if (!(await verifyPassword(req.body.currentPassword, user.password))) {
        throw new ApiError(400, 'Mật khẩu hiện tại không đúng!', { currentPassword: 'Mật khẩu hiện tại không đúng!' });
    }

    // Đổi mật khẩu → thu hồi mọi phiên (kể cả thiết bị khác), cấp phiên mới cho thiết bị hiện tại
    const userId = String(user._id);
    await revokeAllUserSessions(userId);
    const nextToken = generate.generateRandomString(32);
    await User.updateOne({ _id: user._id }, { password: await hashPassword(newPassword), tokenUser: nextToken });
    await createUserSession(userId, nextToken, req);
    res.cookie(USER_COOKIE, nextToken, authCookieOptions());
    ok(res, null, 'Đổi mật khẩu thành công');
};
