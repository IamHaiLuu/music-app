import { env } from '../config/env';
import { ApiError } from '../helpers/response';
import type { LrcGenerateResult, LrcLookupResult, LrcWorkerStatus } from '../types/api';

const LRCLIB_BASE = 'https://lrclib.net/api';
const USER_AGENT = 'MusicApp/1.0 (https://github.com/music-app)';

interface LrclibTrack {
    trackName?: string;
    artistName?: string;
    syncedLyrics?: string | null;
    plainLyrics?: string | null;
    duration?: number;
}

/**
 * Tra cứu LRC miễn phí từ kho mở LRCLIB (lrclib.net).
 * Thử khớp chính xác (title + artist + duration), sau đó fallback sang search.
 */
export const lookupLrclib = async (params: {
    title: string;
    artist?: string;
    duration?: number;
}): Promise<LrcLookupResult> => {
    const title = params.title.trim();
    const artist = (params.artist || '').trim();
    if (!title) return { found: false };

    const headers = { 'User-Agent': USER_AGENT, Accept: 'application/json' };

    try {
        if (artist) {
            const qs = new URLSearchParams({ track_name: title, artist_name: artist });
            if (params.duration && params.duration > 0) qs.set('duration', String(Math.round(params.duration)));
            const exact = await fetch(`${LRCLIB_BASE}/get?${qs.toString()}`, {
                headers,
                signal: AbortSignal.timeout(10_000),
            });
            if (exact.ok) {
                const item = (await exact.json()) as LrclibTrack;
                if (item.syncedLyrics || item.plainLyrics) {
                    return {
                        found: true,
                        lrcLyrics: item.syncedLyrics || undefined,
                        plainLyrics: item.plainLyrics || undefined,
                        source: 'lrclib',
                        trackName: item.trackName,
                        artistName: item.artistName,
                    };
                }
            }
        }

        const searchQs = new URLSearchParams({ q: artist ? `${title} ${artist}` : title });
        const res = await fetch(`${LRCLIB_BASE}/search?${searchQs.toString()}`, {
            headers,
            signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) return { found: false };

        const items = (await res.json()) as LrclibTrack[];
        if (!Array.isArray(items) || !items.length) return { found: false };

        // Ưu tiên bản có syncedLyrics và gần thời lượng nhất
        const withSync = items.filter((i) => !!i.syncedLyrics);
        const pool = withSync.length ? withSync : items.filter((i) => !!i.plainLyrics);
        if (!pool.length) return { found: false };

        const best = params.duration
            ? [...pool].sort(
                  (a, b) =>
                      Math.abs((a.duration || 0) - params.duration!) - Math.abs((b.duration || 0) - params.duration!)
              )[0]
            : pool[0];

        return {
            found: true,
            lrcLyrics: best.syncedLyrics || undefined,
            plainLyrics: best.plainLyrics || undefined,
            source: 'lrclib',
            trackName: best.trackName,
            artistName: best.artistName,
        };
    } catch {
        return { found: false };
    }
};

/** Kiểm tra container lrc-worker (faster-whisper) có đang sẵn sàng không. */
export const getLrcWorkerStatus = async (): Promise<LrcWorkerStatus> => {
    try {
        const res = await fetch(`${env.lrcWorkerUrl}/health`, { signal: AbortSignal.timeout(3_000) });
        if (!res.ok) return { available: false };
        const data = (await res.json()) as {
            model?: string;
            defaultModel?: string;
            availableModels?: string[];
            device?: string;
            loaded?: boolean;
        };
        return {
            available: true,
            model: data.model,
            defaultModel: data.defaultModel,
            availableModels: data.availableModels,
            device: data.device,
            loaded: data.loaded,
        };
    } catch {
        return { available: false };
    }
};

/**
 * Gửi file audio (+ plainLyrics tùy chọn để căn giờ) tới container lrc-worker (faster-whisper)
 * chạy cục bộ trong Docker.
 */
export const generateLrcWithWorker = async (params: {
    buffer: Buffer;
    filename: string;
    mimetype: string;
    language?: string;
    plainLyrics?: string;
    model?: string;
    vocalEnhance?: boolean;
}): Promise<LrcGenerateResult> => {
    const fd = new FormData();
    const bytes = new Uint8Array(params.buffer.buffer, params.buffer.byteOffset, params.buffer.byteLength);
    fd.append('audio', new Blob([bytes as BlobPart], { type: params.mimetype || 'audio/mpeg' }), params.filename || 'song.mp3');
    if (params.language) fd.append('language', params.language);
    if (params.plainLyrics) fd.append('plainLyrics', params.plainLyrics);
    if (params.model) fd.append('model', params.model);
    if (params.vocalEnhance !== undefined) fd.append('vocalEnhance', String(params.vocalEnhance));

    let res: Response;
    try {
        res = await fetch(`${env.lrcWorkerUrl}/transcribe`, {
            method: 'POST',
            body: fd,
            signal: AbortSignal.timeout(480_000), // tối đa 8 phút cho bài dài / model large-v3-turbo trên CPU
        });
    } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        throw new ApiError(
            503,
            `Không kết nối được dịch vụ AI tạo LRC (${env.lrcWorkerUrl}). Hãy chắc chắn container lrc-worker đang chạy. (${msg})`
        );
    }

    if (!res.ok) {
        const detail = await res.json().catch(() => ({ detail: res.statusText }));
        throw new ApiError(502, `AI tạo LRC thất bại: ${(detail as { detail?: string }).detail || res.statusText}`);
    }

    return (await res.json()) as LrcGenerateResult;
};

