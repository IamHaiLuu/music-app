import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { authService } from '../../services/music.service';
import { ApiClientError, errorMessage } from '../../services/http';
import {
    ensureGoogleGsiInitialized,
    loadGoogleGsi,
    setGoogleCredentialHandler,
} from '../../helpers/googleGsi';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';

function AuthCard({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
    return (
        <div className="cs-auth-wrap">
            <h1 className="cs-auth-wrap__title">{title}</h1>
            {subtitle && <p className="cs-auth-wrap__sub">{subtitle}</p>}
            {children}
        </div>
    );
}

function SubmitButton({ submitting, children }: { submitting: boolean; children: ReactNode }) {
    return (
        <div className="form-group mt-4">
            <button type="submit" className="pro-btn pro-btn--primary w-100" disabled={submitting}>
                {submitting && <span className="spinner-border spinner-border-sm mr-2" />}
                {children}
            </button>
        </div>
    );
}

// [/users/login]
export function LoginPage() {
    usePageTitle('Đăng nhập');
    const { user, login, refresh } = useAuth();
    const toast = useToast();
    const navigate = useNavigate();
    const location = useLocation();
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [googleClientId, setGoogleClientId] = useState('');
    const [pendingGoogleLink, setPendingGoogleLink] = useState<{ idToken: string; email: string } | null>(null);
    const [linkPassword, setLinkPassword] = useState('');
    const [linkingGoogle, setLinkingGoogle] = useState(false);
    const googleBtnRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (user) return;
        let cancelled = false;
        authService
            .config()
            .then((r) => {
                if (!cancelled && r.data?.googleClientId) {
                    setGoogleClientId(r.data.googleClientId);
                }
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [user]);

    // Giữ các giá trị hay đổi identity trong ref → effect GSI chỉ phụ thuộc googleClientId
    const latestRef = useRef({ toast, navigate, location, refresh });
    useEffect(() => {
        latestRef.current = { toast, navigate, location, refresh };
    });

    useEffect(() => {
        if (!googleClientId) return;
        let cancelled = false;

        setGoogleCredentialHandler(async (credential: string) => {
            const { toast: t, navigate: nav, location: loc, refresh: ref } = latestRef.current;
            try {
                await authService.googleLogin(credential);
                await ref();
                t.success('Đăng nhập bằng Google thành công');
                const from = (loc.state as { from?: string } | null)?.from;
                nav(from || '/', { replace: true });
            } catch (err) {
                if (err instanceof ApiClientError && err.status === 409 && err.errors?.code === 'GOOGLE_LINK_REQUIRED') {
                    setPendingGoogleLink({ idToken: credential, email: err.errors.email || '' });
                    setLinkPassword('');
                    t.error('Vui lòng nhập mật khẩu tài khoản hiện có để xác nhận liên kết Google.');
                    return;
                }
                t.error(errorMessage(err));
            }
        });

        loadGoogleGsi()
            .then(() => {
                const container = googleBtnRef.current;
                if (cancelled || !container) return;
                const gsi = ensureGoogleGsiInitialized(googleClientId);
                if (!gsi) return;
                container.innerHTML = '';
                gsi.renderButton(container, {
                    theme: 'outline',
                    size: 'large',
                    width: 340,
                    text: 'signin_with',
                    locale: 'vi',
                });
            })
            .catch(() => undefined);

        return () => {
            cancelled = true;
            setGoogleCredentialHandler(null);
        };
    }, [googleClientId]);

    if (user) return <Navigate to="/" replace />;

    const onConfirmGoogleLink = async (e: FormEvent) => {
        e.preventDefault();
        if (!pendingGoogleLink || !linkPassword) return;
        setLinkingGoogle(true);
        try {
            await authService.googleLogin(pendingGoogleLink.idToken, linkPassword);
            await refresh();
            toast.success('Đã xác thực và liên kết tài khoản Google thành công');
            const from = (location.state as { from?: string } | null)?.from;
            navigate(from || '/', { replace: true });
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setLinkingGoogle(false);
        }
    };

    const onSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setSubmitting(true);
        try {
            await login({ email, password });
            toast.success('Đăng nhập thành công');
            const from = (location.state as { from?: string } | null)?.from;
            navigate(from || '/', { replace: true });
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <AuthCard title="Chào mừng trở lại" subtitle="Đăng nhập để đồng bộ playlist, yêu thích và lịch sử nghe">
            <form onSubmit={onSubmit}>
                <div className="form-group">
                    <label htmlFor="email">Email</label>
                    <input type="email" className="form-control" id="email" name="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
                <div className="form-group">
                    <label htmlFor="password">Mật khẩu</label>
                    <input type="password" className="form-control" id="password" name="password" required value={password} onChange={(e) => setPassword(e.target.value)} />
                </div>
                <SubmitButton submitting={submitting}>Đăng nhập</SubmitButton>
            </form>

            {googleClientId && (
                <div className="mt-3">
                    <div className="d-flex align-items-center my-3 text-muted small">
                        <hr className="flex-grow-1 m-0" />
                        <span className="px-2">hoặc</span>
                        <hr className="flex-grow-1 m-0" />
                    </div>
                    <div ref={googleBtnRef} className="d-flex justify-content-center" />
                    {pendingGoogleLink && (
                        <form onSubmit={onConfirmGoogleLink} className="mt-3 p-3 border rounded bg-light">
                            <div className="small mb-2">
                                Email <strong>{pendingGoogleLink.email}</strong> đã có tài khoản trên hệ thống. Nhập mật khẩu
                                hiện có để xác nhận liên kết với Google:
                            </div>
                            <div className="form-group mb-2">
                                <label htmlFor="googleLinkPassword" className="small mb-1">
                                    Mật khẩu tài khoản hiện có
                                </label>
                                <input
                                    id="googleLinkPassword"
                                    type="password"
                                    className="form-control form-control-sm"
                                    required
                                    autoFocus
                                    value={linkPassword}
                                    onChange={(e) => setLinkPassword(e.target.value)}
                                />
                            </div>
                            <div className="d-flex" style={{ gap: 8 }}>
                                <button type="submit" className="pro-btn pro-btn--primary pro-btn--sm" disabled={linkingGoogle}>
                                    {linkingGoogle ? 'Đang xác nhận...' : 'Xác nhận liên kết & Đăng nhập'}
                                </button>
                                <button
                                    type="button"
                                    className="pro-btn pro-btn--secondary pro-btn--sm"
                                    onClick={() => {
                                        setPendingGoogleLink(null);
                                        setLinkPassword('');
                                    }}
                                >
                                    Hủy
                                </button>
                            </div>
                        </form>
                    )}
                </div>
            )}

            <div className="text-center small mt-3 text-muted">
                <Link to="/users/password/forgot">Quên mật khẩu?</Link>
                <span className="mx-2">·</span>
                <Link to="/users/register">Tạo tài khoản mới</Link>
            </div>
        </AuthCard>
    );
}

// [/users/register]
export function RegisterPage() {
    usePageTitle('Đăng ký');
    const { user, register } = useAuth();
    const toast = useToast();
    const navigate = useNavigate();
    const [form, setForm] = useState({ fullName: '', email: '', password: '' });
    const [submitting, setSubmitting] = useState(false);

    if (user) return <Navigate to="/" replace />;

    const onSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setSubmitting(true);
        try {
            await register(form);
            toast.success('Đăng ký thành công');
            navigate('/', { replace: true });
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <AuthCard title="Đăng ký tài khoản">
            <form onSubmit={onSubmit}>
                <div className="form-group">
                    <label htmlFor="fullName">Họ tên</label>
                    <input type="text" className="form-control" id="fullName" required autoFocus value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
                </div>
                <div className="form-group">
                    <label htmlFor="email">Email</label>
                    <input type="email" className="form-control" id="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                </div>
                <div className="form-group">
                    <label htmlFor="password">Password</label>
                    <input type="password" className="form-control" id="password" required value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" />
                </div>
                <SubmitButton submitting={submitting}>Đăng ký</SubmitButton>
            </form>
        </AuthCard>
    );
}

// [/users/password/forgot]
export function ForgotPasswordPage() {
    usePageTitle('Quên mật khẩu');
    const toast = useToast();
    const navigate = useNavigate();
    const [email, setEmail] = useState('');
    const [submitting, setSubmitting] = useState(false);

    const onSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setSubmitting(true);
        try {
            const r = await authService.forgotPassword({ email });
            toast.success(r.message);
            navigate(`/users/password/otp?email=${encodeURIComponent(email)}`);
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <AuthCard title="Quên mật khẩu">
            <form onSubmit={onSubmit}>
                <div className="form-group">
                    <label htmlFor="email">Email</label>
                    <input type="email" className="form-control" id="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
                <SubmitButton submitting={submitting}>Gửi email xác nhận</SubmitButton>
            </form>
        </AuthCard>
    );
}

// [/users/password/otp?email=]
export function OtpPasswordPage() {
    usePageTitle('Xác thực OTP');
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
            await authService.otpPassword({ email, otp: otp.trim() });
            navigate(`/users/password/reset?email=${encodeURIComponent(email)}`);
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <AuthCard title="Xác thực">
            <form onSubmit={onSubmit}>
                <div className="form-group">
                    <label htmlFor="email">Email</label>
                    <input type="email" className="form-control" id="email" value={email} readOnly />
                </div>
                <div className="form-group">
                    <label htmlFor="otp">Mã OTP</label>
                    <input type="text" className="form-control" id="otp" required inputMode="numeric" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value)} />
                </div>
                <SubmitButton submitting={submitting}>Gửi mã xác thực</SubmitButton>
            </form>
        </AuthCard>
    );
}

