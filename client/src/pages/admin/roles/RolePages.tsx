import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { PERMISSION_GROUPS, type RoleDTO } from '@shared/types/api';
import { adminService } from '../../../services/admin.service';
import { errorMessage } from '../../../services/http';
import { useFetch } from '../../../hooks/useFetch';
import { usePageTitle } from '../../../hooks/usePageTitle';
import { useToast } from '../../../contexts/ToastContext';
import { useAdminAuth } from '../../../contexts/AdminAuthContext';
import { AsyncView } from '../../../components/common/AsyncView';
import { SearchForm } from '../../../components/admin/ListControls';
import { RequirePermission } from '../../../guards/guards';

// ===================== List (port roles/index.pug + tìm kiếm) =====================
export function RoleListPage() {
    usePageTitle('Nhóm quyền');
    const toast = useToast();
    const { can } = useAdminAuth();
    const [keyword, setKeyword] = useState('');
    const { data, loading, error, reload } = useFetch(() => adminService.roles.list(keyword || undefined), [keyword]);
    const records = data ?? [];

    const onDelete = async (role: RoleDTO) => {
        if (!window.confirm('Bạn có chắc chắn muốn xóa nhóm quyền này?')) return;
        try {
            await adminService.roles.remove(role._id);
            toast.success('Xóa thành công!');
            reload();
        } catch (e) {
            toast.error(errorMessage(e, 'Xóa thất bại!'));
        }
    };

    return (
        <RequirePermission permission="roles_view">
            <h1 className="mb-4">Nhóm quyền</h1>
            <div className="card mb-3">
                <div className="card-header">Danh sách</div>
                <div className="card-body">
                    <div className="row mb-3 align-items-center" style={{ rowGap: 8 }}>
                        <div className="col-md-6">
                            <SearchForm
                                keyword={keyword}
                                placeholder="Tìm tên nhóm quyền hoặc mô tả..."
                                onSearch={setKeyword}
                            />
                        </div>
                        <div className="col-md-6 text-right">
                            {can('roles_create') && (
                                <Link to="/admin/roles/create" className="btn btn-success btn-sm">
                                    <i className="fa-solid fa-plus mr-1" aria-hidden="true" /> Thêm nhóm quyền
                                </Link>
                            )}
                        </div>
                    </div>
                    <AsyncView loading={loading} error={error} empty={records.length === 0} emptyMessage="Chưa có nhóm quyền" onRetry={reload}>
                        <table className="table table-hover table-sm">
                            <thead>
                                <tr>
                                    <th>STT</th>
                                    <th>Nhóm quyền</th>
                                    <th>Mô tả ngắn</th>
                                    <th>Số quyền</th>
                                    <th>Hành động</th>
                                </tr>
                            </thead>
                            <tbody>
                                {records.map((item, index) => (
                                    <tr key={item._id}>
                                        <td>{index + 1}</td>
                                        <td>{item.title}</td>
                                        <td>{item.description}</td>
                                        <td>
                                            <span className="badge badge-info">{item.permissions?.length ?? 0} quyền</span>
                                        </td>
                                        <td>
                                            <Link to={`/admin/roles/detail/${item._id}`} className="btn btn-outline-secondary btn-sm">
                                                Chi tiết
                                            </Link>
                                            {can('roles_edit') && (
                                                <Link to={`/admin/roles/edit/${item._id}`} className="btn btn-outline-primary btn-sm ml-1">
                                                    Sửa
                                                </Link>
                                            )}
                                            {can('roles_delete') && (
                                                <button className="btn btn-outline-danger btn-sm ml-1" onClick={() => void onDelete(item)}>
                                                    Xóa
                                                </button>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </AsyncView>
                </div>
            </div>
        </RequirePermission>
    );
}

// ===================== Create / Edit =====================
export function RoleFormPage() {
    const { id } = useParams();
    const isEdit = !!id;
    const navigate = useNavigate();
    const toast = useToast();
    usePageTitle(isEdit ? 'Sửa nhóm quyền' : 'Tạo mới phân quyền');

    const [title, setTitle] = useState('');
    const [description, setDescription] = useState('');
    const [loading, setLoading] = useState(isEdit);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        if (!id) return;
        adminService.roles
            .detail(id)
            .then((r) => {
                setTitle(r.data.title || '');
                setDescription(r.data.description || '');
            })
            .catch((e) => setLoadError(errorMessage(e)))
            .finally(() => setLoading(false));
    }, [id]);

    const onSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setSubmitting(true);
        try {
            const body = { title: title.trim(), description };
            if (id) await adminService.roles.update(id, body);
            else await adminService.roles.create(body);
            toast.success(isEdit ? 'Cập nhật thành công!' : 'Thêm mới thành công!');
            navigate('/admin/roles');
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <RequirePermission permission={isEdit ? 'roles_edit' : 'roles_create'}>
            <h1 className="mb-4">{isEdit ? 'Chỉnh sửa nhóm quyền' : 'Thêm mới nhóm quyền'}</h1>
            <AsyncView loading={loading} error={loadError}>
                <form onSubmit={onSubmit}>
                    <div className="form-group">
                        <label htmlFor="title">Tiêu đề</label>
                        <input type="text" className="form-control" id="title" required value={title} onChange={(e) => setTitle(e.target.value)} />
                    </div>
                    <div className="form-group">
                        <label htmlFor="description">Mô tả</label>
                        <input type="text" className="form-control" id="description" value={description} onChange={(e) => setDescription(e.target.value)} />
                    </div>
                    <div className="form-group">
                        <button type="submit" className="btn btn-primary" disabled={submitting}>
                            {isEdit ? 'Cập nhật' : 'Tạo mới'}
                        </button>
                        <Link to="/admin/roles" className="btn btn-secondary ml-2">
                            Quay lại
                        </Link>
                    </div>
                </form>
            </AsyncView>
        </RequirePermission>
    );
}

// ===================== Detail =====================
export function RoleDetailPage() {
    const { id = '' } = useParams();
    const { data: record, loading, error, reload } = useFetch(() => adminService.roles.detail(id), [id]);
    usePageTitle('Chi tiết Quyền');

    return (
        <RequirePermission permission="roles_view">
            <AsyncView loading={loading} error={error} onRetry={reload}>
                {record && (
                    <div className="role-detail-container">
                        <h1 className="role-title">{record.title}</h1>
                        {record.description && <div className="role-description">{record.description}</div>}
                        <div className="action-buttons mt-3">
                            <Link className="btn btn-edit btn-warning" to={`/admin/roles/edit/${record._id}`}>
                                <i className="fa fa-edit mr-2" />
                                Chỉnh sửa
                            </Link>
                            <Link className="btn btn-back btn-secondary ml-2" to="/admin/roles">
                                <i className="fa fa-arrow-left mr-2" />
                                Quay lại
                            </Link>
                        </div>
                    </div>
                )}
            </AsyncView>
        </RequirePermission>
    );
}

// ===================== Permissions matrix (port roles/permissions.pug + role.js) =====================
export function PermissionsPage() {
    usePageTitle('Phân quyền');
    const toast = useToast();
    const { refresh } = useAdminAuth();
    const { data, loading, error, reload } = useFetch(() => adminService.roles.list(), []);
    const [matrix, setMatrix] = useState<Record<string, string[]>>({});
    const [saving, setSaving] = useState(false);
    const roles = data ?? [];

    useEffect(() => {
        if (data) setMatrix(Object.fromEntries(data.map((r) => [r._id, [...(r.permissions || [])]])));
    }, [data]);

    const toggle = (roleId: string, perm: string) => {
        setMatrix((m) => {
            const list = m[roleId] || [];
            return { ...m, [roleId]: list.includes(perm) ? list.filter((p) => p !== perm) : [...list, perm] };
        });
    };

    const onSave = async () => {
        setSaving(true);
        try {
            await adminService.roles.updatePermissions({
                permissions: roles.map((r) => ({ id: r._id, permissions: matrix[r._id] || [] })),
            });
            toast.success('Cập nhật phân quyền thành công!');
            await refresh();
            reload();
        } catch (e) {
            toast.error(errorMessage(e, 'Cập nhật thất bại!'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <RequirePermission permission="roles_permissions">
            <h1>Phân quyền</h1>
            <AsyncView loading={loading} error={error} empty={roles.length === 0} emptyMessage="Chưa có nhóm quyền" onRetry={reload}>
                <div className="text-right">
                    <button type="button" className="btn btn-outline-primary mb-3" onClick={() => void onSave()} disabled={saving}>
                        {saving && <span className="spinner-border spinner-border-sm mr-2" />}
                        Cập nhật
                    </button>
                </div>
                <table className="table table-hover table-sm">
                    <thead>
                        <tr>
                            <th>Tính năng</th>
                            {roles.map((r) => (
                                <th key={r._id} className="text-center">
                                    {r.title}
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {PERMISSION_GROUPS.map((group) => (
                            <PermissionGroupRows key={group.title} title={group.title} colSpan={roles.length + 1}>
                                {group.items.map((item) => (
                                    <tr key={item.key} data-name={item.key}>
                                        <td>{item.label}</td>
                                        {roles.map((r) => (
                                            <td key={r._id} className="text-center">
                                                <input
                                                    type="checkbox"
                                                    checked={(matrix[r._id] || []).includes(item.key)}
                                                    onChange={() => toggle(r._id, item.key)}
                                                    aria-label={`${r.title} - ${group.title} - ${item.label}`}
                                                />
                                            </td>
                                        ))}
                                    </tr>
                                ))}
                            </PermissionGroupRows>
                        ))}
                    </tbody>
                </table>
            </AsyncView>
        </RequirePermission>
    );
}

function PermissionGroupRows({ title, colSpan, children }: { title: string; colSpan: number; children: React.ReactNode }) {
    return (
        <>
            <tr>
                <td colSpan={colSpan}>
                    <b>{title}</b>
                </td>
            </tr>
            {children}
        </>
    );
}
