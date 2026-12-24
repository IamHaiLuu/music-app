import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { AlbumDTO, SingerDTO, TrashResource } from '@shared/types/api';
import { adminService } from '../../../services/admin.service';
import { errorMessage } from '../../../services/http';
import { useFetch } from '../../../hooks/useFetch';
import { usePageTitle } from '../../../hooks/usePageTitle';
import { useToast } from '../../../contexts/ToastContext';
import { useAdminAuth } from '../../../contexts/AdminAuthContext';
import { CatalogListPage } from '../../../components/admin/CatalogListPage';
import { ImageUpload, RichTextEditor, StatusRadios } from '../../../components/admin/FormControls';
import {
    ActiveFilterChips,
    Pagination,
    SearchForm,
    StatusBadge,
    type FilterChip,
    type SortOption,
} from '../../../components/admin/ListControls';
import { AsyncView } from '../../../components/common/AsyncView';
import { SafeHtml } from '../../../components/common/SafeHtml';
import { RequirePermission } from '../../../guards/guards';

const ALBUM_SORT_OPTIONS: SortOption[] = [
    { value: 'position-desc', label: 'Vị trí giảm dần' },
    { value: 'position-asc', label: 'Vị trí tăng dần' },
    { value: 'releaseYear-desc', label: 'Năm phát hành mới nhất' },
    { value: 'releaseYear-asc', label: 'Năm phát hành cũ nhất' },
    { value: 'createdAt-desc', label: 'Mới tạo nhất' },
    { value: 'title-asc', label: 'Tên Album A → Z' },
    { value: 'title-desc', label: 'Tên Album Z → A' },
];