/** Trích xuất mảng biên độ waveform (peaks 0..100) từ lrc-worker (FFmpeg). Trả null nếu worker chưa chạy. */
export const extractWaveformWithWorker = async (params: {
    buffer: Buffer;
    filename: string;
    mimetype: string;
    bars?: number;
}): Promise<number[] | null> => {
    try {
        const fd = new FormData();
        const bytes = new Uint8Array(params.buffer.buffer, params.buffer.byteOffset, params.buffer.byteLength);
        fd.append('audio', new Blob([bytes as BlobPart], { type: params.mimetype || 'audio/mpeg' }), params.filename || 'song.mp3');
        if (params.bars) fd.append('bars', String(params.bars));
        const res = await fetch(`${env.lrcWorkerUrl}/waveform`, {
            method: 'POST',
            body: fd,
            signal: AbortSignal.timeout(30_000),
        });
        if (!res.ok) return null;
        const json = (await res.json()) as { peaks?: number[] };
        return Array.isArray(json.peaks) && json.peaks.length ? json.peaks : null;
    } catch {
        return null;
    }
};

/** Tạo bản Beat Karaoke (tắt giọng ca sĩ) bằng FFmpeg trên lrc-worker → trả về MP3 Buffer. */
export const generateKaraokeWithWorker = async (params: {
    buffer: Buffer;
    filename: string;
    mimetype: string;
}): Promise<Buffer> => {
    const fd = new FormData();
    const bytes = new Uint8Array(params.buffer.buffer, params.buffer.byteOffset, params.buffer.byteLength);
    fd.append('audio', new Blob([bytes as BlobPart], { type: params.mimetype || 'audio/mpeg' }), params.filename || 'song.mp3');

    let res: Response;
    try {
        res = await fetch(`${env.lrcWorkerUrl}/karaoke`, {
            method: 'POST',
            body: fd,
            signal: AbortSignal.timeout(120_000),
        });
    } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        throw new ApiError(503, `Không kết nối được dịch vụ xử lý âm thanh (${env.lrcWorkerUrl}). (${msg})`);
    }
    if (!res.ok) {
        const detail = await res.json().catch(() => ({ detail: res.statusText }));
        throw new ApiError(502, `Tạo bản Karaoke thất bại: ${(detail as { detail?: string }).detail || res.statusText}`);
    }
    return Buffer.from(await res.arrayBuffer());
};
