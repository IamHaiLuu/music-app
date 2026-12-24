import { useCallback, useEffect, useRef, useState, type DependencyList } from 'react';
import type { Pagination } from '@shared/types/api';
import { ApiClientError, type ApiResult } from '../services/http';

export interface FetchState<T> {
    data: T | null;
    loading: boolean;
    error: string | null;
    status: number | null;
    pagination?: Pagination;
}

/**
 * Gọi API khi deps thay đổi, quản lý loading / error / data, chống race-condition.
 * `isEmpty` tiện cho trạng thái empty.
 */
export function useFetch<T>(fetcher: (signal: AbortSignal) => Promise<ApiResult<T>>, deps: DependencyList) {
    const [state, setState] = useState<FetchState<T>>({ data: null, loading: true, error: null, status: null });
    const [reloadKey, setReloadKey] = useState(0);
    const fetcherRef = useRef(fetcher);
    fetcherRef.current = fetcher;

    useEffect(() => {
        let cancelled = false;
        const controller = new AbortController();
        setState((s) => ({ ...s, loading: true, error: null }));
        fetcherRef
            .current(controller.signal)
            .then((result) => {
                if (!cancelled) {
                    setState({ data: result.data, loading: false, error: null, status: 200, pagination: result.pagination });
                }
            })
            .catch((error: unknown) => {
                if (cancelled) return;
                const status = error instanceof ApiClientError ? error.status : null;
                const message = error instanceof Error ? error.message : 'Có lỗi xảy ra';
                setState({ data: null, loading: false, error: message, status });
            });
        return () => {
            cancelled = true;
            controller.abort();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [...deps, reloadKey]);

    const reload = useCallback(() => setReloadKey((k) => k + 1), []);

    const setData = useCallback((updater: (prev: T | null) => T | null) => {
        setState((s) => ({ ...s, data: updater(s.data) }));
    }, []);

    const isEmpty =
        !state.loading && !state.error && (state.data == null || (Array.isArray(state.data) && state.data.length === 0));

    return { ...state, isEmpty, reload, setData };
}
