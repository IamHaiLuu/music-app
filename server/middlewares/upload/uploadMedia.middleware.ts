import { Request, Response, NextFunction, RequestHandler } from 'express';
import multer from 'multer';
import path from 'path';
import { env } from '../../config/env';
import { ApiError } from '../../helpers/response';
import { extractAudioMetadata } from '../../helpers/audioMetadata';
import { uploadObject, deleteMedia, MediaPrefix, UploadedObject } from '../../services/minio.service';
import type { AudioMetadataDTO } from '../../types/api';

export type MediaKind = 'image' | 'audio';

export interface MediaFieldSpec {
    /** Tên field multipart (giữ đúng tên cũ: avatar, audio, logo) */
    name: string;
    prefix: MediaPrefix;
    kind: MediaKind;
}

export type UploadMap = Partial<Record<string, UploadedObject>>;

// [Security] Không nhận .svg/.ico/.bmp (SVG chứa script → stored XSS khi mở trực tiếp trên origin của app)
const AUDIO_EXT = ['.mp3', '.wav', '.ogg', '.oga', '.m4a', '.aac', '.flac', '.webm', '.opus'];
const IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif'];

/** Một số trình duyệt gửi container audio với mimetype video/* hoặc application/ogg. */
const AUDIO_MIME_ALIASES = ['video/webm', 'video/mp4', 'video/ogg', 'application/ogg'];

/** Dùng cho route chỉ nhận audio (parse-metadata, generate-lrc...) và route có cả audio + ảnh. */
export const memoryUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: Math.max(env.upload.maxAudioBytes, env.upload.maxImageBytes),
        files: 5,
    },
});

/** Route chỉ nhận ảnh → giới hạn ngay khi parse (không buffer tới 50MB của audio). */
const imageUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: env.upload.maxImageBytes,
        files: 5,
    },
});

const matchesKind = (file: Express.Multer.File, kind: MediaKind): boolean => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = String(file.mimetype || '').toLowerCase();
    if (kind === 'image') return IMAGE_EXT.includes(ext) && mime.startsWith('image/') && !mime.includes('svg');
    return AUDIO_EXT.includes(ext) && (mime.startsWith('audio/') || AUDIO_MIME_ALIASES.includes(mime));
};

interface DetectedType {
    kind: MediaKind;
    mime: string;
}

const ascii = (buf: Buffer, start: number, end: number): string =>
    buf.length >= end ? buf.subarray(start, end).toString('latin1') : '';

/** Nhận diện định dạng thật qua magic bytes (không tin mimetype/đuôi file từ client). */
export const sniffMediaType = (buf: Buffer): DetectedType | null => {
    if (!buf || buf.length < 4) return null;
    const b0 = buf[0];
    const b1 = buf[1];

    // ----- Ảnh -----
    if (b0 === 0xff && b1 === 0xd8 && buf[2] === 0xff) return { kind: 'image', mime: 'image/jpeg' };
    if (b0 === 0x89 && ascii(buf, 1, 4) === 'PNG' && buf[4] === 0x0d && buf[5] === 0x0a) {
        return { kind: 'image', mime: 'image/png' };
    }
    if (ascii(buf, 0, 4) === 'GIF8') return { kind: 'image', mime: 'image/gif' };
    if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP') return { kind: 'image', mime: 'image/webp' };
    if (ascii(buf, 4, 8) === 'ftyp') {
        const brand = ascii(buf, 8, 12);
        if (brand === 'avif' || brand === 'avis') return { kind: 'image', mime: 'image/avif' };
        // M4A/AAC/MP4 audio container
        return { kind: 'audio', mime: 'audio/mp4' };
    }

    // ----- Âm thanh -----
    if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WAVE') return { kind: 'audio', mime: 'audio/wav' };
    if (ascii(buf, 0, 4) === 'fLaC') return { kind: 'audio', mime: 'audio/flac' };
    if (ascii(buf, 0, 4) === 'OggS') return { kind: 'audio', mime: 'audio/ogg' };
    if (b0 === 0x1a && b1 === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return { kind: 'audio', mime: 'audio/webm' };
    if (ascii(buf, 0, 3) === 'ID3') return { kind: 'audio', mime: 'audio/mpeg' };
    if (b0 === 0xff && (b1 & 0xf6) === 0xf0) return { kind: 'audio', mime: 'audio/aac' }; // AAC ADTS
    if (b0 === 0xff && (b1 & 0xe0) === 0xe0) return { kind: 'audio', mime: 'audio/mpeg' }; // MPEG audio frame

    return null;
};

const toMB = (bytes: number): number => Math.round(bytes / 1024 / 1024);

/**
 * multer.memoryStorage() → đẩy thẳng buffer lên MinIO → res.locals.uploads[field] = { key, url }.
 * Nếu upload audio, đồng thời trích xuất metadata (duration...) vào res.locals.audioMetadata.
 * Nếu response cuối cùng là lỗi (>= 400) thì tự động xóa các object vừa upload (rollback).
 */
export const uploadMedia = (specs: MediaFieldSpec[]): RequestHandler[] => {
    const imageOnly = specs.every((s) => s.kind === 'image');
    const parse = (imageOnly ? imageUpload : memoryUpload).fields(specs.map((s) => ({ name: s.name, maxCount: 1 })));

    const push: RequestHandler = async (req: Request, res: Response, next: NextFunction) => {
        const uploads: UploadMap = {};
        res.locals.uploads = uploads;

        res.on('finish', () => {
            if (res.statusCode >= 400) {
                const refs = Object.values(uploads).map((u) => ({ key: u?.key }));
                if (refs.length) void deleteMedia(...refs);
            }
        });

        const files = (req.files || {}) as Record<string, Express.Multer.File[] | undefined>;

        for (const spec of specs) {
            const file = files[spec.name]?.[0];
            if (!file) continue;

            const invalid = () =>
                new ApiError(400, spec.kind === 'audio' ? 'File âm thanh không hợp lệ' : 'File ảnh không hợp lệ', {
                    [spec.name]: 'Sai định dạng file',
                });

            if (!matchesKind(file, spec.kind)) throw invalid();

            const max = spec.kind === 'audio' ? env.upload.maxAudioBytes : env.upload.maxImageBytes;
            if (file.size > max) {
                throw new ApiError(400, `File quá lớn (tối đa ${toMB(max)}MB)`, { [spec.name]: 'File quá lớn' });
            }

            // Nội dung thật phải khớp loại file; Content-Type lưu trên MinIO lấy theo định dạng nhận diện được
            const detected = sniffMediaType(file.buffer);
            if (!detected || detected.kind !== spec.kind) throw invalid();

            if (spec.kind === 'audio') {
                res.locals.audioMetadata = await extractAudioMetadata(file.buffer, detected.mime, false);
            }

            try {
                uploads[spec.name] = await uploadObject(
                    { buffer: file.buffer, originalname: file.originalname, size: file.size, mimetype: detected.mime },
                    spec.prefix
                );
            } catch (error) {
                console.error('[upload] MinIO upload failed:', error);
                throw new ApiError(500, 'Upload file lên MinIO thất bại');
            }
        }

        next();
    };

    return [parse, push];
};

export const getUploads = (res: Response): UploadMap => (res.locals.uploads as UploadMap | undefined) || {};
export const getAudioMetadata = (res: Response): AudioMetadataDTO | undefined =>
    res.locals.audioMetadata as AudioMetadataDTO | undefined;
