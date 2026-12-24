import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { AccountDTO, RecordStatus, RoleDTO, UserDTO } from '@shared/types/api';
import { adminService } from '../../../services/admin.service';
import { errorMessage, type ApiResult } from '../../../services/http';
import { useFetch } from '../../../hooks/useFetch';
import { usePageTitle } from '../../../hooks/usePageTitle';
import { useToast } from '../../../contexts/ToastContext';
import { useAdminAuth } from '../../../contexts/AdminAuthContext';
import { ImageUpload, StatusRadios } from '../../../components/admin/FormControls';
import {
    ActiveFilterChips,
    Pagination,
    SearchForm,
    SortSelect,
    StatusBadge,
    type FilterChip,
    type SortOption,
} from '../../../components/admin/ListControls';
import { AsyncView } from '../../../components/common/AsyncView';
import { RequirePermission } from '../../../guards/guards';

type Kind = 'accounts' | 'users';
type Person = AccountDTO | UserDTO;

const CONFIG = {
    accounts: {
        service: adminService.accounts,
        basePath: '/admin/accounts',
        listTitle: 'Tài Khoản Admin',
        createTitle: 'Thêm mới tài khoản',
        withRole: true,
    },
    users: {
        service: adminService.users,
        basePath: '/admin/users',
        listTitle: 'Tài khoản khách hàng',
        createTitle: 'Thêm tài khoản',
        withRole: false,
    },
};

const PERSON_SORT_OPTIONS: SortOption[] = [
    { value: 'createdAt-desc', label: 'Mới tạo nhất' },
    { value: 'createdAt-asc', label: 'Cũ nhất' },
    { value: 'fullName-asc', label: 'Họ tên A → Z' },
    { value: 'fullName-desc', label: 'Họ tên Z → A' },
    { value: 'email-asc', label: 'Email A → Z' },
    { value: 'email-desc', label: 'Email Z → A' },
];

