import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { formatTime } from '../../contexts/PlayerContext';

interface Props {
    peaks?: number[];
    currentTime: number;
    duration: number;
    onSeek: (time: number) => void;
    height?: number;
}

const FALLBACK_PEAKS = Array.from({ length: 72 }, (_, i) => {
    const wave = 35 + 32 * Math.sin(i * 0.35) + 22 * Math.cos(i * 0.85);
    return Math.max(12, Math.min(96, Math.round(wave)));
});

/**
 * Thanh tua dạng sóng âm thật (SoundCloud-style Waveform Seekbar) vẽ bằng HTML5 Canvas.
 * Hỗ trợ di chuột xem mốc thời gian và click trực tiếp để tua chính xác.
 */
export function WaveformSeekbar({ peaks, currentTime, duration, onSeek, height = 56 }: Props) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const wrapRef = useRef<HTMLDivElement | null>(null);
    const [hoverRatio, setHoverRatio] = useState<number | null>(null);

    const bars = peaks && peaks.length >= 16 ? peaks : FALLBACK_PEAKS;
    const progress = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;

    useEffect(() => {
        const canvas = canvasRef.current;
        const wrap = wrapRef.current;
        if (!canvas || !wrap) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(200, wrap.clientWidth);
        const h = height;
        canvas.width = w * dpr;
        canvas.height = h * dpr;
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, w, h);

        const count = bars.length;
        const gap = w < 380 ? 1.5 : 2.5;
        const barW = Math.max(2, (w - gap * (count - 1)) / count);
        const isLight = document.documentElement.getAttribute('data-theme') === 'light';
        const unplayedColor = isLight ? 'rgba(15, 23, 42, 0.16)' : 'rgba(255, 255, 255, 0.18)';
        const hoverColor = isLight ? 'rgba(5, 150, 105, 0.45)' : 'rgba(52, 211, 153, 0.48)';

        const playedGrad = ctx.createLinearGradient(0, 0, 0, h);
        playedGrad.addColorStop(0, '#34d399');
        playedGrad.addColorStop(1, '#10b981');

        for (let i = 0; i < count; i++) {
            const ratio = i / count;
            const norm = Math.max(0.08, Math.min(1, (bars[i] || 10) / 100));
            const bh = Math.max(4, norm * (h - 4));
            const x = i * (barW + gap);
            const y = (h - bh) / 2;

            if (ratio <= progress) {
                ctx.fillStyle = playedGrad;
            } else if (hoverRatio !== null && ratio <= hoverRatio) {
                ctx.fillStyle = hoverColor;
            } else {
                ctx.fillStyle = unplayedColor;
            }

            ctx.beginPath();
            ctx.roundRect(x, y, barW, bh, Math.min(2, barW / 2));
            ctx.fill();
        }
    }, [bars, progress, hoverRatio, height]);

    const ratioFromEvent = (e: MouseEvent<HTMLDivElement>): number => {
        const rect = e.currentTarget.getBoundingClientRect();
        return Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    };

    return (
        <div
            ref={wrapRef}
            className="waveform-seekbar"
            role="slider"
            tabIndex={0}
            aria-label="Thanh tua sóng âm"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration || 0)}
            aria-valuenow={Math.round(currentTime || 0)}
            style={{ position: 'relative', height, cursor: duration > 0 ? 'pointer' : 'default', userSelect: 'none' }}
            onMouseMove={(e) => duration > 0 && setHoverRatio(ratioFromEvent(e))}
            onMouseLeave={() => setHoverRatio(null)}
            onClick={(e) => {
                if (!duration) return;
                onSeek(ratioFromEvent(e) * duration);
            }}
            onKeyDown={(e) => {
                if (!duration) return;
                if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    onSeek(Math.min(duration, currentTime + 5));
                } else if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    onSeek(Math.max(0, currentTime - 5));
                }
            }}
        >
            <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block' }} />
            {hoverRatio !== null && duration > 0 && (
                <span
                    className="waveform-seekbar__tip"
                    style={{
                        position: 'absolute',
                        top: -24,
                        left: `${Math.max(6, Math.min(94, hoverRatio * 100))}%`,
                        transform: 'translateX(-50%)',
                        padding: '2px 7px',
                        borderRadius: 6,
                        fontSize: 11,
                        fontFamily: 'var(--font-mono)',
                        background: 'var(--bg-elevated)',
                        color: 'var(--text-primary)',
                        border: '1px solid var(--border-default)',
                        pointerEvents: 'none',
                    }}
                >
                    {formatTime(hoverRatio * duration)}
                </span>
            )}
        </div>
    );
}
