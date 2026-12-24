import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { PlaylistDTO } from '@shared/types/api';
import { musicService } from '../../services/music.service';
import { errorMessage } from '../../services/http';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { useModalA11y } from '../../hooks/useModalA11y';

/** Modal nhẹ để thêm nhanh 1 bài hát vào playlist cá nhân (hoặc tạo playlist mới ngay tại chỗ). */
export function AddToPlaylistModal({ songId, songTitle, onClose }: { songId: string; songTitle: string; onClose: () => void }) {
    const { user } = useAuth();
    const toast = useToast();
    const navigate = useNavigate();
    const [playlists, setPlaylists] = useState<PlaylistDTO[]>([]);
    const [loading, setLoading] = useState(true);
    const [newTitle, setNewTitle] = useState('');
    const [creating, setCreating] = useState(false);
    const dialogRef = useModalA11y<HTMLDivElement>(onClose, { initialFocus: 'input[type="text"]' });

    // Giữ callback/đối tượng không ổn định trong ref → effect chỉ chạy lại khi user đổi (tránh gọi API liên tục)
    const onCloseRef = useRef(onClose);
    const toastRef = useRef(toast);
    const navigateRef = useRef(navigate);
    useEffect(() => {
        onCloseRef.current = onClose;
        toastRef.current = toast;
        navigateRef.current = navigate;
    });

    useEffect(() => {
        if (!user) {
            onCloseRef.current();
            navigateRef.current('/users/login');
            return;
        }
        let cancelled = false;
        musicService
            .playlists('mine')
            .then((r) => {
                if (!cancelled) setPlaylists(r.data);
            })
            .catch((e) => {
                if (!cancelled) toastRef.current.error(errorMessage(e));
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [user]);

    const onAdd = async (playlistId: string) => {
        try {
            await musicService.addSongToPlaylist(playlistId, songId);
            toast.success('Đã thêm bài hát vào playlist!');
            onClose();
        } catch (e) {
            toast.error(errorMessage(e));
        }
    };

    const onCreateAndAdd = async (e: FormEvent) => {
        e.preventDefault();
        if (!newTitle.trim()) return;
        setCreating(true);
        try {
            const fd = new FormData();
            fd.append('title', newTitle.trim());
            fd.append('isPublic', 'true');
            const created = await musicService.createPlaylist(fd);
            await musicService.addSongToPlaylist(created.data._id, songId);
            toast.success(`Đã tạo "${created.data.title}" và thêm bài hát!`);
            onClose();
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setCreating(false);
        }
    };

    return (
        <div className="mp-modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Thêm vào playlist">
            <div className="mp-modal card" ref={dialogRef} onClick={(e) => e.stopPropagation()}>
                <div className="card-header d-flex justify-content-between align-items-center">
                    <strong>Thêm "{songTitle}" vào playlist</strong>
                    <button type="button" className="close" onClick={onClose} aria-label="Đóng">
                        &times;
                    </button>
                </div>
                <div className="card-body">
                    {loading ? (
                        <div className="text-center py-3 text-muted">Đang tải...</div>
                    ) : playlists.length === 0 ? (
                        <p className="text-muted small">Bạn chưa có playlist nào. Tạo mới ngay bên dưới:</p>
                    ) : (
                        <div className="list-group mb-3" style={{ maxHeight: 220, overflowY: 'auto' }}>
                            {playlists.map((p) => {
                                const exists = p.songIds?.includes(songId);
                                return (
                                    <button
                                        key={p._id}
                                        type="button"
                                        className="list-group-item list-group-item-action d-flex justify-content-between align-items-center"
                                        disabled={exists}
                                        onClick={() => void onAdd(p._id)}
                                    >
                                        <span>
                                            <i className="fa-solid fa-record-vinyl mr-2 text-primary" />
                                            {p.title}
                                        </span>
                                        <span className="badge badge-secondary">{exists ? 'Đã có' : `${p.songCount ?? p.songIds?.length ?? 0} bài`}</span>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                    <form onSubmit={onCreateAndAdd} className="input-group input-group-sm">
                        <input
                            type="text"
                            className="form-control"
                            placeholder="Tên playlist mới..."
                            value={newTitle}
                            onChange={(e) => setNewTitle(e.target.value)}
                            required
                        />
                        <div className="input-group-append">
                            <button type="submit" className="btn btn-primary" disabled={creating}>
                                + Tạo &amp; Thêm
                            </button>
                        </div>
                    </form>
                </div>
            </div>
        </div>
    );
}
