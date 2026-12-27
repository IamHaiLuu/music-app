import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { CommentDTO } from '@shared/types/api';
import { authService, musicService } from '../../services/music.service';
import { errorMessage } from '../../services/http';
import {
    ensureGoogleGsiInitialized,
    loadGoogleGsi,
    setGoogleCredentialHandler,
} from '../../helpers/googleGsi';
import { useFetch } from '../../hooks/useFetch';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { formatTime, toTrack, usePlayer, usePlayerProgress } from '../../contexts/PlayerContext';
import { AsyncView } from '../../components/common/AsyncView';
import { DetailHeroSkeleton, TrackListSkeleton } from '../../components/common/Skeletons';
import { SafeHtml } from '../../components/common/SafeHtml';
import { NotFoundPage } from '../../components/common/NotFoundPage';
import { BoxHead } from '../../components/client/Header';
import { SongItem, buildQueue } from '../../components/client/SongItem';
import { AddToPlaylistModal } from '../../components/client/AddToPlaylistModal';
import { ReportModal } from '../../components/client/ReportModal';
import { WaveformSeekbar } from '../../components/player/WaveformSeekbar';
import { Pagination } from '../../components/admin/ListControls';
import { ImageUpload } from '../../components/common/ImageUpload';
import { RequireUser } from '../../guards/guards';

// ===================== LRC Synced Lyrics Parser =====================
interface LrcLine {
    time: number;
    text: string;
}

const parseLrc = (raw?: string | null): LrcLine[] => {
    if (!raw) return [];
    const lines: LrcLine[] = [];
    const re = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
    for (const line of raw.split(/\r?\n/)) {
        const matches = [...line.matchAll(re)];
        if (!matches.length) continue;
        const text = line.replace(re, '').trim();
        if (!text) continue;
        for (const m of matches) {
            const min = parseInt(m[1], 10);
            const sec = parseInt(m[2], 10);
            const frac = m[3] ? parseInt(m[3].padEnd(3, '0'), 10) / 1000 : 0;
            lines.push({ time: min * 60 + sec + frac, text });
        }
    }
    return lines.sort((a, b) => a.time - b.time);
};

function SyncedLyrics({ lrc, isCurrent, onSeek }: { lrc: string; isCurrent: boolean; onSeek: (t: number) => void }) {
    const { currentTime } = usePlayerProgress();
    const lines = useMemo(() => parseLrc(lrc), [lrc]);
    const activeRef = useRef<HTMLDivElement | null>(null);

    const activeIdx = useMemo(() => {
        if (!isCurrent || !lines.length) return -1;
        let idx = -1;
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].time <= currentTime + 0.15) idx = i;
            else break;
        }
        return idx;
    }, [isCurrent, lines, currentTime]);

    useEffect(() => {
        if (isCurrent && activeRef.current) {
            activeRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
    }, [activeIdx, isCurrent]);

    if (!lines.length) return null;

    return (
        <div className="synced-lyrics">
            {lines.map((line, i) => (
                <div
                    key={`${line.time}-${i}`}
                    ref={i === activeIdx ? activeRef : undefined}
                    role="button"
                    tabIndex={0}
                    className={`synced-lyrics__line${i === activeIdx ? ' is-active' : ''}`}
                    onClick={() => onSeek(line.time)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSeek(line.time);
                        }
                    }}
                    title={`Tua tới ${formatTime(line.time)}`}
                >
                    <span className="synced-lyrics__ts">{formatTime(line.time)}</span>
                    <span>{line.text}</span>
                </div>
            ))}
        </div>
    );
}