// ===================== List (search, lọc nâng cao theo role/emailVerified/authProvider/ngày, sort, limit, pagination) =====================
function makeList(kind: Kind) {
    return function ListPage() {
        const c = CONFIG[kind];
        usePageTitle(c.listTitle);
        const toast = useToast();
        const { can } = useAdminAuth();
        const [params, setParams] = useSearchParams();
        const keyword = params.get('keyword') || '';
        const status = params.get('status') || '';
        const roleId = params.get('role_id') || '';
        const emailVerified = params.get('emailVerified') || '';
        const authProvider = params.get('authProvider') || '';
        const dateFrom = params.get('dateFrom') || '';
        const dateTo = params.get('dateTo') || '';
        const sortKey = params.get('sortKey') || undefined;
        const rawSortVal = params.get('sortValue');
        const sortValue = rawSortVal === 'asc' || rawSortVal === 'desc' ? rawSortVal : undefined;
        const limitRaw = parseInt(params.get('limit') || '', 10);
        const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : undefined;
        const page = Math.max(1, parseInt(params.get('page') || '1', 10) || 1);

        const { data: roles } = useFetch<RoleDTO[]>(
            () => (c.withRole ? adminService.roles.list() : Promise.resolve({ data: [], message: '' })),
            [c.withRole]
        );
        const roleMap = useMemo(() => new Map((roles || []).map((r) => [r._id, r.title])), [roles]);

        const { data, loading, error, pagination, reload, setData } = useFetch<Person[]>(
            () =>
                c.service.list({
                    keyword: keyword || undefined,
                    status: status || undefined,
                    role_id: c.withRole ? roleId || undefined : undefined,
                    emailVerified: !c.withRole ? emailVerified || undefined : undefined,
                    authProvider: !c.withRole ? authProvider || undefined : undefined,
                    dateFrom: dateFrom || undefined,
                    dateTo: dateTo || undefined,
                    sortKey,
                    sortValue,
                    limit,
                    page,
                }) as Promise<ApiResult<Person[]>>,
            [keyword, status, roleId, emailVerified, authProvider, dateFrom, dateTo, sortKey, sortValue, limit, page]
        );
        const records = data ?? [];
        const canEdit = can(`${kind}_edit`);

        const advCount =
            (c.withRole ? (roleId ? 1 : 0) : (emailVerified ? 1 : 0) + (authProvider ? 1 : 0)) +
            (dateFrom ? 1 : 0) +
            (dateTo ? 1 : 0);
        const [showAdvanced, setShowAdvanced] = useState(advCount > 0);

        const updateParam = (patch: Record<string, string | number | undefined>) => {
            const next = new URLSearchParams(params);
            Object.entries(patch).forEach(([k, v]) => {
                if (v === undefined || v === '') next.delete(k);
                else next.set(k, String(v));
            });
            if (!('page' in patch)) next.delete('page');
            setParams(next);
        };

        const clearAll = () => {
            const next = new URLSearchParams();
            if (limit) next.set('limit', String(limit));
            setParams(next);
        };

        const chips = useMemo<FilterChip[]>(() => {
            const list: FilterChip[] = [];
            if (status) {
                list.push({
                    key: 'status',
                    label: `Trạng thái: ${status === 'active' ? 'Hoạt động' : 'Dừng hoạt động'}`,
                    onRemove: () => updateParam({ status: undefined }),
                });
            }
            if (keyword) {
                list.push({ key: 'keyword', label: `Từ khóa: "${keyword}"`, onRemove: () => updateParam({ keyword: undefined }) });
            }
            if (c.withRole && roleId) {
                list.push({
                    key: 'role_id',
                    label: `Nhóm quyền: ${roleId === 'none' ? 'Chưa gán quyền' : roleMap.get(roleId) || roleId}`,
                    onRemove: () => updateParam({ role_id: undefined }),
                });
            }
            if (!c.withRole && emailVerified) {
                list.push({
                    key: 'emailVerified',
                    label: `Email: ${emailVerified === 'yes' ? 'Đã xác thực' : 'Chưa xác thực'}`,
                    onRemove: () => updateParam({ emailVerified: undefined }),
                });
            }
            if (!c.withRole && authProvider) {
                list.push({
                    key: 'authProvider',
                    label: `Đăng nhập: ${authProvider === 'google' ? 'Google' : 'Tài khoản thường'}`,
                    onRemove: () => updateParam({ authProvider: undefined }),
                });
            }
            if (dateFrom) list.push({ key: 'dateFrom', label: `Từ ngày: ${dateFrom}`, onRemove: () => updateParam({ dateFrom: undefined }) });
            if (dateTo) list.push({ key: 'dateTo', label: `Đến ngày: ${dateTo}`, onRemove: () => updateParam({ dateTo: undefined }) });
            if (sortKey && sortValue) {
                const opt = PERSON_SORT_OPTIONS.find((o) => o.value === `${sortKey}-${sortValue}`);
                if (opt) list.push({ key: 'sort', label: `Sắp xếp: ${opt.label}`, onRemove: () => updateParam({ sortKey: undefined, sortValue: undefined }) });
            }
            return list;
            // eslint-disable-next-line react-hooks/exhaustive-deps
        }, [status, keyword, roleId, emailVerified, authProvider, dateFrom, dateTo, sortKey, sortValue, roleMap]);

        const onToggle = async (item: Person) => {
            const next: RecordStatus = item.status === 'active' ? 'inactive' : 'active';
            try {
                await c.service.changeStatus(item._id, next);
                setData((list) => (list ? list.map((x) => (x._id === item._id ? { ...x, status: next } : x)) : list));
                toast.success('Cập nhật trạng thái thành công!');
            } catch (e) {
                toast.error(errorMessage(e));
            }
        };

        const onDelete = async (item: Person) => {
            if (!window.confirm('Chuyển tài khoản này vào thùng rác?')) return;
            try {
                await c.service.remove(item._id);
                toast.success('Đã chuyển vào thùng rác!');
                reload();
            } catch (e) {
                toast.error(errorMessage(e));
            }
        };

        return (
            <RequirePermission permission={`${kind}_view`}>
                <div className="d-flex flex-wrap align-items-center justify-content-between mb-3" style={{ gap: 10 }}>
                    <div>
                        <h1 className="mb-0">{c.listTitle}</h1>
                        {pagination && (
                            <div className="small text-muted tabular-nums">
                                Tổng cộng <b>{pagination.totalItems.toLocaleString('vi-VN')}</b> tài khoản
                                {chips.length > 0 ? ' khớp bộ lọc' : ''}
                            </div>
                        )}
                    </div>
                    {can(`${kind}_create`) && (
                        <Link to={`${c.basePath}/create`} className="btn btn-success btn-sm">
                            <i className="fa-solid fa-plus mr-1" aria-hidden="true" /> Thêm mới
                        </Link>
                    )}
                </div>

                <div className="card mb-3">
                    <div className="card-body py-3">
                        <div className="row align-items-center" style={{ rowGap: 10 }}>
                            <div className="col-lg-4 d-flex flex-wrap" style={{ gap: 6 }}>
                                {[
                                    ['', 'Tất cả'],
                                    ['active', 'Hoạt động'],
                                    ['inactive', 'Dừng hoạt động'],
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
                                    placeholder="Tìm họ tên, email, số điện thoại..."
                                    onSearch={(kw) => updateParam({ keyword: kw })}
                                />
                            </div>
                            <div className="col-lg-4 d-flex align-items-center" style={{ gap: 8 }}>
                                <div className="flex-grow-1">
                                    <SortSelect
                                        sortKey={sortKey}
                                        sortValue={sortValue}
                                        options={PERSON_SORT_OPTIONS}
                                        defaultValue="createdAt-desc"
                                        onChange={(k, v) => updateParam({ sortKey: k, sortValue: v })}
                                    />
                                </div>
                                <button
                                    type="button"
                                    className={`btn btn-sm text-nowrap ${showAdvanced || advCount > 0 ? 'btn-primary' : 'btn-outline-secondary'}`}
                                    onClick={() => setShowAdvanced((s) => !s)}
                                >
                                    <i className="fa-solid fa-sliders mr-1" aria-hidden="true" />
                                    Bộ lọc{advCount > 0 ? ` (${advCount})` : ''}
                                </button>
                            </div>
                        </div>

                        {showAdvanced && (
                            <div className="mt-3 pt-3 border-top">
                                <div className="row" style={{ rowGap: 10 }}>
                                    {c.withRole ? (
                                        <div className="col-sm-6 col-md-4">
                                            <label className="small text-muted mb-1 d-block">Nhóm quyền</label>
                                            <select
                                                className="form-control form-control-sm"
                                                value={roleId}
                                                onChange={(e) => updateParam({ role_id: e.target.value })}
                                            >
                                                <option value="">Tất cả nhóm quyền</option>
                                                <option value="none">Chưa gán nhóm quyền</option>
                                                {(roles || []).map((r) => (
                                                    <option key={r._id} value={r._id}>
                                                        {r.title}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>
                                    ) : (
                                        <>
                                            <div className="col-sm-6 col-md-3">
                                                <label className="small text-muted mb-1 d-block">Xác thực Email</label>
                                                <select
                                                    className="form-control form-control-sm"
                                                    value={emailVerified}
                                                    onChange={(e) => updateParam({ emailVerified: e.target.value })}
                                                >
                                                    <option value="">Tất cả</option>
                                                    <option value="yes">Đã xác thực</option>
                                                    <option value="no">Chưa xác thực</option>
                                                </select>
                                            </div>
                                            <div className="col-sm-6 col-md-3">
                                                <label className="small text-muted mb-1 d-block">Phương thức đăng nhập</label>
                                                <select
                                                    className="form-control form-control-sm"
                                                    value={authProvider}
                                                    onChange={(e) => updateParam({ authProvider: e.target.value })}
                                                >
                                                    <option value="">Tất cả</option>
                                                    <option value="google">Google OAuth</option>
                                                    <option value="local">Tài khoản thường</option>
                                                </select>
                                            </div>
                                        </>
                                    )}
                                    <div className="col-sm-6 col-md-3">
                                        <label className="small text-muted mb-1 d-block">Từ ngày tạo</label>
                                        <input
                                            type="date"
                                            className="form-control form-control-sm"
                                            value={dateFrom}
                                            onChange={(e) => updateParam({ dateFrom: e.target.value })}
                                        />
                                    </div>
                                    <div className="col-sm-6 col-md-3">
                                        <label className="small text-muted mb-1 d-block">Đến ngày tạo</label>
                                        <input
                                            type="date"
                                            className="form-control form-control-sm"
                                            value={dateTo}
                                            onChange={(e) => updateParam({ dateTo: e.target.value })}
                                        />
                                    </div>
                                </div>
                            </div>
                        )}

                        <ActiveFilterChips chips={chips} onClearAll={clearAll} />
                    </div>
                </div>

                <div className="card mb-3">
                    <div className="card-body">
                        <AsyncView
                            loading={loading}
                            error={error}
                            empty={records.length === 0}
                            emptyMessage={chips.length ? 'Không tìm thấy tài khoản khớp bộ lọc' : 'Chưa có tài khoản'}
                            onRetry={reload}
                        >
                            <div className="table-responsive">
                                <table className="table table-hover table-sm">
                                    <thead>
                                        <tr>
                                            <th>STT</th>
                                            <th>Avatar</th>
                                            <th>Họ Tên</th>
                                            {c.withRole ? <th>Phân quyền</th> : <th>Xác thực</th>}
                                            <th>Email</th>
                                            <th>Trạng thái</th>
                                            <th>Hành động</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {records.map((item, index) => (
                                            <tr key={item._id}>
                                                <td>{((pagination?.currentPage || 1) - 1) * (pagination?.limitItems || 20) + index + 1}</td>
                                                <td>{item.avatar && <img src={item.avatar} alt={item.fullName} width={56} />}</td>
                                                <td>{item.fullName}</td>
                                                {c.withRole ? (
                                                    <td>{(item as AccountDTO).role?.title ?? '—'}</td>
                                                ) : (
                                                    <td>
                                                        <span className={`badge ${(item as UserDTO).emailVerified ? 'badge-success' : 'badge-secondary'} mr-1`}>
                                                            {(item as UserDTO).emailVerified ? 'Đã xác thực' : 'Chưa xác thực'}
                                                        </span>
                                                    </td>
                                                )}
                                                <td>{item.email}</td>
                                                <td>
                                                    <StatusBadge status={item.status} onToggle={canEdit ? () => void onToggle(item) : undefined} />
                                                </td>
                                                <td>
                                                    <div className="d-flex flex-wrap" style={{ gap: 4 }}>
                                                        <Link to={`${c.basePath}/detail/${item._id}`} className="btn btn-outline-secondary btn-sm">
                                                            Chi tiết
                                                        </Link>
                                                        {canEdit && (
                                                            <Link to={`${c.basePath}/edit/${item._id}`} className="btn btn-outline-warning btn-sm">
                                                                Sửa
                                                            </Link>
                                                        )}
                                                        {can(`${kind}_delete`) && (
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
                    onChange={(nextPage) => updateParam({ page: nextPage })}
                    onLimitChange={(nextLimit) => updateParam({ limit: nextLimit })}
                />
            </RequirePermission>
        );
    };
}

// ===================== Create / Edit =====================
function makeForm(kind: Kind) {
    return function FormPage() {
        const c = CONFIG[kind];
        const { id } = useParams();
        const isEdit = !!id;
        const navigate = useNavigate();
        const toast = useToast();
        usePageTitle(isEdit ? 'Chỉnh sửa tài khoản' : c.createTitle);

        const [fullName, setFullName] = useState('');
        const [email, setEmail] = useState('');
        const [password, setPassword] = useState('');
        const [phone, setPhone] = useState('');
        const [roleId, setRoleId] = useState('');
        const [status, setStatus] = useState('active');
        const [avatar, setAvatar] = useState<File | null>(null);
        const [removeAvatar, setRemoveAvatar] = useState(false);
        const [currentAvatar, setCurrentAvatar] = useState<string | undefined>();
        const [roles, setRoles] = useState<RoleDTO[]>([]);
        const [loading, setLoading] = useState(true);
        const [loadError, setLoadError] = useState<string | null>(null);
        const [submitting, setSubmitting] = useState(false);

        useEffect(() => {
            const tasks: Promise<unknown>[] = [];
            if (c.withRole) tasks.push(adminService.roles.list().then((r) => setRoles(r.data)));
            if (id) {
                tasks.push(
                    c.service.detail(id).then((r) => {
                        const d = r.data as Person;
                        setFullName(d.fullName || '');
                        setEmail(d.email || '');
                        setPhone(d.phone || '');
                        setStatus(d.status || 'active');
                        setRoleId((d as AccountDTO).role_id || '');
                        setCurrentAvatar(d.avatar);
                    })
                );
            }
            Promise.all(tasks)
                .catch((e) => setLoadError(errorMessage(e)))
                .finally(() => setLoading(false));
        }, [id, c]);

        const onSubmit = async (e: FormEvent) => {
            e.preventDefault();
            const form = new FormData();
            form.append('fullName', fullName.trim());
            form.append('email', email.trim());
            if (password) form.append('password', password);
            form.append('phone', phone);
            if (c.withRole) form.append('role_id', roleId);
            form.append('status', status);
            if (avatar) form.append('avatar', avatar);
            else if (removeAvatar) form.append('removeAvatar', 'true');

            setSubmitting(true);
            try {
                if (id) await c.service.update(id, form);
                else await c.service.create(form);
                toast.success(isEdit ? 'Cập nhật thành công!' : 'Thêm mới thành công!');
                navigate(c.basePath);
            } catch (err) {
                toast.error(errorMessage(err));
            } finally {
                setSubmitting(false);
            }
        };

        return (
            <RequirePermission permission={`${kind}_${isEdit ? 'edit' : 'create'}`}>
                <div className="account-detail-container">
                    <h1 className="mb-4">{isEdit ? 'Chỉnh sửa tài khoản' : c.createTitle}</h1>
                    <AsyncView loading={loading} error={loadError}>
                        <form onSubmit={onSubmit} className="account-edit-form">
                            <div className="form-group">
                                <label htmlFor="fullName">Họ tên *</label>
                                <input type="text" className="form-control" id="fullName" required value={fullName} onChange={(e) => setFullName(e.target.value)} />
                            </div>
                            <div className="form-group">
                                <label htmlFor="email">Email *</label>
                                <input type="email" className="form-control" id="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
                            </div>
                            <div className="form-group">
                                <label htmlFor="password">Mật khẩu {isEdit ? '' : '* (tối thiểu 6 ký tự)'}</label>
                                <input
                                    type="password"
                                    className="form-control"
                                    id="password"
                                    required={!isEdit}
                                    minLength={password ? 6 : undefined}
                                    placeholder={isEdit ? 'Nhập mật khẩu mới (bỏ trống nếu không đổi)' : ''}
                                    value={password}
                                    onChange={(e) => setPassword(e.target.value)}
                                    autoComplete="new-password"
                                />
                            </div>
                            <div className="form-group">
                                <label htmlFor="phone">Số điện thoại</label>
                                <input type="text" className="form-control" id="phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
                            </div>
                            <ImageUpload
                                label="Avatar"
                                file={avatar}
                                currentUrl={removeAvatar ? undefined : currentAvatar}
                                onChange={(f) => {
                                    setAvatar(f);
                                    if (f) setRemoveAvatar(false);
                                }}
                            />
                            {currentAvatar && !avatar && !removeAvatar && (
                                <button type="button" className="btn btn-outline-danger btn-sm mb-3" onClick={() => setRemoveAvatar(true)}>
                                    Gỡ ảnh hiện tại
                                </button>
                            )}
                            {c.withRole && (
                                <div className="form-group role-section">
                                    <label htmlFor="role_id" className="role-title">
                                        Phân quyền
                                    </label>
                                    <select id="role_id" className="form-control" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
                                        <option value="">Chọn nhóm quyền</option>
                                        {roles.map((r) => (
                                            <option key={r._id} value={r._id}>
                                                {r.title}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            )}
                            <StatusRadios value={status} onChange={setStatus} />
                            <div className="action-buttons">
                                <button type="submit" className={`btn ${isEdit ? 'btn-warning' : 'btn-primary'}`} disabled={submitting}>
                                    {submitting && <span className="spinner-border spinner-border-sm mr-2" />}
                                    {isEdit ? 'Cập nhật' : 'Tạo mới'}
                                </button>
                                <Link to={c.basePath} className="btn btn-secondary ml-2">
                                    Quay lại
                                </Link>
                            </div>
                        </form>
                    </AsyncView>
                </div>
            </RequirePermission>
        );
    };
}

// ===================== Detail =====================
export function PersonDetail({ record, basePath, canEdit }: { record: Person; basePath?: string; canEdit?: boolean }) {
    const role = (record as AccountDTO).role;
    return (
        <div className="account-detail-container">
            <h1 className="mb-4">{record.fullName}</h1>
            <p className="mb-4">
                Email: <b>{record.email}</b>
            </p>
            {record.phone && (
                <p className="mb-4">
                    Số điện thoại: <b>{record.phone}</b>
                </p>
            )}
            {record.avatar && (
                <div className="avatar-section">
                    <img src={record.avatar} alt={record.fullName} style={{ maxWidth: 200 }} />
                </div>
            )}
            {record.status && (
                <div className="status-section">
                    <span className="status-label">Trạng thái: </span>
                    <StatusBadge status={record.status} inactiveLabel="Dừng hoạt động" />
                </div>
            )}
            {role && (
                <div className="role-section">
                    <p className="role-title">
                        Phân quyền: <b>{role.title}</b>
                    </p>
                    {role.permissions?.length > 0 && (
                        <ul className="permissions-list">
                            {role.permissions.map((p) => (
                                <li key={p} className="permission-item">
                                    {p}
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}
            {basePath && (
                <div className="action-buttons">
                    {canEdit && (
                        <Link to={`${basePath}/edit/${record._id}`} className="btn btn-warning">
                            <i className="fa fa-edit mr-2" />
                            Chỉnh sửa
                        </Link>
                    )}
                    <Link to={basePath} className="btn btn-secondary ml-2">
                        Quay lại
                    </Link>
                </div>
            )}
        </div>
    );
}

function makeDetail(kind: Kind) {
    return function DetailPage() {
        const c = CONFIG[kind];
        const { id = '' } = useParams();
        const { can } = useAdminAuth();
        const { data, loading, error, reload } = useFetch(() => c.service.detail(id) as Promise<{ data: Person; message: string }>, [id]);
        usePageTitle('Chi tiết tài khoản');
        return (
            <RequirePermission permission={`${kind}_view`}>
                <AsyncView loading={loading} error={error} onRetry={reload}>
                    {data && <PersonDetail record={data} basePath={c.basePath} canEdit={can(`${kind}_edit`)} />}
                </AsyncView>
            </RequirePermission>
        );
    };
}

// ===================== [/admin/my-account] Admin tự sửa hồ sơ & đổi mật khẩu =====================
export function MyAccountPage() {
    const { me, refresh } = useAdminAuth();
    const toast = useToast();
    usePageTitle('Tài khoản của tôi');

    const [fullName, setFullName] = useState(me?.account.fullName || '');
    const [phone, setPhone] = useState(me?.account.phone || '');
    const [avatar, setAvatar] = useState<File | null>(null);
    const [removeAvatar, setRemoveAvatar] = useState(false);
    const [savingProfile, setSavingProfile] = useState(false);

    const [pw, setPw] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
    const [savingPw, setSavingPw] = useState(false);

    useEffect(() => {
        if (me) {
            setFullName(me.account.fullName || '');
            setPhone(me.account.phone || '');
        }
    }, [me]);

    if (!me) return null;

    const onUpdateProfile = async (e: FormEvent) => {
        e.preventDefault();
        setSavingProfile(true);
        try {
            const fd = new FormData();
            fd.append('fullName', fullName.trim());
            fd.append('phone', phone.trim());
            if (avatar) fd.append('avatar', avatar);
            else if (removeAvatar) fd.append('removeAvatar', 'true');
            await adminService.auth.updateMe(fd);
            await refresh();
            setAvatar(null);
            setRemoveAvatar(false);
            toast.success('Cập nhật hồ sơ thành công');
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setSavingProfile(false);
        }
    };

    const onChangePassword = async (e: FormEvent) => {
        e.preventDefault();
        if (pw.newPassword !== pw.confirmPassword) {
            toast.error('Mật khẩu xác nhận không khớp!');
            return;
        }
        setSavingPw(true);
        try {
            await adminService.auth.changePassword(pw);
            setPw({ currentPassword: '', newPassword: '', confirmPassword: '' });
            toast.success('Đổi mật khẩu thành công');
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setSavingPw(false);
        }
    };

    return (
        <div className="row">
            <div className="col-lg-7 mb-4">
                <div className="card">
                    <div className="card-header font-weight-bold">Thông tin tài khoản quản trị</div>
                    <div className="card-body">
                        <form onSubmit={onUpdateProfile}>
                            <div className="form-group">
                                <label>Email</label>
                                <input type="email" className="form-control" value={me.account.email} disabled />
                            </div>
                            <div className="form-group">
                                <label>Nhóm quyền</label>
                                <input type="text" className="form-control" value={me.role?.title || (me.isSuperAdmin ? 'Super Admin' : '—')} disabled />
                            </div>
                            <div className="form-group">
                                <label>Họ tên *</label>
                                <input type="text" className="form-control" required value={fullName} onChange={(e) => setFullName(e.target.value)} />
                            </div>
                            <div className="form-group">
                                <label>Số điện thoại</label>
                                <input type="text" className="form-control" value={phone} onChange={(e) => setPhone(e.target.value)} />
                            </div>
                            <ImageUpload
                                label="Avatar"
                                file={avatar}
                                currentUrl={removeAvatar ? undefined : me.account.avatar}
                                onChange={(f) => {
                                    setAvatar(f);
                                    if (f) setRemoveAvatar(false);
                                }}
                            />
                            {me.account.avatar && !avatar && !removeAvatar && (
                                <button type="button" className="btn btn-outline-danger btn-sm mb-3" onClick={() => setRemoveAvatar(true)}>
                                    Gỡ ảnh hiện tại
                                </button>
                            )}
                            <div>
                                <button type="submit" className="btn btn-primary" disabled={savingProfile}>
                                    Lưu thay đổi
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            </div>
            <div className="col-lg-5 mb-4">
                <div className="card">
                    <div className="card-header font-weight-bold">Đổi mật khẩu</div>
                    <div className="card-body">
                        <form onSubmit={onChangePassword}>
                            <div className="form-group">
                                <label>Mật khẩu hiện tại</label>
                                <input
                                    type="password"
                                    className="form-control"
                                    required
                                    value={pw.currentPassword}
                                    onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })}
                                />
                            </div>
                            <div className="form-group">
                                <label>Mật khẩu mới (tối thiểu 6 ký tự)</label>
                                <input
                                    type="password"
                                    className="form-control"
                                    required
                                    minLength={6}
                                    value={pw.newPassword}
                                    onChange={(e) => setPw({ ...pw, newPassword: e.target.value })}
                                />
                            </div>
                            <div className="form-group">
                                <label>Xác nhận mật khẩu mới</label>
                                <input
                                    type="password"
                                    className="form-control"
                                    required
                                    minLength={6}
                                    value={pw.confirmPassword}
                                    onChange={(e) => setPw({ ...pw, confirmPassword: e.target.value })}
                                />
                            </div>
                            <button type="submit" className="btn btn-warning" disabled={savingPw}>
                                Đổi mật khẩu
                            </button>
                        </form>
                    </div>
                </div>
            </div>
        </div>
    );
}

export const AccountListPage = makeList('accounts');
export const AccountFormPage = makeForm('accounts');
export const AccountDetailPage = makeDetail('accounts');
export const UserListPage = makeList('users');
export const UserFormPage = makeForm('users');
export const UserDetailPage = makeDetail('users');
