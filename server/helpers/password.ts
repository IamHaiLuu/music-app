import bcrypt from 'bcryptjs';
import md5 from 'md5';

/** Hash md5 cũ: 32 ký tự hex. Dữ liệu cũ vẫn đăng nhập được và được nâng cấp dần sang bcrypt. */
const LEGACY_MD5 = /^[a-f0-9]{32}$/i;

const BCRYPT_ROUNDS = 10;

export const hashPassword = (plain: string): Promise<string> => bcrypt.hash(plain, BCRYPT_ROUNDS);

let dummyHash: Promise<string> | null = null;

/** Chạy bcrypt.compare giả khi không tìm thấy tài khoản → thời gian phản hồi đồng đều (chống dò email). */
export const dummyVerify = async (plain: unknown): Promise<false> => {
    if (!dummyHash) dummyHash = bcrypt.hash('dummy-password-for-timing', BCRYPT_ROUNDS);
    try {
        await bcrypt.compare(typeof plain === 'string' ? plain : '', await dummyHash);
    } catch {
        // ignore
    }
    return false;
};

export const isLegacyHash = (hash?: string | null): boolean => !!hash && LEGACY_MD5.test(hash);

/** So khớp mật khẩu với hash bcrypt (mới) hoặc md5 (dữ liệu cũ). */
export const verifyPassword = async (plain: unknown, hash?: string | null): Promise<boolean> => {
    if (typeof plain !== 'string' || !plain || !hash) return false;
    if (isLegacyHash(hash)) return md5(plain) === hash.toLowerCase();
    try {
        return await bcrypt.compare(plain, hash);
    } catch {
        return false;
    }
};