// ===================== Comments Section =====================
function SongComments({ songId }: { songId: string }) {
    const { user } = useAuth();
    const toast = useToast();
    const navigate = useNavigate();
    const [page, setPage] = useState(1);
    const { data, loading, error, pagination, reload } = useFetch(() => musicService.comments(songId, page), [songId, page]);
    const [content, setContent] = useState('');
    const [replyTo, setReplyTo] = useState<CommentDTO | null>(null);
    const [reportComment, setReportComment] = useState<CommentDTO | null>(null);
    const [submitting, setSubmitting] = useState(false);

    const onSubmit = async (e: FormEvent) => {
        e.preventDefault();
        if (!user) {
            navigate('/users/login');
            return;
        }
        if (!content.trim()) return;
        setSubmitting(true);
        try {
            await musicService.addComment(songId, content.trim(), replyTo?._id);
            setContent('');
            setReplyTo(null);
            toast.success('Đã đăng bình luận');
            reload();
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setSubmitting(false);
        }
    };

    const onDelete = async (id: string) => {
        if (!window.confirm('Xóa bình luận này?')) return;
        try {
            await musicService.deleteComment(id);
            toast.success('Đã xóa bình luận');
            reload();
        } catch (err) {
            toast.error(errorMessage(err));
        }
    };

    const renderComment = (c: CommentDTO, isReply = false) => (
        <div key={c._id} className={`comment-item ${isReply ? 'ml-4 mt-2 border-left pl-3' : 'mb-3 pb-2 border-bottom'}`}>
            <div className="d-flex justify-content-between align-items-start">
                <div>
                    <strong>{c.user?.fullName || 'Người dùng'}</strong>
                    <span className="text-muted small ml-2">
                        {c.createdAt ? new Date(c.createdAt).toLocaleString('vi-VN') : ''}
                    </span>
                </div>
                <div>
                    {!isReply && user && (
                        <button type="button" className="btn btn-link btn-sm p-0 mr-2" onClick={() => setReplyTo(c)}>
                            Trả lời
                        </button>
                    )}
                    {user && user._id !== c.userId && (
                        <button
                            type="button"
                            className="btn btn-link btn-sm text-muted p-0 mr-2"
                            title="Báo cáo bình luận"
                            onClick={() => setReportComment(c)}
                        >
                            Báo cáo
                        </button>
                    )}
                    {user && user._id === c.userId && (
                        <button type="button" className="btn btn-link btn-sm text-danger p-0" onClick={() => void onDelete(c._id)}>
                            Xóa
                        </button>
                    )}
                </div>
            </div>
            <p className="mb-1 mt-1" style={{ whiteSpace: 'pre-wrap' }}>
                {c.content}
            </p>
            {!isReply && c.replies?.map((r) => renderComment(r, true))}
        </div>
    );

    return (
        <div className="cs-panel">
            <div className="cs-panel__header">
                <h2 className="cs-panel__title">
                    <i className="fa-solid fa-comments text-success" aria-hidden="true" />
                    Bình luận ({pagination?.totalItems ?? data?.length ?? 0})
                </h2>
            </div>
            <form onSubmit={onSubmit} className="mb-3">
                {replyTo && (
                    <div className="small text-success mb-2 d-flex justify-content-between">
                        <span>Đang trả lời {replyTo.user?.fullName}...</span>
                        <button type="button" className="btn btn-link btn-sm p-0 text-muted" onClick={() => setReplyTo(null)}>
                            Hủy
                        </button>
                    </div>
                )}
                <div className="d-flex" style={{ gap: 10 }}>
                    <textarea
                        className="form-control"
                        rows={2}
                        placeholder={user ? 'Chia sẻ cảm nhận của bạn về bài hát này...' : 'Đăng nhập để bình luận...'}
                        value={content}
                        onChange={(e) => setContent(e.target.value)}
                        maxLength={1000}
                    />
                    <button type="submit" className="pro-btn pro-btn--primary align-self-end" disabled={submitting || !content.trim()}>
                        Gửi
                    </button>
                </div>
            </form>

            <AsyncView loading={loading} error={error} empty={!data?.length} emptyMessage="Chưa có bình luận nào." onRetry={reload}>
                {data?.map((c) => renderComment(c))}
                <div className="mt-3">
                    <Pagination pagination={pagination} onChange={setPage} />
                </div>
            </AsyncView>

            {reportComment && (
                <ReportModal
                    targetType="comment"
                    targetId={reportComment._id}
                    targetLabel={`Bình luận của ${reportComment.user?.fullName || 'Người dùng'}: "${reportComment.content.slice(0, 60)}"`}
                    onClose={() => setReportComment(null)}
                />
            )}
        </div>
    );
}

// ===================== Progress-dependent widgets (re-render 4Hz tách khỏi trang) =====================
const useDisplayDuration = (isCurrent: boolean, fallback?: number) => {
    const { duration } = usePlayerProgress();
    return (isCurrent && duration ? duration : fallback) || 0;
};

function DurationChipValue({ isCurrent, fallback }: { isCurrent: boolean; fallback?: number }) {
    const displayDuration = useDisplayDuration(isCurrent, fallback);
    return <>{displayDuration > 0 ? formatTime(displayDuration) : '--:--'}</>;
}

function WaveformTimeLabel({ isCurrent, fallback }: { isCurrent: boolean; fallback?: number }) {
    const { currentTime } = usePlayerProgress();
    const displayDuration = useDisplayDuration(isCurrent, fallback);
    return (
        <span className="tabular-nums">
            {formatTime(isCurrent ? currentTime : 0)} / {formatTime(displayDuration)}
        </span>
    );
}

function SongWaveform({
    peaks,
    isCurrent,
    fallback,
    onSeek,
}: {
    peaks?: number[];
    isCurrent: boolean;
    fallback?: number;
    onSeek: (t: number) => void;
}) {
    const { currentTime } = usePlayerProgress();
    const displayDuration = useDisplayDuration(isCurrent, fallback);
    return <WaveformSeekbar peaks={peaks} currentTime={isCurrent ? currentTime : 0} duration={displayDuration} onSeek={onSeek} />;
}

function ShareAtTimeButton({ isCurrent, onShare }: { isCurrent: boolean; onShare: (atTime: number) => void }) {
    const { currentTime } = usePlayerProgress();
    if (!isCurrent || currentTime <= 1) return null;
    return (
        <button type="button" className="pro-btn pro-btn--ghost pro-btn--sm" onClick={() => onShare(currentTime)}>
            <i className="fa-solid fa-link" aria-hidden="true" /> Tại {formatTime(currentTime)}
        </button>
    );
}

