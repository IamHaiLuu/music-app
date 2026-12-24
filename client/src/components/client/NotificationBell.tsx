import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { NotificationDTO } from '@shared/types/api';
import { musicService } from '../../services/music.service';
import { useAuth } from '../../contexts/AuthContext';
import { useModalA11y } from '../../hooks/useModalA11y';

/** Chuông thông báo realtime trên Topbar (bài hát/album mới từ nghệ sĩ theo dõi & phản hồi bình luận). */
export function NotificationBell() {
    const { user } = useAuth();
    const navigate = useNavigate();
    const [open, setOpen] = useState(false);
    const [items, setItems] = useState<NotificationDTO[]>([]);
    const [unread, setUnread] = useState(0);
    const wrapRef = useRef<HTMLDivElement | null>(null);
    const closeDropdown = useCallback(() => setOpen(false), []);
    const dropdownRef = useModalA11y<HTMLDivElement>(closeDropdown, { active: open && !!user });

    const load = useCallback(() => {
        if (!user) return;
        musicService
            .notifications()
            .then((r) => {
                setItems(r.data.items || []);
                setUnread(r.data.unreadCount || 0);
            })
            .catch(() => undefined);
    }, [user]);

    useEffect(() => {
        if (!user) {
            setOpen(false);
            setItems([]);
            setUnread(0);
            return;
        }
        load();
        // Tạm dừng polling khi tab bị ẩn; tải lại ngay khi tab hiện lại
        const t = window.setInterval(() => {
            if (!document.hidden) load();
        }, 45_000);
        const onVisible = () => {
            if (!document.hidden) load();
        };
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            window.clearInterval(t);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [user, load]);

    useEffect(() => {
        const onClick = (e: MouseEvent) => {
            if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
        };
        document.addEventListener('mousedown', onClick);
        return () => document.removeEventListener('mousedown', onClick);
    }, []);

    if (!user) return null;

    const onOpenItem = async (n: NotificationDTO) => {
        if (!n.read) {
            setItems((list) => list.map((x) => (x._id === n._id ? { ...x, read: true } : x)));
            setUnread((u) => Math.max(0, u - 1));
            void musicService.markNotificationRead(n._id).catch(() => undefined);
        }
        setOpen(false);
        if (n.link) navigate(n.link);
    };

    const onReadAll = async () => {
        setItems((list) => list.map((x) => ({ ...x, read: true })));
        setUnread(0);
        void musicService.markAllNotificationsRead().catch(() => undefined);
    };

    return (
        <div ref={wrapRef} style={{ position: 'relative' }}>
            <button
                type="button"
                className="cs-icon-btn"
                onClick={() => {
                    const next = !open;
                    setOpen(next);
                    if (next) load();
                }}
                aria-label="Thông báo"
                title="Thông báo"
                style={{ position: 'relative' }}
            >
                <i className="fa-regular fa-bell" aria-hidden="true" />
                {unread > 0 && (
                    <span
                        style={{
                            position: 'absolute',
                            top: -2,
                            right: -2,
                            minWidth: 17,
                            height: 17,
                            padding: '0 4px',
                            borderRadius: 99,
                            background: 'var(--rose)',
                            color: '#fff',
                            fontSize: 10,
                            fontWeight: 800,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                        }}
                    >
                        {unread > 99 ? '99+' : unread}
                    </span>
                )}
            </button>

            {open && (
                <div
                    ref={dropdownRef}
                    className="cs-search__dropdown show"
                    style={{ left: 'auto', right: 0, width: 'min(360px, 92vw)', padding: 0 }}
                    role="dialog"
                    aria-label="Danh sách thông báo"
                >
                    <div
                        className="d-flex align-items-center justify-content-between px-3 py-2"
                        style={{ borderBottom: '1px solid var(--border-subtle)' }}
                    >
                        <strong className="small">Thông báo ({unread} chưa đọc)</strong>
                        {unread > 0 && (
                            <button type="button" className="btn btn-link btn-sm p-0" onClick={() => void onReadAll()}>
                                Đọc tất cả
                            </button>
                        )}
                    </div>
                    <div style={{ maxHeight: 360, overflowY: 'auto', padding: 6 }}>
                        {items.length === 0 ? (
                            <div className="text-center py-4 small text-muted">Chưa có thông báo nào.</div>
                        ) : (
                            items.map((n) => (
                                <button
                                    key={n._id}
                                    type="button"
                                    className="cs-search__item w-100 border-0 text-left"
                                    style={{ background: n.read ? 'transparent' : 'var(--accent-soft)' }}
                                    onClick={() => void onOpenItem(n)}
                                >
                                    <span className="cs-search__thumb">
                                        {n.image ? (
                                            <img src={n.image} alt="" />
                                        ) : (
                                            <i className="fa-solid fa-bell text-success" aria-hidden="true" />
                                        )}
                                    </span>
                                    <span style={{ flex: 1, minWidth: 0 }}>
                                        <span className="cs-search__title d-block">{n.title}</span>
                                        <span className="cs-search__sub d-block" style={{ whiteSpace: 'normal' }}>
                                            {n.message}
                                        </span>
                                        <span className="d-block text-muted" style={{ fontSize: 11 }}>
                                            {new Date(n.createdAt).toLocaleString('vi-VN')}
                                        </span>
                                    </span>
                                </button>
                            ))
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
