import { useCallback, useEffect, useRef, useState } from 'react';
import { formatTime } from '../../contexts/PlayerContext';

export interface LrcStudioLine {
    text: string;
    time: number | null;
}

interface Props {
    audioUrl: string;
    initialLyricsHtml?: string;
    initialLrc?: string;
    flaggedIndices?: number[];
    onApply: (lrc: string) => void;
    onClose: () => void;
}

const LRC_LINE_RE = /^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/;

export function formatLrcTimestamp(seconds: number): string {
    const safe = Math.max(0, seconds);
    const totalCentis = Math.round(safe * 100);
    const mins = Math.floor(totalCentis / 6000);
    const secs = Math.floor((totalCentis % 6000) / 100);
    const centis = totalCentis % 100;
    return `[${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}]`;
}

export function stripHtmlToPlainLines(html: string): string[] {
    if (!html) return [];
    const withBreaks = html
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/(p|div|li|h[1-6])>/gi, '\n');
    const doc = new DOMParser().parseFromString(withBreaks, 'text/html');
    const text = doc.body.textContent || '';
    return text
        .split(/\r?\n/)
        .map((line) => line.replace(/\u00a0/g, ' ').trim())
        .filter(Boolean);
}

function parseInitialLines(initialLrc?: string, initialLyricsHtml?: string): LrcStudioLine[] {
    if (initialLrc?.trim()) {
        const result: LrcStudioLine[] = [];
        for (const raw of initialLrc.split(/\r?\n/)) {
            const line = raw.trim();
            if (!line) continue;
            if (/^\[[a-z]+:.*\]$/i.test(line)) continue;
            const m = LRC_LINE_RE.exec(line);
            if (m) {
                const mins = Number(m[1]);
                const secs = Number(m[2]);
                const frac = m[3] ? Number(m[3].padEnd(3, '0')) / 1000 : 0;
                const text = m[4].trim();
                if (text) result.push({ text, time: mins * 60 + secs + frac });
            } else {
                result.push({ text: line, time: null });
            }
        }
        if (result.length > 0) return result;
    }

    const plain = stripHtmlToPlainLines(initialLyricsHtml || '');
    return plain.map((text) => ({ text, time: null }));
}

