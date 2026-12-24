import { Outlet } from 'react-router-dom';
import '../../styles/admin-pro.css';
import { AdminAuthProvider } from '../../contexts/AdminAuthContext';
import { RequireAdmin } from '../../guards/guards';
import { AdminLayout } from '../../layouts/AdminLayout';

/** Gốc khu vực admin: chỉ gọi /admin/auth/me khi người dùng vào /admin (lazy chunk). */
export function AdminRoot() {
    return (
        <AdminAuthProvider>
            <Outlet />
        </AdminAuthProvider>
    );
}

/** Layout admin có header + sider, yêu cầu đăng nhập admin. */
export function AdminProtectedLayout() {
    return (
        <RequireAdmin>
            <AdminLayout />
        </RequireAdmin>
    );
}
