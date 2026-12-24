import { ApiError } from './response';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Chỉ nhận string (chặn object như {$ne: null} lọt vào truy vấn Mongo). */
export const normalizeEmail = (email: unknown): string =>
    typeof email === 'string' ? email.trim().toLowerCase() : '';

export const assertValidEmail = (email: unknown, field = 'email'): string => {
    const normalized = normalizeEmail(email);
    if (!normalized) throw new ApiError(400, 'Vui lòng nhập email!', { [field]: 'Vui lòng nhập email!' });
    if (!EMAIL_RE.test(normalized)) {
        throw new ApiError(400, 'Email không đúng định dạng!', { [field]: 'Email không đúng định dạng!' });
    }
    return normalized;
};

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

/** Chính sách mật khẩu cho mật khẩu MỚI (đăng ký/đổi/reset/admin tạo). Đăng nhập vẫn chấp nhận mật khẩu cũ. */
export const assertPasswordPolicy = (password: unknown, field = 'password', minLength = PASSWORD_MIN_LENGTH): string => {
    const value = typeof password === 'string' ? password : '';
    if (!value) throw new ApiError(400, 'Vui lòng nhập mật khẩu!', { [field]: 'Vui lòng nhập mật khẩu!' });
    if (value.length < minLength) {
        const msg = `Mật khẩu phải có ít nhất ${minLength} ký tự!`;
        throw new ApiError(400, msg, { [field]: msg });
    }
    if (value.length > PASSWORD_MAX_LENGTH) {
        const msg = `Mật khẩu tối đa ${PASSWORD_MAX_LENGTH} ký tự!`;
        throw new ApiError(400, msg, { [field]: msg });
    }
    return value;
};

/** Parse danh sách string từ FormData (JSON array, mảng, hoặc chuỗi phân tách bởi dấu phẩy). */
export const parseStringList = (value: unknown): string[] => {
    if (!value) return [];
    if (Array.isArray(value)) return [...new Set(value.map(String).map((s) => s.trim()).filter(Boolean))];
    if (typeof value === 'string') {
        const trimmed = value.trim();
        if (!trimmed) return [];
        if (trimmed.startsWith('[')) {
            try {
                const parsed = JSON.parse(trimmed);
                if (Array.isArray(parsed)) return [...new Set(parsed.map(String).map((s) => s.trim()).filter(Boolean))];
            } catch {
                // fallback split
            }
        }
        return [...new Set(trimmed.split(',').map((s) => s.trim()).filter(Boolean))];
    }
    return [];
};
