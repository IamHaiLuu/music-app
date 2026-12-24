import crypto from 'crypto';
import path from 'path';
import {
    S3Client,
    HeadBucketCommand,
    CreateBucketCommand,
    PutBucketPolicyCommand,
    PutObjectCommand,
    GetObjectCommand,
    DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { env } from '../config/env';

/** Thư mục (prefix) trong bucket */
export type MediaPrefix = 'songs/' | 'covers/' | 'avatars/' | 'branding/';

export interface UploadableFile {
    buffer: Buffer;
    mimetype: string;
    originalname: string;
    size: number;
}

export interface UploadedObject {
    key: string;
    url: string;
    size: number;
    contentType: string;
}

export interface MediaRef {
    key?: string | null;
    url?: string | null;
}

const { bucket, publicUrl } = env.minio;

export const s3 = new S3Client({
    endpoint: env.minio.endpoint,
    region: env.minio.region,
    forcePathStyle: true, // MinIO dùng path-style: http://host:9000/<bucket>/<key>
    credentials: {
        accessKeyId: env.minio.accessKey,
        secretAccessKey: env.minio.secretKey,
    },
});

/** Policy public-read: chỉ cho phép GET object (không public ListBucket) */
const publicReadPolicy = (): string =>
    JSON.stringify({
        Version: '2012-10-17',
        Statement: [
            {
                Effect: 'Allow',
                Principal: { AWS: ['*'] },
                Action: ['s3:GetObject'],
                Resource: [`arn:aws:s3:::${bucket}/*`],
            },
        ],
    });

const isNotFound = (error: unknown): boolean => {
    const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
    return e?.$metadata?.httpStatusCode === 404 || e?.name === 'NotFound' || e?.name === 'NoSuchBucket';
};

/** Kiểm tra bucket, tạo nếu chưa có và (luôn) set policy public read. */
export const ensureBucket = async (): Promise<void> => {
    try {
        await s3.send(new HeadBucketCommand({ Bucket: bucket }));
    } catch (error) {
        if (!isNotFound(error)) throw error;
        await s3.send(new CreateBucketCommand({ Bucket: bucket }));
        console.log(`[minio] Created bucket "${bucket}"`);
    }
    await s3.send(new PutBucketPolicyCommand({ Bucket: bucket, Policy: publicReadPolicy() }));
    console.log(`[minio] Bucket "${bucket}" ready (public read) at ${publicUrl}`);
};

/** Readiness check: bucket truy cập được. */
export const checkStorage = async (): Promise<boolean> => {
    try {
        await s3.send(new HeadBucketCommand({ Bucket: bucket }));
        return true;
    } catch {
        return false;
    }
};

/** Gọi lúc khởi động server; MinIO có thể khởi động chậm hơn API nên retry vài lần. */
export const ensureBucketWithRetry = async (retries = 20, delayMs = 3000): Promise<boolean> => {
    for (let attempt = 1; attempt <= retries; attempt++) {
        try {
            await ensureBucket();
            return true;
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            console.warn(`[minio] ensureBucket attempt ${attempt}/${retries} failed: ${message}`);
            if (attempt < retries) await new Promise((r) => setTimeout(r, delayMs));
        }
    }
    console.error('[minio] Could not initialize bucket. Upload sẽ lỗi cho tới khi MinIO sẵn sàng.');
    return false;
};

export const getPublicUrl = (key: string): string =>
    `${publicUrl}/${key.split('/').map(encodeURIComponent).join('/')}`;

export const buildObjectKey = (prefix: MediaPrefix, originalName: string): string => {
    const ext = path
        .extname(originalName || '')
        .toLowerCase()
        .replace(/[^.a-z0-9]/g, '')
        .slice(0, 10);
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    return `${prefix}${now.getFullYear()}/${month}/${crypto.randomUUID()}${ext}`;
};

/** [Security] Chỉ lưu Content-Type trong whitelist (ảnh raster + audio); còn lại → application/octet-stream. */
const SAFE_CONTENT_TYPES = new Set([
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/webp',
    'image/avif',
    'audio/mpeg',
    'audio/mp3',
    'audio/wav',
    'audio/x-wav',
    'audio/wave',
    'audio/ogg',
    'audio/opus',
    'audio/flac',
    'audio/x-flac',
    'audio/aac',
    'audio/mp4',
    'audio/x-m4a',
    'audio/webm',
]);

export const safeContentType = (mimetype?: string | null): string => {
    const value = String(mimetype || '').toLowerCase().split(';')[0].trim();
    return SAFE_CONTENT_TYPES.has(value) ? value : 'application/octet-stream';
};

/** Upload buffer (multer memoryStorage) lên MinIO, trả về key + public URL. */
export const uploadObject = async (file: UploadableFile, prefix: MediaPrefix): Promise<UploadedObject> => {
    const key = buildObjectKey(prefix, file.originalname);
    const contentType = safeContentType(file.mimetype);

    await s3.send(
        new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: file.buffer,
            ContentType: contentType, // đúng Content-Type để <audio> stream + Range 206
            ContentLength: file.size,
            CacheControl: 'public, max-age=31536000, immutable', // key là UUID nên cache vĩnh viễn an toàn
        })
    );

    return { key, url: getPublicUrl(key), size: file.size, contentType };
};

/** Suy ra object key từ URL public (bản ghi cũ chưa lưu *Key). URL ngoài MinIO (Cloudinary...) → null. */
export const keyFromUrl = (url?: string | null): string | null => {
    if (!url) return null;
    const base = `${publicUrl}/`;
    if (!url.startsWith(base)) return null;
    const raw = url.slice(base.length).split('?')[0];
    try {
        return decodeURIComponent(raw) || null;
    } catch {
        return raw || null;
    }
};

/** Tải toàn bộ bytes của 1 object từ MinIO (dùng cho xử lý LRC AI trên bài hát đã upload sẵn). */
export const getObjectBuffer = async (key: string): Promise<{ buffer: Buffer; contentType: string }> => {
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    const chunks: Buffer[] = [];
    const body = res.Body as AsyncIterable<Uint8Array> | undefined;
    if (body) {
        for await (const chunk of body) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
    }
    return {
        buffer: Buffer.concat(chunks),
        contentType: res.ContentType || 'audio/mpeg',
    };
};

/** Xóa 1 object (best-effort: không throw để không làm hỏng nghiệp vụ chính). */
export const deleteObject = async (key?: string | null): Promise<void> => {
    if (!key) return;
    try {
        await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
        console.log(`[minio] Deleted ${key}`);
    } catch (error) {
        console.error(`[minio] Delete ${key} failed:`, error instanceof Error ? error.message : error);
    }
};

/** Xóa media theo key hoặc URL (ưu tiên key). Bỏ qua URL không thuộc MinIO. */
export const deleteMedia = async (...refs: MediaRef[]): Promise<void> => {
    const keys = new Set<string>();
    for (const ref of refs) {
        const key = ref.key || keyFromUrl(ref.url);
        if (key) keys.add(key);
    }
    await Promise.all([...keys].map((key) => deleteObject(key)));
};
