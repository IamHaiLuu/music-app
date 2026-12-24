import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useSetting } from '../../contexts/SettingContext';
import { useTheme } from '../../contexts/ThemeContext';
import { useToast } from '../../contexts/ToastContext';
import { SearchBox } from './SearchBox';
import { NotificationBell } from './NotificationBell';

/** Sidebar cố định bên trái của ứng dụng nghe nhạc (chuẩn Spotify/Tidal/ZingMP3 Pro) */
export function ClientSidebar() {
    const { user } = useAuth();
    const { setting } = useSetting();

    return (
        <aside className="cs-sidebar" aria-label="Điều hướng chính">
            <Link to="/" className="cs-brand">
                <img
                    src={setting?.logo || '/images/logo.png'}
                    alt={setting?.webSiteName || 'Music App'}
                    className="cs-brand__logo"
                />
                <div>
                    <div className="cs-brand__name">{setting?.webSiteName || 'Music App'}</div>
                    <div className="cs-brand__tag">Hi-Fi Streaming</div>
                </div>
            </Link>

            <nav className="cs-nav-group" aria-label="Khám phá">
                <div className="cs-nav-group__label">Khám phá</div>
                <ul className="cs-nav-list">
                    <li>
                        <NavLink to="/" end className={({ isActive }) => `cs-nav-link${isActive ? ' active' : ''}`}>
                            <i className="fa-solid fa-house" aria-hidden="true" />
                            <span>Trang chủ</span>
                        </NavLink>
                    </li>
                    <li>
                        <NavLink to="/charts" className={({ isActive }) => `cs-nav-link${isActive ? ' active' : ''}`}>
                            <i className="fa-solid fa-fire-flame-curved" aria-hidden="true" />
                            <span>Bảng xếp hạng</span>
                        </NavLink>
                    </li>
                    <li>
                        <NavLink to="/topics" className={({ isActive }) => `cs-nav-link${isActive ? ' active' : ''}`}>
                            <i className="fa-solid fa-compass" aria-hidden="true" />
                            <span>Chủ đề & Thể loại</span>
                        </NavLink>
                    </li>
                    <li>
                        <NavLink to="/singers" className={({ isActive }) => `cs-nav-link${isActive ? ' active' : ''}`}>
                            <i className="fa-solid fa-microphone-lines" aria-hidden="true" />
                            <span>Nghệ sĩ</span>
                        </NavLink>
                    </li>
                    <li>
                        <NavLink to="/albums" className={({ isActive }) => `cs-nav-link${isActive ? ' active' : ''}`}>
                            <i className="fa-solid fa-compact-disc" aria-hidden="true" />
                            <span>Album / EP</span>
                        </NavLink>
                    </li>
                    <li>
                        <NavLink to="/party" className={({ isActive }) => `cs-nav-link${isActive ? ' active' : ''}`}>
                            <i className="fa-solid fa-headphones-simple" aria-hidden="true" />
                            <span>Phòng nghe chung</span>
                        </NavLink>
                    </li>
                </ul>
            </nav>

            <nav className="cs-nav-group" aria-label="Thư viện cá nhân">
                <div className="cs-nav-group__label">Thư viện của tôi</div>
                <ul className="cs-nav-list">
                    <li>
                        <NavLink to="/favorite-songs" className={({ isActive }) => `cs-nav-link${isActive ? ' active' : ''}`}>
                            <i className="fa-solid fa-heart" aria-hidden="true" />
                            <span>Bài hát yêu thích</span>
                        </NavLink>
                    </li>
                    <li>
                        <NavLink to="/playlists" className={({ isActive }) => `cs-nav-link${isActive ? ' active' : ''}`}>
                            <i className="fa-solid fa-record-vinyl" aria-hidden="true" />
                            <span>Playlist cá nhân</span>
                        </NavLink>
                    </li>
                    <li>
                        <NavLink to="/history" className={({ isActive }) => `cs-nav-link${isActive ? ' active' : ''}`}>
                            <i className="fa-solid fa-clock-rotate-left" aria-hidden="true" />
                            <span>Nghe gần đây</span>
                        </NavLink>
                    </li>
                    <li>
                        <NavLink to="/stats" className={({ isActive }) => `cs-nav-link${isActive ? ' active' : ''}`}>
                            <i className="fa-solid fa-chart-pie" aria-hidden="true" />
                            <span>Thống kê gu nhạc</span>
                        </NavLink>
                    </li>
                </ul>
            </nav>

            <div className="cs-sidebar__promo">
                {user ? (
                    <>
                        <div className="cs-sidebar__promo-title">Xin chào, {user.fullName}</div>
                        <div className="cs-sidebar__promo-desc">
                            Tạo danh sách phát riêng, lưu bài hát yêu thích và đồng bộ lịch sử nghe mọi lúc.
                        </div>
                        <Link to="/playlists" className="pro-btn pro-btn--primary pro-btn--sm w-100">
                            <i className="fa-solid fa-plus" aria-hidden="true" /> Tạo Playlist mới
                        </Link>
                    </>
                ) : (
                    <>
                        <div className="cs-sidebar__promo-title">Trải nghiệm đầy đủ hơn</div>
                        <div className="cs-sidebar__promo-desc">
                            Đăng nhập để tạo playlist cá nhân, theo dõi nghệ sĩ và lưu lịch sử nghe nhạc.
                        </div>
                        <Link to="/users/login" className="pro-btn pro-btn--primary pro-btn--sm w-100">
                            Đăng nhập ngay
                        </Link>
                    </>
                )}
            </div>
        </aside>
    );
}

