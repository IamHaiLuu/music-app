import { Request } from 'express';
import mongoose, { Model } from 'mongoose';
import filterStatusHelper from './filterStatus';
import paginationHelper from './pagination';
import { convertToSlug } from './convertToSlug';
import { escapeRegex } from './escapeRegex';
import { str } from './response';
import type { FilterStatusItem, Pagination } from '../types/api';

export interface AdminListQueryResult {
    find: Record<string, unknown>;
    filterStatus: FilterStatusItem[];
    keyword: string;
    pagination: Pagination;
    skip: number;
    sort: Record<string, 1 | -1>;
}

const VN_TZ_OFFSET_MS = 7 * 3_600_000;

/** Đọc limit/page-size an toàn từ query (?limit=10..100). */
export const parseAdminLimit = (req: Request, fallback = 10, max = 100): number => {
    const raw = parseInt(str(req.query.limit), 10);
    if (!Number.isFinite(raw) || raw < 1) return fallback;
    return Math.min(max, Math.max(1, raw));
};

/**
 * Chuyển ?dateFrom=YYYY-MM-DD&dateTo=YYYY-MM-DD thành điều kiện range theo múi giờ Việt Nam (UTC+7).
 * Trả về object {$gte, $lte} nếu có ít nhất 1 đầu hợp lệ, ngược lại undefined.
 */
export const buildDateRange = (req: Request): Record<string, Date> | undefined => {
    const fromRaw = str(req.query.dateFrom).trim();
    const toRaw = str(req.query.dateTo).trim();
    const range: Record<string, Date> = {};
    const isoRe = /^(\d{4})-(\d{2})-(\d{2})$/;

    const fm = isoRe.exec(fromRaw);
    if (fm) {
        const utcMs = Date.UTC(+fm[1], +fm[2] - 1, +fm[3], 0, 0, 0, 0) - VN_TZ_OFFSET_MS;
        range.$gte = new Date(utcMs);
    }
    const tm = isoRe.exec(toRaw);
    if (tm) {
        const utcMs = Date.UTC(+tm[1], +tm[2] - 1, +tm[3], 23, 59, 59, 999) - VN_TZ_OFFSET_MS;
        range.$lte = new Date(utcMs);
    }
    return Object.keys(range).length ? range : undefined;
};

/** Kết hợp nhiều điều kiện lọc an toàn bằng $and (tránh đè $or giữa filter & search). */
export const pushAndCondition = (find: Record<string, unknown>, cond: Record<string, unknown>) => {
    const existing = Array.isArray(find.$and) ? (find.$and as Record<string, unknown>[]) : [];
    existing.push(cond);
    find.$and = existing;
};

/**
 * Xây dựng query danh sách chuẩn cho admin catalog (topics, singers, songs, albums):
 * status + keyword (có dấu & không dấu + mở rộng xuyên bảng) + khoảng ngày tạo + sort + phân trang + chọn số dòng/trang.
 */
export const buildAdminListQuery = async (
    model: Model<any>,
    req: Request,
    options: {
        searchField: 'title' | 'fullName';
        sortable: string[];
        limitItems?: number;
        defaultSort?: Record<string, 1 | -1>;
        extraAnd?: Record<string, unknown>[];
        extraSearchOr?: Record<string, unknown>[];
    }
): Promise<AdminListQueryResult> => {
    const find: Record<string, unknown> = { deleted: false };

    const status = str(req.query.status);
    const filterStatus = filterStatusHelper({ status: status || undefined });
    if (status === 'active' || status === 'inactive') find.status = status;

    const dateRange = buildDateRange(req);
    if (dateRange) pushAndCondition(find, { createdAt: dateRange });

    if (options.extraAnd?.length) {
        for (const cond of options.extraAnd) pushAndCondition(find, cond);
    }

    const keyword = str(req.query.keyword).trim();
    if (keyword) {
        const regex = new RegExp(escapeRegex(keyword), 'i');
        const slugText = convertToSlug(keyword);
        const orClauses: Record<string, unknown>[] = [{ [options.searchField]: regex }];
        if (slugText) orClauses.push({ slug: new RegExp(escapeRegex(slugText), 'i') });
        if (options.extraSearchOr?.length) orClauses.push(...options.extraSearchOr);
        pushAndCondition(find, { $or: orClauses });
    }

    const totalItems = await model.countDocuments(find);

    const rawPage = parseInt(str(req.query.page), 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? String(rawPage) : undefined;
    const limitItems = parseAdminLimit(req, options.limitItems ?? 10, 100);
    const p = paginationHelper({ currentPage: 1, limitItems }, { page }, totalItems);

    const sort: Record<string, 1 | -1> = {};
    const sortKey = str(req.query.sortKey);
    const sortValue = str(req.query.sortValue);
    if (sortKey && options.sortable.includes(sortKey) && (sortValue === 'asc' || sortValue === 'desc')) {
        sort[sortKey] = sortValue === 'asc' ? 1 : -1;
    } else if (options.defaultSort) {
        Object.assign(sort, options.defaultSort);
    } else {
        sort.position = -1;
    }

    return {
        find,
        filterStatus,
        keyword,
        skip: p.skip,
        sort,
        pagination: {
            currentPage: p.currentPage,
            limitItems: p.limitItems,
            totalPage: p.totalPage ?? 0,
            totalItems,
        },
    };
};

/** Chuẩn hoá `ids` từ body: mảng hoặc chuỗi "id1, id2" (định dạng cũ). */
export const parseIds = (ids: unknown): string[] => {
    if (Array.isArray(ids)) return ids.map(String).map((s) => s.trim()).filter(Boolean);
    if (typeof ids === 'string') return ids.split(',').map((s) => s.trim()).filter(Boolean);
    return [];
};

export const validObjectIds = (ids: Array<string | undefined | null>): string[] =>
    [...new Set(ids.filter((id): id is string => !!id && mongoose.isValidObjectId(id)))];
