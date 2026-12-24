import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import type { Permission } from '@shared/types/api';
import { useAdminAuth } from '../contexts/AdminAuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../contexts/ToastContext';
import { ToastViewport } from '../components/common/ToastViewport';

const SIDER_KEY = 'music-app.admin.sider-collapsed';

interface MenuItem {
    to: string;
    icon: string;
    label: string;
    permission?: Permission[];
}

const MENU_GROUPS: Array<{ title: string; items: MenuItem[] }> = [
    {
        title: 'Tổng quan',
        items: [{ to: '/admin/dashboard', icon: 'fa-solid fa-gauge-high', label: 'Bảng điều khiển' }],
    },
    {
        title: 'Nội dung âm nhạc',
        items: [
            { to: '/admin/songs', icon: 'fa-solid fa-music', label: 'Bài hát', permission: ['songs_view'] },
            { to: '/admin/topics', icon: 'fa-solid fa-compass', label: 'Chủ đề', permission: ['topics_view'] },
            { to: '/admin/singers', icon: 'fa-solid fa-microphone-lines', label: 'Nghệ sĩ', permission: ['singers_view'] },
            { to: '/admin/albums', icon: 'fa-solid fa-compact-disc', label: 'Album / EP', permission: ['albums_view'] },
            { to: '/admin/comments', icon: 'fa-solid fa-comments', label: 'Bình luận', permission: ['comments_view'] },
            { to: '/admin/reports', icon: 'fa-solid fa-flag', label: 'Báo cáo vi phạm', permission: ['reports_view', 'comments_view'] },
        ],
    },
    {
        title: 'Người dùng & Phân quyền',
        items: [
            { to: '/admin/roles', icon: 'fa-solid fa-user-tag', label: 'Nhóm quyền', permission: ['roles_view'] },
            { to: '/admin/roles/permissions', icon: 'fa-solid fa-key', label: 'Phân quyền', permission: ['roles_permissions'] },
            { to: '/admin/accounts', icon: 'fa-solid fa-user-shield', label: 'Tài khoản Admin', permission: ['accounts_view'] },
            { to: '/admin/users', icon: 'fa-solid fa-users', label: 'Khách hàng', permission: ['users_view'] },
        ],
    },
    {
        title: 'Hệ thống',
        items: [
            { to: '/admin/trash', icon: 'fa-solid fa-trash-can-arrow-up', label: 'Thùng rác', permission: ['trash'] },
            { to: '/admin/audit-logs', icon: 'fa-solid fa-clock-rotate-left', label: 'Nhật ký thao tác', permission: ['audit_view'] },
            { to: '/admin/settings/general', icon: 'fa-solid fa-sliders', label: 'Cài đặt chung', permission: ['setting'] },
        ],
    },
];

