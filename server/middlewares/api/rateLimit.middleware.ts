import { Request, Response, NextFunction, RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../../config/env';
import { fail } from '../../helpers/response';

const handler = (message: string) => (req: Request, res: Response) => {
    fail(res, 429, message);
};

const passthrough: RequestHandler = (req: Request, res: Response, next: NextFunction) => next();

const build = (options: { windowMs: number; limit: number; message: string; skipSuccessfulRequests?: boolean }): RequestHandler =>
    env.rateLimit.enabled
        ? rateLimit({
              windowMs: options.windowMs,
              limit: options.limit,
              standardHeaders: 'draft-8',
              legacyHeaders: false,
              skipSuccessfulRequests: options.skipSuccessfulRequests ?? false,
              handler: handler(options.message),
          })
        : passthrough;

/** Giới hạn chung cho toàn bộ /api/v1 (chống spam like/listen, scraping). */
export const apiLimiter = build({
    windowMs: 60 * 1000,
    limit: env.rateLimit.apiPerMinute,
    message: 'Bạn gửi quá nhiều yêu cầu, vui lòng thử lại sau ít phút',
});

/** Login/đăng ký: chỉ đếm request thất bại → chống dò mật khẩu. */
export const authLimiter = build({
    windowMs: 15 * 60 * 1000,
    limit: env.rateLimit.authPer15Min,
    message: 'Bạn đã thử đăng nhập quá nhiều lần, vui lòng thử lại sau 15 phút',
    skipSuccessfulRequests: true,
});

/** Quên mật khẩu / OTP: chống brute-force mã OTP 6 số và spam email. */
export const otpLimiter = build({
    windowMs: 15 * 60 * 1000,
    limit: env.rateLimit.otpPer15Min,
    message: 'Bạn đã yêu cầu/nhập OTP quá nhiều lần, vui lòng thử lại sau 15 phút',
});
