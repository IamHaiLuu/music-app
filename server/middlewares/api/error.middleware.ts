import { Request, Response, NextFunction, ErrorRequestHandler } from 'express';
import multer from 'multer';
import mongoose from 'mongoose';
import { ApiError, fail } from '../../helpers/response';

export const apiNotFound = (req: Request, res: Response): void => {
    fail(res, 404, `Không tìm thấy endpoint ${req.method} ${req.originalUrl}`);
};

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export const apiErrorHandler: ErrorRequestHandler = (err, req: Request, res: Response, _next: NextFunction): void => {
    if (res.headersSent) return;

    if (err instanceof ApiError) {
        fail(res, err.status, err.message, err.errors);
        return;
    }

    if (err instanceof multer.MulterError) {
        const message = err.code === 'LIMIT_FILE_SIZE' ? 'File quá lớn' : `Upload lỗi: ${err.message}`;
        fail(res, 400, message);
        return;
    }

    if (err instanceof mongoose.Error.CastError) {
        fail(res, 400, 'ID không hợp lệ');
        return;
    }

    if (err instanceof mongoose.Error.ValidationError) {
        fail(res, 400, err.message);
        return;
    }

    if ((err as { type?: string })?.type === 'entity.parse.failed') {
        fail(res, 400, 'Dữ liệu JSON không hợp lệ');
        return;
    }

    if ((err as { code?: number })?.code === 11000) {
        fail(res, 409, 'Dữ liệu bị trùng (duplicate key)');
        return;
    }

    console.error('[api] Unhandled error:', err);
    fail(res, 500, 'Lỗi máy chủ');
};
