import { useEffect, useRef } from 'react';

const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface Options {
    /** Bật/tắt hành vi (ví dụ dropdown đang mở). Mặc định true. */
    active?: boolean;
    /** Selector phần tử nhận focus đầu tiên; mặc định là field/nút đầu tiên (bỏ qua nút đóng ×). */
    initialFocus?: string;
}

/**
 * A11y cho modal/dialog: Esc để đóng (chặn lan truyền để overlay bên dưới không đóng theo),
 * focus ban đầu vào field đầu tiên, giữ Tab trong dialog, trả focus về phần tử cũ khi đóng.
 */
export function useModalA11y<T extends HTMLElement = HTMLDivElement>(onClose: () => void, options: Options = {}) {
    const { active = true, initialFocus } = options;
    const ref = useRef<T | null>(null);
    const onCloseRef = useRef(onClose);
    useEffect(() => {
        onCloseRef.current = onClose;
    }, [onClose]);

    useEffect(() => {
        if (!active) return;
        const root = ref.current;
        if (!root) return;
        const previouslyFocused = document.activeElement as HTMLElement | null;

        const focusables = () =>
            Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
                (el) => el.getClientRects().length > 0 || el === document.activeElement
            );

        const initial =
            (initialFocus ? root.querySelector<HTMLElement>(initialFocus) : null) ||
            focusables().find((el) => !el.classList.contains('close')) ||
            focusables()[0] ||
            root;
        if (initial === root && !root.hasAttribute('tabindex')) root.setAttribute('tabindex', '-1');
        initial.focus({ preventScroll: true });

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onCloseRef.current();
                return;
            }
            if (e.key !== 'Tab') return;
            const list = focusables();
            if (!list.length) {
                e.preventDefault();
                return;
            }
            const first = list[0];
            const last = list[list.length - 1];
            const activeEl = document.activeElement as HTMLElement | null;
            if (!activeEl || !root.contains(activeEl)) {
                e.preventDefault();
                first.focus();
            } else if (e.shiftKey && activeEl === first) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && activeEl === last) {
                e.preventDefault();
                first.focus();
            }
        };

        // Capture ở document → chạy trước listener keydown của window (NowPlayingOverlay, phím tắt player)
        document.addEventListener('keydown', onKeyDown, true);
        return () => {
            document.removeEventListener('keydown', onKeyDown, true);
            const activeEl = document.activeElement;
            const focusLost = !activeEl || activeEl === document.body || root.contains(activeEl);
            if (focusLost && previouslyFocused && previouslyFocused.isConnected) {
                previouslyFocused.focus({ preventScroll: true });
            }
        };
    }, [active, initialFocus]);

    return ref;
}
