import { useCallback, useEffect, useRef, useState } from 'react';
import type { LrcLineReport, LrcLineStatus } from '@shared/types/api';
import { formatTime } from '../../contexts/PlayerContext';

export interface LrcStudioLine {
    lineId: number;
    text: string;
    time: number | null;
    status?: LrcLineStatus | 'reviewed';
    confidence?: number;
    reason?: string | null;
}

export interface LrcReviewSummary {
    totalLines: number;
    stampedCount: number;
    missingCount: number;
    remainingReviewCount: number;
    resolvedReviewCount: number;
}

interface Props {
    audioUrl: string;
    initialLyricsHtml?: string;
    initialLrc?: string;
    flaggedIndices?: number[];
    lineReports?: LrcLineReport[];
    initialReviewOnly?: boolean;
    onApply: (lrc: string, reviewSummary?: LrcReviewSummary) => void;
    onClose: () => void;
}

const LRC_LINE_RE = /^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/;

const REASON_LABELS: Record<string, string> = {
    no_alignable_syllables: 'Dòng không có âm tiết để căn',
    audio_too_short_or_unaligned: 'Âm thanh quá ngắn hoặc không khớp được',
    no_clear_vocal_signal: 'Không có tín hiệu giọng hát rõ trên stem vocal',
    leading_syllable_weak: 'Âm tiết đầu yếu — đã tạm lấy mốc từ âm tiết rõ đầu tiên',
    low_confidence: 'Độ tin cậy CTC thấp hơn ngưỡng chuẩn',
    partial_vocal_signal: 'Chỉ một phần âm tiết có tín hiệu giọng hát rõ',
    stretched_syllable: 'Âm tiết bị kéo giãn bất thường',
    non_monotonic_overlap: 'Mốc thời gian chồng lấn với câu trước',
    segment_unmatched: 'Không ghép được câu này vào phân đoạn âm thanh',
    no_word_timestamps: 'Không trích xuất được mốc từng từ',
    unverified_asr: 'AI tự chép lời (chưa đối chiếu lời chuẩn)',
    unverified_asr_low_conf: 'AI tự chép lời với độ tin cậy thấp',
};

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

function parseInitialLines(
    initialLrc?: string,
    initialLyricsHtml?: string,
    lineReports?: LrcLineReport[]
): LrcStudioLine[] {
    if (lineReports && lineReports.length > 0) {
        return lineReports.map((r, idx) => ({
            lineId: typeof r.lineId === 'number' ? r.lineId : idx,
            text: r.text,
            time: typeof r.startSec === 'number' && Number.isFinite(r.startSec) ? r.startSec : null,
            status: r.status,
            confidence: r.confidence,
            reason: r.reason ?? null,
        }));
    }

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
                if (text) result.push({ lineId: result.length, text, time: mins * 60 + secs + frac });
            } else {
                result.push({ lineId: result.length, text: line, time: null, status: 'missing' });
            }
        }
        if (result.length > 0) return result;
    }

    const plain = stripHtmlToPlainLines(initialLyricsHtml || '');
    return plain.map((text, idx) => ({ lineId: idx, text, time: null, status: 'missing' }));
}

function computeInitialFlagged(lines: LrcStudioLine[], flaggedIndices?: number[]): Set<number> {
    const s = new Set<number>(flaggedIndices || []);
    lines.forEach((line, idx) => {
        if (line.time === null || line.status === 'missing' || line.status === 'ambiguous') {
            s.add(idx);
        }
    });
    return s;
}

