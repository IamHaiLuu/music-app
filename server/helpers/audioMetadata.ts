import type { AudioMetadataDTO } from '../types/api';

// Dùng Function để tránh tsc (module: commonjs) biên dịch dynamic import() thành require()
const dynamicImport = new Function('m', 'return import(m)') as (m: string) => Promise<any>;

const formatLrcTs = (ms: number): string => {
    const sec = Math.max(0, ms / 1000);
    const mins = Math.floor(sec / 60);
    const rem = (sec - mins * 60).toFixed(2).padStart(5, '0');
    return `[${String(mins).padStart(2, '0')}:${rem}]`;
};

const LRC_LINE_RE = /^\s*\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/m;

/** Trích xuất metadata (duration, title, artist, album, embedded cover, embedded LRC/lyrics) từ buffer audio. */
export const extractAudioMetadata = async (
    buffer: Buffer,
    mimeType?: string,
    includeCover = false
): Promise<AudioMetadataDTO> => {
    try {
        const mm = await dynamicImport('music-metadata');
        const meta = await mm.parseBuffer(buffer, mimeType ? { mimeType } : undefined, { duration: true });
        const duration = Math.round(meta?.format?.duration || 0);
        const common = meta?.common || {};
        const result: AudioMetadataDTO = {
            duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
            title: common.title || undefined,
            artist: common.artist || undefined,
            album: common.album || undefined,
        };

        // Trích xuất lời đồng bộ (SYLT) hoặc lời văn bản (USLT / LYRICS) nhúng sẵn trong file
        if (Array.isArray(common.lyrics) && common.lyrics.length > 0) {
            for (const entry of common.lyrics) {
                if (entry && typeof entry === 'object') {
                    if (Array.isArray(entry.syncText) && entry.syncText.length > 0) {
                        result.lrcLyrics = entry.syncText
                            .map((s: { timestamp?: number; text?: string }) =>
                                `${formatLrcTs(s.timestamp || 0)} ${(s.text || '').trim()}`
                            )
                            .join('\n');
                    }
                    if (typeof entry.text === 'string' && entry.text.trim()) {
                        if (!result.lrcLyrics && LRC_LINE_RE.test(entry.text)) {
                            result.lrcLyrics = entry.text.trim();
                        } else if (!result.plainLyrics) {
                            result.plainLyrics = entry.text.trim();
                        }
                    }
                } else if (typeof entry === 'string' && entry.trim()) {
                    if (!result.lrcLyrics && LRC_LINE_RE.test(entry)) {
                        result.lrcLyrics = entry.trim();
                    } else if (!result.plainLyrics) {
                        result.plainLyrics = entry.trim();
                    }
                }
            }
        }

        if (includeCover && Array.isArray(common.picture) && common.picture[0]?.data) {
            const pic = common.picture[0];
            const format = pic.format || 'image/jpeg';
            const b64 = Buffer.from(pic.data).toString('base64');
            result.coverDataUrl = `data:${format};base64,${b64}`;
        }
        return result;
    } catch {
        try {
            if (buffer.length >= 44 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WAVE') {
                const byteRate = buffer.readUInt32LE(28);
                const dataSize = buffer.readUInt32LE(40);
                if (byteRate > 0) return { duration: Math.round(dataSize / byteRate) };
            }
        } catch {
            // ignore
        }
        return { duration: 0 };
    }
};
