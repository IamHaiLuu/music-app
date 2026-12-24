import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { adminService } from '../../services/admin.service';
import { errorMessage } from '../../services/http';
import { useFetch } from '../../hooks/useFetch';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useToast } from '../../contexts/ToastContext';
import { useAdminAuth } from '../../contexts/AdminAuthContext';
import { useSetting } from '../../contexts/SettingContext';
import { AsyncView } from '../../components/common/AsyncView';
import { DashboardSkeleton } from '../../components/common/Skeletons';
import { ImageUpload } from '../../components/admin/FormControls';
import { RequirePermission } from '../../guards/guards';

// ===================== Login =====================
export function AdminLoginPage() {
    usePageTitle('Login');
    const { me, loading, login } = useAdminAuth();
    const toast = useToast();
    const navigate = useNavigate();
    const location = useLocation();
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [submitting, setSubmitting] = useState(false);

    if (!loading && me) return <Navigate to="/admin/dashboard" replace />;

    const onSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setSubmitting(true);
        try {
            await login({ email, password });
            const from = (location.state as { from?: string } | null)?.from;
            navigate(from && from.startsWith('/admin') ? from : '/admin/dashboard', { replace: true });
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div>
            <div className="text-center mb-4">
                <div
                    className="ad-sidebar__logo-mark mx-auto mb-3"
                    style={{ width: 48, height: 48, borderRadius: 14, fontSize: 20 }}
                >
                    <i className="fa-solid fa-wave-square" aria-hidden="true" />
                </div>
                <h1 className="h4 font-weight-bold mb-1">Music Studio Admin</h1>
                <p className="small text-muted mb-0">Đăng nhập vào trung tâm quản trị hệ thống</p>
            </div>
            <form onSubmit={onSubmit}>
                <div className="form-group">
                    <label htmlFor="email">Email quản trị</label>
                    <input
                        type="email"
                        className="form-control"
                        id="email"
                        name="email"
                        required
                        autoFocus
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                    />
                </div>
                <div className="form-group">
                    <label htmlFor="password">Mật khẩu</label>
                    <input
                        type="password"
                        className="form-control"
                        id="password"
                        name="password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                    />
                </div>
                <div className="form-group mt-4">
                    <button type="submit" className="btn btn-primary btn-block py-2" disabled={submitting}>
                        {submitting && <span className="spinner-border spinner-border-sm mr-2" />}
                        Đăng nhập
                    </button>
                </div>
            </form>
            <div className="text-center mt-3 small">
                <Link to="/admin/auth/forgot-password">Quên mật khẩu quản trị?</Link>
                <span className="mx-2 text-muted">·</span>
                <Link to="/">Về trang nghe nhạc</Link>
            </div>
        </div>
    );
}

// ===================== Admin Forgot / OTP / Reset Password =====================
export function AdminForgotPasswordPage() {
    usePageTitle('Quên mật khẩu quản trị');
    const toast = useToast();
    const navigate = useNavigate();
    const [email, setEmail] = useState('');
    const [submitting, setSubmitting] = useState(false);

    const onSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setSubmitting(true);
        try {
            const r = await adminService.auth.forgotPassword({ email });
            toast.success(r.message);
            navigate(`/admin/auth/otp-password?email=${encodeURIComponent(email)}`);
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="container my-5">
            <div className="row justify-content-center">
                <div className="col-8">
                    <h1 className="text-center">Quên mật khẩu quản trị</h1>
                    <form onSubmit={onSubmit}>
                        <div className="form-group">
                            <label htmlFor="adminEmail">Email quản trị</label>
                            <input id="adminEmail" type="email" className="form-control" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
                        </div>
                        <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
                            Gửi mã OTP
                        </button>
                    </form>
                    <div className="text-center mt-3">
                        <Link to="/admin/auth/login">Quay lại đăng nhập</Link>
                    </div>
                </div>
            </div>
        </div>
    );
}

