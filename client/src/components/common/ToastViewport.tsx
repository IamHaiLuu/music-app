import { useToast, useToastList } from '../../contexts/ToastContext';

/** Thông báo Toast chuẩn enterprise (glassmorphic, hỗ trợ Dark/Light + aria-live). */
export function ToastViewport() {
    const { dismiss } = useToast();
    const toasts = useToastList();
    if (!toasts.length) return null;

    return (
        <div className="pro-toast-viewport" aria-live="polite" aria-atomic="true">
            {toasts.map((t) => (
                <div
                    key={t.id}
                    className={`pro-toast ${t.type === 'success' ? 'pro-toast--success' : 'pro-toast--error'}`}
                    data-closing={t.closing ? 'true' : undefined}
                    role="alert"
                >
                    <i
                        className={`pro-toast__icon fa-solid ${
                            t.type === 'success' ? 'fa-circle-check' : 'fa-circle-exclamation'
                        }`}
                        aria-hidden="true"
                    />
                    <span className="pro-toast__msg">{t.message}</span>
                    <button
                        type="button"
                        className="pro-toast__close"
                        aria-label="Đóng thông báo"
                        onClick={() => dismiss(t.id)}
                    >
                        <i className="fa-solid fa-xmark" aria-hidden="true" />
                    </button>
                </div>
            ))}
        </div>
    );
}