/** Admin Portal chuẩn Enterprise SaaS: grouped sidebar, thu gọn/mobile drawer, theme toggle, topbar hiện đại. */
export function AdminLayout() {
    const { me, can, logout } = useAdminAuth();
    const { isDark, toggleTheme } = useTheme();
    const toast = useToast();
    const navigate = useNavigate();
    const location = useLocation();
    const [collapsed, setCollapsed] = useState(() => localStorage.getItem(SIDER_KEY) === '1');
    const [mobileOpen, setMobileOpen] = useState(false);

    useEffect(() => {
        localStorage.setItem(SIDER_KEY, collapsed ? '1' : '0');
    }, [collapsed]);

    useEffect(() => {
        setMobileOpen(false);
    }, [location.pathname]);

    const onLogout = async () => {
        await logout();
        toast.success('Đăng xuất thành công');
        navigate('/admin/auth/login');
    };

    const initials = (me?.account.fullName || 'A')
        .split(' ')
        .map((w) => w[0])
        .slice(-2)
        .join('')
        .toUpperCase();

    return (
        <div className={`admin-app admin-shell${collapsed ? ' is-collapsed' : ''}`}>
            <ToastViewport />

            <aside className={`ad-sidebar${collapsed ? ' is-collapsed' : ''}${mobileOpen ? ' is-mobile-open' : ''}`}>
                <div className="ad-sidebar__brand">
                    <Link to="/admin/dashboard" className="ad-sidebar__logo">
                        <span className="ad-sidebar__logo-mark">
                            <i className="fa-solid fa-wave-square" aria-hidden="true" />
                        </span>
                        <span className="ad-sidebar__logo-text">Music Studio Admin</span>
                    </Link>
                </div>

                <nav className="ad-sidebar__nav" aria-label="Menu quản trị">
                    {MENU_GROUPS.map((group) => {
                        const visible = group.items.filter((m) => !m.permission || can(...m.permission));
                        if (!visible.length) return null;
                        return (
                            <div key={group.title} className="ad-nav-group">
                                <div className="ad-nav-group__label">{group.title}</div>
                                <ul className="ad-nav-list">
                                    {visible.map((m) => (
                                        <li key={m.to}>
                                            <NavLink
                                                to={m.to}
                                                end={m.to === '/admin/roles'}
                                                className={({ isActive }) => `ad-nav-link${isActive ? ' active' : ''}`}
                                                title={collapsed ? m.label : undefined}
                                            >
                                                <i className={m.icon} aria-hidden="true" />
                                                <span>{m.label}</span>
                                            </NavLink>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        );
                    })}
                </nav>

                <div className="ad-sidebar__foot">
                    <Link to="/" className="ad-nav-link" title="Mở trang nghe nhạc">
                        <i className="fa-solid fa-arrow-up-right-from-square" aria-hidden="true" />
                        <span>Mở trang nghe nhạc</span>
                    </Link>
                </div>
            </aside>

            <div className="ad-workspace">
                <header className="ad-topbar">
                    <div className="ad-topbar__left">
                        <button
                            id="toggleSidebar"
                            type="button"
                            className="cs-icon-btn d-none d-lg-inline-flex"
                            onClick={() => setCollapsed((c) => !c)}
                            aria-label="Thu gọn menu"
                            title={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
                        >
                            <i className="fa-solid fa-bars" aria-hidden="true" />
                        </button>
                        <button
                            type="button"
                            className="cs-icon-btn d-inline-flex d-lg-none"
                            onClick={() => setMobileOpen((o) => !o)}
                            aria-label="Mở menu quản trị"
                        >
                            <i className="fa-solid fa-bars" aria-hidden="true" />
                        </button>
                        <span className="small text-muted d-none d-sm-inline">
                            {me?.role?.title || 'Quản trị hệ thống'}
                        </span>
                    </div>

                    <div className="ad-topbar__right">
                        <button
                            type="button"
                            className="cs-icon-btn"
                            onClick={toggleTheme}
                            aria-label={isDark ? 'Chuyển giao diện sáng' : 'Chuyển giao diện tối'}
                            title={isDark ? 'Giao diện sáng' : 'Giao diện tối'}
                        >
                            <i className={`fa-solid ${isDark ? 'fa-sun' : 'fa-moon'}`} aria-hidden="true" />
                        </button>

                        <Link to="/admin/my-account" className="cs-user-pill">
                            <span className="cs-user-pill__avatar">{initials}</span>
                            <span className="d-none d-sm-inline">{me?.account.fullName}</span>
                        </Link>

                        <button
                            type="button"
                            className="pro-btn pro-btn--rose pro-btn--sm"
                            onClick={() => void onLogout()}
                            title="Đăng xuất"
                        >
                            <i className="fa-solid fa-right-from-bracket" aria-hidden="true" />
                            <span className="d-none d-md-inline">Đăng xuất</span>
                        </button>
                    </div>
                </header>

                <main className="ad-main">
                    <Outlet />
                </main>
            </div>
        </div>
    );
}

/** Layout đăng nhập Admin chuẩn SaaS */
export function AdminAuthLayout() {
    return (
        <div className="admin-app admin-auth-shell">
            <ToastViewport />
            <div className="admin-auth-card">
                <Outlet />
            </div>
        </div>
    );
}