export function LrcStudioModal({
    audioUrl,
    initialLyricsHtml,
    initialLrc,
    flaggedIndices,
    lineReports,
    initialReviewOnly,
    onApply,
    onClose,
}: Props) {
    const [initialLines] = useState<LrcStudioLine[]>(() => parseInitialLines(initialLrc, initialLyricsHtml, lineReports));
    const [lines, setLines] = useState<LrcStudioLine[]>(() => initialLines);
    const [mode, setMode] = useState<'sync' | 'edit'>(() => (initialLines.length > 0 ? 'sync' : 'edit'));
    const [rawDraft, setRawDraft] = useState(() => initialLines.map((l) => l.text).join('\n'));
    const [initialFlaggedCount] = useState<number>(() => computeInitialFlagged(initialLines, flaggedIndices).size);
    const [flagged, setFlagged] = useState<Set<number>>(() => computeInitialFlagged(initialLines, flaggedIndices));
    const [reviewOnly, setReviewOnly] = useState<boolean>(
        () => Boolean(initialReviewOnly) && computeInitialFlagged(initialLines, flaggedIndices).size > 0
    );
    const [activeIndex, setActiveIndex] = useState(() => {
        const initFlags = [...computeInitialFlagged(initialLines, flaggedIndices)].sort((a, b) => a - b);
        return initFlags.length > 0 ? initFlags[0] : 0;
    });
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

    /** Tìm mốc nghe hợp lý cho 1 câu: nếu đã có mốc thì lùi 1.5s, nếu thiếu mốc thì nhảy về mốc câu gần nhất trước đó. */
    const seekForLineContext = useCallback(
        (targetIdx: number, list: LrcStudioLine[]) => {
            const target = list[targetIdx];
            if (!target) return;
            if (target.time !== null) {
                seekTo(Math.max(0, target.time - 1.5));
                return;
            }
            for (let j = targetIdx - 1; j >= 0; j--) {
                if (list[j].time !== null) {
                    seekTo(Math.max(0, list[j].time!));
                    return;
                }
            }
            seekTo(0);
        },
        [seekTo]
    );

    const stampActiveLine = useCallback(
        (advance = true) => {
            const el = audioRef.current;
            if (!el || lines.length === 0) return;
            const now = Math.max(0, el.currentTime);
            setLines((prev) =>
                prev.map((item, idx) => (idx === activeIndex ? { ...item, time: now, status: 'reviewed' } : item))
            );
            clearFlag(activeIndex);
            if (advance) {
                if (reviewOnly) {
                    const remaining = [...flagged].filter((i) => i !== activeIndex).sort((a, b) => a - b);
                    const nextFlag = remaining.find((i) => i > activeIndex) ?? remaining[0];
                    if (nextFlag !== undefined) setActiveIndex(nextFlag);
                } else {
                    setActiveIndex((idx) => Math.min(lines.length - 1, idx + 1));
                }
            }
        },
        [activeIndex, lines.length, clearFlag, reviewOnly, flagged]
    );

    const adjustLineTime = (idx: number, delta: number) => {
        setLines((prev) =>
            prev.map((item, i) =>
                i === idx && item.time !== null
                    ? { ...item, time: Math.max(0, item.time + delta), status: 'reviewed' }
                    : item
            )
        );
        clearFlag(idx);
    };

    const approveLineAsIs = (idx: number) => {
        if (lines[idx]?.time === null) return;
        setLines((prev) => prev.map((item, i) => (i === idx ? { ...item, status: 'reviewed' } : item)));
        clearFlag(idx);
    };

    const clearLineTime = (idx: number) => {
        setLines((prev) => prev.map((item, i) => (i === idx ? { ...item, time: null, status: 'missing' } : item)));
        setFlagged((prev) => new Set(prev).add(idx));
    };

    const shiftLines = (delta: number) => {
        const startIdx = shiftScope === 'fromActive' ? activeIndex : 0;
        setLines((prev) =>
            prev.map((item, idx) =>
                idx >= startIdx && item.time !== null ? { ...item, time: Math.max(0, item.time + delta) } : item
            )
        );
    };

    const jumpToNextFlagged = () => {
        const sorted = [...flagged].sort((a, b) => a - b);
        if (sorted.length === 0) return;
        const nextIdx = sorted.find((i) => i > activeIndex) ?? sorted[0];
        setActiveIndex(nextIdx);
        seekForLineContext(nextIdx, lines);
    };

    const resetAllTimes = () => {
        setLines((prev) => prev.map((item) => ({ ...item, time: null, status: 'missing' })));
        setFlagged(new Set(lines.map((_, i) => i)));
        setActiveIndex(0);
    };

    const switchToSync = () => {
        const nextTexts = rawDraft
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
        const rebuilt: LrcStudioLine[] = nextTexts.map((text, idx) => {
            if (lines[idx]?.text === text) return { ...lines[idx], lineId: idx };
            const match = lines.find((p) => p.text === text && p.time !== null);
            return match
                ? { ...match, lineId: idx }
                : { lineId: idx, text, time: null, status: 'missing' as const };
        });
        setLines(rebuilt);
        setFlagged(computeInitialFlagged(rebuilt));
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
                        return prev.map((item, i) =>
                            i === activeIndex ? { ...item, time: null, status: 'missing' } : item
                        );
                    }
                    return prev;
                });
                if (lines[activeIndex]?.time !== null) {
                    setFlagged((prev) => new Set(prev).add(activeIndex));
                } else if (activeIndex > 0) {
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
    const missingCount = lines.length - stampedCount;
    const visibleEntries = lines
        .map((line, idx) => ({ line, idx }))
        .filter(({ idx }) => !reviewOnly || flagged.has(idx));

    const handleApply = () => {
        const output = lines
            .map((l) => (l.time !== null ? `${formatLrcTimestamp(l.time)} ${l.text}` : l.text))
            .join('\n');
        const resolvedReviewCount = Math.max(0, initialFlaggedCount - flagged.size);
        onApply(output, {
            totalLines: lines.length,
            stampedCount,
            missingCount,
            remainingReviewCount: flagged.size,
            resolvedReviewCount,
        });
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
                            Studio căn & duyệt LRC
                        </strong>
                        <span className="badge badge-info">
                            {stampedCount}/{lines.length} câu có mốc
                        </span>
                        {missingCount > 0 && (
                            <span className="badge badge-danger">{missingCount} thiếu mốc</span>
                        )}
                        {flagged.size > 0 && (
                            <button
                                type="button"
                                className="btn btn-warning btn-sm py-0 px-2"
                                onClick={jumpToNextFlagged}
                                title="Nhảy tới câu thiếu mốc hoặc mơ hồ tiếp theo và tua nhạc về đúng ngữ cảnh"
                            >
                                <i className="fa-solid fa-triangle-exclamation mr-1" />
                                {flagged.size} câu cần duyệt (Nhảy tới)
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
                                    Căn & duyệt mốc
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
                                Dán hoặc chỉnh sửa lời bài hát chuẩn (mỗi câu một dòng), sau đó bấm <b>Chuyển sang căn mốc</b>.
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
                                    <div className="btn-group btn-group-sm" role="group" aria-label="Bộ lọc câu hát">
                                        <button
                                            type="button"
                                            className={`btn ${!reviewOnly ? 'btn-secondary' : 'btn-outline-secondary'}`}
                                            onClick={() => setReviewOnly(false)}
                                        >
                                            Tất cả ({lines.length})
                                        </button>
                                        <button
                                            type="button"
                                            className={`btn ${reviewOnly ? 'btn-warning' : 'btn-outline-warning'}`}
                                            disabled={flagged.size === 0 && !reviewOnly}
                                            onClick={() => setReviewOnly(true)}
                                        >
                                            Cần duyệt ({flagged.size})
                                        </button>
                                    </div>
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
                                Mẹo: Bấm <b>Phát nhạc</b>, nghe đến câu nào bấm <b>Space</b> để gắn mốc chính xác (worker không còn tự cộng giây cho câu thiếu). Dùng{' '}
                                <b>↑/↓</b> chọn câu, <b>←/→</b> tua 2 giây, <b>Backspace</b> xóa mốc.
                            </div>

                            <div className="lrc-studio__list">
                                {visibleEntries.length === 0 ? (
                                    <div className="text-center text-muted py-4">
                                        {lines.length === 0
                                            ? 'Chưa có câu hát nào. Chuyển sang tab Sửa danh sách câu để dán lời bài hát.'
                                            : 'Tất cả các câu cần duyệt đã được kiểm tra xong!'}
                                    </div>
                                ) : (
                                    visibleEntries.map(({ line, idx }) => {
                                        const isActive = idx === activeIndex;
                                        const isFlagged = flagged.has(idx);
                                        const isMissing = line.time === null;
                                        const reasonText = line.reason ? REASON_LABELS[line.reason] || line.reason : undefined;
                                        const confPct =
                                            typeof line.confidence === 'number' ? Math.round(line.confidence * 100) : null;
                                        return (
                                            <div
                                                key={`${line.lineId}-${idx}`}
                                                ref={isActive ? activeRowRef : undefined}
                                                className={`lrc-studio__row ${isActive ? 'is-active' : ''} ${
                                                    !isMissing ? 'is-stamped' : ''
                                                } ${isFlagged ? 'is-flagged' : ''}`}
                                                onClick={() => {
                                                    setActiveIndex(idx);
                                                    seekForLineContext(idx, lines);
                                                }}
                                            >
                                                <span className="lrc-studio__idx">#{idx + 1}</span>
                                                <span className="lrc-studio__ts">
                                                    {line.time !== null ? formatLrcTimestamp(line.time) : '[--:--.--]'}
                                                </span>
                                                <span className="lrc-studio__text" title={reasonText}>
                                                    {line.text}
                                                    {isMissing ? (
                                                        <span className="badge badge-danger ml-2" style={{ fontSize: 10 }}>
                                                            Thiếu mốc
                                                        </span>
                                                    ) : isFlagged ? (
                                                        <span className="badge badge-warning ml-2" style={{ fontSize: 10 }}>
                                                            Mơ hồ{confPct !== null ? ` · ${confPct}%` : ''}
                                                        </span>
                                                    ) : line.status === 'reviewed' ? (
                                                        <span className="badge badge-success ml-2" style={{ fontSize: 10 }}>
                                                            Đã duyệt
                                                        </span>
                                                    ) : confPct !== null ? (
                                                        <span className="badge badge-light text-success ml-2" style={{ fontSize: 10 }}>
                                                            {confPct}%
                                                        </span>
                                                    ) : null}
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
                                                                prev.map((it, i) =>
                                                                    i === idx ? { ...it, time: now, status: 'reviewed' } : it
                                                                )
                                                            );
                                                            clearFlag(idx);
                                                        }}
                                                    >
                                                        Gán
                                                    </button>
                                                    {isFlagged && line.time !== null && (
                                                        <button
                                                            type="button"
                                                            className="btn btn-outline-success btn-sm py-0 px-1"
                                                            title="Xác nhận mốc hiện tại là chính xác"
                                                            onClick={() => approveLineAsIs(idx)}
                                                        >
                                                            OK
                                                        </button>
                                                    )}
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
                            : missingCount > 0
                              ? `${stampedCount}/${lines.length} câu có mốc (còn ${missingCount} câu thiếu mốc chưa gán).`
                              : `Sẵn sàng xuất ${stampedCount}/${lines.length} câu đồng bộ LRC.`}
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