// ===================== [/songs/detail/:slugSong] =====================
export function SongDetailPage() {
    const { slugSong = '' } = useParams();
    const [params] = useSearchParams();
    const startAt = Math.max(0, parseInt(params.get('t') || '0', 10) || 0);

    const { data, loading, error, status, reload, setData } = useFetch(() => musicService.songDetail(slugSong), [slugSong]);
    const { data: related } = useFetch(
        () => (data?.song._id ? musicService.relatedSongs(data.song._id, 4) : Promise.resolve({ data: [], message: '' })),
        [data?.song._id]
    );
    const { user } = useAuth();
    const toast = useToast();
    const navigate = useNavigate();
    const { current, isPlaying, playTrack, toggle, seek, onListened, setNowPlayingOpen, karaokeMode, toggleKaraokeMode } = usePlayer();
    const [playlistOpen, setPlaylistOpen] = useState(false);
    const [reportOpen, setReportOpen] = useState(false);
    const autoPlayedRef = useRef<string | null>(null);

    usePageTitle(data?.song.title || 'Bài hát');

    const track = useMemo(() => (data ? toTrack(data.song, data.singer) : null), [data]);
    const isCurrent = !!track && current?._id === track._id;

    // Giữ hành vi cũ (APlayer autoplay: true) + hỗ trợ chia sẻ mốc thời gian ?t=60
    useEffect(() => {
        if (track && autoPlayedRef.current !== track._id) {
            autoPlayedRef.current = track._id;
            if (current?._id !== track._id || startAt > 0) playTrack(track, undefined, startAt);
        }
    }, [track, current?._id, playTrack, startAt]);

    useEffect(
        () =>
            onListened((songId, listen) => {
                setData((d) => (d && d.song._id === songId ? { ...d, song: { ...d.song, listen } } : d));
            }),
        [onListened, setData]
    );

    const relatedQueue = useMemo(
        () => buildQueue((related ?? []).map((s) => ({ song: s, singer: s.infoSinger }))),
        [related]
    );

    // Mọi hook phải nằm trên early-return (Rules of Hooks)
    if (status === 404) return <NotFoundPage />;

    const onLike = async () => {
        if (!data) return;
        if (!user) {
            navigate('/users/login', { state: { from: `/songs/detail/${slugSong}` } });
            return;
        }
        try {
            const r = await musicService.like(data.song._id, data.isLikedSong ? 'no' : 'yes');
            setData((d) => (d ? { ...d, song: { ...d.song, like: r.data.like }, isLikedSong: r.data.isLikedSong } : d));
        } catch (e) {
            toast.error(errorMessage(e));
        }
    };

    const onFavorite = async () => {
        if (!data) return;
        if (!user) {
            navigate('/users/login', { state: { from: `/songs/detail/${slugSong}` } });
            return;
        }
        try {
            await musicService.favorite(data.song._id, data.isFavoriteSong ? 'no' : 'yes');
            setData((d) => (d ? { ...d, isFavoriteSong: !d.isFavoriteSong } : d));
        } catch (e) {
            toast.error(errorMessage(e));
        }
    };

    const onShare = async (atTime?: number) => {
        const url = new URL(window.location.href);
        const withTimestamp = atTime !== undefined && atTime > 1;
        if (withTimestamp) {
            url.searchParams.set('t', String(Math.floor(atTime)));
        } else {
            url.searchParams.delete('t');
        }
        try {
            await navigator.clipboard.writeText(url.toString());
            toast.success(withTimestamp ? `Đã sao chép link tại ${formatTime(atTime)}` : 'Đã sao chép liên kết bài hát');
        } catch {
            toast.error('Không thể sao chép liên kết');
        }
    };

    const rotating = isCurrent && isPlaying;
    const fallbackDuration = data?.song.duration;

    return (
        <div>
            <AsyncView loading={loading} error={error} skeleton={<DetailHeroSkeleton />} onRetry={reload}>
                {data && (
                    <>
                        {/* Hero Detail Header */}
                        <section className="cs-detail-hero">
                            {data.song.avatar && (
                                <div className="cs-hero__backdrop" style={{ backgroundImage: `url(${data.song.avatar})` }} />
                            )}
                            <div className="cs-hero__scrim" />

                            <div className="cs-detail-hero__cover cs-detail-hero__cover--round">
                                {data.song.avatar ? (
                                    <img
                                        src={data.song.avatar}
                                        alt={data.song.title}
                                        className="is-spinning"
                                        style={{ animationPlayState: rotating ? 'running' : 'paused' }}
                                    />
                                ) : (
                                    <i className="fa-solid fa-music fa-3x text-muted" aria-hidden="true" />
                                )}
                            </div>

                            <div className="cs-detail-hero__info">
                                <div className="cs-hero__eyebrow">Bài hát</div>
                                <h1 className="cs-hero__title">{data.song.title}</h1>

                                <div className="cs-detail-hero__chips">
                                    <span className="cs-chip">
                                        <i className="fa-solid fa-microphone-lines" aria-hidden="true" />
                                        {data.singers?.length ? (
                                            data.singers.map((s, i) => (
                                                <span key={s._id}>
                                                    {i > 0 && ', '}
                                                    <Link to={`/singers/${s.slug || s._id}`} className="text-reset">
                                                        {s.fullName}
                                                    </Link>
                                                </span>
                                            ))
                                        ) : (
                                            <span>{data.singer?.fullName || 'Đang cập nhật'}</span>
                                        )}
                                    </span>
                                    {data.topic && (
                                        <Link to={`/songs/${data.topic.slug}`} className="cs-chip">
                                            <i className="fa-solid fa-compass" aria-hidden="true" /> {data.topic.title}
                                        </Link>
                                    )}
                                    {data.album && (
                                        <Link to={`/albums/${data.album.slug || data.album._id}`} className="cs-chip">
                                            <i className="fa-solid fa-compact-disc" aria-hidden="true" /> {data.album.title}
                                        </Link>
                                    )}
                                    <span className="cs-chip tabular-nums">
                                        <i className="fa-solid fa-headphones" aria-hidden="true" />{' '}
                                        {(data.song.listen ?? 0).toLocaleString('vi-VN')} lượt nghe
                                    </span>
                                    <span className="cs-chip tabular-nums">
                                        <i className="fa-regular fa-clock" aria-hidden="true" />{' '}
                                        <DurationChipValue isCurrent={isCurrent} fallback={fallbackDuration} />
                                    </span>
                                </div>

                                <div className="cs-hero__actions">
                                    {track ? (
                                        <>
                                            <button
                                                type="button"
                                                className="pro-btn pro-btn--primary"
                                                onClick={() => (isCurrent ? toggle() : playTrack(track))}
                                            >
                                                <i className={`fa-solid ${rotating ? 'fa-pause' : 'fa-play'}`} aria-hidden="true" />
                                                {rotating ? 'Tạm dừng' : 'Phát bài hát'}
                                            </button>
                                            <button
                                                type="button"
                                                className="pro-btn pro-btn--secondary"
                                                onClick={() => {
                                                    if (!isCurrent) playTrack(track);
                                                    setNowPlayingOpen(true);
                                                }}
                                            >
                                                <i className="fa-solid fa-expand" aria-hidden="true" /> Karaoke toàn màn hình
                                            </button>
                                        </>
                                    ) : (
                                        <span className="text-muted small">Bài hát chưa có file âm thanh</span>
                                    )}

                                    <button
                                        type="button"
                                        className={`pro-btn pro-btn--sm ${data.isLikedSong ? 'pro-btn--primary' : 'pro-btn--secondary'}`}
                                        onClick={() => void onLike()}
                                    >
                                        <i className="fa-solid fa-thumbs-up" aria-hidden="true" /> {data.song.like} thích
                                    </button>

                                    <button
                                        type="button"
                                        className={`pro-btn pro-btn--sm ${data.isFavoriteSong ? 'pro-btn--rose' : 'pro-btn--secondary'}`}
                                        onClick={() => void onFavorite()}
                                    >
                                        <i className="fa-solid fa-heart" aria-hidden="true" />{' '}
                                        {data.isFavoriteSong ? 'Đã yêu thích' : 'Yêu thích'}
                                    </button>

                                    <button
                                        type="button"
                                        className="pro-btn pro-btn--secondary pro-btn--sm"
                                        onClick={() => setPlaylistOpen(true)}
                                    >
                                        <i className="fa-solid fa-record-vinyl" aria-hidden="true" /> Playlist
                                    </button>

                                    <button
                                        type="button"
                                        className="pro-btn pro-btn--secondary pro-btn--sm"
                                        onClick={() => void onShare()}
                                        title="Sao chép liên kết"
                                    >
                                        <i className="fa-solid fa-share-nodes" aria-hidden="true" /> Chia sẻ
                                    </button>

                                    <ShareAtTimeButton isCurrent={isCurrent} onShare={(t) => void onShare(t)} />

                                    {data.song.allowDownload && (data.song.downloadUrl || data.song.audio) && (
                                        <a
                                            href={data.song.downloadUrl || data.song.audio}
                                            download={`${data.song.slug}.mp3`}
                                            className="pro-btn pro-btn--secondary pro-btn--sm"
                                        >
                                            <i className="fa-solid fa-download" aria-hidden="true" /> Tải xuống
                                        </a>
                                    )}

                                    <button
                                        type="button"
                                        className="pro-btn pro-btn--ghost pro-btn--sm"
                                        onClick={() => {
                                            if (!user) {
                                                navigate('/users/login', { state: { from: `/songs/detail/${slugSong}` } });
                                                return;
                                            }
                                            setReportOpen(true);
                                        }}
                                        title="Báo cáo lỗi âm thanh, sai lời hoặc bản quyền"
                                    >
                                        <i className="fa-solid fa-flag" aria-hidden="true" /> Báo cáo
                                    </button>
                                </div>
                            </div>
                        </section>

                        {/* SoundCloud-style Real Waveform Seekbar + Karaoke Beat toggle */}
                        {track && (
                            <div className="cs-panel mb-3">
                                <div className="d-flex flex-wrap align-items-center justify-content-between mb-2" style={{ gap: 8 }}>
                                    <div className="small text-muted d-flex align-items-center" style={{ gap: 8 }}>
                                        <i className="fa-solid fa-wave-square text-success" aria-hidden="true" />
                                        <span className="font-weight-bold text-body">
                                            {data.song.waveformPeaks?.length ? 'Sóng âm thực tế' : 'Thanh tua sóng âm'}
                                        </span>
                                        <WaveformTimeLabel isCurrent={isCurrent} fallback={fallbackDuration} />
                                    </div>
                                    {data.song.instrumentalAudio && (
                                        <button
                                            type="button"
                                            className={`pro-btn pro-btn--sm ${
                                                isCurrent && karaokeMode ? 'pro-btn--primary' : 'pro-btn--secondary'
                                            }`}
                                            onClick={() => {
                                                // Bài khác đang phát → phát bài này ngay ở chế độ Karaoke (không toggle nhầm bài cũ)
                                                if (!isCurrent) playTrack(track, undefined, undefined, { karaoke: true });
                                                else toggleKaraokeMode();
                                            }}
                                            title="Chuyển đổi mượt giữa bản gốc và bản Beat không lời"
                                        >
                                            <i className="fa-solid fa-microphone-slash" aria-hidden="true" />
                                            {isCurrent && karaokeMode ? 'Đang phát Beat Karaoke' : 'Chế độ Beat Karaoke'}
                                        </button>
                                    )}
                                </div>
                                <SongWaveform
                                    peaks={data.song.waveformPeaks}
                                    isCurrent={isCurrent}
                                    fallback={fallbackDuration}
                                    onSeek={(t) => {
                                        if (!isCurrent) playTrack(track, undefined, t);
                                        else seek(t);
                                    }}
                                />
                            </div>
                        )}

                        <div className="row">
                            <div className="col-lg-7">
                                {data.song.lrcLyrics ? (
                                    <div className="cs-panel">
                                        <div className="cs-panel__header">
                                            <h2 className="cs-panel__title">
                                                <i className="fa-solid fa-microphone-lines text-success" aria-hidden="true" />
                                                Lời bài hát đồng bộ (bấm câu để tua)
                                            </h2>
                                            {track && (
                                                <button
                                                    type="button"
                                                    className="pro-btn pro-btn--ghost pro-btn--sm"
                                                    onClick={() => {
                                                        if (!isCurrent) playTrack(track);
                                                        setNowPlayingOpen(true);
                                                    }}
                                                >
                                                    <i className="fa-solid fa-expand" aria-hidden="true" /> Toàn màn hình
                                                </button>
                                            )}
                                        </div>
                                        <SyncedLyrics
                                            lrc={data.song.lrcLyrics}
                                            isCurrent={isCurrent}
                                            onSeek={(t) => {
                                                if (!isCurrent && track) playTrack(track, undefined, t);
                                                else seek(t);
                                            }}
                                        />
                                    </div>
                                ) : data.song.lyrics ? (
                                    <div className="cs-panel">
                                        <div className="cs-panel__header">
                                            <h2 className="cs-panel__title">
                                                <i className="fa-solid fa-align-left text-success" aria-hidden="true" />
                                                Lời bài hát
                                            </h2>
                                        </div>
                                        <SafeHtml className="text-muted" html={data.song.lyrics} />
                                    </div>
                                ) : null}

                                {data.song.description && (
                                    <div className="cs-panel">
                                        <div className="cs-panel__header">
                                            <h2 className="cs-panel__title">
                                                <i className="fa-solid fa-circle-info text-success" aria-hidden="true" />
                                                Giới thiệu bài hát
                                            </h2>
                                        </div>
                                        <SafeHtml className="text-muted" html={data.song.description} />
                                    </div>
                                )}
                            </div>

                            <div className="col-lg-5">
                                <SongComments key={data.song._id} songId={data.song._id} />
                            </div>
                        </div>

                        {related && related.length > 0 && (
                            <section className="cs-section mt-3">
                                <div className="cs-section__head">
                                    <h2 className="cs-section__title">Có thể bạn sẽ thích</h2>
                                </div>
                                <div className="cs-track-grid">
                                    {related.map((s) => (
                                        <SongItem key={s._id} song={s} singer={s.infoSinger} singers={s.infoSingers} queue={relatedQueue} />
                                    ))}
                                </div>
                            </section>
                        )}

                        {playlistOpen && (
                            <AddToPlaylistModal
                                songId={data.song._id}
                                songTitle={data.song.title}
                                onClose={() => setPlaylistOpen(false)}
                            />
                        )}

                        {reportOpen && (
                            <ReportModal
                                targetType="song"
                                targetId={data.song._id}
                                targetLabel={data.song.title}
                                onClose={() => setReportOpen(false)}
                            />
                        )}
                    </>
                )}
            </AsyncView>
        </div>
    );
}

