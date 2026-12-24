import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { musicService } from '../../services/music.service';
import { errorMessage } from '../../services/http';
import { useFetch } from '../../hooks/useFetch';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { usePlayer } from '../../contexts/PlayerContext';
import { AsyncView } from '../../components/common/AsyncView';
import { CardGridSkeleton, TrackListSkeleton } from '../../components/common/Skeletons';
import { NotFoundPage } from '../../components/common/NotFoundPage';
import { SongItem, buildQueue } from '../../components/client/SongItem';
import { ImageUpload } from '../../components/common/ImageUpload';
import { RequireUser } from '../../guards/guards';

// ===================== [/playlists] Danh sách playlist cá nhân + cộng đồng =====================
export function PlaylistsPage() {
    usePageTitle('Playlist');
    const { user, loading: authLoading } = useAuth();
    const toast = useToast();
    // null = chưa chọn → mặc định theo trạng thái đăng nhập SAU khi auth tải xong
    const [scope, setScope] = useState<'mine' | 'public' | null>(null);
    const [showCreate, setShowCreate] = useState(false);
    const [title, setTitle] = useState('');
    const [description, setDescription] = useState('');
    const [isPublic, setIsPublic] = useState(true);
    const [avatar, setAvatar] = useState<File | null>(null);
    const [creating, setCreating] = useState(false);

    const activeScope: 'mine' | 'public' = !user ? 'public' : (scope ?? 'mine');
    const { data, loading, error, isEmpty, reload } = useFetch(
        () =>
            authLoading
                ? new Promise<never>(() => undefined) // chờ auth xác định xong mới tải (tránh tải nhầm scope)
                : musicService.playlists(activeScope),
        [activeScope, authLoading]
    );

    const onCreate = async (e: FormEvent) => {
        e.preventDefault();
        if (!title.trim()) return;
        setCreating(true);
        try {
            const fd = new FormData();
            fd.append('title', title.trim());
            fd.append('description', description.trim());
            fd.append('isPublic', String(isPublic));
            if (avatar) fd.append('avatar', avatar);
            await musicService.createPlaylist(fd);
            setTitle('');
            setDescription('');
            setAvatar(null);
            setShowCreate(false);
            toast.success('Tạo playlist thành công!');
            setScope('mine');
            reload();
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setCreating(false);
        }
    };

    const onDelete = async (id: string) => {
        if (!window.confirm('Bạn có chắc muốn xóa playlist này?')) return;
        try {
            await musicService.deletePlaylist(id);
            toast.success('Đã xóa playlist');
            reload();
        } catch (err) {
            toast.error(errorMessage(err));
        }
    };

    return (
        <div>
            <div className="cs-page-head">
                <div>
                    <h1 className="cs-page-head__title">Playlist</h1>
                    <p className="cs-section__sub">Quản lý danh sách phát cá nhân và khám phá playlist cộng đồng</p>
                </div>
                {user ? (
                    <button type="button" className="pro-btn pro-btn--primary" onClick={() => setShowCreate((v) => !v)}>
                        <i className="fa-solid fa-plus" aria-hidden="true" /> Tạo playlist mới
                    </button>
                ) : (
                    <Link to="/users/login" className="pro-btn pro-btn--secondary">
                        Đăng nhập để tạo playlist
                    </Link>
                )}
            </div>

            {showCreate && (
                <div className="card mb-4">
                    <div className="card-header">Tạo playlist mới</div>
                    <div className="card-body">
                        <form onSubmit={onCreate}>
                            <div className="form-group">
                                <label>Tên playlist *</label>
                                <input type="text" className="form-control" required value={title} onChange={(e) => setTitle(e.target.value)} />
                            </div>
                            <div className="form-group">
                                <label>Mô tả</label>
                                <textarea className="form-control" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
                            </div>
                            <ImageUpload label="Ảnh bìa (tùy chọn)" file={avatar} onChange={setAvatar} />
                            <div className="form-group form-check">
                                <input
                                    id="plPublic"
                                    type="checkbox"
                                    className="form-check-input"
                                    checked={isPublic}
                                    onChange={(e) => setIsPublic(e.target.checked)}
                                />
                                <label htmlFor="plPublic" className="form-check-label">
                                    Công khai (cho phép chia sẻ liên kết)
                                </label>
                            </div>
                            <button type="submit" className="btn btn-primary btn-sm" disabled={creating}>
                                {creating ? 'Đang tạo...' : 'Tạo playlist'}
                            </button>
                            <button type="button" className="btn btn-secondary btn-sm ml-2" onClick={() => setShowCreate(false)}>
                                Hủy
                            </button>
                        </form>
                    </div>
                </div>
            )}

            {user && (
                <div className="cs-tabs" role="tablist">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeScope === 'mine'}
                        className={`cs-tab${activeScope === 'mine' ? ' active' : ''}`}
                        onClick={() => setScope('mine')}
                    >
                        Playlist của tôi
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeScope === 'public'}
                        className={`cs-tab${activeScope === 'public' ? ' active' : ''}`}
                        onClick={() => setScope('public')}
                    >
                        Playlist cộng đồng
                    </button>
                </div>
            )}

            <AsyncView
                loading={loading}
                error={error}
                empty={isEmpty}
                emptyMessage={activeScope === 'mine' ? 'Bạn chưa tạo playlist nào.' : 'Chưa có playlist công khai nào.'}
                skeleton={<CardGridSkeleton count={6} />}
                onRetry={reload}
            >
                <div className="cs-card-grid">
                    {data?.map((pl) => (
                        <div key={pl._id} className="cs-media-card">
                            <Link to={`/playlists/${pl.slug || pl._id}`} className="cs-media-card__art">
                                {pl.avatar ? (
                                    <img src={pl.avatar} alt={pl.title} loading="lazy" />
                                ) : (
                                    <i className="fa-solid fa-record-vinyl fa-3x" aria-hidden="true" />
                                )}
                                <span className="cs-media-card__fab" aria-hidden="true">
                                    <i className="fa-solid fa-play" />
                                </span>
                            </Link>
                            <div className="d-flex justify-content-between align-items-center mb-1" style={{ gap: 6 }}>
                                <Link to={`/playlists/${pl.slug || pl._id}`} className="cs-media-card__title text-reset mb-0">
                                    {pl.title}
                                </Link>
                                <span className="cs-chip py-0 px-2" style={{ fontSize: 11 }}>
                                    {pl.isPublic ? 'Công khai' : 'Riêng tư'}
                                </span>
                            </div>
                            <div className="cs-media-card__sub mb-2">
                                {pl.songCount ?? pl.songIds?.length ?? 0} bài hát
                                {pl.owner?.fullName ? ` · ${pl.owner.fullName}` : ''}
                            </div>
                            {user && user._id === pl.userId && (
                                <button
                                    type="button"
                                    className="pro-btn pro-btn--rose pro-btn--sm mt-auto align-self-start"
                                    onClick={() => void onDelete(pl._id)}
                                >
                                    <i className="fa-solid fa-trash-can" aria-hidden="true" /> Xóa
                                </button>
                            )}
                        </div>
                    ))}
                </div>
            </AsyncView>
        </div>
    );
}

