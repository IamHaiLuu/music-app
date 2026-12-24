import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { AdminListData, AdminListQuery, ChangeMultiBody, ChangeMultiType, Permission, RecordStatus } from '@shared/types/api';
import type { ApiResult } from '../../services/http';
import { errorMessage } from '../../services/http';
import { useFetch } from '../../hooks/useFetch';
import { useAdminListParams, useCheckboxMulti } from '../../hooks/useAdminList';
import { useAdminAuth } from '../../contexts/AdminAuthContext';
import { useToast } from '../../contexts/ToastContext';
import { AsyncView } from '../common/AsyncView';
import {
    ActiveFilterChips,
    ChangeMultiForm,
    DEFAULT_SORT_OPTIONS,
    FilterStatus,
    Pagination,
    SearchForm,
    SortSelect,
    StatusBadge,
    type FilterChip,
    type SortOption,
} from './ListControls';

interface CatalogItem {
    _id: string;
    position?: number;
    status?: string;
    avatar?: string;
}

export interface CatalogService<T> {
    list: (query: AdminListQuery) => Promise<ApiResult<AdminListData<T>>>;
    changeStatus: (id: string, status: RecordStatus) => Promise<ApiResult<unknown>>;
    changeMulti: (body: ChangeMultiBody) => Promise<ApiResult<unknown>>;
    remove: (id: string) => Promise<ApiResult<unknown>>;
}

export interface CatalogColumn<T> {
    header: string;
    render: (item: T) => ReactNode;
}

export type UpdateQueryFn = (patch: Partial<Record<keyof AdminListQuery, string | number | undefined>>, resetPage?: boolean) => void;

interface Props<T extends CatalogItem> {
    title: string;
    basePath: string; // ví dụ /admin/topics
    resource: 'topics' | 'singers' | 'songs' | 'albums';
    service: CatalogService<T>;
    createLabel: string;
    nameOf: (item: T) => string;
    extraColumns?: CatalogColumn<T>[];
    deleteConfirm: string;
    searchPlaceholder?: string;
    sortOptions?: SortOption[];
    /** Bộ lọc nâng cao đặc thù từng trang (vd: Chủ đề, Ca sĩ, Album, LRC, Karaoke cho Bài hát) */
    renderFilters?: (query: AdminListQuery, update: UpdateQueryFn) => ReactNode;
    /** Danh sách chip lọc nâng cao đang bật để hiển thị trên thanh ActiveFilterChips */
    extraChips?: (query: AdminListQuery, update: UpdateQueryFn) => FilterChip[];
}

/**
 * Trang danh sách chuẩn doanh nghiệp cho các mục Catalog (Bài hát, Chủ đề, Ca sĩ, Album):
 * - Thanh Filter Toolbar hợp nhất: trạng thái + tìm kiếm live-debounce + sắp xếp tùy biến + bộ lọc nâng cao (collapsible) + lọc khoảng ngày.
 * - ActiveFilterChips + nút xóa toàn bộ bộ lọc + chọn số dòng/trang + hành động hàng loạt + phân trang rút gọn.
 */
