import dotenv from 'dotenv';
dotenv.config();

const toNumber = (value: string | undefined, fallback: number): number => {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : fallback;
};

const toBool = (value: string | undefined, fallback: boolean): boolean => {
    if (value === undefined || value === '') return fallback;
    return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
};

const toList = (value: string | undefined): string[] =>
    (value || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

const trimSlash = (value: string): string => value.replace(/\/+$/, '');

/** "1" | "true" | "loopback" | "10.0.0.0/8"... → giá trị hợp lệ cho app.set('trust proxy') */
const toTrustProxy = (value: string | undefined): boolean | number | string => {
    if (!value) return 'loopback';
    if (/^\d+$/.test(value)) return Number(value);
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
};

const DEFAULT_SESSION_SECRET = 'IamHaiLuu';
const DEFAULT_MINIO_SECRET = 'minioadmin123';
const DEFAULT_MINIO_ACCESS = 'minioadmin';
const PLACEHOLDER = 'CHANGE_ME';

const isProd = process.env.NODE_ENV === 'production';
const minioEndpoint = trimSlash(process.env.MINIO_ENDPOINT || 'http://localhost:9000');
const minioBucket = process.env.MINIO_BUCKET || 'music-app';

export const env = {
    port: toNumber(process.env.PORT, 3000),
    isProd,
    isTest: process.env.NODE_ENV === 'test',
    mongoUrl: process.env.MONGO_URL || '',
    clientUrls: toList(process.env.CLIENT_URL).length ? toList(process.env.CLIENT_URL) : ['http://localhost:5173'],
    sessionSecret: process.env.SESSION_SECRET || DEFAULT_SESSION_SECRET,
    trustProxy: toTrustProxy(process.env.TRUST_PROXY),
    cookieSecure: toBool(process.env.COOKIE_SECURE, isProd),
    serveClient: toBool(process.env.SERVE_CLIENT, false),
    requestLog: toBool(process.env.REQUEST_LOG, true),
    superAdminEmails: toList(process.env.SUPER_ADMIN_EMAILS).map((e) => e.toLowerCase()),
    bootstrap: {
        adminEmail: (process.env.BOOTSTRAP_ADMIN_EMAIL || '').trim().toLowerCase(),
        adminPassword: process.env.BOOTSTRAP_ADMIN_PASSWORD || '',
        adminName: process.env.BOOTSTRAP_ADMIN_NAME || 'Quản trị viên',
        siteName: process.env.BOOTSTRAP_SITE_NAME || 'Music App',
    },
    rateLimit: {
        enabled: toBool(process.env.RATE_LIMIT_ENABLED, true),
        apiPerMinute: toNumber(process.env.RATE_LIMIT_API_PER_MINUTE, 600),
        authPer15Min: toNumber(process.env.RATE_LIMIT_AUTH_PER_15MIN, 10),
        otpPer15Min: toNumber(process.env.RATE_LIMIT_OTP_PER_15MIN, 5),
    },
    minio: {
        endpoint: minioEndpoint,
        region: process.env.MINIO_REGION || 'us-east-1',
        accessKey: process.env.MINIO_ACCESS_KEY || DEFAULT_MINIO_ACCESS,
        secretKey: process.env.MINIO_SECRET_KEY || DEFAULT_MINIO_SECRET,
        bucket: minioBucket,
        /** URL trình duyệt dùng để tải media công khai (covers/avatars/branding). */
        publicUrl: trimSlash(process.env.MINIO_PUBLIC_URL || `${minioEndpoint}/${minioBucket}`),
        /** Thời hạn hiệu lực của URL phát/tải bài hát có chữ ký (mặc định 15 phút). */
        signedMediaTtlSec: toNumber(process.env.MEDIA_URL_TTL_SEC, 900),
    },
    upload: {
        maxImageBytes: toNumber(process.env.UPLOAD_MAX_IMAGE_MB, 5) * 1024 * 1024,
        maxAudioBytes: toNumber(process.env.UPLOAD_MAX_AUDIO_MB, 50) * 1024 * 1024,
    },
    lrcWorkerUrl: trimSlash(process.env.LRC_WORKER_URL || 'http://localhost:8000'),
    googleClientId: (process.env.GOOGLE_CLIENT_ID || '').trim(),
};

/** Kiểm tra cấu hình khi khởi động: thiếu biến bắt buộc → dừng; dùng secret mặc định ở production → cảnh báo/dừng. */
export const validateEnv = (): void => {
    const errors: string[] = [];
    const warnings: string[] = [];

    if (!env.mongoUrl) errors.push('MONGO_URL chưa được cấu hình');

    if (env.sessionSecret === DEFAULT_SESSION_SECRET || env.sessionSecret.length < 16) {
        (env.isProd ? errors : warnings).push('SESSION_SECRET đang dùng giá trị mặc định/quá ngắn (>= 16 ký tự)');
    }
    if (env.minio.secretKey === DEFAULT_MINIO_SECRET || env.minio.accessKey === DEFAULT_MINIO_ACCESS) {
        (env.isProd ? errors : warnings).push(
            'MINIO_ACCESS_KEY/MINIO_SECRET_KEY đang dùng giá trị mặc định – hãy đổi khi triển khai thật'
        );
    }
    // Giá trị placeholder trong .env.example chưa được thay
    const placeholders: Array<[string, string]> = [
        ['SESSION_SECRET', env.sessionSecret],
        ['MINIO_ACCESS_KEY', env.minio.accessKey],
        ['MINIO_SECRET_KEY', env.minio.secretKey],
        ['BOOTSTRAP_ADMIN_PASSWORD', env.bootstrap.adminPassword],
    ];
    for (const [name, value] of placeholders) {
        if (value && value.trim().toUpperCase() === PLACEHOLDER) {
            (env.isProd ? errors : warnings).push(`${name} vẫn là "${PLACEHOLDER}" – hãy đặt giá trị bí mật thật`);
        }
    }
    if (env.isProd && !env.cookieSecure) {
        warnings.push('COOKIE_SECURE=false ở production – bật true khi chạy sau HTTPS');
    }
    if (env.bootstrap.adminEmail && env.bootstrap.adminPassword.length < 8) {
        errors.push('BOOTSTRAP_ADMIN_PASSWORD phải có ít nhất 8 ký tự');
    }

    warnings.forEach((w) => console.warn(`[env] ⚠ ${w}`));
    if (errors.length) {
        errors.forEach((e) => console.error(`[env] ✗ ${e}`));
        throw new Error('Cấu hình môi trường không hợp lệ');
    }
};
