import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatTime, usePlayer, usePlayerProgress } from '../../contexts/PlayerContext';
import { musicService } from '../../services/music.service';
import { AudioVisualizer } from './AudioVisualizer';
import { AddToPlaylistModal } from '../client/AddToPlaylistModal';
import { SafeHtml } from '../common/SafeHtml';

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

/**
 * Màn hình Now Playing toàn màn hình + Karaoke LRC đồng bộ + Sóng nhạc realtime + Hàng đợi.
 * Phím tắt: F để mở/đóng, ESC để đóng.
 */
export function NowPlayingOverlay() {
    const {
        current,
        isPlaying,
        buffering,
        shuffle,
        repeat,
        queue,
        index,
        nowPlayingOpen,
        karaokeMode,
        setNowPlayingOpen,
        toggle,
        next,
        prev,
        seek,
        toggleShuffle,
        cycleRepeat,
        toggleKaraokeMode,
        jumpTo,
    } = usePlayer();
    const { currentTime, duration } = usePlayerProgress();

    const [rightTab, setRightTab] = useState<'lyrics' | 'queue'>('lyrics');
    const [fetchedLyrics, setFetchedLyrics] = useState<{ slug: string; lrc?: string; plain?: string } | null>(null);
    const [playlistOpen, setPlaylistOpen] = useState(false);
    const activeLineRef = useRef<HTMLDivElement | null>(null);

    // Tự tải LRC / lời văn bản đầy đủ của bài đang phát khi mở Now Playing
    useEffect(() => {
        if (!nowPlayingOpen || !current?.slug) return;
        if (current.lrcLyrics) {
            setFetchedLyrics({ slug: current.slug, lrc: current.lrcLyrics });
            return;
        }
        if (fetchedLyrics?.slug === current.slug) return;
        let cancelled = false;
        musicService
            .songDetail(current.slug)
            .then((r) => {
                if (!cancelled) {
                    setFetchedLyrics({
                        slug: current.slug!,
                        lrc: r.data.song.lrcLyrics || '',
                        plain: r.data.song.lyrics || '',
                    });
                }
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [nowPlayingOpen, current?.slug, current?.lrcLyrics, fetchedLyrics?.slug]);

    // Đóng bằng ESC
    useEffect(() => {
        if (!nowPlayingOpen) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setNowPlayingOpen(false);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [nowPlayingOpen, setNowPlayingOpen]);

    const lrcSource = current?.lrcLyrics || (fetchedLyrics?.slug === current?.slug ? fetchedLyrics?.lrc : '') || '';
    const plainSource = fetchedLyrics?.slug === current?.slug ? fetchedLyrics?.plain : '';
    const lines = useMemo(() => parseLrc(lrcSource), [lrcSource]);

    const activeIdx = useMemo(() => {
        if (!lines.length) return -1;
        let idx = -1;
        for (let i = 0; i < lines.length; i++) {
            if (lines[i].time <= currentTime + 0.15) idx = i;
            else break;
        }
        return idx;
    }, [lines, currentTime]);

    // Tự động cuộn câu hát đang hát vào giữa khung Karaoke
    useEffect(() => {
        if (nowPlayingOpen && rightTab === 'lyrics' && activeLineRef.current) {
            activeLineRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    }, [activeIdx, nowPlayingOpen, rightTab]);

    if (!nowPlayingOpen || !current) return null;

    const percent = duration > 0 ? (currentTime / duration) * 100 : 0;

    return (
        <div className="np-overlay" role="dialog" aria-modal="true" aria-label="Đang phát toàn màn hình">
            {current.avatar && (
                <div className="np-overlay__backdrop" style={{ backgroundImage: `url(${current.avatar})` }} />
            )}
            <div className="np-overlay__scrim" />

            <div className="np-overlay__topbar">
                <div className="d-flex align-items-center" style={{ gap: 10 }}>
                    <span className="cs-hero__eyebrow mb-0">
                        <i className="fa-solid fa-wave-square" aria-hidden="true" /> Now Playing
                    </span>
                    {current.slug && (
                        <Link
                            to={`/songs/detail/${current.slug}`}
                            className="pro-btn pro-btn--ghost pro-btn--sm text-light"
                            onClick={() => setNowPlayingOpen(false)}
                        >
                            Trang chi tiết <i className="fa-solid fa-arrow-up-right-from-square" aria-hidden="true" />
                        </Link>
                    )}
                </div>
                <button
                    type="button"
                    className="cs-icon-btn"
                    onClick={() => setNowPlayingOpen(false)}
                    aria-label="Thu gọn toàn màn hình"
                    title="Đóng (ESC / F)"
                >
                    <i className="fa-solid fa-chevron-down" aria-hidden="true" />
                </button>
            </div>

            <div className="np-overlay__body">
                {/* Cột trái: Cover + Visualizer + Controls */}
                <div className="np-left">
                    <div className="np-cover">
                        {current.avatar ? (
                            <img src={current.avatar} alt={current.title} />
                        ) : (
                            <i className="fa-solid fa-music fa-4x text-muted" aria-hidden="true" />
                        )}
                    </div>

                    <h2 className="np-title">{current.title}</h2>
                    <div className="np-artist">{current.singerName || 'Nghệ sĩ'}</div>

                    <div className="w-100 mb-3" style={{ maxWidth: 360 }}>
                        <AudioVisualizer variant="hero" />
                    </div>

                    <div className="pro-player__progress mb-3" style={{ maxWidth: 380 }}>
                        <span className="pro-player__time text-light">{formatTime(currentTime)}</span>
                        <input
                            type="range"
                            className="pro-range"
                            min={0}
                            max={duration || 0}
                            step={0.1}
                            value={Math.min(currentTime, duration || 0)}
                            onChange={(e) => seek(Number(e.target.value))}
                            aria-label="Tua thời gian bài hát"
                            style={{ ['--progress' as string]: `${percent}%` }}
                            disabled={!duration}
                        />
                        <span className="pro-player__time text-light">{formatTime(duration)}</span>
                    </div>

                    <div className="pro-player__controls mb-3">
                        <button
                            type="button"
                            className={`pro-player__ctrl text-light${shuffle ? ' is-active' : ''}`}
                            onClick={toggleShuffle}
                            aria-label="Phát ngẫu nhiên"
                        >
                            <i className="fa-solid fa-shuffle" aria-hidden="true" />
                        </button>
                        <button
                            type="button"
                            className="pro-player__ctrl text-light"
                            onClick={prev}
                            aria-label="Bài trước"
                            disabled={index <= 0 && currentTime < 3 && repeat !== 'all'}
                        >
                            <i className="fa-solid fa-backward-step" aria-hidden="true" />
                        </button>
                        <button
                            type="button"
                            className="pro-player__play"
                            style={{ width: 52, height: 52, fontSize: 18 }}
                            onClick={toggle}
                            aria-label={isPlaying ? 'Tạm dừng' : 'Phát'}
                        >
                            {buffering && isPlaying ? (
                                <i className="fa-solid fa-spinner fa-spin" aria-hidden="true" />
                            ) : (
                                <i className={`fa-solid ${isPlaying ? 'fa-pause' : 'fa-play'}`} aria-hidden="true" />
                            )}
                        </button>
                        <button
                            type="button"
                            className="pro-player__ctrl text-light"
                            onClick={next}
                            aria-label="Bài tiếp"
                            disabled={!shuffle && repeat !== 'all' && index >= queue.length - 1}
                        >
                            <i className="fa-solid fa-forward-step" aria-hidden="true" />
                        </button>
                        <button
                            type="button"
                            className={`pro-player__ctrl text-light${repeat !== 'off' ? ' is-active' : ''}`}
                            onClick={cycleRepeat}
                            aria-label="Lặp lại"
                        >
                            <i className="fa-solid fa-repeat" aria-hidden="true" />
                            {repeat === 'one' && <span className="pro-player__badge-one">1</span>}
                        </button>
                    </div>

                    <div className="d-flex flex-wrap justify-content-center" style={{ gap: 8 }}>
                        {current.instrumentalAudio && (
                            <button
                                type="button"
                                className={`pro-btn pro-btn--sm ${karaokeMode ? 'pro-btn--primary' : 'pro-btn--secondary'}`}
                                onClick={toggleKaraokeMode}
                            >
                                <i className="fa-solid fa-microphone-slash" aria-hidden="true" />
                                {karaokeMode ? 'Đang bật Beat Karaoke' : 'Tắt giọng ca sĩ (Karaoke)'}
                            </button>
                        )}
                        <button
                            type="button"
                            className="pro-btn pro-btn--secondary pro-btn--sm"
                            onClick={() => setPlaylistOpen(true)}
                        >
                            <i className="fa-solid fa-record-vinyl" aria-hidden="true" /> Thêm vào Playlist
                        </button>
                    </div>
                </div>

                {/* Cột phải: Karaoke LRC & Hàng đợi */}
                <div className="np-right">
                    <div className="np-right__tabs" role="tablist">
                        <button
                            type="button"
                            role="tab"
                            aria-selected={rightTab === 'lyrics'}
                            className={`np-right__tab${rightTab === 'lyrics' ? ' active' : ''}`}
                            onClick={() => setRightTab('lyrics')}
                        >
                            <i className="fa-solid fa-microphone-lines mr-1" aria-hidden="true" /> Lời bài hát (Karaoke)
                        </button>
                        <button
                            type="button"
                            role="tab"
                            aria-selected={rightTab === 'queue'}
                            className={`np-right__tab${rightTab === 'queue' ? ' active' : ''}`}
                            onClick={() => setRightTab('queue')}
                        >
                            <i className="fa-solid fa-list-ol mr-1" aria-hidden="true" /> Hàng đợi ({queue.length})
                        </button>
                    </div>

                    {rightTab === 'lyrics' ? (
                        <div className="np-lyrics-scroll">
                            {lines.length > 0 ? (
                                lines.map((line, i) => (
                                    <div
                                        key={`${line.time}-${i}`}
                                        ref={i === activeIdx ? activeLineRef : undefined}
                                        role="button"
                                        tabIndex={0}
                                        className={`np-lyric-line${
                                            i === activeIdx ? ' is-active' : i < activeIdx ? ' is-past' : ''
                                        }`}
                                        onClick={() => seek(line.time)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault();
                                                seek(line.time);
                                            }
                                        }}
                                        title={`Tua tới ${formatTime(line.time)}`}
                                    >
                                        {line.text}
                                    </div>
                                ))
                            ) : plainSource ? (
                                <SafeHtml className="text-light" html={plainSource} />
                            ) : (
                                <div className="text-center py-5" style={{ color: 'rgba(248,250,252,0.55)' }}>
                                    <i className="fa-solid fa-music fa-2x mb-3 d-block" aria-hidden="true" />
                                    Bài hát này chưa có lời đồng bộ LRC.
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className="np-lyrics-scroll" style={{ maskImage: 'none', WebkitMaskImage: 'none' }}>
                            {queue.map((t, i) => (
                                <button
                                    key={`${t._id}-${i}`}
                                    type="button"
                                    className={`pro-queue-item w-100 border-0 text-left${i === index ? ' is-active' : ''}`}
                                    style={{ background: i === index ? 'rgba(16,185,129,0.2)' : 'transparent', color: '#fff' }}
                                    onClick={() => jumpTo(i)}
                                >
                                    <span className="pro-queue-item__play">
                                        {t.avatar ? (
                                            <img src={t.avatar} alt={t.title} />
                                        ) : (
                                            <i className="fa-solid fa-music p-2" aria-hidden="true" />
                                        )}
                                        <span style={{ minWidth: 0 }}>
                                            <span className="pro-queue-item__title d-block text-light">{t.title}</span>
                                            <span className="pro-queue-item__artist d-block" style={{ color: 'rgba(255,255,255,0.65)' }}>
                                                {t.singerName || '—'}
                                            </span>
                                        </span>
                                    </span>
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            {playlistOpen && (
                <AddToPlaylistModal songId={current._id} songTitle={current.title} onClose={() => setPlaylistOpen(false)} />
            )}
        </div>
    );
}
