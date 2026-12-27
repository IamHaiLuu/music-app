import crypto from 'crypto';
import { env } from '../config/env';
import { safeEqual } from '../helpers/security';
import { keyFromUrl } from './minio.service';

export type SongMediaKind = 'audio' | 'karaoke';
export type MediaAccessScope = 'client' | 'admin';

export interface SignSongMediaInput {
    songId: string;
    kind: SongMediaKind;
    key: string;
    audioVersion?: number;
    scope?: MediaAccessScope;
    download?: boolean;
    ttlSec?: number;
}

const SIGNING_DOMAIN = 'song-media-v1';

const computeSignature = (params: {
    songId: string;
    kind: SongMediaKind;
    key: string;
    audioVersion: number;
    scope: MediaAccessScope;
    download: boolean;
    exp: number;
}): string => {
    const payload = [
        SIGNING_DOMAIN,
        params.songId,
        params.kind,
        params.key,
        String(params.audioVersion),
        params.scope,
        params.download ? '1' : '0',
        String(params.exp),
    ].join('|');
    return crypto.createHmac('sha256', env.sessionSecret).update(payload).digest('base64url');
};

/** Trích xuất object key thuộc thư mục riêng tư `songs/` (từ field *Key hoặc URL MinIO cũ). */
export const resolvePrivateSongKey = (key?: string | null, url?: string | null): string | null => {
    const direct = typeof key === 'string' ? key.trim() : '';
    if (direct.startsWith('songs/')) return direct;
    const inferred = keyFromUrl(url);
    if (inferred && inferred.startsWith('songs/')) return inferred;
    return null;
};

/** Tạo URL phát/tải ngắn hạn có chữ ký HMAC-SHA256 gắn với songId, key thực tế, audioVersion và scope. */
export const signSongMediaUrl = (input: SignSongMediaInput): string => {
    const scope: MediaAccessScope = input.scope === 'admin' ? 'admin' : 'client';
    const download = Boolean(input.download);
    const audioVersion =
        typeof input.audioVersion === 'number' && Number.isFinite(input.audioVersion) && input.audioVersion > 0
            ? Math.trunc(input.audioVersion)
            : 1;
    const ttl = Math.max(30, input.ttlSec ?? env.minio.signedMediaTtlSec);
    const exp = Math.floor(Date.now() / 1000) + ttl;
    const sig = computeSignature({
        songId: input.songId,
        kind: input.kind,
        key: input.key,
        audioVersion,
        scope,
        download,
        exp,
    });

    const qs = new URLSearchParams({
        v: String(audioVersion),
        exp: String(exp),
        scope,
        ...(download ? { dl: '1' } : {}),
        sig,
    });
    return `/api/v1/media/songs/${encodeURIComponent(input.songId)}/${input.kind}?${qs.toString()}`;
};

export const verifySongMediaSignature = (params: {
    songId: string;
    kind: SongMediaKind;
    key: string;
    audioVersion: number;
    scope: MediaAccessScope;
    download: boolean;
    exp: number;
    sig: string;
}): boolean => {
    if (!params.sig || !Number.isFinite(params.exp)) return false;
    if (params.exp <= Math.floor(Date.now() / 1000)) return false;
    const expected = computeSignature(params);
    return safeEqual(params.sig, expected);
};

interface SongLike {
    _id?: unknown;
    audio?: string | null;
    audioKey?: string | null;
    audioVersion?: number | null;
    instrumentalAudio?: string | null;
    instrumentalKey?: string | null;
    allowDownload?: boolean | null;
    toObject?: () => Record<string, unknown>;
}

/**
 * Thay URL object riêng tư (`songs/...`) bằng URL stream có chữ ký ngắn hạn (`/api/v1/media/songs/...`).
 * URL ngoài MinIO (nếu có dữ liệu cũ) giữ nguyên để không làm hỏng phát nhạc.
 */
export const decorateSongMedia = <T extends SongLike>(
    raw: T,
    scope: MediaAccessScope = 'client'
): Record<string, unknown> => {
    const obj: Record<string, unknown> =
        typeof raw.toObject === 'function' ? raw.toObject() : { ...(raw as Record<string, unknown>) };
    const songId = obj._id ? String(obj._id) : '';
    if (!songId) return obj;

    const audioVersion =
        typeof obj.audioVersion === 'number' && Number.isFinite(obj.audioVersion) && obj.audioVersion > 0
            ? Math.trunc(obj.audioVersion)
            : 1;

    const audioKey = resolvePrivateSongKey(
        typeof obj.audioKey === 'string' ? obj.audioKey : null,
        typeof obj.audio === 'string' ? obj.audio : null
    );
    if (audioKey) {
        obj.audio = signSongMediaUrl({ songId, kind: 'audio', key: audioKey, audioVersion, scope });
    }

    const karaokeKey = resolvePrivateSongKey(
        typeof obj.instrumentalKey === 'string' ? obj.instrumentalKey : null,
        typeof obj.instrumentalAudio === 'string' ? obj.instrumentalAudio : null
    );
    if (karaokeKey) {
        obj.instrumentalAudio = signSongMediaUrl({ songId, kind: 'karaoke', key: karaokeKey, audioVersion, scope });
    }

    if (scope === 'client') {
        if (obj.allowDownload && audioKey) {
            obj.downloadUrl = signSongMediaUrl({
                songId,
                kind: 'audio',
                key: audioKey,
                audioVersion,
                scope: 'client',
                download: true,
            });
        } else if (obj.allowDownload && typeof obj.audio === 'string' && obj.audio) {
            obj.downloadUrl = obj.audio;
        } else {
            delete obj.downloadUrl;
        }
    }

    return obj;
};

export const decorateSongMediaList = <T extends SongLike>(
    songs: T[],
    scope: MediaAccessScope = 'client'
): Record<string, unknown>[] => songs.map((s) => decorateSongMedia(s, scope));
