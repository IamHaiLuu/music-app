import axios, { AxiosError, AxiosRequestConfig } from 'axios';
import type { ApiResponse, Pagination } from '@shared/types/api';

/** Base URL lấy từ .env (VITE_API_BASE_URL), mặc định /api/v1 (Vite proxy → Express). */
export const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL || '/api/v1';

export const http = axios.create({
    baseURL: API_BASE_URL,
    withCredentials: true, // tự đính kèm cookie tokenUser / token (httpOnly)
    headers: { Accept: 'application/json' },
    timeout: 60_000,
});

export class ApiClientError extends Error {
    status: number;
    errors?: Record<string, string>;

    constructor(status: number, message: string, errors?: Record<string, string>) {
        super(message);
        this.name = 'ApiClientError';
        this.status = status;
        this.errors = errors;
    }
}

export type AuthScope = 'user' | 'admin';
export const AUTH_EXPIRED_EVENT = 'auth:expired';

/** Các endpoint mà 401 là kết quả "bình thường" (chưa đăng nhập / sai mật khẩu) → không phát sự kiện hết phiên. */
const AUTH_EXPIRED_IGNORE: RegExp[] = [
    /^\/auth\/(me|login|register|google)(\/|$)/,
    /^\/auth\/password\//,
    /^\/admin\/auth\/(login|me)(\/|$)/,
    /^\/admin\/auth\/password\//,
];

const normalizeUrl = (url?: string): string => {
    if (!url) return '';
    let path = url;
    try {
        if (/^https?:\/\//i.test(path)) path = new URL(path).pathname;
    } catch {
        // ignore
    }
    if (API_BASE_URL && path.startsWith(API_BASE_URL)) path = path.slice(API_BASE_URL.length);
    path = path.split('?')[0];
    return path.startsWith('/') ? path : `/${path}`;
};

const emitAuthExpired = (url?: string) => {
    if (typeof window === 'undefined') return;
    const path = normalizeUrl(url);
    if (AUTH_EXPIRED_IGNORE.some((re) => re.test(path))) return;
    const scope: AuthScope = path.startsWith('/admin') ? 'admin' : 'user';
    window.dispatchEvent(new CustomEvent<{ scope: AuthScope }>(AUTH_EXPIRED_EVENT, { detail: { scope } }));
};

/** Đăng ký lắng nghe sự kiện hết phiên (401) cho một scope. Trả về hàm hủy. */
export const onAuthExpired = (scope: AuthScope, cb: () => void): (() => void) => {
    const handler = (e: Event) => {
        if ((e as CustomEvent<{ scope: AuthScope }>).detail?.scope === scope) cb();
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, handler);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, handler);
};

http.interceptors.response.use(
    (response) => response,
    (error: AxiosError<ApiResponse<unknown>>) => {
        const status = error.response?.status ?? 0;
        if (status === 401) emitAuthExpired(error.config?.url);
        const body = error.response?.data;
        const message =
            (body && typeof body === 'object' && body.message) ||
            (status === 0 ? 'Không kết nối được máy chủ. Vui lòng thử lại.' : error.message);
        return Promise.reject(new ApiClientError(status, message, body?.errors));
    }
);

export interface ApiResult<T> {
    data: T;
    message: string;
    pagination?: Pagination;
}

export async function request<T>(config: AxiosRequestConfig): Promise<ApiResult<T>> {
    const response = await http.request<ApiResponse<T>>(config);
    const body = response.data;
    if (!body || body.success !== true) {
        throw new ApiClientError(response.status, body?.message || 'Phản hồi không hợp lệ', body?.errors);
    }
    return { data: body.data as T, message: body.message, pagination: body.pagination };
}

type Params = Record<string, string | number | boolean | undefined | null>;

const cleanParams = (params?: Params) =>
    params
        ? Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''))
        : undefined;

export const api = {
    get: <T>(url: string, params?: Params) => request<T>({ method: 'GET', url, params: cleanParams(params) }),
    post: <T>(url: string, data?: unknown, config?: AxiosRequestConfig) => request<T>({ method: 'POST', url, data, ...config }),
    patch: <T>(url: string, data?: unknown, config?: AxiosRequestConfig) =>
        request<T>({ method: 'PATCH', url, data, ...config }),
    delete: <T>(url: string) => request<T>({ method: 'DELETE', url }),
};

export const errorMessage = (error: unknown, fallback = 'Có lỗi xảy ra'): string =>
    error instanceof Error ? error.message || fallback : fallback;
