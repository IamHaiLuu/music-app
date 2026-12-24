import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { env } from '../config/env';
import { fail } from './response';

/**
 * Token phiên/cookie hợp lệ: chuỗi chữ-số (generateRandomString) 16–128 ký tự.
 * cookie-parser tự JSON.parse cookie dạng `j:{...}` → giá trị có thể là object chứa toán tử Mongo ($ne...).
 * Luôn dùng cookieStr() trước khi đưa giá trị cookie vào câu truy vấn.
 */
const TOKEN_RE = /^[A-Za-z0-9]{16,128}$/;

export const cookieStr = (value: unknown): string =>
    typeof value === 'string' && TOKEN_RE.test(value) ? value : '';

/** Chỉ nhận string hoặc number (vd. OTP gửi dạng số) → string; còn lại (object/array) → ''. */
export const scalarStr = (value: unknown): string =>
    typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? String(value) : '';

export const sha256 = (value: string): string => crypto.createHash('sha256').update(value).digest('hex');

/** So sánh chuỗi thời gian hằng (chống timing attack). */
export const safeEqual = (a: string, b: string): boolean => {
    const ha = crypto.createHash('sha256').update(String(a)).digest();
    const hb = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(ha, hb) && a.length === b.length;
};

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Chống CSRF bổ sung cho SameSite=Lax: request thay đổi dữ liệu có header Origin
 * mà không thuộc CLIENT_URL và không cùng hostname với server → 403.
 * Thiếu Origin (supertest, curl, server-to-server) → cho qua.
 */
export const originGuard = (req: Request, res: Response, next: NextFunction): void => {
    if (SAFE_METHODS.has(req.method)) {
        next();
        return;
    }
    const origin = req.headers.origin;
    if (!origin) {
        next();
        return;
    }
    if (env.clientUrls.includes(origin)) {
        next();
        return;
    }
    try {
        const url = new URL(origin);
        if (url.hostname && url.hostname === req.hostname) {
            next();
            return;
        }
    } catch {
        // Origin không hợp lệ (vd. "null") → chặn
    }
    fail(res, 403, 'Nguồn yêu cầu không hợp lệ');
};
