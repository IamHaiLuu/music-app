/**
 * Migrate media cũ (Cloudinary URL / file local trong public/) lên MinIO.
 *
 *   npm run migrate:media -- --dry-run          # chỉ liệt kê, không ghi
 *   npm run migrate:media                       # chạy thật
 *   npm run migrate:media -- --only=songs,topics --include-deleted
 *
 * - Bỏ qua bản ghi đã nằm trên MinIO (URL bắt đầu bằng MINIO_PUBLIC_URL hoặc đã có *Key).
 * - URL http(s) → tải về rồi PutObject; đường dẫn "/uploads/x.mp3" → đọc từ BackEnd/public.
 * - Ghi lại cả URL mới + object key; KHÔNG đổi updatedAt (timestamps: false).
 * - Không xóa file gốc trên Cloudinary (tự dọn sau khi kiểm tra).
 */
import fs from 'fs/promises';
import path from 'path';
import mongoose, { Model } from 'mongoose';
import { env } from '../config/env';
import { ensureBucket, keyFromUrl, uploadObject, MediaPrefix } from '../services/minio.service';
import Song from '../models/song.model';
import Topic from '../models/topic.model';
import Singer from '../models/singer.model';
import User from '../models/user.model';
import Account from '../models/account.model';
import SettingGeneral from '../models/setting-general.model';

interface Job {
    name: string;
    model: Model<any>;
    field: string;
    keyField: string;
    prefix: MediaPrefix;
    softDelete: boolean;
}

const JOBS: Job[] = [
    { name: 'songs', model: Song, field: 'audio', keyField: 'audioKey', prefix: 'songs/', softDelete: true },
    { name: 'songs', model: Song, field: 'avatar', keyField: 'coverKey', prefix: 'covers/', softDelete: true },
    { name: 'topics', model: Topic, field: 'avatar', keyField: 'avatarKey', prefix: 'covers/', softDelete: true },
    { name: 'singers', model: Singer, field: 'avatar', keyField: 'avatarKey', prefix: 'avatars/', softDelete: true },
    { name: 'users', model: User, field: 'avatar', keyField: 'avatarKey', prefix: 'avatars/', softDelete: true },
    { name: 'accounts', model: Account, field: 'avatar', keyField: 'avatarKey', prefix: 'avatars/', softDelete: true },
    { name: 'settings', model: SettingGeneral, field: 'logo', keyField: 'logoKey', prefix: 'branding/', softDelete: false },
];

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const includeDeleted = args.includes('--include-deleted');
const only = args
    .find((a) => a.startsWith('--only='))
    ?.slice('--only='.length)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

const PUBLIC_DIR = path.resolve(process.env.APP_ROOT || process.cwd(), 'public');

const MIME_BY_EXT: Record<string, string> = {
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.m4a': 'audio/mp4',
    '.aac': 'audio/aac',
    '.flac': 'audio/flac',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
};

const fileNameOf = (source: string): string => {
    try {
        return path.basename(new URL(source, 'http://local').pathname) || 'file';
    } catch {
        return path.basename(source) || 'file';
    }
};

const loadSource = async (source: string): Promise<{ buffer: Buffer; mimetype: string; originalname: string }> => {
    const originalname = fileNameOf(source);
    const guessed = MIME_BY_EXT[path.extname(originalname).toLowerCase()] || 'application/octet-stream';

    if (/^https?:\/\//i.test(source)) {
        const res = await fetch(source);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buffer = Buffer.from(await res.arrayBuffer());
        const header = res.headers.get('content-type')?.split(';')[0];
        return { buffer, mimetype: header && header !== 'application/octet-stream' ? header : guessed, originalname };
    }

    // Đường dẫn local tương đối với BackEnd/public (vd. /uploads/song.mp3)
    const localPath = path.resolve(PUBLIC_DIR, `.${source.startsWith('/') ? source : `/${source}`}`);
    if (!localPath.startsWith(PUBLIC_DIR)) throw new Error('Đường dẫn ngoài thư mục public');
    const buffer = await fs.readFile(localPath);
    return { buffer, mimetype: guessed, originalname };
};

const run = async () => {
    if (!process.env.MONGO_URL) throw new Error('MONGO_URL chưa được cấu hình');
    await mongoose.connect(process.env.MONGO_URL);
    if (!dryRun) await ensureBucket();

    console.log(`[migrate] MinIO: ${env.minio.publicUrl} | dry-run: ${dryRun} | only: ${only?.join(',') || 'all'}`);

    const summary = { scanned: 0, migrated: 0, skipped: 0, failed: 0 };

    for (const job of JOBS) {
        if (only && !only.includes(job.name)) continue;

        const filter: Record<string, unknown> = { [job.field]: { $exists: true, $nin: [null, ''] } };
        if (job.softDelete && !includeDeleted) filter.deleted = { $ne: true };

        const docs = await job.model.find(filter).select(`${job.field} ${job.keyField}`).lean<Record<string, any>[]>();
        console.log(`\n[migrate] ${job.name}.${job.field}: ${docs.length} bản ghi`);

        for (const doc of docs) {
            summary.scanned++;
            const source: string = doc[job.field];
            if (doc[job.keyField] || keyFromUrl(source)) {
                summary.skipped++;
                continue;
            }

            if (dryRun) {
                console.log(`  - [dry-run] ${doc._id}: ${source}`);
                summary.migrated++;
                continue;
            }

            try {
                const file = await loadSource(source);
                const uploaded = await uploadObject({ ...file, size: file.buffer.length }, job.prefix);
                await job.model.updateOne(
                    { _id: doc._id },
                    { $set: { [job.field]: uploaded.url, [job.keyField]: uploaded.key } },
                    { timestamps: false }
                );
                summary.migrated++;
                console.log(`  ✓ ${doc._id}: ${source} → ${uploaded.key}`);
            } catch (error) {
                summary.failed++;
                console.error(`  ✗ ${doc._id}: ${source} (${error instanceof Error ? error.message : error})`);
            }
        }
    }

    console.log('\n[migrate] Kết quả:', summary);
    await mongoose.disconnect();
    if (summary.failed > 0) process.exitCode = 1;
};

run().catch(async (error) => {
    console.error('[migrate] Lỗi:', error);
    await mongoose.disconnect().catch(() => undefined);
    process.exit(1);
});
