import ForgotPassword from '../models/forgot-password.model';
import * as generate from '../helpers/generate';
import { ApiError } from '../helpers/response';
import { safeEqual, sha256 } from '../helpers/security';

export type OtpScope = 'user' | 'admin';

export const OTP_TTL_MS = 3 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const RESET_TOKEN_TTL_MS = 10 * 60 * 1000;
/** TTL index của expriredAt là 180s → đặt expriredAt sao cho Mongo tự dọn đúng lúc reset-token hết hạn. */
const TTL_INDEX_MS = 180 * 1000;

const scopeFilter = (scope: OtpScope): Record<string, unknown> =>
    scope === 'user' ? { $or: [{ scope: 'user' }, { scope: { $exists: false } }] } : { scope: 'admin' };

const invalidOtp = () => new ApiError(400, 'Mã OTP không đúng hoặc đã hết hạn', { otp: 'Mã OTP không đúng' });

/** Tạo OTP 6 số mới (xóa OTP/reset-token cũ cùng email + scope). */
export const issueOtp = async (email: string, scope: OtpScope): Promise<string> => {
    const otp = generate.generateRandomNumber(6);
    await ForgotPassword.deleteMany({ email, ...scopeFilter(scope) });
    await new ForgotPassword({ email, otp, scope, attempts: 0, expriredAt: Date.now() }).save();
    return otp;
};

/**
 * Xác thực OTP (so sánh thời gian hằng, tối đa 5 lần sai, chỉ trong 3 phút kể từ khi tạo).
 * Thành công → hủy OTP, cấp reset-token ngẫu nhiên (chỉ lưu sha256), hạn 10 phút. Trả về token gốc.
 */
export const verifyOtpAndIssueResetToken = async (email: string, otp: string, scope: OtpScope): Promise<string> => {
    if (!email || !/^\d{4,8}$/.test(otp)) throw invalidOtp();

    const record = await ForgotPassword.findOne({
        email,
        ...scopeFilter(scope),
        otp: { $type: 'string' },
        createdAt: { $gte: new Date(Date.now() - OTP_TTL_MS) },
    }).sort({ createdAt: -1 });
    if (!record || !record.otp) throw invalidOtp();

    if (!safeEqual(record.otp, otp)) {
        const updated = await ForgotPassword.findOneAndUpdate(
            { _id: record._id },
            { $inc: { attempts: 1 } },
            { new: true }
        );
        if (!updated || (updated.attempts ?? 0) >= OTP_MAX_ATTEMPTS) {
            await ForgotPassword.deleteOne({ _id: record._id });
        }
        throw invalidOtp();
    }

    const resetToken = generate.generateRandomString(48);
    const now = Date.now();
    // Atomic: chỉ 1 request dùng được OTP này (otp vẫn còn trên bản ghi)
    const claimed = await ForgotPassword.findOneAndUpdate(
        { _id: record._id, otp: record.otp },
        {
            $unset: { otp: 1 },
            $set: {
                resetTokenHash: sha256(resetToken),
                resetExpiresAt: new Date(now + RESET_TOKEN_TTL_MS),
                expriredAt: new Date(now + RESET_TOKEN_TTL_MS - TTL_INDEX_MS),
            },
        },
        { new: true }
    );
    if (!claimed) throw invalidOtp();
    return resetToken;
};

/** Dùng reset-token (1 lần): trả về email nếu hợp lệ & còn hạn, đồng thời xóa bản ghi. */
export const consumeResetToken = async (rawToken: string, scope: OtpScope): Promise<string | null> => {
    if (!rawToken) return null;
    const record = await ForgotPassword.findOneAndDelete({
        resetTokenHash: sha256(rawToken),
        ...scopeFilter(scope),
        resetExpiresAt: { $gt: new Date() },
    });
    return record?.email || null;
};
