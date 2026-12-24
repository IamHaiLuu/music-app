import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { ChangeMultiType, FilterStatusItem, Pagination as PaginationData } from '@shared/types/api';

/** Nút pill lọc trạng thái */
export function FilterStatus({ items, onChange }: { items: FilterStatusItem[]; onChange: (status: string) => void }) {
    return (
        <div className="d-flex flex-wrap align-items-center" style={{ gap: 6 }}>
            {items.map((item) => (
                <button
                    key={item.status || 'all'}
                    type="button"
                    className={`btn btn-sm btn-outline-success ${item.class}`}
                    onClick={() => onChange(item.status)}
                >
                    {item.name}
                </button>
            ))}
        </div>
    );
}

/**
 * Ô tìm kiếm Admin hiện đại:
 * - Gõ tự động tìm sau 350ms (live debounce) + bấm Enter/Tìm để thực thi ngay.
 * - Có nút × xóa nhanh từ khóa bên trong input.
 */
export function SearchForm({
    keyword,
    onSearch,
    placeholder = 'Nhập từ khóa tìm kiếm...',
    debounceMs = 350,
}: {
    keyword?: string;
    onSearch: (keyword: string) => void;
    placeholder?: string;
    debounceMs?: number;
}) {
    const [value, setValue] = useState(keyword || '');
    const onSearchRef = useRef(onSearch);
    onSearchRef.current = onSearch;
    const lastSentRef = useRef((keyword || '').trim());

    useEffect(() => {
        const external = keyword || '';
        setValue(external);
        lastSentRef.current = external.trim();
    }, [keyword]);

    useEffect(() => {
        if (debounceMs <= 0) return;
        const trimmed = value.trim();
        if (trimmed === lastSentRef.current) return;
        const timer = window.setTimeout(() => {
            lastSentRef.current = trimmed;
            onSearchRef.current(trimmed);
        }, debounceMs);
        return () => window.clearTimeout(timer);
    }, [value, debounceMs]);

    const onSubmit = (e: FormEvent) => {
        e.preventDefault();
        const trimmed = value.trim();
        lastSentRef.current = trimmed;
        onSearch(trimmed);
    };

    const onClear = () => {
        setValue('');
        lastSentRef.current = '';
        onSearch('');
    };

    return (
        <form id="form-search" onSubmit={onSubmit} className="w-100">
            <div className="input-group input-group-sm">
                <div className="input-group-prepend">
                    <span className="input-group-text">
                        <i className="fa-solid fa-magnifying-glass" aria-hidden="true" />
                    </span>
                </div>
                <input
                    type="text"
                    placeholder={placeholder}
                    name="keyword"
                    aria-label={placeholder}
                    className="form-control"
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                />
                {value && (
                    <div className="input-group-append">
                        <button
                            type="button"
                            className="btn btn-outline-secondary"
                            onClick={onClear}
                            aria-label="Xóa từ khóa"
                            title="Xóa từ khóa"
                        >
                            <i className="fa-solid fa-xmark" aria-hidden="true" />
                        </button>
                    </div>
                )}
                <div className="input-group-append">
                    <button className="btn btn-success" type="submit">
                        Tìm
                    </button>
                </div>
            </div>
        </form>
    );
}

export interface FilterChip {
    key: string;
    label: string;
    onRemove: () => void;
}

/** Thanh chip hiển thị rõ toàn bộ tiêu chí đang lọc kèm nút gỡ từng mục và Xóa tất cả */
export function ActiveFilterChips({ chips, onClearAll }: { chips: FilterChip[]; onClearAll: () => void }) {
    if (!chips.length) return null;
    return (
        <div className="d-flex flex-wrap align-items-center mt-2 pt-2 border-top" style={{ gap: 6 }}>
            <span className="small text-muted mr-1">
                <i className="fa-solid fa-filter mr-1" aria-hidden="true" />
                Đang lọc:
            </span>
            {chips.map((c) => (
                <span
                    key={c.key}
                    className="badge badge-info d-inline-flex align-items-center py-1 px-2"
                    style={{ gap: 6, fontSize: 12, fontWeight: 500 }}
                >
                    <span>{c.label}</span>
                    <button
                        type="button"
                        onClick={c.onRemove}
                        aria-label={`Bỏ lọc ${c.label}`}
                        style={{
                            border: 'none',
                            background: 'transparent',
                            color: 'inherit',
                            padding: 0,
                            lineHeight: 1,
                            cursor: 'pointer',
                        }}
                    >
                        <i className="fa-solid fa-xmark" aria-hidden="true" />
                    </button>
                </span>
            ))}
            <button type="button" className="btn btn-link btn-sm text-danger p-0 ml-2" onClick={onClearAll}>
                <i className="fa-solid fa-rotate-left mr-1" aria-hidden="true" />
                Xóa tất cả bộ lọc
            </button>
        </div>
    );
}

