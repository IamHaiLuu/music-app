import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { authService } from '../../services/music.service';
import { errorMessage } from '../../services/http';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';

declare global {
    interface Window {
        google?: {
            accounts?: {
                id?: {
                    initialize: (opts: {
                        client_id: string;
                        callback: (resp: { credential?: string }) => void;
                    }) => void;
                    renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
                };
            };
        };
    }
}

function AuthCard({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
    return (
        <div className="cs-auth-wrap">
            <h1 className="cs-auth-wrap__title">{title}</h1>
            {subtitle && <p className="cs-auth-wrap__sub">{subtitle}</p>}
            {children}
        </div>
    );
}

// ===================== Google Identity Services loader (singleton) =====================
const GSI_SRC = 'https://accounts.google.com/gsi/client';
let gsiLoadPromise: Promise<void> | null = null;
let gsiInitializedFor: string | null = null;
/** Callback hiện tại của trang đang mount (GSI chỉ initialize 1 lần cho mỗi clientId). */
let gsiCredentialHandler: ((credential: string) => void) | null = null;

const loadGsi = (): Promise<void> => {
    if (window.google?.accounts?.id) return Promise.resolve();
    if (gsiLoadPromise) return gsiLoadPromise;
    gsiLoadPromise = new Promise<void>((resolve, reject) => {
        const existing = document.querySelector<HTMLScriptElement>(`script[src="${GSI_SRC}"]`);
        const script = existing || document.createElement('script');
        const onLoad = () => resolve();
        const onError = () => {
            gsiLoadPromise = null;
            script.remove();
            reject(new Error('Không tải được Google Sign-In'));
        };
        script.addEventListener('load', onLoad, { once: true });
        script.addEventListener('error', onError, { once: true });
        if (!existing) {
            script.src = GSI_SRC;
            script.async = true;
            script.defer = true;
            document.head.appendChild(script);
        } else if (window.google?.accounts?.id) {
            resolve();
        }
    });
    return gsiLoadPromise;
};

const ensureGsiInitialized = (clientId: string) => {
    const gsi = window.google?.accounts?.id;
    if (!gsi) return null;
    if (gsiInitializedFor !== clientId) {
        gsi.initialize({
            client_id: clientId,
            callback: (resp) => {
                if (resp.credential) gsiCredentialHandler?.(resp.credential);
            },
        });
        gsiInitializedFor = clientId;
    }
    return gsi;
};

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

        gsiCredentialHandler = async (credential: string) => {
            const { toast: t, navigate: nav, location: loc, refresh: ref } = latestRef.current;
            try {
                await authService.googleLogin(credential);
                await ref();
                t.success('Đăng nhập bằng Google thành công');
                const from = (loc.state as { from?: string } | null)?.from;
                nav(from || '/', { replace: true });
            } catch (err) {
                t.error(errorMessage(err));
            }
        };

        loadGsi()
            .then(() => {
                const container = googleBtnRef.current;
                if (cancelled || !container) return;
                const gsi = ensureGsiInitialized(googleClientId);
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
            gsiCredentialHandler = null;
        };
    }, [googleClientId]);

    if (user) return <Navigate to="/" replace />;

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
