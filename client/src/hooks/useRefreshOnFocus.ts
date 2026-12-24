import { useEffect, useRef } from 'react';

/**
 * Gọi lại `refresh` khi cửa sổ được focus / tab hiện lại (throttle mặc định 60s)
 * để phát hiện phiên đăng nhập đã bị thu hồi hoặc hết hạn.
 */
export function useRefreshOnFocus(refresh: () => unknown, intervalMs = 60_000) {
    const refreshRef = useRef(refresh);
    useEffect(() => {
        refreshRef.current = refresh;
    }, [refresh]);

    useEffect(() => {
        let last = Date.now();
        const trigger = () => {
            if (document.hidden) return;
            const now = Date.now();
            if (now - last < intervalMs) return;
            last = now;
            void refreshRef.current();
        };
        window.addEventListener('focus', trigger);
        document.addEventListener('visibilitychange', trigger);
        return () => {
            window.removeEventListener('focus', trigger);
            document.removeEventListener('visibilitychange', trigger);
        };
    }, [intervalMs]);
}
