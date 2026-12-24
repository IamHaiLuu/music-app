import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useAdminAuth } from '../contexts/AdminAuthContext';
import { Loading } from '../components/common/AsyncView';
import type { Permission } from '@shared/types/api';

/** Trang client cần đăng nhập (thay redirect /users/login của requireAuth cũ). */
export function RequireUser({ children }: { children: ReactNode }) {
    const { user, loading } = useAuth();
    const location = useLocation();
    if (loading) return <Loading />;
    if (!user) return <Navigate to="/users/login" replace state={{ from: location.pathname + location.search }} />;
    return <>{children}</>;
}

/** Khu vực admin cần đăng nhập (thay requireAuth admin cũ). */
export function RequireAdmin({ children }: { children: ReactNode }) {
    const { me, loading } = useAdminAuth();
    const location = useLocation();
    if (loading) return <Loading />;
    if (!me) return <Navigate to="/admin/auth/login" replace state={{ from: location.pathname + location.search }} />;
    return <>{children}</>;
}

/** Ẩn/hiện UI theo role.permissions. */
export function Can({ permission, children, fallback = null }: { permission: Permission | Permission[]; children: ReactNode; fallback?: ReactNode }) {
    const { can } = useAdminAuth();
    const list = Array.isArray(permission) ? permission : [permission];
    return <>{can(...list) ? children : fallback}</>;
}

/** Chặn cả trang nếu thiếu quyền (API vẫn kiểm tra lại → 403). */
export function RequirePermission({ permission, children }: { permission: Permission | Permission[]; children: ReactNode }) {
    const { can } = useAdminAuth();
    const list = Array.isArray(permission) ? permission : [permission];
    if (!can(...list)) {
        return (
            <div className="alert alert-warning mt-3" role="alert">
                <i className="fa-solid fa-lock mr-2" />
                Bạn không có quyền truy cập trang này.
            </div>
        );
    }
    return <>{children}</>;
}
