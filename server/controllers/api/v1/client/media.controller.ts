import path from 'path';
import { Readable } from 'stream';
import { Request, Response } from 'express';
import Song from '../../../../models/song.model';
import { ApiError, ok, str } from '../../../../helpers/response';
import { validObjectIds } from '../../../../helpers/adminList';
import { hasPermission } from '../../../../middlewares/api/auth.middleware';
import { getObjectStream } from '../../../../services/minio.service';
import {
    decorateSongMedia,
    resolvePrivateSongKey,
    verifySongMediaSignature,
    type MediaAccessScope,
    type SongMediaKind,
} from '../../../../services/mediaAccess.service';

const isNotFoundS3Error = (error: unknown): boolean => {
    const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
    return e?.$metadata?.httpStatusCode === 404 || e?.name === 'NoSuchKey' || e?.name === 'NotFound';
};

const isInvalidRangeS3Error = (error: unknown): boolean => {
    const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
    return e?.$metadata?.httpStatusCode === 416 || e?.name === 'InvalidRange';
};

const safeFilename = (slug: string | null | undefined, key: string): string => {
    const ext = path.extname(key).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.mp3';
    const base = (slug || 'song').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 80) || 'song';
    return `${base}${ext}`;
};

// [GET/HEAD] /api/v1/media/songs/:id/:kind?v=&exp=&scope=&dl=&sig=
export const streamSongMedia = async (req: Request, res: Response): Promise<void> => {
    const songId = String(req.params.id || '').trim();
    const rawKind = String(req.params.kind || '').trim();
    if (!validObjectIds([songId]).length) throw new ApiError(400, 'ID bài hát không hợp lệ');
    if (rawKind !== 'audio' && rawKind !== 'karaoke') throw new ApiError(400, 'Loại media không hợp lệ');
    const kind: SongMediaKind = rawKind;

    const rawScope = str(req.query.scope).trim();
    const scope: MediaAccessScope = rawScope === 'admin' ? 'admin' : 'client';
    const download = str(req.query.dl).trim() === '1';
    const exp = Number.parseInt(str(req.query.exp).trim(), 10);
    const sig = str(req.query.sig).trim();

    if (scope === 'admin') {
        if (!res.locals.account) throw new ApiError(401, 'Vui lòng đăng nhập trang quản trị');
        if (!hasPermission(res, 'songs_view')) throw new ApiError(403, 'Bạn không có quyền truy cập file bài hát này');
    }

    const song = await Song.findOne({ _id: songId, deleted: false })
        .select('slug status allowDownload audio audioKey audioVersion instrumentalAudio instrumentalKey')
        .lean();
    if (!song) throw new ApiError(404, 'Không tìm thấy bài hát');

    // Khi bài bị ẩn (inactive), mọi URL phát phía client bị thu hồi ngay lập tức
    if (scope === 'client' && song.status !== 'active') {
        throw new ApiError(404, 'Bài hát hiện không khả dụng');
    }

    if (download && scope === 'client' && !song.allowDownload) {
        throw new ApiError(403, 'Bài hát này không cho phép tải xuống');
    }

    const key =
        kind === 'audio'
            ? resolvePrivateSongKey(song.audioKey, song.audio)
            : resolvePrivateSongKey(song.instrumentalKey, song.instrumentalAudio);
    if (!key) throw new ApiError(404, 'Không tìm thấy file âm thanh riêng tư cho bài hát');

    const audioVersion =
        typeof song.audioVersion === 'number' && Number.isFinite(song.audioVersion) && song.audioVersion > 0
            ? Math.trunc(song.audioVersion)
            : 1;

    const valid = verifySongMediaSignature({
        songId,
        kind,
        key,
        audioVersion,
        scope,
        download,
        exp,
        sig,
    });
    if (!valid) {
        throw new ApiError(403, 'Liên kết phát nhạc không hợp lệ hoặc đã hết hạn');
    }

    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
    let obj;
    try {
        obj = await getObjectStream(key, rangeHeader);
    } catch (error) {
        if (isNotFoundS3Error(error)) throw new ApiError(404, 'Không tìm thấy file âm thanh trên lưu trữ');
        if (isInvalidRangeS3Error(error)) {
            res.status(416).end();
            return;
        }
        throw error;
    }

    res.status(obj.statusCode);
    res.setHeader('Content-Type', obj.contentType);
    res.setHeader('Accept-Ranges', obj.acceptRanges || 'bytes');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; media-src 'self'; sandbox");
    if (obj.contentLength !== undefined) res.setHeader('Content-Length', String(obj.contentLength));
    if (obj.contentRange) res.setHeader('Content-Range', obj.contentRange);
    if (download) {
        res.setHeader('Content-Disposition', `attachment; filename="${safeFilename(song.slug, key)}"`);
    }

    if (req.method === 'HEAD' || !obj.body) {
        res.end();
        return;
    }

    const readable =
        obj.body instanceof Readable ? obj.body : Readable.from(obj.body as AsyncIterable<Uint8Array>);

    const cleanup = () => {
        if (!readable.destroyed) readable.destroy();
    };
    res.on('close', cleanup);
    readable.on('error', () => {
        if (!res.headersSent) res.status(502).end();
        else res.end();
    });
    readable.pipe(res);
};

// [GET] /api/v1/songs/:idSong/stream-url  (cấp lại URL phát ngắn hạn mới khi link cũ hết hạn, chỉ bài active)
export const refreshSongStreamUrl = async (req: Request, res: Response): Promise<void> => {
    const songId = String(req.params.idSong || '').trim();
    if (!validObjectIds([songId]).length) throw new ApiError(400, 'ID bài hát không hợp lệ');
    const song = await Song.findOne({ _id: songId, status: 'active', deleted: false })
        .select('audio audioKey audioVersion instrumentalAudio instrumentalKey allowDownload')
        .lean();
    if (!song || !song.audio) throw new ApiError(404, 'Bài hát không còn khả dụng');

    const decorated = decorateSongMedia(song, 'client');
    ok(res, {
        audio: decorated.audio,
        instrumentalAudio: decorated.instrumentalAudio,
        downloadUrl: decorated.downloadUrl,
        audioVersion: song.audioVersion ?? 1,
    });
};
