import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

export type ToastType = 'success' | 'error';

export interface Toast {
    id: number;
    type: ToastType;
    message: string;
    time: number;
    closing?: boolean;
}

export interface ToastActions {
    success: (message: string, time?: number) => void;
    error: (message: string, time?: number) => void;
    dismiss: (id: number) => void;
}

/** Actions ổn định (không đổi identity khi danh sách toast thay đổi) → an toàn khi đặt trong deps của effect. */
const ToastActionsContext = createContext<ToastActions | null>(null);
const ToastListContext = createContext<Toast[]>([]);

/** Thay thế express-flash (req.flash success/error) + mixin alert (auto-hide theo data-time). */
export function ToastProvider({ children }: { children: ReactNode }) {
    const [toasts, setToasts] = useState<Toast[]>([]);
    const seq = useRef(0);

    const dismiss = useCallback((id: number) => {
        setToasts((list) => list.map((t) => (t.id === id ? { ...t, closing: true } : t)));
        setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), 500);
    }, []);

    const push = useCallback(
        (type: ToastType, message: string, time = 3000) => {
            const id = ++seq.current;
            setToasts((list) => [...list, { id, type, message, time }]);
            setTimeout(() => dismiss(id), time);
        },
        [dismiss]
    );

    const actions = useMemo<ToastActions>(
        () => ({
            success: (m, t) => push('success', m, t),
            error: (m, t) => push('error', m, t),
            dismiss,
        }),
        [push, dismiss]
    );

    return (
        <ToastActionsContext.Provider value={actions}>
            <ToastListContext.Provider value={toasts}>{children}</ToastListContext.Provider>
        </ToastActionsContext.Provider>
    );
}

/** Trả về các action toast với identity ổn định suốt vòng đời ứng dụng. */
export function useToast(): ToastActions {
    const ctx = useContext(ToastActionsContext);
    if (!ctx) throw new Error('useToast must be used within ToastProvider');
    return ctx;
}

/** Danh sách toast đang hiển thị (chỉ dành cho ToastViewport). */
export const useToastList = () => useContext(ToastListContext);
