import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { SingerDTO, TopicDTO } from '@shared/types/api';
import { adminService } from '../../../services/admin.service';
import { errorMessage, type ApiResult } from '../../../services/http';
import { useFetch } from '../../../hooks/useFetch';
import { usePageTitle } from '../../../hooks/usePageTitle';
import { useToast } from '../../../contexts/ToastContext';
import { CatalogListPage } from '../../../components/admin/CatalogListPage';
import { ImageUpload, RichTextEditor, StatusRadios } from '../../../components/admin/FormControls';
import { StatusBadge, type SortOption } from '../../../components/admin/ListControls';
import { AsyncView } from '../../../components/common/AsyncView';
import { SafeHtml } from '../../../components/common/SafeHtml';
import { RequirePermission } from '../../../guards/guards';

type Kind = 'topics' | 'singers';

const CONFIG = {
    topics: {
        service: adminService.topics,
        nameField: 'title' as const,
        listTitle: 'Trang quản lý chủ đề',
        createTitle: 'Thêm mới chủ đề',
        editTitle: 'Chỉnh sửa chủ đề',
        nameLabel: 'Tên chủ đề',
        createLabel: 'Thêm chủ đề',
        deleteConfirm: 'Bạn có chắc chắn muốn xóa chủ đề này',
        basePath: '/admin/topics',
        searchPlaceholder: 'Tìm tên chủ đề hoặc mô tả...',
        sortOptions: [
            { value: 'position-desc', label: 'Vị trí giảm dần' },
            { value: 'position-asc', label: 'Vị trí tăng dần' },
            { value: 'createdAt-desc', label: 'Mới tạo nhất' },
            { value: 'createdAt-asc', label: 'Cũ nhất' },
            { value: 'title-asc', label: 'Tên chủ đề A → Z' },
            { value: 'title-desc', label: 'Tên chủ đề Z → A' },
        ] as SortOption[],
    },
    singers: {
        service: adminService.singers,
        nameField: 'fullName' as const,
        listTitle: 'Trang quản lý ca sĩ',
        createTitle: 'Thêm mới ca sĩ',
        editTitle: 'Chỉnh sửa ca sĩ',
        nameLabel: 'Tên ca sĩ',
        createLabel: 'Thêm ca sĩ',
        deleteConfirm: 'Bạn có chắc chắn muốn xóa ca sĩ này',
        basePath: '/admin/singers',
        searchPlaceholder: 'Tìm tên nghệ sĩ, nghệ danh hoặc tiểu sử...',
        sortOptions: [
            { value: 'position-desc', label: 'Vị trí giảm dần' },
            { value: 'position-asc', label: 'Vị trí tăng dần' },
            { value: 'createdAt-desc', label: 'Mới tạo nhất' },
            { value: 'createdAt-asc', label: 'Cũ nhất' },
            { value: 'fullName-asc', label: 'Tên ca sĩ A → Z' },
            { value: 'fullName-desc', label: 'Tên ca sĩ Z → A' },
        ] as SortOption[],
    },
};

type Doc = TopicDTO | SingerDTO;
const nameOf = (doc: Doc): string => ('title' in doc ? doc.title : (doc as SingerDTO).fullName) || '';

