import { useState } from 'react';
import { Link } from 'react-router-dom';
import { formatTime, usePlayer, usePlayerProgress } from '../../contexts/PlayerContext';
import { AudioVisualizer } from './AudioVisualizer';
import { AudioToolsDrawer } from './AudioToolsDrawer';

/**
 * Thanh phát nhạc Pro toàn cục (docked glassmorphism) + Mini Audio Visualizer + Queue Drawer + Nút mở Fullscreen Karaoke.
 */
export function GlobalPlayerBar() {
    const {
        current,
        isPlaying,
        buffering,
        error,
        volume,
        muted,
        shuffle,
        repeat,
        queue,
        index,
        queueOpen,
        nowPlayingOpen,
        eqPreset,
        sleepMode,
        karaokeMode,
        toggle,
        next,
        prev,
        seek,
        setVolume,
        toggleMute,
        toggleShuffle,
        cycleRepeat,
        toggleQueueDrawer,
        setQueueOpen,
        toggleNowPlaying,
        toggleKaraokeMode,
        jumpTo,
        moveQueueItem,
        removeFromQueue,
        clearQueue,
    } = usePlayer();
    const { currentTime, duration } = usePlayerProgress();
    const [toolsOpen, setToolsOpen] = useState(false);

    if (!current) return null;

    const percent = duration > 0 ? (currentTime / duration) * 100 : 0;

    return (
        <>
            {queueOpen && (
                <div className="pro-queue-drawer" role="dialog" aria-label="Danh sách phát">
                    <div className="pro-queue-drawer__head">
                        <strong>
                            <i className="fa-solid fa-list-ol mr-2 text-success" aria-hidden="true" />
                            Hàng đợi ({queue.length})
                        </strong>
                        <div className="d-flex align-items-center" style={{ gap: 6 }}>
                            <button
                                type="button"
                                className="pro-btn pro-btn--ghost pro-btn--sm"
                                onClick={clearQueue}
                                title="Xóa toàn bộ hàng đợi"
                            >
                                Xóa hết
                            </button>
                            <button
                                type="button"
                                className="cs-micro-btn"
                                onClick={() => setQueueOpen(false)}
                                aria-label="Đóng hàng đợi"
                            >
                                <i className="fa-solid fa-xmark" aria-hidden="true" />
                            </button>
                        </div>
                    </div>
                    <div className="pro-queue-drawer__body">
                        {queue.map((t, i) => (
                            <div key={`${t._id}-${i}`} className={`pro-queue-item${i === index ? ' is-active' : ''}`}>
                                <button type="button" className="pro-queue-item__play" onClick={() => jumpTo(i)}>
                                    {t.avatar ? (
                                        <img src={t.avatar} alt={t.title} />
                                    ) : (
                                        <i className="fa-solid fa-music" aria-hidden="true" />
                                    )}
                                    <div style={{ minWidth: 0 }}>
                                        <div className="pro-queue-item__title">{t.title}</div>
                                        <div className="pro-queue-item__artist">{t.singerName || '—'}</div>
                                    </div>
                                </button>
                                <div className="d-flex align-items-center" style={{ gap: 2 }}>
                                    <button
                                        type="button"
                                        className="cs-micro-btn"
                                        onClick={() => moveQueueItem(i, i - 1)}
                                        disabled={i === 0}
                                        aria-label="Di chuyển lên"
                                        title="Lên"
                                    >
                                        <i className="fa-solid fa-chevron-up" aria-hidden="true" />
                                    </button>
                                    <button
                                        type="button"
                                        className="cs-micro-btn"
                                        onClick={() => moveQueueItem(i, i + 1)}
                                        disabled={i === queue.length - 1}
                                        aria-label="Di chuyển xuống"
                                        title="Xuống"
                                    >
                                        <i className="fa-solid fa-chevron-down" aria-hidden="true" />
                                    </button>
                                    <button
                                        type="button"
                                        className="cs-micro-btn"
                                        onClick={() => removeFromQueue(i)}
                                        aria-label="Gỡ khỏi hàng đợi"
                                        title="Gỡ khỏi hàng đợi"
                                    >
                                        <i className="fa-solid fa-trash-can" aria-hidden="true" />
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            <AudioToolsDrawer open={toolsOpen} onClose={() => setToolsOpen(false)} />

            <div className="pro-player" role="region" aria-label="Trình phát nhạc">
                <div className="pro-player__inner">
                    {/* Track info + Mini Visualizer */}
                    <div className="pro-player__track">
                        <button
                            type="button"
                            className="pro-player__cover-btn"
                            onClick={toggleNowPlaying}
                            aria-label="Mở màn hình Now Playing & Karaoke"
                            title="Mở toàn màn hình (phím F)"
                        >
                            {current.avatar ? (
                                <img src={current.avatar} alt={current.title} />
                            ) : (
                                <i className="fa-solid fa-music" aria-hidden="true" />
                            )}
                            <span className="pro-player__cover-expand">
                                <i className="fa-solid fa-expand" aria-hidden="true" />
                            </span>
                        </button>
                        <div className="pro-player__meta">
                            {current.slug ? (
                                <Link to={`/songs/detail/${current.slug}`} className="pro-player__title" title={current.title}>
                                    {current.title}
                                </Link>
                            ) : (
                                <span className="pro-player__title">{current.title}</span>
                            )}
                            <div className="pro-player__artist">
                                {current.singerSlug ? (
                                    <Link to={`/singers/${current.singerSlug}`} className="text-reset">
                                        {current.singerName || '—'}
                                    </Link>
                                ) : (
                                    current.singerName || '—'
                                )}
                            </div>
                            {error && <div className="pro-player__error">{error}</div>}
                        </div>
                        <AudioVisualizer variant="mini" />
                    </div>

                    {/* Center Transport + Progress */}
                    <div className="pro-player__center">
                        <div className="pro-player__controls">
                            <button
                                type="button"
                                className={`pro-player__ctrl pro-player__ctrl--secondary${shuffle ? ' is-active' : ''}`}
                                onClick={toggleShuffle}
                                aria-label="Phát ngẫu nhiên"
                                title={shuffle ? 'Đang bật phát ngẫu nhiên' : 'Phát ngẫu nhiên'}
                            >
                                <i className="fa-solid fa-shuffle" aria-hidden="true" />
                            </button>
                            <button
                                type="button"
                                className="pro-player__ctrl"
                                onClick={prev}
                                aria-label="Bài trước"
                                disabled={index <= 0 && currentTime < 3 && repeat !== 'all'}
                            >
                                <i className="fa-solid fa-backward-step" aria-hidden="true" />
                            </button>
                            <button
                                type="button"
                                className="pro-player__play"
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
                                className="pro-player__ctrl"
                                onClick={next}
                                aria-label="Bài tiếp"
                                disabled={!shuffle && repeat !== 'all' && index >= queue.length - 1}
                            >
                                <i className="fa-solid fa-forward-step" aria-hidden="true" />
                            </button>
                            <button
                                type="button"
                                className={`pro-player__ctrl pro-player__ctrl--secondary${repeat !== 'off' ? ' is-active' : ''}`}
                                onClick={cycleRepeat}
                                aria-label="Chế độ lặp"
                                title={repeat === 'off' ? 'Không lặp' : repeat === 'all' ? 'Lặp danh sách' : 'Lặp 1 bài'}
                            >
                                <i className="fa-solid fa-repeat" aria-hidden="true" />
                                {repeat === 'one' && <span className="pro-player__badge-one">1</span>}
                            </button>
                        </div>

                        <div className="pro-player__progress">
                            <span className="pro-player__time">{formatTime(currentTime)}</span>
                            <input
                                type="range"
                                className="pro-range"
                                min={0}
                                max={duration || 0}
                                step={0.1}
                                value={Math.min(currentTime, duration || 0)}
                                onChange={(e) => seek(Number(e.target.value))}
                                aria-label="Tua thời gian"
                                style={{ ['--progress' as string]: `${percent}%` }}
                                disabled={!duration}
                            />
                            <span className="pro-player__time">{formatTime(duration)}</span>
                        </div>
                    </div>

                    {/* Right: Karaoke Beat + EQ/Sleep Timer + Fullscreen Lyrics + Queue + Volume */}
                    <div className="pro-player__right">
                        {current.instrumentalAudio && (
                            <button
                                type="button"
                                className={`pro-player__ctrl pro-player__ctrl--secondary${karaokeMode ? ' is-active' : ''}`}
                                onClick={toggleKaraokeMode}
                                aria-label="Bật/tắt chế độ Karaoke tắt giọng ca sĩ"
                                title={karaokeMode ? 'Đang phát Beat Karaoke (bấm để bật lại giọng hát)' : 'Tắt giọng ca sĩ (Beat Karaoke)'}
                            >
                                <i className="fa-solid fa-microphone-slash" aria-hidden="true" />
                            </button>
                        )}
                        <button
                            type="button"
                            className={`pro-player__ctrl pro-player__ctrl--secondary${
                                toolsOpen || eqPreset !== 'flat' || sleepMode !== 'off' ? ' is-active' : ''
                            }`}
                            onClick={() => {
                                setQueueOpen(false);
                                setToolsOpen((o) => !o);
                            }}
                            aria-label="Equalizer & Hẹn giờ tắt nhạc"
                            title="Equalizer 5-Band · Tốc độ · Hẹn giờ tắt nhạc"
                        >
                            <i className="fa-solid fa-sliders" aria-hidden="true" />
                        </button>
                        <button
                            type="button"
                            className={`pro-player__ctrl${nowPlayingOpen ? ' is-active' : ''}`}
                            onClick={toggleNowPlaying}
                            aria-label="Mở lời Karaoke toàn màn hình"
                            title="Karaoke / Toàn màn hình (phím F)"
                        >
                            <i className="fa-solid fa-microphone-lines" aria-hidden="true" />
                        </button>
                        <button
                            type="button"
                            className={`pro-player__ctrl${queueOpen ? ' is-active' : ''}`}
                            onClick={() => {
                                setToolsOpen(false);
                                toggleQueueDrawer();
                            }}
                            aria-label="Hàng đợi phát"
                            title="Danh sách phát"
                            style={{ width: 'auto', padding: '0 8px', borderRadius: 99 }}
                        >
                            <i className="fa-solid fa-list-ul" aria-hidden="true" />
                            <span className="pro-player__qcount">{queue.length}</span>
                        </button>
                        <button
                            type="button"
                            className="pro-player__ctrl pro-player__ctrl--secondary"
                            onClick={toggleMute}
                            aria-label={muted ? 'Bật tiếng' : 'Tắt tiếng'}
                        >
                            <i
                                className={`fa-solid ${
                                    muted || volume === 0
                                        ? 'fa-volume-xmark'
                                        : volume < 0.5
                                          ? 'fa-volume-low'
                                          : 'fa-volume-high'
                                }`}
                                aria-hidden="true"
                            />
                        </button>
                        <input
                            type="range"
                            className="pro-range pro-player__vol-slider"
                            min={0}
                            max={1}
                            step={0.01}
                            value={muted ? 0 : volume}
                            onChange={(e) => setVolume(Number(e.target.value))}
                            aria-label="Âm lượng"
                            style={{ ['--progress' as string]: `${(muted ? 0 : volume) * 100}%` }}
                        />
                    </div>
                </div>
            </div>
        </>
    );
}
