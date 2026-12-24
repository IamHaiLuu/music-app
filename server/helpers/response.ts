import { Response } from 'express';
import type { ApiResponse, Pagination } from '../types/api';

/** Lỗi nghiệp vụ có HTTP status – được apiErrorHandler chuyển thành JSON chuẩn. */
export class ApiError extends Error {
    status: number;
    errors?: Record<string, string>;

    constructor(status: number, message: string, errors?: Record<string, string>) {
        super(message);
        this.status = status;
        this.errors = errors;
    }
}

export const ok = <T>(res: Response, data: T, message = 'Thành công', status = 200, pagination?: Pagination): Response => {
    const body: ApiResponse<T> = { success: true, data, message };
    if (pagination) body.pagination = pagination;
    return res.status(status).json(body);
};

export const created = <T>(res: Response, data: T, message = 'Tạo mới thành công'): Response => ok(res, data, message, 201);

export const fail = (res: Response, status: number, message: string, errors?: Record<string, string>): Response => {
    const body: ApiResponse<null> = { success: false, data: null, message };
    if (errors) body.errors = errors;
    return res.status(status).json(body);
};

/** Ném 400 nếu thiếu field bắt buộc. rules: [field, message] theo đúng thứ tự validate cũ. */
export const requireFields = <B extends object>(body: B | undefined, rules: Array<[string, string]>): void => {
    const record = (body || {}) as Record<string, unknown>;
    for (const [field, message] of rules) {
        const value = record[field];
        if (value === undefined || value === null || String(value).trim() === '') {
            throw new ApiError(400, message, { [field]: message });
        }
    }
};

export const str = (value: unknown): string => (typeof value === 'string' ? value : '');