/** Sticky Glass Topbar: Back/Forward, SearchBox, Ctrl+K Command Palette, Theme Toggle, User Auth */
export function ClientTopbar({ onOpenCommand }: { onOpenCommand: () => void }) {
    const { user, logout } = useAuth();
    const { isDark, toggleTheme } = useTheme();
    const toast = useToast();
    const navigate = useNavigate();

    const onLogout = async () => {
        await logout();
        toast.success('Đăng xuất thành công');
        navigate('/');
    };

    const initials = (user?.fullName || 'U')
        .split(' ')
        .map((w) => w[0])
        .slice(-2)
        .join('')
        .toUpperCase();

    return (
        <header className="cs-topbar">
            <div className="cs-topbar__left">
                <div className="cs-history-btns">
                    <button type="button" className="cs-icon-btn" onClick={() => navigate(-1)} aria-label="Quay lại" title="Quay lại">
                        <i className="fa-solid fa-chevron-left" aria-hidden="true" />
                    </button>
                    <button type="button" className="cs-icon-btn" onClick={() => navigate(1)} aria-label="Tiến tới" title="Tiến tới">
                        <i className="fa-solid fa-chevron-right" aria-hidden="true" />
                    </button>
                </div>
                <SearchBox />
            </div>

            <div className="cs-topbar__right">
                <button
                    type="button"
                    className="cs-cmd-trigger"
                    onClick={onOpenCommand}
                    title="Tìm nhanh & Phím tắt (Ctrl+K)"
                >
                    <i className="fa-solid fa-magnifying-glass" aria-hidden="true" />
                    <span>Tìm nhanh</span>
                    <span className="cs-kbd">Ctrl K</span>
                </button>

                <NotificationBell />

                <button
                    type="button"
                    className="cs-icon-btn"
                    onClick={toggleTheme}
                    aria-label={isDark ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
                    title={isDark ? 'Giao diện sáng' : 'Giao diện tối'}
                >
                    <i className={`fa-solid ${isDark ? 'fa-sun' : 'fa-moon'}`} aria-hidden="true" />
                </button>

                {user ? (
                    <>
                        <Link to="/users/info" className="cs-user-pill" title="Hồ sơ cá nhân">
                            {user.avatar ? (
                                <img src={user.avatar} alt={user.fullName} className="cs-user-pill__avatar" />
                            ) : (
                                <span className="cs-user-pill__avatar">{initials}</span>
                            )}
                            <span className="d-none d-md-inline">{user.fullName}</span>
                        </Link>
                        <button
                            type="button"
                            className="cs-icon-btn"
                            onClick={() => void onLogout()}
                            aria-label="Đăng xuất"
                            title="Đăng xuất"
                        >
                            <i className="fa-solid fa-right-from-bracket" aria-hidden="true" />
                        </button>
                    </>
                ) : (
                    <>
                        <Link to="/users/register" className="pro-btn pro-btn--ghost pro-btn--sm d-none d-sm-inline-flex">
                            Đăng ký
                        </Link>
                        <Link to="/users/login" className="pro-btn pro-btn--primary pro-btn--sm">
                            Đăng nhập
                        </Link>
                    </>
                )}
            </div>
        </header>
    );
}

/** Thanh điều hướng đáy cho thiết bị di động (<992px) */
export function MobileBottomNav() {
    const { user } = useAuth();
    return (
        <nav className="cs-mobile-nav" aria-label="Điều hướng di động">
            <NavLink to="/" end className={({ isActive }) => `cs-mobile-nav__item${isActive ? ' active' : ''}`}>
                <i className="fa-solid fa-house" aria-hidden="true" />
                <span>Trang chủ</span>
            </NavLink>
            <NavLink to="/charts" className={({ isActive }) => `cs-mobile-nav__item${isActive ? ' active' : ''}`}>
                <i className="fa-solid fa-fire-flame-curved" aria-hidden="true" />
                <span>BXH</span>
            </NavLink>
            <NavLink to="/search/result" className={({ isActive }) => `cs-mobile-nav__item${isActive ? ' active' : ''}`}>
                <i className="fa-solid fa-magnifying-glass" aria-hidden="true" />
                <span>Tìm kiếm</span>
            </NavLink>
            <NavLink to="/playlists" className={({ isActive }) => `cs-mobile-nav__item${isActive ? ' active' : ''}`}>
                <i className="fa-solid fa-record-vinyl" aria-hidden="true" />
                <span>Thư viện</span>
            </NavLink>
            <NavLink
                to={user ? '/users/info' : '/users/login'}
                className={({ isActive }) => `cs-mobile-nav__item${isActive ? ' active' : ''}`}
            >
                <i className="fa-solid fa-user" aria-hidden="true" />
                <span>{user ? 'Tôi' : 'Đăng nhập'}</span>
            </NavLink>
        </nav>
    );
}

/** Tương thích ngược tên export Header nếu cần */
export const Header = ClientTopbar;

/** Footer tinh gọn */
export function Footer() {
    const { setting } = useSetting();
    return (
        <footer className="cs-footer">
            <span>{setting?.copyRight || '© Music App — Enterprise Audio Platform'}</span>
            <div className="d-flex flex-wrap align-items-center" style={{ gap: 16 }}>
                {setting?.phone && (
                    <span>
                        <i className="fa-solid fa-phone mr-1" aria-hidden="true" />
                        {setting.phone}
                    </span>
                )}
                {setting?.email && (
                    <span>
                        <i className="fa-solid fa-envelope mr-1" aria-hidden="true" />
                        {setting.email}
                    </span>
                )}
                {setting?.address && (
                    <span>
                        <i className="fa-solid fa-location-dot mr-1" aria-hidden="true" />
                        {setting.address}
                    </span>
                )}
            </div>
        </footer>
    );
}

/** Tiêu đề trang chuẩn thiết kế mới */
export function BoxHead({ title, subtitle }: { title: string; subtitle?: string }) {
    return (
        <div className="cs-page-head mb-3">
            <div>
                <h1 className="cs-page-head__title">{title}</h1>
                {subtitle && <p className="cs-section__sub">{subtitle}</p>}
            </div>
        </div>
    );
}