/** Tạo danh sách số trang rút gọn thông minh: [1, '...', 4, 5, 6, '...', 20] */
function buildPageWindow(current: number, total: number): Array<number | 'ellipsis'> {
    if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
    const out: Array<number | 'ellipsis'> = [1];
    const start = Math.max(2, current - 1);
    const end = Math.min(total - 1, current + 1);
    if (start > 2) out.push('ellipsis');
    for (let i = start; i <= end; i++) out.push(i);
    if (end < total - 1) out.push('ellipsis');
    out.push(total);
    return out;
}

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100];

/**
 * Phân trang rút gọn + tổng số kết quả + tùy chọn số dòng/trang.
 * Tương thích ngược 100% với các trang Client chỉ truyền `pagination` và `onChange`.
 */
export function Pagination({
    pagination,
    onChange,
    onLimitChange,
}: {
    pagination?: PaginationData;
    onChange: (page: number) => void;
    onLimitChange?: (limit: number) => void;
}) {
    if (!pagination) return null;
    const { currentPage, totalPage, totalItems, limitItems } = pagination;
    const showMeta = !!onLimitChange && totalItems > 0;
    if (totalPage <= 1 && !showMeta) return null;

    const from = totalItems === 0 ? 0 : (currentPage - 1) * limitItems + 1;
    const to = Math.min(totalItems, currentPage * limitItems);
    const windowPages = buildPageWindow(currentPage, totalPage);

    return (
        <div className="d-flex flex-wrap align-items-center justify-content-between mt-3" style={{ gap: 12 }}>
            {showMeta ? (
                <div className="d-flex flex-wrap align-items-center small text-muted" style={{ gap: 10 }}>
                    <span className="tabular-nums">
                        Hiển thị <b>{from}–{to}</b> / <b>{totalItems.toLocaleString('vi-VN')}</b> kết quả
                    </span>
                    <label className="d-inline-flex align-items-center mb-0" style={{ gap: 6 }}>
                        <span>Mỗi trang:</span>
                        <select
                            className="form-control form-control-sm"
                            style={{ width: 'auto' }}
                            value={limitItems}
                            aria-label="Số dòng mỗi trang"
                            onChange={(e) => onLimitChange(parseInt(e.target.value, 10))}
                        >
                            {PAGE_SIZE_OPTIONS.map((n) => (
                                <option key={n} value={n}>
                                    {n}
                                </option>
                            ))}
                        </select>
                    </label>
                </div>
            ) : (
                <div />
            )}

            {totalPage > 1 && (
                <nav aria-label="Phân trang">
                    <ul className="pagination pagination-sm mb-0">
                        {currentPage > 1 && (
                            <>
                                <li className="page-item">
                                    <button type="button" className="page-link" onClick={() => onChange(1)} aria-label="Trang đầu">
                                        &laquo;
                                    </button>
                                </li>
                                <li className="page-item">
                                    <button type="button" className="page-link" onClick={() => onChange(currentPage - 1)} aria-label="Trang trước">
                                        &lsaquo;
                                    </button>
                                </li>
                            </>
                        )}
                        {windowPages.map((entry, idx) =>
                            entry === 'ellipsis' ? (
                                <li key={`e-${idx}`} className="page-item disabled">
                                    <span className="page-link">&hellip;</span>
                                </li>
                            ) : (
                                <li key={entry} className={`page-item ${currentPage === entry ? 'active' : ''}`}>
                                    <button type="button" className="page-link" onClick={() => onChange(entry)}>
                                        {entry}
                                    </button>
                                </li>
                            )
                        )}
                        {currentPage < totalPage && (
                            <>
                                <li className="page-item">
                                    <button type="button" className="page-link" onClick={() => onChange(currentPage + 1)} aria-label="Trang sau">
                                        &rsaquo;
                                    </button>
                                </li>
                                <li className="page-item">
                                    <button type="button" className="page-link" onClick={() => onChange(totalPage)} aria-label="Trang cuối">
                                        &raquo;
                                    </button>
                                </li>
                            </>
                        )}
                    </ul>
                </nav>
            )}
        </div>
    );
}

