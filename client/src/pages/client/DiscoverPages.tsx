import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { musicService } from '../../services/music.service';
import { errorMessage } from '../../services/http';
import { useFetch } from '../../hooks/useFetch';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { usePlayer } from '../../contexts/PlayerContext';
import { AsyncView } from '../../components/common/AsyncView';
import { CardGridSkeleton, DetailHeroSkeleton, TrackListSkeleton } from '../../components/common/Skeletons';
import { SafeHtml } from '../../components/common/SafeHtml';
import { NotFoundPage } from '../../components/common/NotFoundPage';
import { BoxHead } from '../../components/client/Header';
import { AlbumCard, SingerCard, SongItem, buildQueue } from '../../components/client/SongItem';
import { SongGrid } from './BrowsePages';

// ===================== [/charts] Bảng xếp hạng =====================
export function ChartsPage() {
    usePageTitle('Bảng xếp hạng');
    const [period, setPeriod] = useState<'week' | 'month' | 'all'>('all');
    const [tab, setTab] = useState<'listen' | 'like' | 'new'>('listen');
    const { playTrack } = usePlayer();
    const { data, loading, error, reload } = useFetch(() => musicService.charts(period), [period]);

    const list = useMemo(() => {
        if (!data) return [];
        if (tab === 'listen') return data.topListen;
        if (tab === 'like') return data.topLike;
        return data.newReleases;
    }, [data, tab]);

    const queue = useMemo(() => buildQueue(list.map((s) => ({ song: s, singer: s.infoSinger }))), [list]);

    return (
        <div>
            <div className="cs-page-head">
                <div>
                    <h1 className="cs-page-head__title">Bảng xếp hạng</h1>
                    <p className="cs-section__sub">Cập nhật liên tục theo lượt nghe và yêu thích thực tế</p>
                </div>
                <div className="d-flex flex-wrap align-items-center" style={{ gap: 10 }}>
                    {tab === 'listen' && (
                        <div className="cs-tabs mb-0">
                            {(
                                [
                                    ['week', 'Tuần'],
                                    ['month', 'Tháng'],
                                    ['all', 'Tất cả'],
                                ] as const
                            ).map(([p, label]) => (
                                <button
                                    key={p}
                                    type="button"
                                    className={`cs-tab${period === p ? ' active' : ''}`}
                                    onClick={() => setPeriod(p)}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>
                    )}
                    {queue.length > 0 && (
                        <button type="button" className="pro-btn pro-btn--primary pro-btn--sm" onClick={() => playTrack(queue[0], queue)}>
                            <i className="fa-solid fa-play" aria-hidden="true" /> Phát BXH
                        </button>
                    )}
                </div>
            </div>

            <div className="cs-tabs" role="tablist">
                <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'listen'}
                    className={`cs-tab${tab === 'listen' ? ' active' : ''}`}
                    onClick={() => setTab('listen')}
                >
                    <i className="fa-solid fa-fire-flame-curved" aria-hidden="true" /> Top Nghe Nhiều
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'like'}
                    className={`cs-tab${tab === 'like' ? ' active' : ''}`}
                    onClick={() => setTab('like')}
                >
                    <i className="fa-solid fa-thumbs-up" aria-hidden="true" /> Top Yêu Thích
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={tab === 'new'}
                    className={`cs-tab${tab === 'new' ? ' active' : ''}`}
                    onClick={() => setTab('new')}
                >
                    <i className="fa-solid fa-wand-magic-sparkles" aria-hidden="true" /> Mới Phát Hành
                </button>
            </div>

            <AsyncView
                loading={loading}
                error={error}
                empty={list.length === 0}
                emptyMessage="Chưa có dữ liệu xếp hạng"
                skeleton={<TrackListSkeleton count={6} />}
                onRetry={reload}
            >
                <div className="cs-track-grid">
                    {list.map((song, idx) => (
                        <div key={song._id} className="cs-chart-row">
                            <span
                                className={`cs-rank${
                                    idx === 0 ? ' cs-rank--1' : idx === 1 ? ' cs-rank--2' : idx === 2 ? ' cs-rank--3' : ''
                                }`}
                            >
                                {idx + 1}
                            </span>
                            <div style={{ flex: 1, minWidth: 0 }}>
                                <SongItem song={song} singer={song.infoSinger} singers={song.infoSingers} queue={queue} />
                            </div>
                        </div>
                    ))}
                </div>
            </AsyncView>
        </div>
    );
}

// ===================== [/singers] Danh sách ca sĩ =====================
export function SingersPage() {
    usePageTitle('Nghệ sĩ / Ca sĩ');
    const { data, loading, error, isEmpty, reload } = useFetch(() => musicService.singers(), []);
    return (
        <div>
            <BoxHead title="Nghệ sĩ & Ca sĩ" subtitle="Khám phá danh sách nghệ sĩ và các sản phẩm âm nhạc nổi bật" />
            <AsyncView
                loading={loading}
                error={error}
                empty={isEmpty}
                emptyMessage="Chưa có ca sĩ nào"
                skeleton={<CardGridSkeleton count={8} round />}
                onRetry={reload}
            >
                <div className="cs-card-grid cs-card-grid--singers">
                    {data?.map((s) => (
                        <SingerCard key={s._id} singer={s} />
                    ))}
                </div>
            </AsyncView>
        </div>
    );
}

// ===================== [/singers/:slugOrId] Chi tiết ca sĩ =====================
export function SingerDetailPage() {
    const { slugOrId = '' } = useParams();
    const { data, loading, error, status, reload, setData } = useFetch(() => musicService.singerDetail(slugOrId), [slugOrId]);
    const { user } = useAuth();
    const toast = useToast();
    const navigate = useNavigate();
    const { playTrack } = usePlayer();
    usePageTitle(data?.singer.fullName || 'Ca sĩ');

    if (status === 404) return <NotFoundPage />;

    const onFollow = async () => {
        if (!data) return;
        if (!user) {
            navigate('/users/login', { state: { from: `/singers/${slugOrId}` } });
            return;
        }
        try {
            const r = await musicService.toggleFollowSinger(data.singer._id);
            setData((d) => (d ? { ...d, isFollowing: r.data.isFollowing, followerCount: r.data.followerCount } : d));
            toast.success(r.message);
        } catch (e) {
            toast.error(errorMessage(e));
        }
    };

    const onPlayAll = () => {
        if (!data?.songs.length) return;
        const q = buildQueue(data.songs.map((s) => ({ song: s, singer: s.infoSinger })));
        if (q.length) playTrack(q[0], q);
    };

    return (
        <AsyncView loading={loading} error={error} skeleton={<DetailHeroSkeleton />} onRetry={reload}>
            {data && (
                <>
                    <section className="cs-detail-hero">
                        {data.singer.avatar && (
                            <div className="cs-hero__backdrop" style={{ backgroundImage: `url(${data.singer.avatar})` }} />
                        )}
                        <div className="cs-hero__scrim" />

                        <div className="cs-detail-hero__cover cs-detail-hero__cover--round">
                            {data.singer.avatar ? (
                                <img src={data.singer.avatar} alt={data.singer.fullName} />
                            ) : (
                                <i className="fa-solid fa-microphone-lines fa-3x text-muted" aria-hidden="true" />
                            )}
                        </div>

                        <div className="cs-detail-hero__info">
                            <div className="cs-hero__eyebrow">Nghệ sĩ đã xác minh</div>
                            <h1 className="cs-hero__title">{data.singer.fullName}</h1>
                            <div className="cs-detail-hero__chips">
                                <span className="cs-chip tabular-nums">{data.followerCount} người theo dõi</span>
                                <span className="cs-chip tabular-nums">{data.songs.length} bài hát</span>
                                <span className="cs-chip tabular-nums">{data.albums.length} album</span>
                            </div>
                            {data.singer.description && <SafeHtml className="small text-muted mb-3" html={data.singer.description} />}
                            <div className="cs-hero__actions">
                                {data.songs.length > 0 && (
                                    <button type="button" className="pro-btn pro-btn--primary" onClick={onPlayAll}>
                                        <i className="fa-solid fa-play" aria-hidden="true" /> Phát tất cả
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className={`pro-btn ${data.isFollowing ? 'pro-btn--secondary' : 'pro-btn--secondary'}`}
                                    onClick={() => void onFollow()}
                                >
                                    <i className={`fa-solid ${data.isFollowing ? 'fa-user-check text-success' : 'fa-user-plus'}`} aria-hidden="true" />
                                    {data.isFollowing ? 'Đang theo dõi' : 'Theo dõi'}
                                </button>
                            </div>
                        </div>
                    </section>

                    <section className="cs-section">
                        <div className="cs-section__head">
                            <h2 className="cs-section__title">Bài hát nổi bật</h2>
                        </div>
                        {data.songs.length > 0 ? <SongGrid songs={data.songs} /> : <p className="text-muted">Chưa có bài hát.</p>}
                    </section>

                    {data.albums.length > 0 && (
                        <section className="cs-section">
                            <div className="cs-section__head">
                                <h2 className="cs-section__title">Album / EP</h2>
                            </div>
                            <div className="cs-card-grid">
                                {data.albums.map((a) => (
                                    <AlbumCard key={a._id} album={a} />
                                ))}
                            </div>
                        </section>
                    )}
                </>
            )}
        </AsyncView>
    );
}

// ===================== [/albums] & [/albums/:slugOrId] =====================
export function AlbumsPage() {
    usePageTitle('Album / EP');
    const { data, loading, error, isEmpty, reload } = useFetch(() => musicService.albums(), []);
    return (
        <div>
            <BoxHead title="Album & EP" subtitle="Thưởng thức trọn bộ album tuyển chọn" />
            <AsyncView
                loading={loading}
                error={error}
                empty={isEmpty}
                emptyMessage="Chưa có album nào"
                skeleton={<CardGridSkeleton count={6} />}
                onRetry={reload}
            >
                <div className="cs-card-grid">
                    {data?.map((a) => (
                        <AlbumCard key={a._id} album={a} />
                    ))}
                </div>
            </AsyncView>
        </div>
    );
}

export function AlbumDetailPage() {
    const { slugOrId = '' } = useParams();
    const { data, loading, error, status, reload } = useFetch(() => musicService.albumDetail(slugOrId), [slugOrId]);
    const { playTrack } = usePlayer();
    usePageTitle(data?.album.title || 'Album');

    if (status === 404) return <NotFoundPage />;

    const onPlayAll = () => {
        if (!data?.songs.length) return;
        const q = buildQueue(data.songs.map((s) => ({ song: s, singer: s.infoSinger })));
        if (q.length) playTrack(q[0], q);
    };

    return (
        <AsyncView loading={loading} error={error} skeleton={<DetailHeroSkeleton />} onRetry={reload}>
            {data && (
                <>
                    <section className="cs-detail-hero">
                        {data.album.avatar && (
                            <div className="cs-hero__backdrop" style={{ backgroundImage: `url(${data.album.avatar})` }} />
                        )}
                        <div className="cs-hero__scrim" />

                        <div className="cs-detail-hero__cover">
                            {data.album.avatar ? (
                                <img src={data.album.avatar} alt={data.album.title} />
                            ) : (
                                <i className="fa-solid fa-compact-disc fa-3x text-muted" aria-hidden="true" />
                            )}
                        </div>

                        <div className="cs-detail-hero__info">
                            <div className="cs-hero__eyebrow">Album</div>
                            <h1 className="cs-hero__title">{data.album.title}</h1>
                            <div className="cs-detail-hero__chips">
                                {data.singer && (
                                    <Link to={`/singers/${data.singer.slug || data.singer._id}`} className="cs-chip">
                                        <i className="fa-solid fa-microphone-lines" aria-hidden="true" /> {data.singer.fullName}
                                    </Link>
                                )}
                                {data.album.releaseYear && <span className="cs-chip">{data.album.releaseYear}</span>}
                                <span className="cs-chip tabular-nums">{data.songs.length} bài hát</span>
                            </div>
                            {data.album.description && <SafeHtml className="small text-muted mb-3" html={data.album.description} />}
                            {data.songs.length > 0 && (
                                <div className="cs-hero__actions">
                                    <button type="button" className="pro-btn pro-btn--primary" onClick={onPlayAll}>
                                        <i className="fa-solid fa-play" aria-hidden="true" /> Phát album
                                    </button>
                                </div>
                            )}
                        </div>
                    </section>

                    {data.songs.length > 0 ? <SongGrid songs={data.songs} /> : <p className="text-muted">Album chưa có bài hát.</p>}
                </>
            )}
        </AsyncView>
    );
}
