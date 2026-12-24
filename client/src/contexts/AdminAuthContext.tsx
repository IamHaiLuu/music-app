import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AdminMeData, LoginBody, Permission } from '@shared/types/api';
import { adminService } from '../services/admin.service';
import { ApiClientError, onAuthExpired } from '../services/http';
import { useRefreshOnFocus } from '../hooks/useRefreshOnFocus';

interface AdminAuthContextValue {
    me: AdminMeData | null;
    loading: boolean;
    refresh: () => Promise<void>;
    login: (body: LoginBody) => Promise<AdminMeData>;
    logout: () => Promise<void>;
    /** true nếu có ít nhất 1 quyền trong danh sách (super admin luôn true) */
    can: (...permissions: Permission[]) => boolean;
}

const AdminAuthContext = createContext<AdminAuthContextValue | null>(null);

/** Thay cho res.locals.user/role của admin (cookie httpOnly `token`). */
export function AdminAuthProvider({ children }: { children: ReactNode }) {
    const [me, setMe] = useState<AdminMeData | null>(null);
    const [loading, setLoading] = useState(true);

    const refresh = useCallback(async () => {
        try {
            const r = await adminService.auth.me();
            setMe(r.data);
        } catch (e) {
            // Mất mạng tạm thời (status 0) thì giữ nguyên trạng thái
            if (!(e instanceof ApiClientError && e.status === 0)) setMe(null);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    // 401 toàn cục trên API admin → xóa phiên, RequireAdmin sẽ chuyển về trang đăng nhập
    useEffect(() => onAuthExpired('admin', () => setMe(null)), []);
    useRefreshOnFocus(refresh);

    const login = useCallback(async (body: LoginBody) => {
        const r = await adminService.auth.login(body);
        setMe(r.data);
        return r.data;
    }, []);

    const logout = useCallback(async () => {
        try {
            await adminService.auth.logout();
        } catch {
            // Bỏ qua lỗi: vẫn xóa phiên phía client để điều hướng tiếp tục
        } finally {
            setMe(null);
        }
    }, []);

    const can = useCallback(
        (...permissions: Permission[]) => {
            if (!me) return false;
            if (me.isSuperAdmin) return true;
            const granted = me.role?.permissions || [];
            return permissions.some((p) => granted.includes(p));
        },
        [me]
    );

    const value = useMemo(() => ({ me, loading, refresh, login, logout, can }), [me, loading, refresh, login, logout, can]);
    return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>;
}

export function useAdminAuth() {
    const ctx = useContext(AdminAuthContext);
    if (!ctx) throw new Error('useAdminAuth must be used within AdminAuthProvider');
    return ctx;
}