// ===================== [/playlists/:idOrSlug] Chi tiết playlist + Sắp xếp + Sửa + Chia sẻ =====================
export function PlaylistDetailPage() {
    const { idOrSlug = '' } = useParams();
    const { user } = useAuth();
    const toast = useToast();
    const navigate = useNavigate();
    const { playTrack } = usePlayer();
    const { data, loading, error, status, reload } = useFetch(() => musicService.playlistDetail(idOrSlug), [idOrSlug]);
    usePageTitle(data?.title || 'Playlist');

    const [editing, setEditing] = useState(false);
    const [editTitle, setEditTitle] = useState('');
    const [editDesc, setEditDesc] = useState('');
    const [editPublic, setEditPublic] = useState(true);
    const [editAvatar, setEditAvatar] = useState<File | null>(null);
    const [saving, setSaving] = useState(false);

    const songs = useMemo(() => data?.songs ?? [], [data]);
    const queue = useMemo(() => buildQueue(songs.map((s) => ({ song: s, singer: s.infoSinger }))), [songs]);
    const isOwner = !!user && !!data && user._id === data.userId;

    if (status === 404) return <NotFoundPage />;

    const startEdit = () => {
        if (!data) return;
        setEditTitle(data.title);
        setEditDesc(data.description || '');
        setEditPublic(data.isPublic);
        setEditAvatar(null);
        setEditing(true);
    };

    const onSaveEdit = async (e: FormEvent) => {
        e.preventDefault();
        if (!data) return;
        setSaving(true);
        try {
            const fd = new FormData();
            fd.append('title', editTitle.trim());
            fd.append('description', editDesc.trim());
            fd.append('isPublic', String(editPublic));
            if (editAvatar) fd.append('avatar', editAvatar);
            await musicService.updatePlaylist(data._id, fd);
            setEditing(false);
            toast.success('Đã cập nhật playlist');
            reload();
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setSaving(false);
        }
    };

    const onRemoveSong = async (songId: string) => {
        if (!data) return;
        try {
            await musicService.removeSongFromPlaylist(data._id, songId);
            toast.success('Đã gỡ bài hát khỏi playlist');
            reload();
        } catch (err) {
            toast.error(errorMessage(err));
        }
    };

    const onMoveSong = async (from: number, to: number) => {
        if (!data || to < 0 || to >= songs.length) return;
        const ids = songs.map((s) => s._id);
        const [moved] = ids.splice(from, 1);
        ids.splice(to, 0, moved);
        try {
            await musicService.reorderPlaylist(data._id, ids);
            reload();
        } catch (err) {
            toast.error(errorMessage(err));
        }
    };

    const onShare = async () => {
        try {
            await navigator.clipboard.writeText(window.location.href);
            toast.success('Đã sao chép liên kết chia sẻ playlist');
        } catch {
            toast.error('Không thể sao chép liên kết');
        }
    };

    const onDeletePlaylist = async () => {
        if (!data || !window.confirm('Xóa playlist này?')) return;
        try {
            await musicService.deletePlaylist(data._id);
            toast.success('Đã xóa playlist');
            navigate('/playlists');
        } catch (err) {
            toast.error(errorMessage(err));
        }
    };

    return (
        <div className="container my-4 page-songs">
            <AsyncView loading={loading} error={error} onRetry={reload}>
                {data && (
                    <>
                        <div className="card mb-4 border-0 shadow-sm">
                            <div className="card-body d-flex flex-column flex-md-row align-items-center">
                                {data.avatar ? (
                                    <img
                                        src={data.avatar}
                                        alt={data.title}
                                        className="rounded mr-md-4 mb-3 mb-md-0"
                                        style={{ width: 160, height: 160, objectFit: 'cover' }}
                                    />
                                ) : (
                                    <div
                                        className="rounded bg-light d-flex align-items-center justify-content-center mr-md-4 mb-3 mb-md-0"
                                        style={{ width: 160, height: 160 }}
                                    >
                                        <i className="fa-solid fa-record-vinyl fa-3x text-primary" />
                                    </div>
                                )}
                                <div className="flex-grow-1">
                                    <span className={`badge ${data.isPublic ? 'badge-success' : 'badge-secondary'} mb-1`}>
                                        {data.isPublic ? 'Công khai' : 'Riêng tư'}
                                    </span>
                                    <h1 className="h2 mb-1">{data.title}</h1>
                                    <p className="text-muted mb-2">
                                        {data.owner?.fullName ? `Tạo bởi ${data.owner.fullName} · ` : ''}
                                        {songs.length} bài hát
                                    </p>
                                    {data.description && <p className="small">{data.description}</p>}
                                    <div className="d-flex flex-wrap">
                                        {queue.length > 0 && (
                                            <button type="button" className="btn btn-primary btn-sm mr-2 mb-1" onClick={() => playTrack(queue[0], queue)}>
                                                <i className="fa-solid fa-play mr-1" /> Phát tất cả
                                            </button>
                                        )}
                                        {data.isPublic && (
                                            <button type="button" className="btn btn-outline-secondary btn-sm mr-2 mb-1" onClick={() => void onShare()}>
                                                <i className="fa-solid fa-share-nodes mr-1" /> Chia sẻ
                                            </button>
                                        )}
                                        {isOwner && (
                                            <>
                                                <button type="button" className="btn btn-outline-warning btn-sm mr-2 mb-1" onClick={startEdit}>
                                                    <i className="fa-solid fa-pen mr-1" /> Sửa
                                                </button>
                                                <button type="button" className="btn btn-outline-danger btn-sm mb-1" onClick={() => void onDeletePlaylist()}>
                                                    <i className="fa-solid fa-trash mr-1" /> Xóa
                                                </button>
                                            </>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </div>

                        {editing && (
                            <div className="card mb-4">
                                <div className="card-header">Chỉnh sửa playlist</div>
                                <div className="card-body">
                                    <form onSubmit={onSaveEdit}>
                                        <div className="form-group">
                                            <label>Tên playlist *</label>
                                            <input type="text" className="form-control" required value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
                                        </div>
                                        <div className="form-group">
                                            <label>Mô tả</label>
                                            <textarea className="form-control" rows={2} value={editDesc} onChange={(e) => setEditDesc(e.target.value)} />
                                        </div>
                                        <ImageUpload label="Ảnh bìa" file={editAvatar} currentUrl={data.avatar} onChange={setEditAvatar} />
                                        <div className="form-group form-check">
                                            <input id="editPlPub" type="checkbox" className="form-check-input" checked={editPublic} onChange={(e) => setEditPublic(e.target.checked)} />
                                            <label htmlFor="editPlPub" className="form-check-label">
                                                Công khai
                                            </label>
                                        </div>
                                        <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
                                            Lưu
                                        </button>
                                        <button type="button" className="btn btn-secondary btn-sm ml-2" onClick={() => setEditing(false)}>
                                            Hủy
                                        </button>
                                    </form>
                                </div>
                            </div>
                        )}

                        {songs.length > 0 ? (
                            <div className="row">
                                {songs.map((song, idx) => (
                                    <div key={song._id} className="col-12 col-md-6 mb-3">
                                        <SongItem
                                            song={song}
                                            singer={song.infoSinger}
                                            singers={song.infoSingers}
                                            queue={queue}
                                            extraActions={
                                                isOwner ? (
                                                    <>
                                                        <button
                                                            type="button"
                                                            className="btn btn-link btn-sm p-0 mr-2 text-muted"
                                                            disabled={idx === 0}
                                                            onClick={() => void onMoveSong(idx, idx - 1)}
                                                            title="Đưa lên"
                                                        >
                                                            <i className="fa-solid fa-arrow-up" />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="btn btn-link btn-sm p-0 mr-2 text-muted"
                                                            disabled={idx === songs.length - 1}
                                                            onClick={() => void onMoveSong(idx, idx + 1)}
                                                            title="Đưa xuống"
                                                        >
                                                            <i className="fa-solid fa-arrow-down" />
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="btn btn-link btn-sm p-0 text-danger"
                                                            onClick={() => void onRemoveSong(song._id)}
                                                            title="Gỡ khỏi playlist"
                                                        >
                                                            <i className="fa-solid fa-xmark mr-1" />
                                                            Gỡ
                                                        </button>
                                                    </>
                                                ) : undefined
                                            }
                                        />
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <p className="text-muted text-center py-4">
                                Playlist chưa có bài hát. Bấm nút <strong>Playlist</strong> trên bất kỳ bài hát nào để thêm vào!
                            </p>
                        )}
                    </>
                )}
            </AsyncView>
        </div>
    );
}

// ===================== [/history] Lịch sử nghe gần đây =====================
function HistoryInner() {
    usePageTitle('Lịch sử nghe nhạc');
    const toast = useToast();
    const { playTrack } = usePlayer();
    const { data, loading, error, isEmpty, reload } = useFetch(() => musicService.history(), []);
    const queue = useMemo(
        () => buildQueue((data ?? []).map((h) => ({ song: h.infoSong, singer: h.infoSong.infoSinger }))),
        [data]
    );

    const onClear = async () => {
        if (!window.confirm('Xóa toàn bộ lịch sử nghe nhạc?')) return;
        try {
            await musicService.clearHistory();
            toast.success('Đã xóa lịch sử nghe nhạc');
            reload();
        } catch (err) {
            toast.error(errorMessage(err));
        }
    };

    return (
        <div>
            <div className="cs-page-head">
                <div>
                    <h1 className="cs-page-head__title">Nghe gần đây</h1>
                    <p className="cs-section__sub">Các bài hát bạn vừa phát trong thời gian gần đây</p>
                </div>
                {queue.length > 0 && (
                    <div className="d-flex" style={{ gap: 8 }}>
                        <button type="button" className="pro-btn pro-btn--primary pro-btn--sm" onClick={() => playTrack(queue[0], queue)}>
                            <i className="fa-solid fa-play" aria-hidden="true" /> Phát lại
                        </button>
                        <button type="button" className="pro-btn pro-btn--rose pro-btn--sm" onClick={() => void onClear()}>
                            <i className="fa-solid fa-trash" aria-hidden="true" /> Xóa lịch sử
                        </button>
                    </div>
                )}
            </div>
            <AsyncView
                loading={loading}
                error={error}
                empty={isEmpty}
                emptyMessage="Bạn chưa nghe bài hát nào gần đây."
                skeleton={<TrackListSkeleton count={4} />}
                onRetry={reload}
            >
                <div className="cs-track-grid">
                    {data?.map((item) => (
                        <SongItem
                            key={item._id}
                            song={item.infoSong}
                            singer={item.infoSong.infoSinger}
                            singers={item.infoSong.infoSingers}
                            queue={queue}
                            footer={
                                <div className="small text-muted mt-1">
                                    <i className="fa-solid fa-clock-rotate-left mr-1" aria-hidden="true" />
                                    {new Date(item.playedAt).toLocaleString('vi-VN')}
                                </div>
                            }
                        />
                    ))}
                </div>
            </AsyncView>
        </div>
    );
}

export function HistoryPage() {
    return (
        <RequireUser>
            <HistoryInner />
        </RequireUser>
    );
}
