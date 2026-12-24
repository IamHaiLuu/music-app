import { useEffect, useRef } from 'react';
import { usePlayer } from '../../contexts/PlayerContext';

interface Props {
    variant?: 'mini' | 'hero';
}

/**
 * Sóng nhạc Audio Visualizer realtime (HTML5 Canvas + Web Audio API AnalyserNode).
 * Tự dừng RAF khi pause hoặc người dùng bật prefers-reduced-motion.
 */
export function AudioVisualizer({ variant = 'mini' }: Props) {
    const { isPlaying, getAnalyser } = usePlayer();
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const width = variant === 'hero' ? 340 : 68;
        const height = variant === 'hero' ? 54 : 24;
        canvas.width = width * dpr;
        canvas.height = height * dpr;
        ctx.scale(dpr, dpr);

        const bars = variant === 'hero' ? 40 : 14;
        const gap = variant === 'hero' ? 3 : 2;
        const barW = (width - gap * (bars - 1)) / bars;
        const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

        let rafId = 0;
        let phase = 0;
        const peaks = new Float32Array(bars);

        const drawFrame = () => {
            ctx.clearRect(0, 0, width, height);
            const analyser = getAnalyser();
            let hasSignal = false;
            let freqData: Uint8Array<ArrayBuffer> | null = null;

            if (analyser && isPlaying) {
                freqData = new Uint8Array(analyser.frequencyBinCount);
                analyser.getByteFrequencyData(freqData);
                for (let i = 0; i < freqData.length; i++) {
                    if (freqData[i] > 2) {
                        hasSignal = true;
                        break;
                    }
                }
            }

            phase += 0.085;
            const grad = ctx.createLinearGradient(0, height, 0, 0);
            grad.addColorStop(0, '#10b981');
            grad.addColorStop(0.65, '#34d399');
            grad.addColorStop(1, '#38bdf8');
            ctx.fillStyle = grad;

            for (let i = 0; i < bars; i++) {
                let target = 0.08;
                if (isPlaying && !reducedMotion) {
                    if (hasSignal && freqData) {
                        const idx = Math.min(freqData.length - 1, Math.floor((i / bars) * (freqData.length * 0.72)));
                        target = Math.max(0.1, freqData[idx] / 255);
                    } else {
                        // Fallback mượt nếu nguồn nhạc ngoài không gửi CORS header cho Web Audio
                        const centerBoost = 1 - Math.abs(i / (bars - 1) - 0.5) * 0.65;
                        const wave =
                            0.35 +
                            0.32 * Math.sin(phase * 1.3 + i * 0.55) +
                            0.22 * Math.cos(phase * 2.1 - i * 0.85);
                        target = Math.max(0.1, Math.min(0.95, wave * centerBoost));
                    }
                } else if (isPlaying && reducedMotion) {
                    target = 0.25 + ((i * 7) % 5) * 0.08;
                }

                peaks[i] = peaks[i] + (target - peaks[i]) * 0.28;
                const bh = Math.max(3, peaks[i] * (height - 2));
                const x = i * (barW + gap);
                const y = height - bh;
                const r = Math.min(2, barW / 2);

                ctx.beginPath();
                ctx.roundRect(x, y, barW, bh, r);
                ctx.fill();
            }

            if (isPlaying && !reducedMotion) {
                rafId = window.requestAnimationFrame(drawFrame);
            }
        };

        drawFrame();
        return () => {
            if (rafId) window.cancelAnimationFrame(rafId);
        };
    }, [isPlaying, getAnalyser, variant]);

    return (
        <canvas
            ref={canvasRef}
            className={variant === 'hero' ? 'audio-viz-hero' : 'audio-viz-mini'}
            aria-hidden="true"
        />
    );
}