export function LrcStudioModal({
    audioUrl,
    initialLyricsHtml,
    initialLrc,
    flaggedIndices,
    onApply,
    onClose,
}: Props) {
    const [lines, setLines] = useState<LrcStudioLine[]>(() => parseInitialLines(initialLrc, initialLyricsHtml));
    const [mode, setMode] = useState<'sync' | 'edit'>(() =>
        parseInitialLines(initialLrc, initialLyricsHtml).length > 0 ? 'sync' : 'edit'
    );
    const [rawDraft, setRawDraft] = useState(() =>
        parseInitialLines(initialLrc, initialLyricsHtml)
            .map((l) => l.text)
            .join('\n')
    );
    const [flagged, setFlagged] = useState<Set<number>>(() => new Set(flaggedIndices || []));
    const [activeIndex, setActiveIndex] = useState(() =>
        flaggedIndices && flaggedIndices.length > 0 ? flaggedIndices[0] : 0
    );
    const [shiftScope, setShiftScope] = useState<'all' | 'fromActive'>('all');
    const [playing, setPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [rate, setRate] = useState(1);

    const audioRef = useRef<HTMLAudioElement | null>(null);
    const activeRowRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        activeRowRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, [activeIndex]);

    useEffect(() => {
        if (audioRef.current) audioRef.current.playbackRate = rate;
    }, [rate]);

    const togglePlay = useCallback(() => {
        const el = audioRef.current;
        if (!el) return;
        if (el.paused) void el.play();
        else el.pause();
    }, []);

    const seekBy = useCallback((delta: number) => {
        const el = audioRef.current;
        if (!el) return;
        el.currentTime = Math.max(0, Math.min(el.duration || 0, el.currentTime + delta));
    }, []);

    const seekTo = useCallback((time: number) => {
        const el = audioRef.current;
        if (!el) return;
        el.currentTime = Math.max(0, time);
    }, []);

    const clearFlag = useCallback((idx: number) => {
        setFlagged((prev) => {
            if (!prev.has(idx)) return prev;
            const next = new Set(prev);
            next.delete(idx);
            return next;
        });
    }, []);

    const stampActiveLine = useCallback(
        (advance = true) => {
            const el = audioRef.current;
            if (!el || lines.length === 0) return;
            const now = Math.max(0, el.currentTime);
            setLines((prev) => prev.map((item, idx) => (idx === activeIndex ? { ...item, time: now } : item)));
            clearFlag(activeIndex);
            if (advance) {
                setActiveIndex((idx) => Math.min(lines.length - 1, idx + 1));
            }
        },
        [activeIndex, lines.length, clearFlag]
    );

    const adjustLineTime = (idx: number, delta: number) => {
        setLines((prev) =>
            prev.map((item, i) =>
                i === idx && item.time !== null ? { ...item, time: Math.max(0, item.time + delta) } : item
            )
        );
        clearFlag(idx);
    };

    const clearLineTime = (idx: number) => {
        setLines((prev) => prev.map((item, i) => (i === idx ? { ...item, time: null } : item)));
    };

    const shiftLines = (delta: number) => {
        const startIdx = shiftScope === 'fromActive' ? activeIndex : 0;
        setLines((prev) =>
            prev.map((item, idx) =>
                idx >= startIdx && item.time !== null ? { ...item, time: Math.max(0, item.time + delta) } : item
            )
        );
    };

    /** Nội suy các câu chưa có mốc nằm giữa những câu đã đóng dấu (chia tỷ lệ theo số từ). */
    const interpolateMissing = () => {
        setLines((prev) => {
            const known = prev
                .map((l, idx) => (l.time !== null ? { idx, time: l.time } : null))
                .filter((x): x is { idx: number; time: number } => x !== null);
            if (known.length === 0) return prev;
            const next = prev.map((l) => ({ ...l }));
            const weight = (text: string) => Math.max(1, text.trim().split(/\s+/).filter(Boolean).length);

            for (let k = 0; k < known.length - 1; k++) {
                const a = known[k];
                const b = known[k + 1];
                if (b.idx - a.idx <= 1) continue;
                let totalW = 0;
                for (let i = a.idx; i < b.idx; i++) totalW += weight(next[i].text);
                let acc = weight(next[a.idx].text);
                for (let i = a.idx + 1; i < b.idx; i++) {
                    next[i].time = a.time + ((b.time - a.time) * acc) / Math.max(1, totalW);
                    acc += weight(next[i].text);
                }
            }
            return next;
        });
    };

    const jumpToNextFlagged = () => {
        const sorted = [...flagged].sort((a, b) => a - b);
        if (sorted.length === 0) return;
        const nextIdx = sorted.find((i) => i > activeIndex) ?? sorted[0];
        setActiveIndex(nextIdx);
        const t = lines[nextIdx]?.time;
        if (t !== null && t !== undefined) {
            seekTo(Math.max(0, t - 1.5));
        }
    };

    const resetAllTimes = () => {
        setLines((prev) => prev.map((item) => ({ ...item, time: null })));
        setFlagged(new Set());
        setActiveIndex(0);
    };

    const switchToSync = () => {
        const nextTexts = rawDraft
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
        setLines((prev) =>
            nextTexts.map((text, idx) => {
                if (prev[idx]?.text === text) return prev[idx];
                const match = prev.find((p) => p.text === text && p.time !== null);
                return { text, time: match ? match.time : null };
            })
        );
        setActiveIndex(0);
        setMode('sync');
    };

    const switchToEdit = () => {
        setRawDraft(lines.map((l) => l.text).join('\n'));
        setMode('edit');
    };

    useEffect(() => {
        if (mode !== 'sync') return;
        const onKeyDown = (e: KeyboardEvent) => {
            const tag = (e.target as HTMLElement | null)?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

            if (e.code === 'Space') {
                e.preventDefault();
                stampActiveLine(true);
            } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((idx) => Math.min(lines.length - 1, idx + 1));
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((idx) => Math.max(0, idx - 1));
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                seekBy(-2);
            } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                seekBy(2);
            } else if (e.key === 'Backspace') {
                e.preventDefault();
                setLines((prev) => {
                    const cur = prev[activeIndex];
                    if (cur && cur.time !== null) {
                        return prev.map((item, i) => (i === activeIndex ? { ...item, time: null } : item));
                    }
                    return prev;
                });
                if (lines[activeIndex]?.time === null && activeIndex > 0) {
                    setActiveIndex((idx) => Math.max(0, idx - 1));
                }
            } else if (e.key === 'Escape') {
                onClose();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [mode, activeIndex, lines, stampActiveLine, seekBy, onClose]);

    const stampedCount = lines.filter((l) => l.time !== null).length;
    const unstampedCount = lines.length - stampedCount;

    const handleApply = () => {
        const output = lines
            .map((l) => (l.time !== null ? `${formatLrcTimestamp(l.time)} ${l.text}` : l.text))
            .join('\n');
        onApply(output);
        onClose();
    };

    return (
        <div
            className="mp-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Studio căn LRC thủ công"
            onClick={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            <div className="card mp-modal lrc-studio-modal">
                <div className="card-header d-flex align-items-center justify-content-between py-2">
                    <div className="d-flex flex-wrap align-items-center" style={{ gap: 6 }}>
                        <strong>
                            <i className="fa-solid fa-wave-square mr-2 text-primary" />
                            Studio căn LRC (Tap-to-Sync)
                        </strong>
                        <span className="badge badge-info">
                            {stampedCount}/{lines.length} câu đã có mốc
                        </span>
                        {flagged.size > 0 && (
                            <button
                                type="button"
                                className="btn btn-warning btn-sm py-0 px-2"
                                onClick={jumpToNextFlagged}
                                title="Nhảy tới câu AI ước lượng và lùi nhạc 1.5s để nghe kiểm tra"
                            >
                                <i className="fa-solid fa-triangle-exclamation mr-1" />
                                {flagged.size} câu cần kiểm tra (Nhảy tới)
                            </button>
                        )}
                    </div>
                    <button type="button" className="close" aria-label="Đóng" onClick={onClose}>
                        <span aria-hidden="true">&times;</span>
                    </button>
                </div>

                <div className="card-body">
                    <div className="lrc-studio__player mb-3">
                        <audio
                            ref={audioRef}
                            src={audioUrl}
                            controls
                            className="w-100 mb-2"
                            onPlay={() => setPlaying(true)}
                            onPause={() => setPlaying(false)}
                            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                            onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
                        />
                        <div className="d-flex flex-wrap align-items-center justify-content-between" style={{ gap: 8 }}>
                            <div className="btn-group btn-group-sm">
                                <button type="button" className="btn btn-primary" onClick={togglePlay}>
                                    <i className={`fa-solid ${playing ? 'fa-pause' : 'fa-play'} mr-1`} />
                                    {playing ? 'Tạm dừng' : 'Phát nhạc'}
                                </button>
                                <button type="button" className="btn btn-outline-secondary" onClick={() => seekBy(-3)}>
                                    -3s
                                </button>
                                <button type="button" className="btn btn-outline-secondary" onClick={() => seekBy(3)}>
                                    +3s
                                </button>
                            </div>

                            <div className="d-flex align-items-center" style={{ gap: 6 }}>
                                <span className="small text-muted">Tốc độ:</span>
                                {[0.75, 1, 1.25].map((r) => (
                                    <button
                                        key={r}
                                        type="button"
                                        className={`btn btn-sm ${rate === r ? 'btn-dark' : 'btn-outline-secondary'}`}
                                        onClick={() => setRate(r)}
                                    >
                                        {r}x
                                    </button>
                                ))}
                                <span className="small text-monospace ml-2">
                                    {formatTime(currentTime)} / {formatTime(duration)}
                                </span>
                            </div>

                            <div className="btn-group btn-group-sm">
                                <button
                                    type="button"
                                    className={`btn ${mode === 'sync' ? 'btn-info' : 'btn-outline-info'}`}
                                    onClick={() => (mode === 'edit' ? switchToSync() : undefined)}
                                >
                                    Căn mốc
                                </button>
                                <button
                                    type="button"
                                    className={`btn ${mode === 'edit' ? 'btn-info' : 'btn-outline-info'}`}
                                    onClick={() => (mode === 'sync' ? switchToEdit() : undefined)}
                                >
                                    Sửa danh sách câu
                                </button>
                            </div>
                        </div>
                    </div>

                    {mode === 'edit' ? (
                        <div>
                            <p className="small text-muted mb-2">
                                Dán hoặc chỉnh sửa lời bài hát (mỗi câu một dòng), sau đó bấm <b>Chuyển sang căn mốc</b>.
                            </p>
                            <textarea
                                className="form-control"
                                rows={11}
                                placeholder={'Câu hát dòng 1\nCâu hát dòng 2\nCâu hát dòng 3...'}
                                value={rawDraft}
                                onChange={(e) => setRawDraft(e.target.value)}
                            />
                            <div className="mt-2 text-right">
                                <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    disabled={!rawDraft.trim()}
                                    onClick={switchToSync}
                                >
                                    Chuyển sang căn mốc ({rawDraft.split(/\r?\n/).filter((x) => x.trim()).length} câu)
                                </button>
                            </div>
                        </div>
                    ) : (
                        <>
                            <div className="d-flex flex-wrap align-items-center justify-content-between mb-2" style={{ gap: 8 }}>
                                <div className="d-flex flex-wrap align-items-center" style={{ gap: 6 }}>
                                    <button
                                        type="button"
                                        className="btn btn-success btn-sm"
                                        disabled={lines.length === 0}
                                        onClick={() => stampActiveLine(true)}
                                    >
                                        <i className="fa-solid fa-stopwatch mr-1" />
                                        Đóng dấu câu #{activeIndex + 1} (Space)
                                    </button>
                                    {unstampedCount > 0 && stampedCount >= 2 && (
                                        <button
                                            type="button"
                                            className="btn btn-outline-info btn-sm"
                                            onClick={interpolateMissing}
                                            title="Tự điền mốc giờ cho các câu trống nằm giữa các câu đã đóng dấu"
                                        >
                                            Nội suy {unstampedCount} câu trống
                                        </button>
                                    )}
                                </div>

                                <div className="d-flex flex-wrap align-items-center" style={{ gap: 4 }}>
                                    <select
                                        className="form-control form-control-sm"
                                        style={{ width: 'auto' }}
                                        value={shiftScope}
                                        onChange={(e) => setShiftScope(e.target.value as 'all' | 'fromActive')}
                                        aria-label="Phạm vi dịch mốc thời gian"
                                    >
                                        <option value="all">Dịch cả bài</option>
                                        <option value="fromActive">Dịch từ #{activeIndex + 1} trở đi</option>
                                    </select>
                                    {[-0.5, -0.2, 0.2, 0.5].map((d) => (
                                        <button
                                            key={d}
                                            type="button"
                                            className="btn btn-outline-secondary btn-sm"
                                            disabled={stampedCount === 0}
                                            onClick={() => shiftLines(d)}
                                        >
                                            {d > 0 ? `+${d}s` : `${d}s`}
                                        </button>
                                    ))}
                                    <button
                                        type="button"
                                        className="btn btn-outline-danger btn-sm ml-1"
                                        disabled={stampedCount === 0}
                                        onClick={resetAllTimes}
                                    >
                                        Xóa hết
                                    </button>
                                </div>
                            </div>

                            <div className="small text-muted mb-2">
                                Mẹo: Bấm <b>Phát nhạc</b>, nghe đến câu nào bấm <b>Space</b> để gắn mốc và nhảy câu tiếp. Dùng{' '}
                                <b>↑/↓</b> chọn câu, <b>←/→</b> tua 2 giây, <b>Backspace</b> xóa mốc. Có thể chọn{' '}
                                <b>Dịch từ #{activeIndex + 1} trở đi</b> nếu chỉ lệch từ một đoạn giữa bài.
                            </div>

                            <div className="lrc-studio__list">
                                {lines.length === 0 ? (
                                    <div className="text-center text-muted py-4">
                                        Chưa có câu hát nào. Chuyển sang tab <b>Sửa danh sách câu</b> để dán lời bài hát.
                                    </div>
                                ) : (
                                    lines.map((line, idx) => {
                                        const isActive = idx === activeIndex;
                                        const isFlagged = flagged.has(idx);
                                        return (
                                            <div
                                                key={`${idx}-${line.text.slice(0, 12)}`}
                                                ref={isActive ? activeRowRef : undefined}
                                                className={`lrc-studio__row ${isActive ? 'is-active' : ''} ${
                                                    line.time !== null ? 'is-stamped' : ''
                                                } ${isFlagged ? 'is-flagged' : ''}`}
                                                onClick={() => {
                                                    setActiveIndex(idx);
                                                    if (line.time !== null) seekTo(line.time);
                                                }}
                                            >
                                                <span className="lrc-studio__idx">#{idx + 1}</span>
                                                <span className="lrc-studio__ts">
                                                    {line.time !== null ? formatLrcTimestamp(line.time) : '[--:--.--]'}
                                                </span>
                                                <span className="lrc-studio__text">
                                                    {line.text}
                                                    {isFlagged && (
                                                        <span className="badge badge-warning ml-2" style={{ fontSize: 10 }}>
                                                            Kiểm tra
                                                        </span>
                                                    )}
                                                </span>
                                                <div
                                                    className="lrc-studio__row-actions"
                                                    onClick={(e) => e.stopPropagation()}
                                                >
                                                    <button
                                                        type="button"
                                                        className="btn btn-outline-primary btn-sm py-0 px-1"
                                                        title="Gán mốc thời gian hiện tại"
                                                        onClick={() => {
                                                            setActiveIndex(idx);
                                                            const now = Math.max(0, audioRef.current?.currentTime || 0);
                                                            setLines((prev) =>
                                                                prev.map((it, i) => (i === idx ? { ...it, time: now } : it))
                                                            );
                                                            clearFlag(idx);
                                                        }}
                                                    >
                                                        Gán
                                                    </button>
                                                    {line.time !== null && (
                                                        <>
                                                            <button
                                                                type="button"
                                                                className="btn btn-outline-secondary btn-sm py-0 px-1"
                                                                title="Lùi 0.2 giây"
                                                                onClick={() => adjustLineTime(idx, -0.2)}
                                                            >
                                                                -0.2
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className="btn btn-outline-secondary btn-sm py-0 px-1"
                                                                title="Tăng 0.2 giây"
                                                                onClick={() => adjustLineTime(idx, 0.2)}
                                                            >
                                                                +0.2
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className="btn btn-outline-danger btn-sm py-0 px-1"
                                                                title="Xóa mốc"
                                                                onClick={() => clearLineTime(idx)}
                                                            >
                                                                ×
                                                            </button>
                                                        </>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })
                                )}
                            </div>
                        </>
                    )}
                </div>

                <div className="card-footer d-flex justify-content-between align-items-center py-2">
                    <span className="small text-muted">
                        {stampedCount === 0
                            ? 'Chưa có câu nào được gắn mốc thời gian.'
                            : `Sẵn sàng xuất ${stampedCount} câu đồng bộ LRC.`}
                    </span>
                    <div>
                        <button type="button" className="btn btn-secondary btn-sm mr-2" onClick={onClose}>
                            Hủy
                        </button>
                        <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={mode === 'edit' || lines.length === 0}
                            onClick={handleApply}
                        >
                            <i className="fa-solid fa-check mr-1" />
                            Áp dụng LRC
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