// ===================== Albums CRUD =====================
export function AlbumListPage() {
    usePageTitle('Quản lý Album');
    const { data: opts } = useFetch(() => adminService.songs.formOptions(), []);
    const singerMap = useMemo(() => new Map((opts?.singers || []).map((s) => [s._id, s.fullName])), [opts?.singers]);

    return (
        <RequirePermission permission="albums_view">
            <CatalogListPage<AlbumDTO>
                title="Trang quản lý Album"
                basePath="/admin/albums"
                resource="albums"
                service={adminService.albums}
                createLabel="Thêm Album"
                nameOf={(a) => a.title}
                deleteConfirm="Chuyển album này vào thùng rác?"
                searchPlaceholder="Tìm tên album hoặc tên nghệ sĩ..."
                sortOptions={ALBUM_SORT_OPTIONS}
                renderFilters={(q, update) => (
                    <>
                        <div className="col-sm-6 col-md-4 col-lg-3">
                            <label className="small text-muted mb-1 d-block">Ca sĩ</label>
                            <select
                                className="form-control form-control-sm"
                                value={q.singerId || ''}
                                onChange={(e) => update({ singerId: e.target.value || undefined })}
                            >
                                <option value="">Tất cả ca sĩ</option>
                                <option value="none">Chưa gắn ca sĩ</option>
                                {(opts?.singers || []).map((s) => (
                                    <option key={s._id} value={s._id}>
                                        {s.fullName}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="col-sm-6 col-md-3 col-lg-2">
                            <label className="small text-muted mb-1 d-block">Năm phát hành</label>
                            <input
                                type="number"
                                className="form-control form-control-sm"
                                placeholder="VD: 2026"
                                min={1950}
                                max={2100}
                                value={q.releaseYear || ''}
                                onChange={(e) => update({ releaseYear: e.target.value || undefined })}
                            />
                        </div>
                    </>
                )}
                extraChips={(q, update) => {
                    const chips: FilterChip[] = [];
                    if (q.singerId) {
                        chips.push({
                            key: 'singerId',
                            label: `Ca sĩ: ${q.singerId === 'none' ? 'Chưa gắn' : singerMap.get(q.singerId) || q.singerId}`,
                            onRemove: () => update({ singerId: undefined }),
                        });
                    }
                    if (q.releaseYear) {
                        chips.push({
                            key: 'releaseYear',
                            label: `Năm PH: ${q.releaseYear}`,
                            onRemove: () => update({ releaseYear: undefined }),
                        });
                    }
                    return chips;
                }}
                extraColumns={[
                    { header: 'Ca sĩ', render: (a) => a.infoSinger?.fullName ?? '—' },
                    { header: 'Năm PH', render: (a) => a.releaseYear ?? '—' },
                ]}
            />
        </RequirePermission>
    );
}

export function AlbumFormPage() {
    const { id } = useParams();
    const isEdit = !!id;
    const navigate = useNavigate();
    const toast = useToast();
    usePageTitle(isEdit ? 'Chỉnh sửa Album' : 'Thêm mới Album');

    const [singers, setSingers] = useState<Array<{ _id: string; fullName: string }>>([]);
    const [title, setTitle] = useState('');
    const [singerId, setSingerId] = useState('');
    const [releaseYear, setReleaseYear] = useState(String(new Date().getFullYear()));
    const [description, setDescription] = useState('');
    const [position, setPosition] = useState('');
    const [status, setStatus] = useState('active');
    const [avatar, setAvatar] = useState<File | null>(null);
    const [removeAvatar, setRemoveAvatar] = useState(false);
    const [currentAvatar, setCurrentAvatar] = useState<string | undefined>();
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        const tasks: Promise<unknown>[] = [
            adminService.singers
                .list({ page: 1 })
                .then((r) => setSingers((r.data.items as SingerDTO[]).map((s) => ({ _id: s._id, fullName: s.fullName }))))
                .catch(() => adminService.songs.formOptions().then((r) => setSingers(r.data.singers))),
        ];
        if (id) {
            tasks.push(
                adminService.albums.detail(id).then((r) => {
                    const a = r.data;
                    setTitle(a.title || '');
                    setSingerId(a.singerId || '');
                    setReleaseYear(a.releaseYear ? String(a.releaseYear) : '');
                    setDescription(a.description || '');
                    setPosition(a.position != null ? String(a.position) : '');
                    setStatus(a.status || 'active');
                    setCurrentAvatar(a.avatar);
                })
            );
        }
        Promise.all(tasks)
            .catch((e) => setLoadError(errorMessage(e)))
            .finally(() => setLoading(false));
    }, [id]);

    const onSubmit = async (e: FormEvent) => {
        e.preventDefault();
        const form = new FormData();
        form.append('title', title.trim());
        form.append('singerId', singerId);
        if (releaseYear) form.append('releaseYear', releaseYear);
        form.append('description', description);
        if (position) form.append('position', position);
        form.append('status', status);
        if (avatar) form.append('avatar', avatar);
        else if (removeAvatar) form.append('removeAvatar', 'true');

        setSubmitting(true);
        try {
            if (id) await adminService.albums.update(id, form);
            else await adminService.albums.create(form);
            toast.success(isEdit ? 'Cập nhật album thành công!' : 'Thêm album thành công!');
            navigate('/admin/albums');
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <RequirePermission permission={isEdit ? 'albums_edit' : 'albums_create'}>
            <h1 className="mb-4">{isEdit ? 'Chỉnh sửa Album' : 'Thêm mới Album'}</h1>
            <AsyncView loading={loading} error={loadError}>
                <form onSubmit={onSubmit}>
                    <div className="form-group">
                        <label htmlFor="albumTitle">Tên Album *</label>
                        <input id="albumTitle" type="text" className="form-control" required value={title} onChange={(e) => setTitle(e.target.value)} />
                    </div>
                    <div className="row">
                        <div className="col-md-6">
                            <div className="form-group">
                                <label htmlFor="albumSinger">Ca sĩ</label>
                                <select id="albumSinger" className="form-control" value={singerId} onChange={(e) => setSingerId(e.target.value)}>
                                    <option value="">-- Chọn ca sĩ --</option>
                                    {singers.map((s) => (
                                        <option key={s._id} value={s._id}>
                                            {s.fullName}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        </div>
                        <div className="col-md-6">
                            <div className="form-group">
                                <label htmlFor="releaseYear">Năm phát hành</label>
                                <input id="releaseYear" type="number" className="form-control" min={1950} max={2100} value={releaseYear} onChange={(e) => setReleaseYear(e.target.value)} />
                            </div>
                        </div>
                    </div>
                    <div className="form-group">
                        <label>Mô tả</label>
                        <RichTextEditor id="albumDesc" value={description} onChange={setDescription} height={240} />
                    </div>
                    <ImageUpload
                        label="Ảnh bìa"
                        file={avatar}
                        currentUrl={removeAvatar ? undefined : currentAvatar}
                        onChange={(f) => {
                            setAvatar(f);
                            if (f) setRemoveAvatar(false);
                        }}
                    />
                    {currentAvatar && !avatar && !removeAvatar && (
                        <button type="button" className="btn btn-outline-danger btn-sm mb-3" onClick={() => setRemoveAvatar(true)}>
                            Gỡ ảnh bìa hiện tại
                        </button>
                    )}
                    <div className="form-group">
                        <label>Vị trí</label>
                        <input type="number" className="form-control" min={1} placeholder="Tự động tăng" value={position} onChange={(e) => setPosition(e.target.value)} />
                    </div>
                    <StatusRadios value={status} onChange={setStatus} />
                    <button type="submit" className="btn btn-primary" disabled={submitting}>
                        {isEdit ? 'Cập nhật' : 'Tạo mới'}
                    </button>
                    <Link to="/admin/albums" className="btn btn-secondary ml-2">
                        Quay lại
                    </Link>
                </form>
            </AsyncView>
        </RequirePermission>
    );
}

export function AlbumDetailAdminPage() {
    const { id = '' } = useParams();
    const { data, loading, error, reload } = useFetch(() => adminService.albums.detail(id), [id]);
    usePageTitle(data?.title || 'Chi tiết Album');
    return (
        <RequirePermission permission="albums_view">
            <AsyncView loading={loading} error={error} onRetry={reload}>
                {data && (
                    <div className="account-detail-container">
                        <h1 className="mb-3">{data.title}</h1>
                        {data.avatar && <img src={data.avatar} alt={data.title} style={{ maxWidth: 240 }} className="mb-3" />}
                        <p>
                            Năm phát hành: <b>{data.releaseYear || '—'}</b> · Trạng thái: <StatusBadge status={data.status} />
                        </p>
                        {data.description && <SafeHtml html={data.description} />}
                        <div className="mt-3">
                            <Link to={`/admin/albums/edit/${data._id}`} className="btn btn-warning">
                                Chỉnh sửa
                            </Link>
                            <Link to="/admin/albums" className="btn btn-secondary ml-2">
                                Quay lại
                            </Link>
                        </div>
                    </div>
                )}
            </AsyncView>
        </RequirePermission>
    );
}

// ===================== Comments Moderation =====================
export function CommentListPage() {
    usePageTitle('Quản lý bình luận');
    const toast = useToast();
    const { can } = useAdminAuth();
    const [params, setParams] = useSearchParams();
    const keyword = params.get('keyword') || '';
    const status = params.get('status') || '';
    const type = params.get('type') || '';
    const dateFrom = params.get('dateFrom') || '';
    const dateTo = params.get('dateTo') || '';
    const sort = params.get('sort') || 'newest';
    const limitRaw = parseInt(params.get('limit') || '', 10);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : undefined;
    const page = Math.max(1, parseInt(params.get('page') || '1', 10) || 1);

    const { data, loading, error, pagination, reload } = useFetch(
        () =>
            adminService.comments.list({
                keyword: keyword || undefined,
                status: status || undefined,
                type: type || undefined,
                dateFrom: dateFrom || undefined,
                dateTo: dateTo || undefined,
                sort: sort === 'oldest' ? 'oldest' : undefined,
                limit,
                page,
            }),
        [keyword, status, type, dateFrom, dateTo, sort, limit, page]
    );

    const updateParam = (patch: Record<string, string | number | undefined>) => {
        const next = new URLSearchParams(params);
        Object.entries(patch).forEach(([k, v]) => (v !== undefined && v !== '' ? next.set(k, String(v)) : next.delete(k)));
        if (!('page' in patch)) next.delete('page');
        setParams(next);
    };

    const clearAll = () => {
        const next = new URLSearchParams();
        if (limit) next.set('limit', String(limit));
        setParams(next);
    };

    const chips: FilterChip[] = [
        ...(status
            ? [{ key: 'status', label: `Trạng thái: ${status === 'active' ? 'Hiển thị' : 'Đã ẩn'}`, onRemove: () => updateParam({ status: undefined }) }]
            : []),
        ...(keyword ? [{ key: 'keyword', label: `Từ khóa: "${keyword}"`, onRemove: () => updateParam({ keyword: undefined }) }] : []),
        ...(type
            ? [{ key: 'type', label: `Loại: ${type === 'root' ? 'Bình luận gốc' : 'Phản hồi'}`, onRemove: () => updateParam({ type: undefined }) }]
            : []),
        ...(dateFrom ? [{ key: 'dateFrom', label: `Từ ngày: ${dateFrom}`, onRemove: () => updateParam({ dateFrom: undefined }) }] : []),
        ...(dateTo ? [{ key: 'dateTo', label: `Đến ngày: ${dateTo}`, onRemove: () => updateParam({ dateTo: undefined }) }] : []),
        ...(sort === 'oldest' ? [{ key: 'sort', label: 'Sắp xếp: Cũ nhất trước', onRemove: () => updateParam({ sort: undefined }) }] : []),
    ];

    const onToggle = async (id: string, current: string) => {
        try {
            await adminService.comments.changeStatus(id, current === 'active' ? 'hidden' : 'active');
            toast.success('Đã cập nhật trạng thái bình luận');
            reload();
        } catch (err) {
            toast.error(errorMessage(err));
        }
    };

    const onDelete = async (id: string) => {
        if (!window.confirm('Xóa bình luận này?')) return;
        try {
            await adminService.comments.remove(id);
            toast.success('Đã xóa bình luận');
            reload();
        } catch (err) {
            toast.error(errorMessage(err));
        }
    };

    return (
        <RequirePermission permission="comments_view">
            <div className="mb-3">
                <h1 className="mb-0">Quản lý bình luận</h1>
                {pagination && (
                    <div className="small text-muted tabular-nums">
                        Tổng cộng <b>{pagination.totalItems.toLocaleString('vi-VN')}</b> bình luận
                    </div>
                )}
            </div>
            <div className="card mb-3">
                <div className="card-body py-3">
                    <div className="row align-items-center" style={{ rowGap: 10 }}>
                        <div className="col-lg-3 d-flex flex-wrap" style={{ gap: 6 }}>
                            {[
                                ['', 'Tất cả'],
                                ['active', 'Hiển thị'],
                                ['hidden', 'Đã ẩn'],
                            ].map(([st, label]) => (
                                <button
                                    key={st || 'all'}
                                    type="button"
                                    className={`btn btn-sm btn-outline-success${status === st ? ' active' : ''}`}
                                    onClick={() => updateParam({ status: st })}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>
                        <div className="col-lg-4">
                            <SearchForm
                                keyword={keyword}
                                placeholder="Tìm nội dung, người dùng, bài hát..."
                                onSearch={(kw) => updateParam({ keyword: kw })}
                            />
                        </div>
                        <div className="col-sm-6 col-lg-2">
                            <select
                                className="form-control form-control-sm"
                                value={type}
                                aria-label="Loại bình luận"
                                onChange={(e) => updateParam({ type: e.target.value })}
                            >
                                <option value="">Tất cả loại</option>
                                <option value="root">Bình luận gốc</option>
                                <option value="reply">Phản hồi</option>
                            </select>
                        </div>
                        <div className="col-sm-6 col-lg-3">
                            <select
                                className="form-control form-control-sm"
                                value={sort}
                                aria-label="Sắp xếp"
                                onChange={(e) => updateParam({ sort: e.target.value === 'newest' ? undefined : e.target.value })}
                            >
                                <option value="newest">Mới nhất trước</option>
                                <option value="oldest">Cũ nhất trước</option>
                            </select>
                        </div>
                    </div>

                    <div className="row mt-2 pt-2 border-top" style={{ rowGap: 8 }}>
                        <div className="col-sm-6 col-md-3">
                            <label className="small text-muted mb-1 d-block">Từ ngày</label>
                            <input
                                type="date"
                                className="form-control form-control-sm"
                                value={dateFrom}
                                onChange={(e) => updateParam({ dateFrom: e.target.value })}
                            />
                        </div>
                        <div className="col-sm-6 col-md-3">
                            <label className="small text-muted mb-1 d-block">Đến ngày</label>
                            <input
                                type="date"
                                className="form-control form-control-sm"
                                value={dateTo}
                                onChange={(e) => updateParam({ dateTo: e.target.value })}
                            />
                        </div>
                    </div>

                    <ActiveFilterChips chips={chips} onClearAll={clearAll} />
                </div>
            </div>

            <div className="card mb-3">
                <div className="card-body p-0">
                    <AsyncView
                        loading={loading}
                        error={error}
                        empty={!data?.length}
                        emptyMessage={chips.length ? 'Không có bình luận nào khớp bộ lọc' : 'Chưa có bình luận'}
                        onRetry={reload}
                    >
                        <div className="table-responsive">
                            <table className="table table-hover table-sm mb-0">
                                <thead>
                                    <tr>
                                        <th>Người dùng</th>
                                        <th>Bài hát</th>
                                        <th>Nội dung</th>
                                        <th>Trạng thái</th>
                                        <th>Thời gian</th>
                                        <th>Hành động</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {data?.map((c) => (
                                        <tr key={c._id}>
                                            <td>{c.user?.fullName || '—'}</td>
                                            <td>{c.song?.title || '—'}</td>
                                            <td style={{ maxWidth: 320 }}>
                                                {c.parentId && <span className="badge badge-light mr-1">Phản hồi</span>}
                                                {c.content}
                                            </td>
                                            <td>
                                                <span className={`badge ${c.status === 'active' ? 'badge-success' : 'badge-secondary'}`}>
                                                    {c.status === 'active' ? 'Hiển thị' : 'Đã ẩn'}
                                                </span>
                                            </td>
                                            <td className="small text-nowrap">{c.createdAt ? new Date(c.createdAt).toLocaleString('vi-VN') : ''}</td>
                                            <td className="text-nowrap">
                                                {can('comments_delete') && (
                                                    <>
                                                        <button
                                                            type="button"
                                                            className="btn btn-outline-warning btn-sm mr-1"
                                                            onClick={() => void onToggle(c._id, c.status)}
                                                        >
                                                            {c.status === 'active' ? 'Ẩn' : 'Hiện'}
                                                        </button>
                                                        <button type="button" className="btn btn-danger btn-sm" onClick={() => void onDelete(c._id)}>
                                                            Xóa
                                                        </button>
                                                    </>
                                                )}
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
                onChange={(nextPage) => updateParam({ page: nextPage })}
                onLimitChange={(nextLimit) => updateParam({ limit: nextLimit })}
            />
        </RequirePermission>
    );
}

// ===================== Trash & Restore =====================
const TRASH_LABELS: Record<TrashResource, string> = {
    songs: 'Bài hát',
    topics: 'Chủ đề',
    singers: 'Ca sĩ',
    albums: 'Album',
    accounts: 'Tài khoản Admin',
    users: 'Khách hàng',
    roles: 'Nhóm quyền',
};

export function TrashPage() {
    usePageTitle('Thùng rác & Khôi phục');
    const toast = useToast();
    const [resource, setResource] = useState<TrashResource | ''>('');
    const [keyword, setKeyword] = useState('');
    const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
    const { data, loading, error, reload } = useFetch(
        () => adminService.trash.list({ resource, keyword: keyword || undefined, sort }),
        [resource, keyword, sort]
    );

    const onRestore = async (res: TrashResource, id: string) => {
        try {
            await adminService.trash.restore(res, id);
            toast.success('Đã khôi phục thành công!');
            reload();
        } catch (err) {
            toast.error(errorMessage(err));
        }
    };

    const onPermanent = async (res: TrashResource, id: string) => {
        if (!window.confirm('Xóa vĩnh viễn mục này cùng toàn bộ file media trên MinIO? Không thể hoàn tác!')) return;
        try {
            await adminService.trash.permanentDelete(res, id);
            toast.success('Đã xóa vĩnh viễn!');
            reload();
        } catch (err) {
            toast.error(errorMessage(err));
        }
    };

    const onEmpty = async () => {
        if (!resource) return;
        if (!window.confirm(`Dọn sạch mục "${TRASH_LABELS[resource]}" trong thùng rác và xóa file media trên MinIO?`)) return;
        try {
            const r = await adminService.trash.empty(resource);
            toast.success(r.message);
            reload();
        } catch (err) {
            toast.error(errorMessage(err));
        }
    };

    return (
        <RequirePermission permission="trash">
            <div className="d-flex justify-content-between align-items-center mb-3 flex-wrap" style={{ gap: 10 }}>
                <div>
                    <h1 className="mb-0">Thùng rác &amp; Khôi phục</h1>
                    {data && (
                        <div className="small text-muted tabular-nums">
                            Đang có <b>{data.length}</b> mục trong thùng rác
                        </div>
                    )}
                </div>
                {data && data.length > 0 && (
                    <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => void onEmpty()}
                        disabled={!resource}
                        title={resource ? undefined : 'Chọn một loại dữ liệu cụ thể để dọn sạch'}
                    >
                        <i className="fa-solid fa-trash mr-1" />{' '}
                        {resource ? `Dọn sạch mục ${TRASH_LABELS[resource]}` : 'Chọn loại dữ liệu để dọn sạch'}
                    </button>
                )}
            </div>

            <div className="card mb-3">
                <div className="card-body py-3">
                    <div className="d-flex flex-wrap mb-2" style={{ gap: 6 }}>
                        <button
                            type="button"
                            className={`btn btn-sm ${resource === '' ? 'btn-primary' : 'btn-outline-secondary'}`}
                            onClick={() => setResource('')}
                        >
                            Tất cả
                        </button>
                        {(Object.keys(TRASH_LABELS) as TrashResource[]).map((r) => (
                            <button
                                key={r}
                                type="button"
                                className={`btn btn-sm ${resource === r ? 'btn-primary' : 'btn-outline-secondary'}`}
                                onClick={() => setResource(r)}
                            >
                                {TRASH_LABELS[r]}
                            </button>
                        ))}
                    </div>
                    <div className="row align-items-center" style={{ rowGap: 8 }}>
                        <div className="col-md-8">
                            <SearchForm
                                keyword={keyword}
                                placeholder="Tìm tên, tiêu đề, email trong thùng rác..."
                                onSearch={setKeyword}
                            />
                        </div>
                        <div className="col-md-4">
                            <select
                                className="form-control form-control-sm"
                                value={sort}
                                aria-label="Sắp xếp thùng rác"
                                onChange={(e) => setSort(e.target.value as 'newest' | 'oldest')}
                            >
                                <option value="newest">Xóa gần đây nhất</option>
                                <option value="oldest">Xóa lâu nhất trước</option>
                            </select>
                        </div>
                    </div>
                </div>
            </div>

            <div className="card">
                <div className="card-body p-0">
                    <AsyncView loading={loading} error={error} empty={!data?.length} emptyMessage="Thùng rác trống" onRetry={reload}>
                        <div className="table-responsive">
                            <table className="table table-hover table-sm mb-0">
                                <thead>
                                    <tr>
                                        <th>Loại</th>
                                        <th>Hình ảnh</th>
                                        <th>Tên / Tiêu đề</th>
                                        <th>Thời gian xóa</th>
                                        <th>Hành động</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {data?.map((item) => (
                                        <tr key={`${item.resource}-${item._id}`}>
                                            <td>
                                                <span className="badge badge-info">{TRASH_LABELS[item.resource]}</span>
                                            </td>
                                            <td>{item.avatar && <img src={item.avatar} alt={item.label} width={50} />}</td>
                                            <td>{item.label}</td>
                                            <td className="small text-nowrap">{item.deleteAt ? new Date(item.deleteAt).toLocaleString('vi-VN') : '—'}</td>
                                            <td className="text-nowrap">
                                                <button
                                                    type="button"
                                                    className="btn btn-success btn-sm mr-1"
                                                    onClick={() => void onRestore(item.resource, item._id)}
                                                >
                                                    <i className="fa-solid fa-rotate-left mr-1" /> Khôi phục
                                                </button>
                                                <button
                                                    type="button"
                                                    className="btn btn-danger btn-sm"
                                                    onClick={() => void onPermanent(item.resource, item._id)}
                                                >
                                                    <i className="fa-solid fa-trash mr-1" /> Xóa vĩnh viễn
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </AsyncView>
                </div>
            </div>
        </RequirePermission>
    );
}

// ===================== Audit Logs =====================
const AUDIT_RESOURCE_LABELS: Record<string, string> = {
    songs: 'Bài hát',
    topics: 'Chủ đề',
    singers: 'Ca sĩ',
    albums: 'Album / EP',
    accounts: 'Tài khoản Admin',
    users: 'Khách hàng',
    roles: 'Nhóm quyền',
    comments: 'Bình luận',
    reports: 'Báo cáo vi phạm',
    settings: 'Cài đặt chung',
    trash: 'Thùng rác',
};

const AUDIT_ACTION_LABELS: Record<string, string> = {
    create: 'Tạo mới',
    update: 'Cập nhật',
    status: 'Đổi trạng thái',
    delete: 'Xóa mềm',
    restore: 'Khôi phục',
    permanent_delete: 'Xóa vĩnh viễn',
    permissions: 'Phân quyền',
};

export function AuditLogPage() {
    usePageTitle('Nhật ký thao tác');
    const [params, setParams] = useSearchParams();
    const resource = params.get('resource') || '';
    const action = params.get('action') || '';
    const keyword = params.get('keyword') || '';
    const dateFrom = params.get('dateFrom') || '';
    const dateTo = params.get('dateTo') || '';
    const limitRaw = parseInt(params.get('limit') || '', 10);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : undefined;
    const page = Math.max(1, parseInt(params.get('page') || '1', 10) || 1);

    const { data, loading, error, pagination, reload } = useFetch(
        () =>
            adminService.auditLogs.list({
                resource: resource || undefined,
                action: action || undefined,
                keyword: keyword || undefined,
                dateFrom: dateFrom || undefined,
                dateTo: dateTo || undefined,
                limit,
                page,
            }),
        [resource, action, keyword, dateFrom, dateTo, limit, page]
    );

    const updateParam = (patch: Record<string, string | number | undefined>) => {
        const next = new URLSearchParams(params);
        Object.entries(patch).forEach(([k, v]) => (v !== undefined && v !== '' ? next.set(k, String(v)) : next.delete(k)));
        if (!('page' in patch)) next.delete('page');
        setParams(next);
    };

    const clearAll = () => {
        const next = new URLSearchParams();
        if (limit) next.set('limit', String(limit));
        setParams(next);
    };

    const chips: FilterChip[] = [
        ...(keyword ? [{ key: 'keyword', label: `Từ khóa: "${keyword}"`, onRemove: () => updateParam({ keyword: undefined }) }] : []),
        ...(resource
            ? [{ key: 'resource', label: `Đối tượng: ${AUDIT_RESOURCE_LABELS[resource] || resource}`, onRemove: () => updateParam({ resource: undefined }) }]
            : []),
        ...(action
            ? [{ key: 'action', label: `Hành động: ${AUDIT_ACTION_LABELS[action] || action}`, onRemove: () => updateParam({ action: undefined }) }]
            : []),
        ...(dateFrom ? [{ key: 'dateFrom', label: `Từ ngày: ${dateFrom}`, onRemove: () => updateParam({ dateFrom: undefined }) }] : []),
        ...(dateTo ? [{ key: 'dateTo', label: `Đến ngày: ${dateTo}`, onRemove: () => updateParam({ dateTo: undefined }) }] : []),
    ];

    return (
        <RequirePermission permission="audit_view">
            <div className="mb-3">
                <h1 className="mb-0">Nhật ký thao tác quản trị</h1>
                {pagination && (
                    <div className="small text-muted tabular-nums">
                        Tổng cộng <b>{pagination.totalItems.toLocaleString('vi-VN')}</b> sự kiện
                    </div>
                )}
            </div>
            <div className="card mb-3">
                <div className="card-body py-3">
                    <div className="row align-items-center" style={{ rowGap: 10 }}>
                        <div className="col-lg-4">
                            <SearchForm
                                keyword={keyword}
                                placeholder="Tìm admin, email, chi tiết thao tác, ID..."
                                onSearch={(kw) => updateParam({ keyword: kw })}
                            />
                        </div>
                        <div className="col-sm-6 col-lg-2">
                            <select
                                className="form-control form-control-sm"
                                value={resource}
                                aria-label="Lọc theo đối tượng"
                                onChange={(e) => updateParam({ resource: e.target.value })}
                            >
                                <option value="">Tất cả đối tượng</option>
                                {Object.entries(AUDIT_RESOURCE_LABELS).map(([key, label]) => (
                                    <option key={key} value={key}>
                                        {label}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="col-sm-6 col-lg-2">
                            <select
                                className="form-control form-control-sm"
                                value={action}
                                aria-label="Lọc theo hành động"
                                onChange={(e) => updateParam({ action: e.target.value })}
                            >
                                <option value="">Tất cả hành động</option>
                                {Object.entries(AUDIT_ACTION_LABELS).map(([key, label]) => (
                                    <option key={key} value={key}>
                                        {label}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="col-sm-6 col-lg-2">
                            <input
                                type="date"
                                className="form-control form-control-sm"
                                title="Từ ngày"
                                aria-label="Từ ngày"
                                value={dateFrom}
                                onChange={(e) => updateParam({ dateFrom: e.target.value })}
                            />
                        </div>
                        <div className="col-sm-6 col-lg-2">
                            <input
                                type="date"
                                className="form-control form-control-sm"
                                title="Đến ngày"
                                aria-label="Đến ngày"
                                value={dateTo}
                                onChange={(e) => updateParam({ dateTo: e.target.value })}
                            />
                        </div>
                    </div>
                    <ActiveFilterChips chips={chips} onClearAll={clearAll} />
                </div>
            </div>

            <div className="card mb-3">
                <div className="card-body p-0">
                    <AsyncView
                        loading={loading}
                        error={error}
                        empty={!data?.length}
                        emptyMessage={chips.length ? 'Không có nhật ký nào khớp bộ lọc' : 'Chưa có nhật ký nào'}
                        onRetry={reload}
                    >
                        <div className="table-responsive">
                            <table className="table table-hover table-sm mb-0">
                                <thead>
                                    <tr>
                                        <th>Thời gian</th>
                                        <th>Người thực hiện</th>
                                        <th>Hành động</th>
                                        <th>Đối tượng</th>
                                        <th>Chi tiết</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {data?.map((log) => (
                                        <tr key={log._id}>
                                            <td className="small text-nowrap">{new Date(log.createdAt).toLocaleString('vi-VN')}</td>
                                            <td>
                                                <div>{log.accountName || '—'}</div>
                                                <div className="small text-muted">{log.accountEmail}</div>
                                            </td>
                                            <td>
                                                <span className="badge badge-secondary">{AUDIT_ACTION_LABELS[log.action] || log.action}</span>
                                            </td>
                                            <td>{AUDIT_RESOURCE_LABELS[log.resource] || log.resource}</td>
                                            <td className="small">{log.details || log.resourceId || '—'}</td>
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
                onChange={(nextPage) => updateParam({ page: nextPage })}
                onLimitChange={(nextLimit) => updateParam({ limit: nextLimit })}
            />
        </RequirePermission>
    );
}