export function AdminOtpPasswordPage() {
    usePageTitle('Xác thực OTP quản trị');
    const [params] = useSearchParams();
    const email = params.get('email') || '';
    const toast = useToast();
    const navigate = useNavigate();
    const [otp, setOtp] = useState('');
    const [submitting, setSubmitting] = useState(false);

    const onSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setSubmitting(true);
        try {
            await adminService.auth.otpPassword({ email, otp: otp.trim() });
            navigate(`/admin/auth/reset-password?email=${encodeURIComponent(email)}`);
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="container my-5">
            <div className="row justify-content-center">
                <div className="col-8">
                    <h1 className="text-center">Xác thực OTP</h1>
                    <form onSubmit={onSubmit}>
                        <div className="form-group">
                            <label>Email</label>
                            <input type="email" className="form-control" value={email} readOnly />
                        </div>
                        <div className="form-group">
                            <label>Mã OTP</label>
                            <input type="text" className="form-control" required maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value)} />
                        </div>
                        <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
                            Xác nhận
                        </button>
                    </form>
                </div>
            </div>
        </div>
    );
}

export function AdminResetPasswordPage() {
    usePageTitle('Đặt lại mật khẩu quản trị');
    const toast = useToast();
    const navigate = useNavigate();
    const { refresh } = useAdminAuth();
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [submitting, setSubmitting] = useState(false);

    const onSubmit = async (e: FormEvent) => {
        e.preventDefault();
        if (password !== confirmPassword) {
            toast.error('Mật khẩu không khớp!');
            return;
        }
        setSubmitting(true);
        try {
            await adminService.auth.resetPassword({ password, confirmPassword });
            toast.success('Đặt lại mật khẩu thành công');
            await refresh();
            navigate('/admin/dashboard', { replace: true });
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="container my-5">
            <div className="row justify-content-center">
                <div className="col-8">
                    <h1 className="text-center">Đặt lại mật khẩu</h1>
                    <form onSubmit={onSubmit}>
                        <div className="form-group">
                            <label>Mật khẩu mới (tối thiểu 6 ký tự)</label>
                            <input type="password" className="form-control" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)} />
                        </div>
                        <div className="form-group">
                            <label>Xác nhận mật khẩu</label>
                            <input type="password" className="form-control" required minLength={6} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
                        </div>
                        <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
                            Cập nhật mật khẩu
                        </button>
                    </form>
                </div>
            </div>
        </div>
    );
}