// [/users/password/reset]
export function ResetPasswordPage() {
    usePageTitle('Đặt lại mật khẩu');
    const toast = useToast();
    const navigate = useNavigate();
    const { refresh } = useAuth();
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
            await authService.resetPassword({ password, confirmPassword });
            toast.success('Đặt lại mật khẩu thành công');
            await refresh(); // OTP đã set cookie tokenUser → đã đăng nhập
            navigate('/', { replace: true });
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <AuthCard title="Đặt lại mật khẩu">
            <form onSubmit={onSubmit}>
                <div className="form-group">
                    <label htmlFor="password">Mật khẩu</label>
                    <input type="password" className="form-control" id="password" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
                </div>
                <div className="form-group">
                    <label htmlFor="confirmPassword">Xác nhận mật khẩu</label>
                    <input type="password" className="form-control" id="confirmPassword" required value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} autoComplete="new-password" />
                </div>
                <SubmitButton submitting={submitting}>Đặt lại mật khẩu</SubmitButton>
            </form>
        </AuthCard>
    );
}

// [/users/verify-email?token=]
export function VerifyEmailPage() {
    usePageTitle('Xác thực email');
    const [params] = useSearchParams();
    const token = params.get('token') || '';
    const { refresh } = useAuth();
    const [status, setStatus] = useState<'loading' | 'success' | 'error'>(token ? 'loading' : 'error');
    const [message, setMessage] = useState(token ? 'Đang xác thực email...' : 'Thiếu mã xác thực.');

    useEffect(() => {
        if (!token) return;
        authService
            .verifyEmail(token)
            .then(async (r) => {
                setStatus('success');
                setMessage(r.message);
                await refresh();
            })
            .catch((err) => {
                setStatus('error');
                setMessage(errorMessage(err));
            });
    }, [token, refresh]);

    return (
        <AuthCard title="Xác thực email">
            <div className="text-center py-4">
                {status === 'loading' && <div className="spinner-border text-primary mb-2" />}
                {status === 'success' && <i className="fa-solid fa-circle-check fa-3x text-success mb-2" />}
                {status === 'error' && <i className="fa-solid fa-circle-xmark fa-3x text-danger mb-2" />}
                <p className="lead">{message}</p>
                <Link to="/" className="btn btn-primary">
                    Về trang chủ
                </Link>
            </div>
        </AuthCard>
    );
}