export interface SortOption {
    value: string; // dạng "sortKey-asc" hoặc "sortKey-desc"
    label: string;
}

export const DEFAULT_SORT_OPTIONS: SortOption[] = [
    { value: 'position-desc', label: 'Vị trí giảm dần' },
    { value: 'position-asc', label: 'Vị trí tăng dần' },
    { value: 'createdAt-desc', label: 'Mới nhất' },
    { value: 'createdAt-asc', label: 'Cũ nhất' },
    { value: 'title-asc', label: 'Tiêu đề A → Z' },
    { value: 'title-desc', label: 'Tiêu đề Z → A' },
];

/** Select sắp xếp gọn 1 dòng, hỗ trợ danh sách tiêu chí tùy biến theo từng trang */
export function SortSelect({
    sortKey,
    sortValue,
    onChange,
    options = DEFAULT_SORT_OPTIONS,
    defaultValue,
}: {
    sortKey?: string;
    sortValue?: string;
    onChange: (sortKey?: string, sortValue?: string) => void;
    options?: SortOption[];
    defaultValue?: string;
}) {
    const fallback = defaultValue || options[0]?.value || 'position-desc';
    const current = sortKey && sortValue ? `${sortKey}-${sortValue}` : fallback;

    return (
        <div className="input-group input-group-sm">
            <div className="input-group-prepend">
                <span className="input-group-text" title="Sắp xếp">
                    <i className="fa-solid fa-arrow-down-wide-short" aria-hidden="true" />
                </span>
            </div>
            <select
                className="form-control form-control-sm"
                name="sort"
                aria-label="Sắp xếp danh sách"
                value={options.some((o) => o.value === current) ? current : fallback}
                onChange={(e) => {
                    const val = e.target.value;
                    if (val === fallback) {
                        onChange(undefined, undefined);
                        return;
                    }
                    const [key, dir] = val.split('-');
                    onChange(key, dir);
                }}
            >
                {options.map((o) => (
                    <option key={o.value} value={o.value}>
                        {o.label}
                    </option>
                ))}
            </select>
        </div>
    );
}

/** Port mixin form-change-multi */
export function ChangeMultiForm({
    onApply,
    allowDelete = true,
    selectedCount = 0,
}: {
    onApply: (type: ChangeMultiType) => void;
    allowDelete?: boolean;
    selectedCount?: number;
}) {
    const [type, setType] = useState<ChangeMultiType | ''>('');

    const onSubmit = (e: FormEvent) => {
        e.preventDefault();
        if (!type) return;
        onApply(type);
    };

    return (
        <form onSubmit={onSubmit}>
            <div className="d-flex flex-wrap align-items-center" style={{ gap: 8 }}>
                <select
                    name="type"
                    className="form-control form-control-sm"
                    style={{ width: 'auto', minWidth: 185 }}
                    value={type}
                    onChange={(e) => setType(e.target.value as ChangeMultiType)}
                >
                    <option value="" disabled>
                        -- Hành động hàng loạt --
                    </option>
                    <option value="active">Hoạt động</option>
                    <option value="inactive">Dừng hoạt động</option>
                    {allowDelete && <option value="delete-all">Chuyển vào thùng rác</option>}
                    <option value="change-position">Thay đổi vị trí</option>
                </select>
                <button type="submit" className="btn btn-primary btn-sm" disabled={!type}>
                    Áp dụng{selectedCount > 0 ? ` (${selectedCount})` : ''}
                </button>
            </div>
        </form>
    );
}

/** Badge trạng thái bấm được để đổi active ↔ inactive */
export function StatusBadge({
    status,
    onToggle,
    inactiveLabel = 'Ngừng hoạt động',
}: {
    status?: string;
    onToggle?: () => void;
    inactiveLabel?: string;
}) {
    const active = status === 'active';
    const cls = `badge ${active ? 'badge-success' : 'badge-danger'}`;
    const label = active ? 'Hoạt động' : inactiveLabel;
    if (!onToggle) return <span className={cls}>{label}</span>;
    return (
        <a
            href="#"
            className={cls}
            onClick={(e) => {
                e.preventDefault();
                onToggle();
            }}
        >
            {label}
        </a>
    );
}