// ===================== Dashboard (Biểu đồ lượt nghe 7 ngày + Top bài hát / ca sĩ / User mới) =====================
export function DashboardPage() {
    usePageTitle('Tổng quan');
    const { data, loading, error, reload } = useFetch(() => adminService.dashboard(), []);
    const cards = data
        ? [
              { label: 'Bài hát', value: data.totalSongs, icon: 'fa-music', bg: 'var(--accent-soft)', fg: 'var(--accent)', to: '/admin/songs' },
              { label: 'Chủ đề', value: data.totalTopics, icon: 'fa-compass', bg: 'var(--sky-soft)', fg: 'var(--sky)', to: '/admin/topics' },
              { label: 'Nghệ sĩ', value: data.totalSingers, icon: 'fa-microphone-lines', bg: 'var(--violet-soft)', fg: 'var(--violet)', to: '/admin/singers' },
              { label: 'Album / EP', value: data.totalAlbums, icon: 'fa-compact-disc', bg: 'var(--amber-soft)', fg: 'var(--amber)', to: '/admin/albums' },
              { label: 'Khách hàng', value: data.totalUsers, icon: 'fa-users', bg: 'var(--sky-soft)', fg: 'var(--sky)', to: '/admin/users' },
              { label: 'Tổng lượt nghe', value: data.totalListens, icon: 'fa-headphones', bg: 'var(--accent-soft)', fg: 'var(--accent)', to: '/admin/songs' },
              { label: 'Tổng lượt thích', value: data.totalLikes, icon: 'fa-thumbs-up', bg: 'var(--rose-soft)', fg: 'var(--rose)', to: '/admin/songs' },
              { label: 'Bình luận', value: data.totalComments, icon: 'fa-comments', bg: 'var(--violet-soft)', fg: 'var(--violet)', to: '/admin/comments' },
          ]
        : [];

    const maxDaily = data ? Math.max(1, ...data.dailyListens.map((d) => d.count)) : 1;

    return (
        <>
            <div className="d-flex align-items-center justify-content-between flex-wrap mb-4" style={{ gap: 12 }}>
                <div>
                    <h1 className="mb-1">Tổng quan quản trị</h1>
                    <p className="small text-muted mb-0">Theo dõi sức khỏe nội dung, lượt nghe 7 ngày gần nhất và bảng xếp hạng nghệ sĩ</p>
                </div>
                <Link to="/admin/songs/create" className="btn btn-primary btn-sm">
                    <i className="fa-solid fa-plus mr-1" aria-hidden="true" /> Thêm bài hát mới
                </Link>
            </div>
            <AsyncView loading={loading} error={error} skeleton={<DashboardSkeleton />} onRetry={reload}>
                {data && (
                    <>
                        <div className="ad-kpi-grid">
                            {cards.map((c) => (
                                <Link key={c.label} to={c.to} className="ad-kpi-card">
                                    <div>
                                        <div className="ad-kpi-card__label">{c.label}</div>
                                        <div className="ad-kpi-card__value">{c.value.toLocaleString('vi-VN')}</div>
                                    </div>
                                    <div className="ad-kpi-card__icon" style={{ background: c.bg, color: c.fg }}>
                                        <i className={`fa-solid ${c.icon}`} aria-hidden="true" />
                                    </div>
                                </Link>
                            ))}
                        </div>

                        {/* Biểu đồ lượt nghe 7 ngày gần nhất */}
                        <div className="card mb-4">
                            <div className="card-header font-weight-bold">
                                <i className="fa-solid fa-chart-column mr-2" />
                                Lượt nghe 7 ngày gần nhất
                            </div>
                            <div className="card-body">
                                <div className="admin-bar-chart">
                                    {data.dailyListens.map((d) => {
                                        const pct = Math.round((d.count / maxDaily) * 100);
                                        return (
                                            <div key={d.date} className="admin-bar-chart__col">
                                                <div className="admin-bar-chart__val">{d.count}</div>
                                                <div className="admin-bar-chart__track">
                                                    <div className="admin-bar-chart__fill" style={{ height: `${Math.max(4, pct)}%` }} />
                                                </div>
                                                <div className="admin-bar-chart__label">{d.date.slice(5)}</div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        </div>

                        <div className="row">
                            <div className="col-lg-6 mb-4">
                                <div className="card h-100">
                                    <div className="card-header font-weight-bold">Top 5 bài hát nghe nhiều</div>
                                    <div className="card-body p-0">
                                        <table className="table table-sm table-hover mb-0">
                                            <thead>
                                                <tr>
                                                    <th>#</th>
                                                    <th>Bài hát</th>
                                                    <th>Ca sĩ</th>
                                                    <th className="text-right">Nghe</th>
                                                    <th className="text-right">Thích</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {data.topSongs.map((s, i) => (
                                                    <tr key={s._id}>
                                                        <td>{i + 1}</td>
                                                        <td>
                                                            <Link to={`/admin/songs/detail/${s._id}`}>{s.title}</Link>
                                                        </td>
                                                        <td>{s.infoSinger?.fullName || '—'}</td>
                                                        <td className="text-right">{s.listen}</td>
                                                        <td className="text-right">{s.like}</td>
                                                    </tr>
                                                ))}
                                                {!data.topSongs.length && (
                                                    <tr>
                                                        <td colSpan={5} className="text-center text-muted py-3">
                                                            Chưa có dữ liệu
                                                        </td>
                                                    </tr>
                                                )}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            </div>

                            <div className="col-lg-6 mb-4">
                                <div className="card h-100">
                                    <div className="card-header font-weight-bold">Top 5 ca sĩ theo lượt nghe</div>
                                    <div className="card-body p-0">
                                        <table className="table table-sm table-hover mb-0">
                                            <thead>
                                                <tr>
                                                    <th>#</th>
                                                    <th>Ca sĩ</th>
                                                    <th className="text-right">Số bài</th>
                                                    <th className="text-right">Tổng nghe</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {data.topSingers.map((s, i) => (
                                                    <tr key={s._id}>
                                                        <td>{i + 1}</td>
                                                        <td>
                                                            <Link to={`/admin/singers/detail/${s._id}`}>{s.fullName}</Link>
                                                        </td>
                                                        <td className="text-right">{s.songCount}</td>
                                                        <td className="text-right">{s.totalListens}</td>
                                                    </tr>
                                                ))}
                                                {!data.topSingers.length && (
                                                    <tr>
                                                        <td colSpan={4} className="text-center text-muted py-3">
                                                            Chưa có dữ liệu
                                                        </td>
                                                    </tr>
                                                )}
                                            </tbody>
                                        </table>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="card mb-4">
                            <div className="card-header font-weight-bold">Khách hàng đăng ký gần đây</div>
                            <div className="card-body p-0">
                                <table className="table table-sm table-hover mb-0">
                                    <thead>
                                        <tr>
                                            <th>Họ tên</th>
                                            <th>Email</th>
                                            <th>Trạng thái</th>
                                            <th>Ngày đăng ký</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {data.recentUsers.map((u) => (
                                            <tr key={u._id}>
                                                <td>
                                                    <Link to={`/admin/users/detail/${u._id}`}>{u.fullName}</Link>
                                                </td>
                                                <td>{u.email}</td>
                                                <td>
                                                    <span className={`badge ${u.status === 'active' ? 'badge-success' : 'badge-danger'}`}>
                                                        {u.status === 'active' ? 'Hoạt động' : 'Khóa'}
                                                    </span>
                                                </td>
                                                <td>{u.createdAt ? new Date(u.createdAt).toLocaleDateString('vi-VN') : ''}</td>
                                            </tr>
                                        ))}
                                        {!data.recentUsers.length && (
                                            <tr>
                                                <td colSpan={4} className="text-center text-muted py-3">
                                                    Chưa có khách hàng mới
                                                </td>
                                            </tr>
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </>
                )}
            </AsyncView>
        </>
    );
}

// ===================== Settings (hỗ trợ removeLogo=true) =====================
export function SettingGeneralPage() {
    usePageTitle('Trang cài đặt');
    const toast = useToast();
    const { reload: reloadPublicSetting } = useSetting();
    const { data, loading, error, reload } = useFetch(() => adminService.settings.general(), []);
    const [form, setForm] = useState({ webSiteName: '', phone: '', email: '', address: '', copyRight: '' });
    const [logo, setLogo] = useState<File | null>(null);
    const [removeLogo, setRemoveLogo] = useState(false);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (data !== undefined) {
            setForm({
                webSiteName: data?.webSiteName || '',
                phone: data?.phone || '',
                email: data?.email || '',
                address: data?.address || '',
                copyRight: data?.copyRight || '',
            });
            setRemoveLogo(false);
        }
    }, [data]);

    const onSubmit = async (e: FormEvent) => {
        e.preventDefault();
        const fd = new FormData();
        Object.entries(form).forEach(([k, v]) => fd.append(k, v));
        if (logo) fd.append('logo', logo);
        else if (removeLogo) fd.append('removeLogo', 'true');
        setSaving(true);
        try {
            await adminService.settings.update(fd);
            toast.success('Cập nhật thành công', 5000);
            setLogo(null);
            setRemoveLogo(false);
            reload();
            reloadPublicSetting();
        } catch (err) {
            toast.error(errorMessage(err), 5000);
        } finally {
            setSaving(false);
        }
    };

    const field = (key: keyof typeof form, label: string) => (
        <div className="form-group">
            <label htmlFor={key}>{label}</label>
            <input
                type="text"
                id={key}
                name={key}
                className="form-control"
                value={form[key]}
                onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
            />
        </div>
    );

    return (
        <RequirePermission permission="setting">
            <div className="settings-container">
                <h1>Cài đặt chung</h1>
                <AsyncView loading={loading} error={error} onRetry={reload}>
                    <form onSubmit={onSubmit}>
                        {field('webSiteName', 'Tên trang')}
                        <ImageUpload
                            name="logo"
                            label="Logo"
                            file={logo}
                            currentUrl={removeLogo ? undefined : data?.logo}
                            onChange={(f) => {
                                setLogo(f);
                                if (f) setRemoveLogo(false);
                            }}
                        />
                        {data?.logo && !logo && !removeLogo && (
                            <button type="button" className="btn btn-outline-danger btn-sm mb-3" onClick={() => setRemoveLogo(true)}>
                                Gỡ logo hiện tại
                            </button>
                        )}
                        {field('phone', 'Số điện thoại')}
                        {field('email', 'Email')}
                        {field('address', 'Địa chỉ')}
                        {field('copyRight', 'CopyRight')}
                        <div className="form-group">
                            <button type="submit" className="btn btn-primary" disabled={saving}>
                                {saving && <span className="spinner-border spinner-border-sm mr-2" />}
                                Cập nhật
                            </button>
                        </div>
                    </form>
                </AsyncView>
            </div>
        </RequirePermission>
    );
}
