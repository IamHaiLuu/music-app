import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { AdminListQuery } from '@shared/types/api';

const YES_NO = (v: string | null): 'yes' | 'no' | undefined => (v === 'yes' || v === 'no' ? v : undefined);

/**
 * Trạng thái filter/search/sort/limit/page của trang list admin lưu đồng bộ trên URL.
 * Cho phép chia sẻ link bộ lọc hoặc F5 mà không mất tiêu chí lọc.
 */
export function useAdminListParams() {
    const [params, setParams] = useSearchParams();

    const query: AdminListQuery = useMemo(() => {
        const page = parseInt(params.get('page') || '', 10);
        const limit = parseInt(params.get('limit') || '', 10);
        const sortValue = params.get('sortValue');
        return {
            status: params.get('status') || undefined,
            keyword: params.get('keyword') || undefined,
            sortKey: params.get('sortKey') || undefined,
            sortValue: sortValue === 'asc' || sortValue === 'desc' ? sortValue : undefined,
            page: Number.isFinite(page) && page > 0 ? page : undefined,
            limit: Number.isFinite(limit) && limit > 0 ? limit : undefined,
            topicId: params.get('topicId') || undefined,
            singerId: params.get('singerId') || undefined,
            albumId: params.get('albumId') || undefined,
            hasLrc: YES_NO(params.get('hasLrc')),
            hasKaraoke: YES_NO(params.get('hasKaraoke')),
            hasWaveform: YES_NO(params.get('hasWaveform')),
            allowDownload: YES_NO(params.get('allowDownload')),
            releaseYear: params.get('releaseYear') || undefined,
            dateFrom: params.get('dateFrom') || undefined,
            dateTo: params.get('dateTo') || undefined,
        };
    }, [params]);

    const update = useCallback(
        (patch: Partial<Record<keyof AdminListQuery, string | number | undefined>>, resetPage = true) => {
            setParams((prev) => {
                const next = new URLSearchParams(prev);
                Object.entries(patch).forEach(([k, v]) => {
                    if (v === undefined || v === '' || v === null) next.delete(k);
                    else next.set(k, String(v));
                });
                if (resetPage && !('page' in patch)) next.delete('page');
                return next;
            });
        },
        [setParams]
    );

    const resetAll = useCallback(() => {
        setParams((prev) => {
            const next = new URLSearchParams();
            const keepLimit = prev.get('limit');
            if (keepLimit) next.set('limit', keepLimit);
            return next;
        });
    }, [setParams]);

    return { query, update, resetAll, queryKey: params.toString() };
}

/** Port của checkbox-multi + checkall trong admin/js/script.js (tự làm sạch chọn cũ khi đổi trang/bộ lọc) */
export function useCheckboxMulti(ids: string[]) {
    const [selected, setSelected] = useState<string[]>([]);

    useEffect(() => {
        setSelected((prev) => {
            if (!prev.length) return prev;
            const idSet = new Set(ids);
            const next = prev.filter((x) => idSet.has(x));
            return next.length === prev.length ? prev : next;
        });
    }, [ids]);

    const allChecked = ids.length > 0 && ids.every((id) => selected.includes(id));

    const toggle = useCallback((id: string) => {
        setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
    }, []);

    const toggleAll = useCallback(() => {
        setSelected((s) => (ids.every((id) => s.includes(id)) ? [] : [...ids]));
    }, [ids]);

    const clear = useCallback(() => setSelected([]), []);

    return { selected, allChecked, toggle, toggleAll, clear };
}