// ===================== [/favorite-songs] =====================
function FavoriteSongsInner() {
    usePageTitle('Bài hát yêu thích');
    const toast = useToast();
    const { playTrack } = usePlayer();
    const { data, loading, error, isEmpty, reload, setData } = useFetch(() => musicService.favoriteSongs(), []);
    const queue = useMemo(() => buildQueue((data ?? []).map((f) => ({ song: f.infoSong, singer: f.infoSinger }))), [data]);

    const onUnfavorite = async (songId: string) => {
        try {
            await musicService.favorite(songId, 'no');
            setData((list) => (list ? list.filter((f) => f.songId !== songId) : list));
        } catch (e) {
            toast.error(errorMessage(e));
        }
    };

    return (
        <div>
            <div className="cs-page-head">
                <div>
                    <h1 className="cs-page-head__title">Bài hát yêu thích</h1>
                    <p className="cs-section__sub">Danh sách các bản nhạc bạn đã thả tim</p>
                </div>
                {queue.length > 0 && (
                    <button type="button" className="pro-btn pro-btn--primary" onClick={() => playTrack(queue[0], queue)}>
                        <i className="fa-solid fa-play" aria-hidden="true" /> Phát tất cả
                    </button>
                )}
            </div>
            <AsyncView
                loading={loading}
                error={error}
                empty={isEmpty}
                emptyMessage="Bạn chưa có bài hát yêu thích nào"
                skeleton={<TrackListSkeleton count={4} />}
                onRetry={reload}
            >
                <div className="cs-track-grid">
                    {data?.map((fav) => (
                        <SongItem
                            key={fav._id}
                            song={fav.infoSong}
                            singer={fav.infoSinger}
                            queue={queue}
                            extraActions={
                                <button
                                    type="button"
                                    className="cs-micro-btn"
                                    style={{ color: 'var(--rose)' }}
                                    title="Bỏ yêu thích"
                                    aria-label={`Bỏ yêu thích ${fav.infoSong.title}`}
                                    onClick={() => void onUnfavorite(fav.songId)}
                                >
                                    <i className="fa-solid fa-heart" aria-hidden="true" />
                                </button>
                            }
                        />
                    ))}
                </div>
            </AsyncView>
        </div>
    );
}