export function CatalogListPage<T extends CatalogItem>({
    title,
    basePath,
    resource,
    service,
    createLabel,
    nameOf,
    extraColumns = [],
    deleteConfirm,
    searchPlaceholder = 'Nhập từ khóa tìm kiếm...',
    sortOptions = DEFAULT_SORT_OPTIONS,
    renderFilters,
    extraChips,
}: Props<T>) {
    const { query, update, resetAll, queryKey } = useAdminListParams();
    const { can } = useAdminAuth();
    const toast = useToast();
    const { data, loading, error, pagination, reload, setData } = useFetch(() => service.list(query), [queryKey]);

    const items = useMemo(() => data?.items ?? [], [data]);
    const ids = useMemo(() => items.map((i) => i._id), [items]);
    const multi = useCheckboxMulti(ids);
    const [positions, setPositions] = usePositions(items);

    const perm = (action: 'create' | 'edit' | 'delete') => `${resource}_${action}` as Permission;
    const canEdit = can(perm('edit'));
    const canDelete = can(perm('delete'));

    const customChips = useMemo(() => (extraChips ? extraChips(query, update) : []), [extraChips, query, update]);
    const hasAdvancedActive = !!(customChips.length || query.dateFrom || query.dateTo);
    const [showAdvanced, setShowAdvanced] = useState(hasAdvancedActive);

    const allChips = useMemo<FilterChip[]>(() => {
        const list: FilterChip[] = [];
        if (query.status) {
            list.push({
                key: 'status',
                label: `Trạng thái: ${query.status === 'active' ? 'Hoạt động' : 'Dừng hoạt động'}`,
                onRemove: () => update({ status: undefined }),
            });
        }
        if (query.keyword) {
            list.push({
                key: 'keyword',
                label: `Từ khóa: "${query.keyword}"`,
                onRemove: () => update({ keyword: undefined }),
            });
        }
        list.push(...customChips);
        if (query.dateFrom) {
            list.push({
                key: 'dateFrom',
                label: `Từ ngày: ${query.dateFrom}`,
                onRemove: () => update({ dateFrom: undefined }),
            });
        }
        if (query.dateTo) {
            list.push({
                key: 'dateTo',
                label: `Đến ngày: ${query.dateTo}`,
                onRemove: () => update({ dateTo: undefined }),
            });
        }
        if (query.sortKey && query.sortValue) {
            const opt = sortOptions.find((o) => o.value === `${query.sortKey}-${query.sortValue}`);
            if (opt) {
                list.push({
                    key: 'sort',
                    label: `Sắp xếp: ${opt.label}`,
                    onRemove: () => update({ sortKey: undefined, sortValue: undefined }),
                });
            }
        }
        return list;
    }, [query, customChips, sortOptions, update]);

    const advancedCount = customChips.length + (query.dateFrom ? 1 : 0) + (query.dateTo ? 1 : 0);

    const onToggleStatus = async (item: T) => {
        const next: RecordStatus = item.status === 'active' ? 'inactive' : 'active';
        try {
            await service.changeStatus(item._id, next);
            setData((d) => (d ? { ...d, items: d.items.map((x) => (x._id === item._id ? { ...x, status: next } : x)) } : d));
            toast.success('Cập nhật trạng thái thành công!');
        } catch (e) {
            toast.error(errorMessage(e));
        }
    };

    const onDelete = async (item: T) => {
        if (!window.confirm(deleteConfirm)) return;
        try {
            await service.remove(item._id);
            toast.success('Xóa thành công!');
            reload();
        } catch (e) {
            toast.error(errorMessage(e));
        }
    };

    const onApplyMulti = async (type: ChangeMultiType) => {
        if (!multi.selected.length) {
            window.alert('Vui lòng chọn ít nhất một bản ghi!');
            return;
        }
        if (type === 'delete-all' && !window.confirm(deleteConfirm)) return;
        const payloadIds =
            type === 'change-position' ? multi.selected.map((id) => `${id}-${positions[id] ?? ''}`) : multi.selected;
        try {
            await service.changeMulti({ ids: payloadIds, type });
            toast.success('Cập nhật thành công!');
            multi.clear();
            reload();
        } catch (e) {
            toast.error(errorMessage(e, 'Có lỗi xảy ra!'));
        }
    };

    const offset = pagination ? pagination.limitItems * (pagination.currentPage - 1) : 0;

    return (
        <>
            <div className="d-flex flex-wrap align-items-center justify-content-between mb-3" style={{ gap: 10 }}>
                <div>
                    <h1 className="mb-0">{title}</h1>
                    {pagination && (
                        <div className="small text-muted tabular-nums">
                            Tổng cộng <b>{pagination.totalItems.toLocaleString('vi-VN')}</b> bản ghi
                            {allChips.length > 0 ? ' khớp bộ lọc' : ''}
                        </div>
                    )}
                </div>
                {can(perm('create')) && (
                    <Link to={`${basePath}/create`} className="btn btn-success btn-sm">
                        <i className="fa-solid fa-plus mr-1" aria-hidden="true" />
                        {createLabel}
                    </Link>
                )}
            </div>

            {/* Unified Filter, Search & Sort Toolbar */}
            <div className="card mb-3">
                <div className="card-body py-3">
                    <div className="row align-items-center" style={{ rowGap: 10 }}>
                        <div className="col-lg-4">
                            <FilterStatus items={data?.filterStatus ?? defaultFilter(query.status)} onChange={(status) => update({ status })} />
                        </div>
                        <div className="col-lg-4">
                            <SearchForm
                                keyword={query.keyword}
                                placeholder={searchPlaceholder}
                                onSearch={(keyword) => update({ keyword })}
                            />
                        </div>
                        <div className="col-lg-4 d-flex align-items-center" style={{ gap: 8 }}>
                            <div className="flex-grow-1">
                                <SortSelect
                                    sortKey={query.sortKey}
                                    sortValue={query.sortValue}
                                    options={sortOptions}
                                    onChange={(sortKey, sortValue) => update({ sortKey, sortValue })}
                                />
                            </div>
                            <button
                                type="button"
                                className={`btn btn-sm text-nowrap ${showAdvanced || advancedCount > 0 ? 'btn-primary' : 'btn-outline-secondary'}`}
                                onClick={() => setShowAdvanced((s) => !s)}
                                aria-expanded={showAdvanced}
                            >
                                <i className="fa-solid fa-sliders mr-1" aria-hidden="true" />
                                Bộ lọc{advancedCount > 0 ? ` (${advancedCount})` : ''}
                            </button>
                        </div>
                    </div>

                    {showAdvanced && (
                        <div className="mt-3 pt-3 border-top">
                            <div className="row" style={{ rowGap: 10 }}>
                                {renderFilters?.(query, update)}
                                <div className="col-sm-6 col-md-3 col-lg-2">
                                    <label className="small text-muted mb-1 d-block">Từ ngày tạo</label>
                                    <input
                                        type="date"
                                        className="form-control form-control-sm"
                                        value={query.dateFrom || ''}
                                        onChange={(e) => update({ dateFrom: e.target.value || undefined })}
                                    />
                                </div>
                                <div className="col-sm-6 col-md-3 col-lg-2">
                                    <label className="small text-muted mb-1 d-block">Đến ngày tạo</label>
                                    <input
                                        type="date"
                                        className="form-control form-control-sm"
                                        value={query.dateTo || ''}
                                        onChange={(e) => update({ dateTo: e.target.value || undefined })}
                                    />
                                </div>
                            </div>
                        </div>
                    )}

                    <ActiveFilterChips chips={allChips} onClearAll={resetAll} />
                </div>
            </div>

            <div className="card mb-3">
                <div className="card-header d-flex flex-wrap align-items-center justify-content-between py-2" style={{ gap: 10 }}>
                    <div>
                        {(canEdit || canDelete) && (
                            <ChangeMultiForm
                                onApply={onApplyMulti}
                                allowDelete={canDelete}
                                selectedCount={multi.selected.length}
                            />
                        )}
                    </div>
                    <button
                        type="button"
                        className="btn btn-outline-secondary btn-sm"
                        onClick={reload}
                        title="Làm mới danh sách"
                    >
                        <i className="fa-solid fa-rotate mr-1" aria-hidden="true" />
                        Làm mới
                    </button>
                </div>
                <div className="card-body">
                    <AsyncView
                        loading={loading}
                        error={error}
                        empty={items.length === 0}
                        emptyMessage={allChips.length ? 'Không tìm thấy bản ghi nào khớp bộ lọc hiện tại' : 'Không có bản ghi nào'}
                        onRetry={reload}
                    >
                        <div className="table-responsive">
                            <table className="table table-hover table-sm">
                                <thead>
                                    <tr>
                                        <th>
                                            <input type="checkbox" name="checkall" checked={multi.allChecked} onChange={multi.toggleAll} />
                                        </th>
                                        <th>STT</th>
                                        <th>Hình ảnh</th>
                                        <th>Tiêu đề</th>
                                        {extraColumns.map((c) => (
                                            <th key={c.header}>{c.header}</th>
                                        ))}
                                        <th>Vị trí</th>
                                        <th>Trạng thái</th>
                                        <th>Hành động</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {items.map((item, index) => (
                                        <tr key={item._id}>
                                            <td>
                                                <input
                                                    type="checkbox"
                                                    name="id"
                                                    value={item._id}
                                                    checked={multi.selected.includes(item._id)}
                                                    onChange={() => multi.toggle(item._id)}
                                                />
                                            </td>
                                            <td>{offset + index + 1}</td>
                                            <td>{item.avatar && <img src={item.avatar} alt={nameOf(item)} width={72} />}</td>
                                            <td className="text-truncate" style={{ maxWidth: 180 }} title={nameOf(item)}>
                                                {nameOf(item)}
                                            </td>
                                            {extraColumns.map((c) => (
                                                <td key={c.header} className="text-truncate" style={{ maxWidth: 170 }}>
                                                    {c.render(item)}
                                                </td>
                                            ))}
                                            <td>
                                                <input
                                                    type="number"
                                                    value={positions[item._id] ?? ''}
                                                    style={{ width: 62 }}
                                                    min={1}
                                                    name="position"
                                                    onChange={(e) => setPositions(item._id, e.target.value)}
                                                />
                                            </td>
                                            <td>
                                                <StatusBadge status={item.status} onToggle={canEdit ? () => void onToggleStatus(item) : undefined} />
                                            </td>
                                            <td>
                                                <div className="d-flex flex-wrap" style={{ gap: 4 }}>
                                                    <Link to={`${basePath}/detail/${item._id}`} className="btn btn-secondary btn-sm">
                                                        Chi tiết
                                                    </Link>
                                                    {canEdit && (
                                                        <Link to={`${basePath}/edit/${item._id}`} className="btn btn-warning btn-sm">
                                                            Sửa
                                                        </Link>
                                                    )}
                                                    {canDelete && (
                                                        <button className="btn btn-danger btn-sm" onClick={() => void onDelete(item)}>
                                                            Xóa
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </AsyncView>
                </div>
            </div>

            <Pagination
                pagination={pagination}
                onChange={(page) => update({ page }, false)}
                onLimitChange={(limit) => update({ limit })}
            />
        </>
    );
}

const defaultFilter = (status?: string) =>
    [
        { name: 'Tất cả', status: '' },
        { name: 'Hoạt động', status: 'active' },
        { name: 'Dừng hoạt động', status: 'inactive' },
    ].map((f) => ({ ...f, class: (status || '') === f.status ? 'active' : '' }));

/** Giá trị ô "Vị trí" có thể sửa tại chỗ (dùng cho change-position) */
function usePositions<T extends CatalogItem>(items: T[]) {
    const initial = useMemo(() => Object.fromEntries(items.map((i) => [i._id, i.position != null ? String(i.position) : ''])), [items]);
    const [overrides, setOverrides] = useStateMap();
    const merged = useMemo(() => ({ ...initial, ...overrides }), [initial, overrides]);
    return [merged, setOverrides] as const;
}

function useStateMap() {
    const [map, setMap] = useState<Record<string, string>>({});
    const set = useCallback((id: string, value: string) => setMap((m) => ({ ...m, [id]: value })), []);
    return [map, set] as const;
}
