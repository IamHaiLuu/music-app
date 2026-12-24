import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { LoginBody, RegisterBody, UserDTO } from '@shared/types/api';
import { authService } from '../services/music.service';
import { ApiClientError, onAuthExpired } from '../services/http';
import { useRefreshOnFocus } from '../hooks/useRefreshOnFocus';

interface AuthContextValue {
    user: UserDTO | null;
    loading: boolean;
    refresh: () => Promise<void>;
    login: (body: LoginBody) => Promise<UserDTO>;
    register: (body: RegisterBody) => Promise<UserDTO>;
    logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Thay cho middleware infoUser (res.locals.user) – xác thực bằng cookie httpOnly `tokenUser`. */
export function AuthProvider({ children }: { children: ReactNode }) {
    const [user, setUser] = useState<UserDTO | null>(null);
    const [loading, setLoading] = useState(true);

    const refresh = useCallback(async () => {
        try {
            const r = await authService.me();
            setUser(r.data);
        } catch (e) {
            // Mất mạng tạm thời (status 0) thì giữ nguyên trạng thái
            if (!(e instanceof ApiClientError && e.status === 0)) setUser(null);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    // 401 toàn cục (phiên bị thu hồi / hết hạn) → coi như đã đăng xuất, guard sẽ tự chuyển trang
    useEffect(() => onAuthExpired('user', () => setUser(null)), []);
    useRefreshOnFocus(refresh);

    const login = useCallback(async (body: LoginBody) => {
        const r = await authService.login(body);
        setUser(r.data);
        return r.data;
    }, []);

    const register = useCallback(async (body: RegisterBody) => {
        const r = await authService.register(body);
        setUser(r.data);
        return r.data;
    }, []);

    const logout = useCallback(async () => {
        try {
            await authService.logout();
        } catch {
            // Bỏ qua lỗi mạng/401: phía client vẫn đăng xuất để điều hướng tiếp tục
        } finally {
            setUser(null);
        }
    }, []);

    const value = useMemo(
        () => ({ user, loading, refresh, login, register, logout }),
        [user, loading, refresh, login, register, logout]
    );
    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
    const ctx = useContext(AuthContext);
    if (!ctx) throw new Error('useAuth must be used within AuthProvider');
    return ctx;
}