export function FavoriteSongsPage() {
    return (
        <RequireUser>
            <FavoriteSongsInner />
        </RequireUser>
    );
}

// ===================== [/users/info] Hồ sơ + Sửa thông tin + Đổi mật khẩu + Xác thực email =====================
function UserInfoInner() {
    usePageTitle('Thông tin tài khoản');
    const { user, refresh } = useAuth();
    const toast = useToast();

    const [fullName, setFullName] = useState(user?.fullName || '');
    const [phone, setPhone] = useState(user?.phone || '');
    const [avatar, setAvatar] = useState<File | null>(null);
    const [removeAvatar, setRemoveAvatar] = useState(false);
    const [savingProfile, setSavingProfile] = useState(false);

    const [pw, setPw] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
    const [savingPw, setSavingPw] = useState(false);
    const [resending, setResending] = useState(false);
    const {
        data: sessions,
        loading: sessionsLoading,
        reload: reloadSessions,
    } = useFetch(() => authService.sessions(), []);
    const [revokingId, setRevokingId] = useState<string | null>(null);
    const [revokingOthers, setRevokingOthers] = useState(false);
    const [googleClientId, setGoogleClientId] = useState('');
    const [googleLinkPw, setGoogleLinkPw] = useState('');
    const [linkingGoogle, setLinkingGoogle] = useState(false);
    const googleLinkPwRef = useRef('');
    googleLinkPwRef.current = googleLinkPw;
    const googleLinkBtnRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (user) {
            setFullName(user.fullName || '');
            setPhone(user.phone || '');
        }
    }, [user]);

    useEffect(() => {
        let cancelled = false;
        authService
            .config()
            .then((r) => {
                if (!cancelled && r.data?.googleClientId) setGoogleClientId(r.data.googleClientId);
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, []);

    const latestLinkRef = useRef({ toast, refresh });
    useEffect(() => {
        latestLinkRef.current = { toast, refresh };
    });

    const isGoogleLinked = !!user?.googleLinked;
    useEffect(() => {
        if (!googleClientId || isGoogleLinked) return;
        let cancelled = false;

        setGoogleCredentialHandler(async (credential: string) => {
            const { toast: t, refresh: ref } = latestLinkRef.current;
            const currentPassword = googleLinkPwRef.current;
            if (!currentPassword) {
                t.error('Vui lòng nhập mật khẩu hiện tại trước khi bấm nút liên kết Google.');
                return;
            }
            setLinkingGoogle(true);
            try {
                await authService.linkGoogle(credential, currentPassword);
                setGoogleLinkPw('');
                await ref();
                t.success('Đã liên kết tài khoản Google thành công');
            } catch (err) {
                t.error(errorMessage(err));
            } finally {
                setLinkingGoogle(false);
            }
        });

        loadGoogleGsi()
            .then(() => {
                const container = googleLinkBtnRef.current;
                if (cancelled || !container) return;
                const gsi = ensureGoogleGsiInitialized(googleClientId);
                if (!gsi) return;
                container.innerHTML = '';
                gsi.renderButton(container, {
                    theme: 'outline',
                    size: 'medium',
                    width: 280,
                    text: 'continue_with',
                    locale: 'vi',
                });
            })
            .catch(() => undefined);

        return () => {
            cancelled = true;
            setGoogleCredentialHandler(null);
        };
    }, [googleClientId, isGoogleLinked]);

    if (!user) return null;

    const onUpdateProfile = async (e: FormEvent) => {
        e.preventDefault();
        setSavingProfile(true);
        try {
            const fd = new FormData();
            fd.append('fullName', fullName.trim());
            fd.append('phone', phone.trim());
            if (avatar) fd.append('avatar', avatar);
            else if (removeAvatar) fd.append('removeAvatar', 'true');
            await authService.updateMe(fd);
            await refresh();
            setAvatar(null);
            setRemoveAvatar(false);
            toast.success('Cập nhật hồ sơ thành công');
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setSavingProfile(false);
        }
    };

    const onChangePassword = async (e: FormEvent) => {
        e.preventDefault();
        if (pw.newPassword !== pw.confirmPassword) {
            toast.error('Mật khẩu xác nhận không khớp!');
            return;
        }
        setSavingPw(true);
        try {
            await authService.changePassword(pw);
            setPw({ currentPassword: '', newPassword: '', confirmPassword: '' });
            toast.success('Đổi mật khẩu thành công');
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setSavingPw(false);
        }
    };

    const onResendVerify = async () => {
        setResending(true);
        try {
            const r = await authService.resendVerification();
            toast.success(r.message);
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setResending(false);
        }
    };

    const onRevokeSession = async (sessionId: string) => {
        setRevokingId(sessionId);
        try {
            await authService.revokeSession(sessionId);
            toast.success('Đã đăng xuất thiết bị');
            reloadSessions();
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setRevokingId(null);
        }
    };

    const onRevokeOthers = async () => {
        if (!window.confirm('Đăng xuất khỏi tất cả các thiết bị khác?')) return;
        setRevokingOthers(true);
        try {
            const r = await authService.revokeOtherSessions();
            toast.success(r.message);
            reloadSessions();
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setRevokingOthers(false);
        }
    };

    return (
        <div className="container my-5">
            <BoxHead title="Thông tin tài khoản" />

            <div className="row">
                <div className="col-md-7 mb-4">
                    <div className="card shadow-sm border-0 user-info">
                        <div className="card-header bg-primary text-white py-3 d-flex justify-content-between align-items-center">
                            <h5 className="mb-0">
                                <i className="fa fa-user mr-2" />
                                Hồ sơ cá nhân
                            </h5>
                            {user.emailVerified ? (
                                <span className="badge badge-light text-success">
                                    <i className="fa-solid fa-circle-check mr-1" /> Email đã xác thực
                                </span>
                            ) : (
                                <button
                                    type="button"
                                    className="btn btn-sm btn-warning"
                                    onClick={() => void onResendVerify()}
                                    disabled={resending}
                                >
                                    Gửi lại email xác thực
                                </button>
                            )}
                        </div>
                        <div className="card-body p-4">
                            <form onSubmit={onUpdateProfile}>
                                <div className="form-group">
                                    <label>Email</label>
                                    <input type="email" className="form-control" value={user.email} disabled />
                                </div>
                                <div className="form-group">
                                    <label htmlFor="profileName">Họ và tên *</label>
                                    <input
                                        id="profileName"
                                        type="text"
                                        className="form-control"
                                        required
                                        value={fullName}
                                        onChange={(e) => setFullName(e.target.value)}
                                    />
                                </div>
                                <div className="form-group">
                                    <label htmlFor="profilePhone">Số điện thoại</label>
                                    <input
                                        id="profilePhone"
                                        type="text"
                                        className="form-control"
                                        value={phone}
                                        onChange={(e) => setPhone(e.target.value)}
                                    />
                                </div>
                                <ImageUpload
                                    label="Ảnh đại diện"
                                    file={avatar}
                                    currentUrl={removeAvatar ? undefined : user.avatar}
                                    onChange={(f) => {
                                        setAvatar(f);
                                        if (f) setRemoveAvatar(false);
                                    }}
                                />
                                {user.avatar && !avatar && !removeAvatar && (
                                    <button
                                        type="button"
                                        className="btn btn-outline-danger btn-sm mb-3"
                                        onClick={() => setRemoveAvatar(true)}
                                    >
                                        Gỡ ảnh đại diện hiện tại
                                    </button>
                                )}
                                <div>
                                    <button type="submit" className="btn btn-primary" disabled={savingProfile}>
                                        {savingProfile && <span className="spinner-border spinner-border-sm mr-2" />}
                                        Lưu thay đổi
                                    </button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>

                <div className="col-md-5 mb-4">
                    <div className="card shadow-sm border-0 mb-3">
                        <div className="card-header bg-dark text-white py-3">
                            <h5 className="mb-0">
                                <i className="fa-solid fa-key mr-2" />
                                Đổi mật khẩu
                            </h5>
                        </div>
                        <div className="card-body p-4">
                            <form onSubmit={onChangePassword}>
                                <div className="form-group">
                                    <label htmlFor="curPw">Mật khẩu hiện tại</label>
                                    <input
                                        id="curPw"
                                        type="password"
                                        className="form-control"
                                        required
                                        value={pw.currentPassword}
                                        onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })}
                                    />
                                </div>
                                <div className="form-group">
                                    <label htmlFor="newPw">Mật khẩu mới (tối thiểu 6 ký tự)</label>
                                    <input
                                        id="newPw"
                                        type="password"
                                        className="form-control"
                                        required
                                        minLength={6}
                                        value={pw.newPassword}
                                        onChange={(e) => setPw({ ...pw, newPassword: e.target.value })}
                                    />
                                </div>
                                <div className="form-group">
                                    <label htmlFor="cfmPw">Xác nhận mật khẩu mới</label>
                                    <input
                                        id="cfmPw"
                                        type="password"
                                        className="form-control"
                                        required
                                        minLength={6}
                                        value={pw.confirmPassword}
                                        onChange={(e) => setPw({ ...pw, confirmPassword: e.target.value })}
                                    />
                                </div>
                                <button type="submit" className="btn btn-warning" disabled={savingPw}>
                                    {savingPw && <span className="spinner-border spinner-border-sm mr-2" />}
                                    Đổi mật khẩu
                                </button>
                            </form>
                        </div>
                    </div>

                    {(googleClientId || user.googleLinked) && (
                        <div className="card shadow-sm border-0 mb-3">
                            <div className="card-header bg-light py-3 d-flex justify-content-between align-items-center">
                                <h5 className="mb-0">
                                    <i className="fa-brands fa-google mr-2 text-danger" />
                                    Liên kết Google
                                </h5>
                                {user.googleLinked && <span className="badge badge-success">Đã liên kết</span>}
                            </div>
                            <div className="card-body p-4">
                                {user.googleLinked ? (
                                    <p className="small text-muted mb-0">
                                        Tài khoản của bạn đã liên kết với Google. Các lần đăng nhập sau sẽ xác thực trực tiếp qua định danh Google cố định.
                                    </p>
                                ) : (
                                    <>
                                        <p className="small text-muted mb-2">
                                            Nhập mật khẩu hiện tại để xác nhận quyền sở hữu tài khoản, sau đó chọn tài khoản Google muốn liên kết:
                                        </p>
                                        <div className="form-group mb-3">
                                            <label htmlFor="googleLinkCurrentPw" className="small">
                                                Mật khẩu hiện tại
                                            </label>
                                            <input
                                                id="googleLinkCurrentPw"
                                                type="password"
                                                className="form-control form-control-sm"
                                                placeholder="Nhập mật khẩu hiện tại..."
                                                value={googleLinkPw}
                                                disabled={linkingGoogle}
                                                onChange={(e) => setGoogleLinkPw(e.target.value)}
                                            />
                                        </div>
                                        <div ref={googleLinkBtnRef} />
                                        {linkingGoogle && <div className="small text-primary mt-2">Đang xác thực và liên kết...</div>}
                                    </>
                                )}
                            </div>
                        </div>
                    )}

                    <div className="d-flex flex-wrap">
                        <Link to="/playlists" className="btn btn-outline-primary mr-2 mb-2">
                            <i className="fa-solid fa-record-vinyl mr-1" /> Playlist của tôi
                        </Link>
                        <Link to="/favorite-songs" className="btn btn-outline-danger mr-2 mb-2">
                            <i className="fa-solid fa-heart mr-1" /> Yêu thích
                        </Link>
                        <Link to="/history" className="btn btn-outline-secondary mr-2 mb-2">
                            <i className="fa-solid fa-clock-rotate-left mr-1" /> Lịch sử nghe
                        </Link>
                        <Link to="/stats" className="btn btn-outline-success mb-2">
                            <i className="fa-solid fa-chart-pie mr-1" /> Thống kê gu nhạc
                        </Link>
                    </div>
                </div>
            </div>

            {/* Quản lý thiết bị & phiên đăng nhập (#11) */}
            <div className="cs-panel mt-2">
                <div className="cs-panel__header">
                    <div>
                        <h2 className="cs-panel__title">
                            <i className="fa-solid fa-laptop-mobile text-success" aria-hidden="true" />
                            Thiết bị & Phiên đăng nhập ({sessions?.length ?? 0})
                        </h2>
                        <div className="small text-muted">
                            Kiểm tra các thiết bị đang đăng nhập tài khoản của bạn và đăng xuất từ xa bất cứ lúc nào.
                        </div>
                    </div>
                    {sessions && sessions.filter((s) => !s.isCurrent).length > 0 && (
                        <button
                            type="button"
                            className="pro-btn pro-btn--rose pro-btn--sm"
                            disabled={revokingOthers}
                            onClick={() => void onRevokeOthers()}
                        >
                            <i className="fa-solid fa-shield-halved" aria-hidden="true" />
                            {revokingOthers ? 'Đang xử lý...' : 'Đăng xuất tất cả thiết bị khác'}
                        </button>
                    )}
                </div>

                {sessionsLoading ? (
                    <div className="py-3 text-muted small">Đang tải danh sách thiết bị...</div>
                ) : !sessions || sessions.length === 0 ? (
                    <div className="py-3 text-muted small">Chưa có phiên đăng nhập nào được ghi nhận.</div>
                ) : (
                    <div className="d-flex flex-column" style={{ gap: 10 }}>
                        {sessions.map((s) => (
                            <div
                                key={s._id}
                                className="d-flex flex-wrap align-items-center justify-content-between p-3"
                                style={{
                                    borderRadius: 12,
                                    border: s.isCurrent
                                        ? '1px solid rgba(16, 185, 129, 0.45)'
                                        : '1px solid var(--border-subtle)',
                                    background: s.isCurrent ? 'rgba(16, 185, 129, 0.06)' : 'var(--bg-surface)',
                                    gap: 10,
                                }}
                            >
                                <div className="d-flex align-items-center" style={{ gap: 12 }}>
                                    <span
                                        className="d-inline-flex align-items-center justify-content-center"
                                        style={{
                                            width: 40,
                                            height: 40,
                                            borderRadius: 10,
                                            background: 'var(--bg-elevated)',
                                            color: s.isCurrent ? 'var(--accent-soft)' : 'var(--text-muted)',
                                        }}
                                    >
                                        <i
                                            className={`fa-solid ${
                                                s.os === 'Android' || s.os === 'iOS' ? 'fa-mobile-screen' : 'fa-desktop'
                                            }`}
                                            aria-hidden="true"
                                        />
                                    </span>
                                    <div>
                                        <div className="font-weight-bold d-flex align-items-center" style={{ gap: 8 }}>
                                            <span>{s.device || `${s.browser} · ${s.os}`}</span>
                                            {s.isCurrent && (
                                                <span className="badge badge-success">Thiết bị hiện tại</span>
                                            )}
                                        </div>
                                        <div className="small text-muted">
                                            IP: {s.ip || 'Không rõ'} · Hoạt động:{' '}
                                            {new Date(s.lastActiveAt).toLocaleString('vi-VN')}
                                        </div>
                                    </div>
                                </div>

                                {!s.isCurrent && (
                                    <button
                                        type="button"
                                        className="pro-btn pro-btn--secondary pro-btn--sm"
                                        disabled={revokingId === s._id}
                                        onClick={() => void onRevokeSession(s._id)}
                                    >
                                        <i className="fa-solid fa-right-from-bracket" aria-hidden="true" />
                                        {revokingId === s._id ? 'Đang đăng xuất...' : 'Đăng xuất'}
                                    </button>
                                )}
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}

export function UserInfoPage() {
    return (
        <RequireUser>
            <UserInfoInner />
        </RequireUser>
    );
}