// ===================== List =====================
function makeList(kind: Kind) {
    return function ListPage() {
        const c = CONFIG[kind];
        usePageTitle(c.listTitle);
        return (
            <RequirePermission permission={`${kind}_view`}>
                <CatalogListPage<Doc>
                    title={c.listTitle}
                    basePath={c.basePath}
                    resource={kind}
                    service={c.service as never}
                    createLabel={c.createLabel}
                    nameOf={nameOf}
                    deleteConfirm={c.deleteConfirm}
                    searchPlaceholder={c.searchPlaceholder}
                    sortOptions={c.sortOptions}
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
        usePageTitle(isEdit ? c.editTitle : c.createTitle);

        const [name, setName] = useState('');
        const [description, setDescription] = useState('');
        const [position, setPosition] = useState('');
        const [status, setStatus] = useState('active');
        const [avatar, setAvatar] = useState<File | null>(null);
        const [removeAvatar, setRemoveAvatar] = useState(false);
        const [currentAvatar, setCurrentAvatar] = useState<string | undefined>();
        const [loading, setLoading] = useState(isEdit);
        const [loadError, setLoadError] = useState<string | null>(null);
        const [submitting, setSubmitting] = useState(false);

        useEffect(() => {
            if (!id) return;
            c.service
                .detail(id)
                .then((r) => {
                    const d = r.data as Doc;
                    setName(nameOf(d));
                    setDescription(d.description || '');
                    setPosition(d.position != null ? String(d.position) : '');
                    setStatus(d.status || 'active');
                    setCurrentAvatar(d.avatar);
                })
                .catch((e) => setLoadError(errorMessage(e)))
                .finally(() => setLoading(false));
        }, [id, c.service]);

        const onSubmit = async (e: FormEvent) => {
            e.preventDefault();
            if (!name.trim()) {
                toast.error(`Vui lòng nhập ${c.nameLabel.toLowerCase()}!`);
                return;
            }
            const form = new FormData();
            form.append(c.nameField, name.trim());
            form.append('description', description);
            if (position) form.append('position', position);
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
                <h1 className="mb-4">{isEdit ? c.editTitle : c.createTitle}</h1>
                <AsyncView loading={loading} error={loadError}>
                    <form onSubmit={onSubmit} encType="multipart/form-data">
                        <div className="form-group">
                            <label htmlFor="name">{c.nameLabel}</label>
                            <input
                                type="text"
                                className="form-control"
                                id="name"
                                name={c.nameField}
                                required
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                            />
                        </div>
                        <div className="form-group">
                            <label htmlFor="desc">Mô tả</label>
                            <RichTextEditor id="desc" value={description} onChange={setDescription} />
                        </div>
                        <ImageUpload
                            label="Hình ảnh"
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
                        <div className="form-group">
                            <label htmlFor="position">Vị trí</label>
                            <input
                                type="number"
                                className="form-control"
                                id="position"
                                name="position"
                                placeholder="Tự động tăng"
                                min={1}
                                value={position}
                                onChange={(e) => setPosition(e.target.value)}
                            />
                        </div>
                        <StatusRadios value={status} onChange={setStatus} />
                        <div className="form-group">
                            <button type="submit" className="btn btn-primary" disabled={submitting}>
                                {submitting && <span className="spinner-border spinner-border-sm mr-2" />}
                                {isEdit ? 'Cập nhật' : 'Thêm mới'}
                            </button>
                            <Link to={c.basePath} className="btn btn-secondary ml-2">
                                Quay lại
                            </Link>
                        </div>
                    </form>
                </AsyncView>
            </RequirePermission>
        );
    };
}

// ===================== Detail =====================
function makeDetail(kind: Kind) {
    return function DetailPage() {
        const c = CONFIG[kind];
        const { id = '' } = useParams();
        const { data, loading, error, reload } = useFetch<Doc>(() => c.service.detail(id) as Promise<ApiResult<Doc>>, [id]);
        const doc = data;
        usePageTitle(doc ? nameOf(doc) : 'Chi tiết');

        return (
            <RequirePermission permission={`${kind}_view`}>
                <AsyncView loading={loading} error={error} onRetry={reload}>
                    {doc && (
                        <div className="account-detail-container">
                            <h1 className="mb-4">{nameOf(doc)}</h1>
                            {doc.avatar && (
                                <div className="avatar-section mb-3">
                                    <img src={doc.avatar} alt={nameOf(doc)} style={{ maxWidth: 240 }} />
                                </div>
                            )}
                            <p>
                                Trạng thái: <StatusBadge status={doc.status} />
                            </p>
                            <p>Vị trí: {doc.position}</p>
                            {doc.description && <SafeHtml className="description-content" html={doc.description} />}
                            <div className="action-buttons mt-3">
                                <Link to={`${c.basePath}/edit/${doc._id}`} className="btn btn-warning">
                                    <i className="fa fa-edit mr-2" />
                                    Chỉnh sửa
                                </Link>
                                <Link to={c.basePath} className="btn btn-secondary ml-2">
                                    Quay lại
                                </Link>
                            </div>
                        </div>
                    )}
                </AsyncView>
            </RequirePermission>
        );
    };
}

export const TopicListPage = makeList('topics');
export const TopicFormPage = makeForm('topics');
export const TopicDetailPage = makeDetail('topics');
export const SingerListPage = makeList('singers');
export const SingerFormPage = makeForm('singers');
export const SingerDetailPage = makeDetail('singers');
