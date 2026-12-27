import { Request, Response } from 'express';
import Song from '../../../../models/song.model';
import Topic from '../../../../models/topic.model';
import Singer from '../../../../models/singer.model';
import Album from '../../../../models/album.model';
import { ok, created, ApiError, requireFields, str } from '../../../../helpers/response';
import { buildAdminListQuery, parseIds, validObjectIds } from '../../../../helpers/adminList';
import { convertToSlug } from '../../../../helpers/convertToSlug';
import { escapeRegex } from '../../../../helpers/escapeRegex';
import { attachSingerAndTopic } from '../../../../helpers/songRelations';
import { extractAudioMetadata } from '../../../../helpers/audioMetadata';
import { parseStringList } from '../../../../helpers/validation';
import { logAudit } from '../../../../helpers/audit';
import { deleteMedia, getObjectBuffer, keyFromUrl, uploadObject } from '../../../../services/minio.service';
import { decorateSongMedia } from '../../../../services/mediaAccess.service';
import {
    extractWaveformWithWorker,
    generateKaraokeWithWorker,
    generateLrcWithWorker,
    getLrcWorkerStatus,
    lookupLrclib,
} from '../../../../services/lrc.service';
import { maybeNotifyPublished } from '../../../../services/notification.service';
import { purgeSongRelations } from '../../../../services/purge.service';
import { getUploads, getAudioMetadata } from '../../../../middlewares/upload/uploadMedia.middleware';
import { createCatalogHandlers, resolvePosition, optionalPosition, assertStatus } from './catalog.factory';

interface SongMediaDoc {
    avatar?: string | null;
    coverKey?: string | null;
    audio?: string | null;
    audioKey?: string | null;
    instrumentalAudio?: string | null;
    instrumentalKey?: string | null;
}

/** Toàn bộ object MinIO của một bài hát (ảnh bìa, audio, bản beat Karaoke) – dùng chung cho Thùng rác. */
export const songMediaRefs = (doc: SongMediaDoc) => [
    { key: doc.coverKey, url: doc.avatar },
    { key: doc.audioKey, url: doc.audio },
    { key: doc.instrumentalKey, url: doc.instrumentalAudio },
];

const base = createCatalogHandlers<SongMediaDoc>({
    model: Song,
    resource: 'songs',
    label: 'bài hát',
    mediaRefs: songMediaRefs,
});

const normalizeAudioVersion = (raw: unknown): number =>
    typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.trunc(raw) : 1;

const buildAudioVersionFilter = (song: {
    _id: unknown;
    audioKey?: string | null;
    audio?: string | null;
    audioVersion?: number | null;
}): Record<string, unknown> => {
    const expectedVersion = normalizeAudioVersion(song.audioVersion);
    const filter: Record<string, unknown> = {
        _id: song._id,
        deleted: false,
        audioKey: song.audioKey ?? null,
        audio: song.audio,
    };
    if (expectedVersion === 1) {
        filter.$or = [{ audioVersion: 1 }, { audioVersion: { $exists: false } }, { audioVersion: null }];
    } else {
        filter.audioVersion = expectedVersion;
    }
    return filter;
};

const createRequestAbortSignal = (res: Response): { signal: AbortSignal; cleanup: () => void } => {
    const ac = new AbortController();
    const onClose = () => {
        if (!res.writableEnded) ac.abort();
    };
    res.on('close', onClose);
    return { signal: ac.signal, cleanup: () => res.off('close', onClose) };
};

// [GET] /api/v1/admin/songs/:id
export const detail = async (req: Request, res: Response) => {
    const doc = await Song.findOne({ _id: req.params.id, deleted: false });
    if (!doc) throw new ApiError(404, 'Không tìm thấy bài hát');
    ok(res, decorateSongMedia(doc, 'admin'));
};

/** [PATCH] /:id/status/:status – thông báo follower khi bài lần đầu chuyển sang active. */
export const changeStatus = async (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    const before = validObjectIds([id]).length ? await Song.findOne({ _id: id, deleted: false }).select('status') : null;
    await base.changeStatus(req, res);
    if (req.params.status === 'active' && before && before.status !== 'active') {
        await maybeNotifyPublished(id);
    }
};

/** [PATCH] /change-multi – như factory, thêm thông báo phát hành khi chuyển hàng loạt sang active. */
export const changeMulti: typeof base.changeMulti = async (req, res) => {
    const type = req.body?.type;
    const ids = type === 'active' ? validObjectIds(parseIds(req.body?.ids)) : [];
    const pending = ids.length
        ? (await Song.find({ _id: { $in: ids }, deleted: false, status: { $ne: 'active' } }).select('_id')).map((s) => String(s._id))
        : [];
    await base.changeMulti(req, res);
    for (const id of pending) await maybeNotifyPublished(id);
};

/** [DELETE] /:id – ?permanent=true thì dọn sạch dữ liệu liên quan (favorite, like, comment, playlist...). */
export const remove = async (req: Request, res: Response) => {
    const permanent = req.query.permanent === 'true';
    const id = String(req.params.id || '');
    const snapshot =
        permanent && validObjectIds([id]).length ? await Song.findOne({ _id: id, deleted: false }).select('slug') : null;
    await base.remove(req, res);
    if (permanent && snapshot) {
        try {
            await purgeSongRelations([{ _id: snapshot._id, slug: snapshot.slug }]);
        } catch (error) {
            console.error('[songs] purge relations failed:', error instanceof Error ? error.message : error);
        }
    }
};

/** Kiểm tra tất cả id (đã lọc ObjectId hợp lệ) tồn tại & chưa xóa – 1 truy vấn $in. */
const assertAllExist = async (
    model: typeof Topic | typeof Singer,
    ids: string[],
    message: string
): Promise<void> => {
    const uniq = [...new Set(validObjectIds(ids))];
    if (!uniq.length) return;
    const count = await (model as typeof Topic).countDocuments({ _id: { $in: uniq }, deleted: false });
    if (count !== uniq.length) throw new ApiError(400, message);
};

/** Album có ca sĩ thì ca sĩ đó phải nằm trong danh sách ca sĩ của bài hát. */
const assertAlbumSinger = async (albumId: string | undefined, singerSet: string[]): Promise<void> => {
    if (!albumId || !validObjectIds([albumId]).length) return;
    const album = await Album.findOne({ _id: albumId, deleted: false }).select('singerId title');
    if (album?.singerId && !singerSet.includes(album.singerId)) {
        throw new ApiError(
            400,
            `Album "${album.title}" thuộc ca sĩ khác. Ca sĩ của album phải có trong danh sách ca sĩ của bài hát.`
        );
    }
};

/** Trích xuất waveform ở nền (không chặn request); chỉ ghi nếu phiên bản audio của bài không đổi. */
const extractWaveformInBackground = (
    songId: unknown,
    audioKey: string | undefined,
    audioVersion: number,
    file?: Express.Multer.File
) => {
    if (!file) return;
    void (async () => {
        try {
            const peaks = await extractWaveformWithWorker({
                buffer: file.buffer,
                filename: file.originalname || 'song.mp3',
                mimetype: file.mimetype || 'audio/mpeg',
            });
            if (!peaks) return;
            const filter: Record<string, unknown> = {
                _id: songId,
                deleted: false,
                ...(audioKey ? { audioKey } : {}),
            };
            if (audioVersion === 1) {
                filter.$or = [{ audioVersion: 1 }, { audioVersion: { $exists: false } }, { audioVersion: null }];
            } else {
                filter.audioVersion = audioVersion;
            }
            await Song.updateOne(filter, { waveformPeaks: peaks });
        } catch {
            // best-effort
        }
    })();
};

/** Xác thực các tham chiếu topicId / singerId / albumId thực sự tồn tại trong DB. */
const validateReferences = async (opts: { topicId?: string; singerId?: string; albumId?: string }) => {
    if (opts.topicId) {
        if (!validObjectIds([opts.topicId]).length) throw new ApiError(400, 'ID chủ đề không hợp lệ');
        const exists = await Topic.exists({ _id: opts.topicId, deleted: false });
        if (!exists) throw new ApiError(400, 'Chủ đề không tồn tại');
    }
    if (opts.singerId) {
        if (!validObjectIds([opts.singerId]).length) throw new ApiError(400, 'ID ca sĩ không hợp lệ');
        const exists = await Singer.exists({ _id: opts.singerId, deleted: false });
        if (!exists) throw new ApiError(400, 'Ca sĩ không tồn tại');
    }
    if (opts.albumId) {
        if (!validObjectIds([opts.albumId]).length) throw new ApiError(400, 'ID album không hợp lệ');
        const exists = await Album.exists({ _id: opts.albumId, deleted: false });
        if (!exists) throw new ApiError(400, 'Album không tồn tại');
    }
};

// [GET] /api/v1/admin/songs
//   Hỗ trợ lọc đa chiều: status, keyword (tên bài/slug/ca sĩ/chủ đề/album), topicId, singerId, albumId ('none'|id),
//   hasLrc (yes|no), hasKaraoke (yes|no), hasWaveform (yes|no), allowDownload (yes|no), dateFrom, dateTo, sortKey, sortValue, limit, page
export const index = async (req: Request, res: Response) => {
    const extraAnd: Record<string, unknown>[] = [];
    const extraSearchOr: Record<string, unknown>[] = [];

    const topicId = str(req.query.topicId).trim();
    if (topicId) {
        if (!validObjectIds([topicId]).length) {
            ok(res, { items: [], filterStatus: [], keyword: str(req.query.keyword).trim() }, 'Thành công', 200, {
                currentPage: 1,
                limitItems: 10,
                totalPage: 0,
                totalItems: 0,
            });
            return;
        }
        extraAnd.push({ $or: [{ topicId }, { topicIds: topicId }] });
    }

    const singerId = str(req.query.singerId).trim();
    if (singerId) {
        if (!validObjectIds([singerId]).length) {
            ok(res, { items: [], filterStatus: [], keyword: str(req.query.keyword).trim() }, 'Thành công', 200, {
                currentPage: 1,
                limitItems: 10,
                totalPage: 0,
                totalItems: 0,
            });
            return;
        }
        extraAnd.push({ $or: [{ singerId }, { singerIds: singerId }] });
    }

    const albumId = str(req.query.albumId).trim();
    if (albumId === 'none') {
        extraAnd.push({ $or: [{ albumId: { $exists: false } }, { albumId: null }, { albumId: '' }] });
    } else if (albumId) {
        if (!validObjectIds([albumId]).length) {
            ok(res, { items: [], filterStatus: [], keyword: str(req.query.keyword).trim() }, 'Thành công', 200, {
                currentPage: 1,
                limitItems: 10,
                totalPage: 0,
                totalItems: 0,
            });
            return;
        }
        extraAnd.push({ albumId });
    }

    const hasLrc = str(req.query.hasLrc);
    if (hasLrc === 'yes') extraAnd.push({ lrcLyrics: { $exists: true, $nin: ['', null] } });
    else if (hasLrc === 'no') extraAnd.push({ $or: [{ lrcLyrics: { $exists: false } }, { lrcLyrics: null }, { lrcLyrics: '' }] });

    const hasKaraoke = str(req.query.hasKaraoke);
    if (hasKaraoke === 'yes') extraAnd.push({ instrumentalAudio: { $exists: true, $nin: ['', null] } });
    else if (hasKaraoke === 'no') {
        extraAnd.push({ $or: [{ instrumentalAudio: { $exists: false } }, { instrumentalAudio: null }, { instrumentalAudio: '' }] });
    }

    const hasWaveform = str(req.query.hasWaveform);
    if (hasWaveform === 'yes') extraAnd.push({ 'waveformPeaks.0': { $exists: true } });
    else if (hasWaveform === 'no') extraAnd.push({ 'waveformPeaks.0': { $exists: false } });

    const allowDownload = str(req.query.allowDownload);
    if (allowDownload === 'yes') extraAnd.push({ allowDownload: true });
    else if (allowDownload === 'no') extraAnd.push({ allowDownload: { $ne: true } });

    // Tìm kiếm xuyên bảng: khớp thêm theo tên Ca sĩ, Chủ đề, Album
    const keyword = str(req.query.keyword).trim();
    if (keyword) {
        const regex = new RegExp(escapeRegex(keyword), 'i');
        const slugText = convertToSlug(keyword);
        const slugOr = slugText ? [{ slug: new RegExp(escapeRegex(slugText), 'i') }] : [];
        const [matchedSingers, matchedTopics, matchedAlbums] = await Promise.all([
            Singer.find({ deleted: false, $or: [{ fullName: regex }, ...slugOr] }).distinct('_id'),
            Topic.find({ deleted: false, $or: [{ title: regex }, ...slugOr] }).distinct('_id'),
            Album.find({ deleted: false, $or: [{ title: regex }, ...slugOr] }).distinct('_id'),
        ]);
        if (matchedSingers.length) {
            const sIds = matchedSingers.map(String);
            extraSearchOr.push({ singerId: { $in: sIds } }, { singerIds: { $in: sIds } });
        }
        if (matchedTopics.length) {
            const tIds = matchedTopics.map(String);
            extraSearchOr.push({ topicId: { $in: tIds } }, { topicIds: { $in: tIds } });
        }
        if (matchedAlbums.length) {
            extraSearchOr.push({ albumId: { $in: matchedAlbums.map(String) } });
        }
    }

    const q = await buildAdminListQuery(Song, req, {
        searchField: 'title',
        sortable: ['position', 'title', 'like', 'listen', 'duration', 'createdAt'],
        extraAnd,
        extraSearchOr,
    });
    const songs = await Song.find(q.find).limit(q.pagination.limitItems).skip(q.skip).sort(q.sort);
    const items = await attachSingerAndTopic(songs);
    ok(res, { items, filterStatus: q.filterStatus, keyword: q.keyword }, 'Thành công', 200, q.pagination);
};

// [GET] /api/v1/admin/songs/form-options
export const formOptions = async (req: Request, res: Response) => {
    const [topics, singers, albums] = await Promise.all([
        Topic.find({ deleted: false, status: 'active' }).select('title'),
        Singer.find({ deleted: false, status: 'active' }).select('fullName'),
        Album.find({ deleted: false, status: 'active' }).select('title singerId'),
    ]);
    ok(res, { topics, singers, albums });
};

// [POST] /api/v1/admin/songs/parse-metadata  (đọc ID3 tags / thời lượng / ảnh bìa / LRC nhúng sẵn)
export const parseMetadata = async (req: Request, res: Response) => {
    const file = req.file;
    if (!file) throw new ApiError(400, 'Vui lòng chọn file âm thanh');
    const meta = await extractAudioMetadata(file.buffer, file.mimetype, true);
    ok(res, meta, 'Đọc metadata thành công');
};

// [GET] /api/v1/admin/songs/lrc-worker/status
export const lrcWorkerStatus = async (req: Request, res: Response) => {
    ok(res, await getLrcWorkerStatus());
};

// [GET] /api/v1/admin/songs/lookup-lrc?title=&artist=&duration=
export const lookupLrc = async (req: Request, res: Response) => {
    const title = String(req.query.title || '').trim();
    if (!title) throw new ApiError(400, 'Vui lòng nhập tên bài hát trước khi tìm LRC');
    const artist = String(req.query.artist || '').trim();
    const duration = parseInt(String(req.query.duration || ''), 10);
    const result = await lookupLrclib({
        title,
        artist: artist || undefined,
        duration: Number.isFinite(duration) && duration > 0 ? duration : undefined,
    });
    ok(res, result, result.found ? 'Tìm thấy lời bài hát từ LRCLIB' : 'Không tìm thấy bài hát trên LRCLIB');
};

const NAMED_HTML_ENTITIES: Record<string, string> = {
    nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
    agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å',
    Agrave: 'À', Aacute: 'Á', Acirc: 'Â', Atilde: 'Ã', Auml: 'Ä', Aring: 'Å',
    egrave: 'è', eacute: 'é', ecirc: 'ê', euml: 'ë',
    Egrave: 'È', Eacute: 'É', Ecirc: 'Ê', Euml: 'Ë',
    igrave: 'ì', iacute: 'í', icirc: 'î', iuml: 'ï',
    Igrave: 'Ì', Iacute: 'Í', Icirc: 'Î', Iuml: 'Ï',
    ograve: 'ò', oacute: 'ó', ocirc: 'ô', otilde: 'õ', ouml: 'ö',
    Ograve: 'Ò', Oacute: 'Ó', Ocirc: 'Ô', Otilde: 'Õ', Ouml: 'Ö',
    ugrave: 'ù', uacute: 'ú', ucirc: 'û', uuml: 'ü',
    Ugrave: 'Ù', Uacute: 'Ú', Ucirc: 'Û', Uuml: 'Ü',
    yacute: 'ý', yuml: 'ÿ', Yacute: 'Ý',
    ccedil: 'ç', Ccedil: 'Ç', ntilde: 'ñ', Ntilde: 'Ñ',
    ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…',
};

const decodeHtmlEntities = (text: string): string =>
    text
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
        .replace(/&([a-zA-Z]+);/g, (full, name) => NAMED_HTML_ENTITIES[name] ?? full);

/** Chuyển HTML từ TinyMCE (kể cả ký tự tiếng Việt dạng &iacute;, &eacute;...) thành dòng chữ thuần. */
const htmlToPlainLines = (raw: string): string =>
    decodeHtmlEntities(
        decodeHtmlEntities(
            raw
                .replace(/<\/(p|div|li|br|h[1-6])>/gi, '\n')
                .replace(/<br\s*\/?>/gi, '\n')
                .replace(/<[^>]+>/g, '')
        )
    )
        .replace(/\u00a0/g, ' ')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .join('\n');

interface LoadedAudioForLrc {
    buffer: Buffer;
    filename: string;
    mimetype: string;
    songSnapshot?: {
        _id: unknown;
        audioKey?: string | null;
        audio?: string | null;
        audioVersion?: number | null;
    };
}

const loadAudioForLrc = async (req: Request): Promise<LoadedAudioForLrc | null> => {
    if (req.file) {
        return {
            buffer: req.file.buffer,
            filename: req.file.originalname || 'song.mp3',
            mimetype: req.file.mimetype || 'audio/mpeg',
        };
    }
    if (req.body?.songId) {
        const songId = String(req.body.songId).trim();
        if (!validObjectIds([songId]).length) throw new ApiError(400, 'ID bài hát không hợp lệ');
        const song = await Song.findOne({ _id: songId, deleted: false });
        if (!song || !song.audio) throw new ApiError(404, 'Bài hát chưa có file âm thanh');

        const songSnapshot = {
            _id: song._id,
            audioKey: song.audioKey ?? null,
            audio: song.audio,
            audioVersion: normalizeAudioVersion(song.audioVersion),
        };

        const key = song.audioKey || keyFromUrl(song.audio);
        if (key) {
            const obj = await getObjectBuffer(key);
            return {
                buffer: obj.buffer,
                mimetype: obj.contentType,
                filename: key.split('/').pop() || 'song.mp3',
                songSnapshot,
            };
        }
        if (/^https?:\/\//i.test(song.audio)) {
            const r = await fetch(song.audio, { signal: AbortSignal.timeout(30_000) });
            if (!r.ok) throw new ApiError(502, 'Không tải được file âm thanh của bài hát');
            return {
                buffer: Buffer.from(await r.arrayBuffer()),
                mimetype: r.headers.get('content-type') || 'audio/mpeg',
                filename: 'song.mp3',
                songSnapshot,
            };
        }
        throw new ApiError(400, 'Không đọc được nguồn file âm thanh để xử lý');
    }
    return null;
};

// [POST] /api/v1/admin/songs/generate-lrc  (multipart: audio? + songId? + language? + plainLyrics? + model? + vocalEnhance?)
export const generateLrc = async (req: Request, res: Response) => {
    const audio = await loadAudioForLrc(req);
    if (!audio) throw new ApiError(400, 'Vui lòng chọn file âm thanh hoặc cung cấp songId');

    const rawLyrics = String(req.body?.plainLyrics || '').trim();
    const plainLyrics = rawLyrics ? htmlToPlainLines(rawLyrics) : undefined;
    const language = String(req.body?.language || '').trim() || undefined;
    const model = String(req.body?.model || '').trim() || undefined;
    const aligner = String(req.body?.aligner || '').trim() || undefined;
    const vocalEnhance = req.body?.vocalEnhance !== 'false';

    const { signal, cleanup } = createRequestAbortSignal(res);
    let result;
    try {
        result = await generateLrcWithWorker({
            buffer: audio.buffer,
            filename: audio.filename,
            mimetype: audio.mimetype,
            language,
            plainLyrics,
            model,
            aligner,
            vocalEnhance,
            signal,
        });
    } finally {
        cleanup();
    }

    if (audio.songSnapshot) {
        const stillSame = await Song.exists(buildAudioVersionFilter(audio.songSnapshot));
        if (!stillSame) {
            throw new ApiError(409, 'File âm thanh của bài hát đã thay đổi trong lúc tạo LRC. Vui lòng thử lại.');
        }
    }

    const source = result.mode === 'align' ? 'ai-align' : 'ai-transcribe';
    const aligned = result.alignedLines ?? result.matchedLines ?? 0;
    const total = result.totalLines ?? result.segments;
    const reviewCount = result.needsReviewCount ?? result.lowConfidenceIndices?.length ?? 0;
    ok(
        res,
        {
            ...result,
            source,
            ...(audio.songSnapshot ? { audioVersion: audio.songSnapshot.audioVersion } : {}),
        },
        result.mode === 'align'
            ? `Đã căn LRC (${result.aligner || 'ctc'}): ${aligned}/${total} câu chắc chắn${reviewCount > 0 ? `, ${reviewCount} câu cần duyệt trong Studio` : ''}`
            : `AI đã tự chép ${result.segments} câu (ngôn ngữ: ${result.language} — chưa đối chiếu lời chuẩn, cần kiểm duyệt)`
    );
};

// [POST] /api/v1/admin/songs/auto-lrc  (Pipeline kết hợp: Thẻ nhúng -> LRCLIB -> LRCLIB+AI Align -> AI Transcribe)
export const autoLrc = async (req: Request, res: Response) => {
    const title = String(req.body?.title || '').trim();
    const artist = String(req.body?.artist || '').trim();
    const duration = parseInt(String(req.body?.duration || ''), 10);
    const language = String(req.body?.language || '').trim() || undefined;
    const model = String(req.body?.model || '').trim() || undefined;
    const aligner = String(req.body?.aligner || '').trim() || undefined;
    const vocalEnhance = req.body?.vocalEnhance !== 'false';
    const useLrclib = req.body?.useLrclib !== 'false';
    const preferAi = req.body?.preferAi === 'true';

    const rawLyrics = String(req.body?.plainLyrics || '').trim();
    let bestPlainLyrics = rawLyrics ? htmlToPlainLines(rawLyrics) : '';
    let plainLyricsFromLrclib = false;
    const steps: string[] = [];

    const audio = await loadAudioForLrc(req);

    // Bước 1: Kiểm tra thẻ LRC/Lyrics nhúng sẵn trong file âm thanh vừa upload
    if (req.file) {
        try {
            const meta = await extractAudioMetadata(req.file.buffer, req.file.mimetype, false);
            if (meta.lrcLyrics && !preferAi) {
                steps.push('Tìm thấy thẻ LRC nhúng sẵn trong file nhạc');
                const lineCount = meta.lrcLyrics.split(/\r?\n/).filter((l) => l.trim()).length;
                ok(
                    res,
                    {
                        lrcLyrics: meta.lrcLyrics,
                        plainLyrics: meta.plainLyrics || bestPlainLyrics,
                        language: language || 'unknown',
                        duration: meta.duration || (Number.isFinite(duration) ? duration : 0),
                        mode: 'align' as const,
                        segments: lineCount,
                        matchedLines: 0,
                        totalLines: lineCount,
                        matchRate: null,
                        needsReviewCount: 0,
                        needsReviewRate: 0,
                        lowConfidenceIndices: [],
                        source: 'embedded' as const,
                        steps,
                    },
                    'Đã trích xuất LRC nhúng sẵn trong file nhạc!'
                );
                return;
            }
            if (!bestPlainLyrics && meta.plainLyrics) {
                bestPlainLyrics = htmlToPlainLines(meta.plainLyrics);
                steps.push('Lấy lời văn bản nhúng sẵn trong file nhạc để căn bằng AI');
            }
        } catch {
            // bỏ qua lỗi đọc metadata
        }
    }

    // Bước 2: Tra cứu LRCLIB (nếu có tên bài hát)
    if (useLrclib && title) {
        const lrclib = await lookupLrclib({
            title,
            artist: artist || undefined,
            duration: Number.isFinite(duration) && duration > 0 ? duration : undefined,
        });
        if (lrclib.found && lrclib.lrcLyrics && !preferAi) {
            steps.push(`Tìm thấy LRC đồng bộ trên LRCLIB (${lrclib.trackName || title})`);
            const lineCount = lrclib.lrcLyrics.split(/\r?\n/).filter((l) => l.trim()).length;
            ok(
                res,
                {
                    lrcLyrics: lrclib.lrcLyrics,
                    plainLyrics: lrclib.plainLyrics || bestPlainLyrics,
                    language: language || 'vi',
                    duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
                    mode: 'align' as const,
                    segments: lineCount,
                    matchedLines: 0,
                    totalLines: lineCount,
                    matchRate: null,
                    needsReviewCount: 0,
                    needsReviewRate: 0,
                    lowConfidenceIndices: [],
                    source: 'lrclib' as const,
                    steps,
                },
                'Đã lấy LRC đồng bộ từ LRCLIB!'
            );
            return;
        }
        if (lrclib.found && lrclib.plainLyrics && !bestPlainLyrics) {
            bestPlainLyrics = htmlToPlainLines(lrclib.plainLyrics);
            plainLyricsFromLrclib = true;
            steps.push('LRCLIB có lời văn bản (chưa có mốc giờ) → chuyển sang AI Whisper để căn mốc');
        } else {
            steps.push('LRCLIB chưa có LRC phù hợp → chuyển sang AI Whisper nội bộ');
        }
    }

    // Bước 3: Chạy AI Whisper nội bộ (kết hợp với lời văn bản nếu có)
    if (!audio) {
        throw new ApiError(
            400,
            'Không tìm thấy LRC trên LRCLIB và chưa có file âm thanh để chạy AI Whisper. Hãy chọn file nhạc hoặc lưu bài hát trước.'
        );
    }

    const { signal, cleanup } = createRequestAbortSignal(res);
    let ai;
    try {
        ai = await generateLrcWithWorker({
            buffer: audio.buffer,
            filename: audio.filename,
            mimetype: audio.mimetype,
            language,
            plainLyrics: bestPlainLyrics || undefined,
            model,
            aligner,
            vocalEnhance,
            signal,
        });
    } finally {
        cleanup();
    }

    if (audio.songSnapshot) {
        const stillSame = await Song.exists(buildAudioVersionFilter(audio.songSnapshot));
        if (!stillSame) {
            throw new ApiError(409, 'File âm thanh của bài hát đã thay đổi trong lúc tạo LRC. Vui lòng thử lại.');
        }
    }

    const source =
        ai.mode === 'align'
            ? plainLyricsFromLrclib
                ? ('lrclib+ai-align' as const)
                : ('ai-align' as const)
            : ('ai-transcribe' as const);

    const aligned = ai.alignedLines ?? ai.matchedLines ?? 0;
    const total = ai.totalLines ?? ai.segments;
    const ambiguous = ai.ambiguousLines ?? 0;
    const missing = ai.missingLines ?? 0;

    steps.push(
        ai.mode === 'align'
            ? `Căn lời (${ai.aligner || ai.model || 'ctc'}): ${aligned}/${total} chắc chắn (${ai.matchRate ?? 0}%), ${ambiguous} mơ hồ, ${missing} thiếu mốc`
            : `AI Whisper (${ai.model || 'small'}) tự chép ${ai.segments} câu (chưa đối chiếu lời gốc — cần kiểm duyệt)`
    );

    ok(
        res,
        {
            ...ai,
            source,
            steps,
            ...(audio.songSnapshot ? { audioVersion: audio.songSnapshot.audioVersion } : {}),
        },
        'Đã tạo LRC bằng quy trình kết hợp thành công!'
    );
};

// [POST] /api/v1/admin/songs  (multipart: avatar + audio → MinIO covers/ + songs/)
export const create = async (req: Request, res: Response) => {
    requireFields(req.body, [
        ['title', 'Vui lòng nhập tiêu đề!'],
        ['topicId', 'Vui lòng chọn chủ đề!'],
        ['singerId', 'Vui lòng chọn ca sĩ!'],
    ]);
    if (req.body.status) assertStatus(req.body.status);
    const title = String(req.body.title).trim();
    if (!title) throw new ApiError(400, 'Vui lòng nhập tiêu đề!');
    const topicId = String(req.body.topicId).trim();
    const singerId = String(req.body.singerId).trim();

    const albumId = req.body.albumId ? String(req.body.albumId).trim() : undefined;
    await validateReferences({ topicId, singerId, albumId });

    const singerIds = [...new Set(validObjectIds([singerId, ...parseStringList(req.body.singerIds)]))];
    const topicIds = [...new Set(validObjectIds([topicId, ...parseStringList(req.body.topicIds)]))];
    await assertAllExist(Singer, singerIds, 'Có ca sĩ phụ (feat) không tồn tại hoặc đã bị xóa');
    await assertAllExist(Topic, topicIds, 'Có chủ đề phụ không tồn tại hoặc đã bị xóa');
    await assertAlbumSinger(albumId, singerIds);

    const { avatar, audio } = getUploads(res);
    if (!audio) throw new ApiError(400, 'Vui lòng chọn file âm thanh!', { audio: 'Bắt buộc' });

    const meta = getAudioMetadata(res);
    const bodyDuration = parseInt(String(req.body.duration ?? ''), 10);
    const duration = meta?.duration || (Number.isFinite(bodyDuration) && bodyDuration > 0 ? bodyDuration : 0);

    const filesMap = (req.files || {}) as Record<string, Express.Multer.File[] | undefined>;
    const rawAudioFile = filesMap.audio?.[0];

    const song = new Song({
        title,
        topicId,
        topicIds,
        singerId,
        singerIds,
        albumId: albumId || undefined,
        duration,
        description: req.body.description,
        lyrics: req.body.lyrics,
        lrcLyrics: req.body.lrcLyrics,
        allowDownload: req.body.allowDownload === 'true' || req.body.allowDownload === true,
        position: await resolvePosition(Song, req.body.position),
        status: req.body.status || 'active',
        avatar: avatar?.url,
        coverKey: avatar?.key,
        audio: audio.url,
        audioKey: audio.key,
        audioVersion: 1,
        createdBy: res.locals.account?._id ? String(res.locals.account._id) : undefined,
    });
    await song.save();
    // Waveform trích xuất ở nền để request tạo bài không phải chờ lrc-worker
    extractWaveformInBackground(song._id, audio.key, 1, rawAudioFile);
    if (song.status === 'active') {
        await maybeNotifyPublished(String(song._id));
    }
    await logAudit(res, 'create', 'songs', String(song._id), `Tạo bài hát "${song.title}"`);

    created(res, decorateSongMedia(song, 'admin'), 'Thêm mới bài hát thành công!');
};

// [PATCH] /api/v1/admin/songs/:id
export const edit = async (req: Request, res: Response) => {
    const song = await Song.findOne({ _id: req.params.id, deleted: false });
    if (!song) throw new ApiError(404, 'Không tìm thấy bài hát');
    if (req.body.status) assertStatus(req.body.status);

    if (req.body.topicId !== undefined && !String(req.body.topicId).trim()) {
        throw new ApiError(400, 'Vui lòng chọn chủ đề!');
    }
    if (req.body.singerId !== undefined && !String(req.body.singerId).trim()) {
        throw new ApiError(400, 'Vui lòng chọn ca sĩ!');
    }
    if (req.body.topicId !== undefined) req.body.topicId = String(req.body.topicId).trim();
    if (req.body.singerId !== undefined) req.body.singerId = String(req.body.singerId).trim();

    const albumId = req.body.albumId !== undefined ? String(req.body.albumId).trim() : undefined;
    await validateReferences({
        topicId: req.body.topicId || undefined,
        singerId: req.body.singerId || undefined,
        albumId: albumId || undefined,
    });

    const { avatar, audio } = getUploads(res);
    const removeAvatar = req.body.removeAvatar === 'true' || req.body.removeAvatar === true;

    const update: Record<string, unknown> = {
        updatedBy: res.locals.account?._id ? String(res.locals.account._id) : undefined,
    };
    for (const field of ['title', 'topicId', 'singerId', 'description', 'lyrics', 'lrcLyrics', 'status'] as const) {
        if (req.body[field] !== undefined) update[field] = req.body[field];
    }
    if (update.title !== undefined) {
        update.title = String(update.title).trim();
        if (update.title === '') throw new ApiError(400, 'Vui lòng nhập tiêu đề!');
    }
    if (albumId !== undefined) update.albumId = albumId || '';
    if (req.body.singerIds !== undefined || req.body.singerId !== undefined) {
        const primary = String(req.body.singerId ?? song.singerId ?? '');
        const extra =
            req.body.singerIds !== undefined
                ? parseStringList(req.body.singerIds)
                : (song.singerIds || []).filter((id) => id !== song.singerId);
        update.singerIds = validObjectIds([primary, ...extra]);
    }
    if (req.body.topicIds !== undefined || req.body.topicId !== undefined) {
        const primary = String(req.body.topicId ?? song.topicId ?? '');
        const extra =
            req.body.topicIds !== undefined
                ? parseStringList(req.body.topicIds)
                : (song.topicIds || []).filter((id) => id !== song.topicId);
        update.topicIds = [...new Set(validObjectIds([primary, ...extra]))];
    }
    if (req.body.singerIds !== undefined) {
        await assertAllExist(Singer, update.singerIds as string[], 'Có ca sĩ phụ (feat) không tồn tại hoặc đã bị xóa');
    }
    if (req.body.topicIds !== undefined) {
        await assertAllExist(Topic, update.topicIds as string[], 'Có chủ đề phụ không tồn tại hoặc đã bị xóa');
    }
    if (update.singerIds) update.singerIds = [...new Set(update.singerIds as string[])];
    if (albumId || req.body.singerIds !== undefined || req.body.singerId !== undefined) {
        const finalAlbumId = albumId !== undefined ? albumId : song.albumId || undefined;
        const finalSingers = (update.singerIds as string[] | undefined) ?? [
            ...(song.singerId ? [song.singerId] : []),
            ...(song.singerIds || []),
        ];
        await assertAlbumSinger(finalAlbumId || undefined, finalSingers);
    }
    if (req.body.allowDownload !== undefined) {
        update.allowDownload = req.body.allowDownload === 'true' || req.body.allowDownload === true;
    }

    const position = optionalPosition(req.body.position);
    if (position) update.position = position;

    if (avatar) Object.assign(update, { avatar: avatar.url, coverKey: avatar.key });
    else if (removeAvatar) Object.assign(update, { avatar: '', coverKey: '' });

    const filesMap = (req.files || {}) as Record<string, Express.Multer.File[] | undefined>;
    const rawAudioFile = audio ? filesMap.audio?.[0] : undefined;
    const currentAudioVersion = normalizeAudioVersion(song.audioVersion);
    let nextAudioVersion = currentAudioVersion;

    if (audio) {
        const meta = getAudioMetadata(res);
        nextAudioVersion = currentAudioVersion + 1;
        const lrcForNewAudio = req.body.lrcForNewAudio === 'true' || req.body.lrcForNewAudio === true;
        Object.assign(update, {
            audio: audio.url,
            audioKey: audio.key,
            audioVersion: nextAudioVersion,
            instrumentalAudio: '',
            instrumentalKey: '',
            // Thay audio mà không xác nhận LRC mới cho bản audio mới → xóa LRC cũ để tránh lệch mốc
            ...(lrcForNewAudio ? {} : { lrcLyrics: '' }),
            ...(meta?.duration ? { duration: meta.duration } : {}),
        });
    } else {
        // Khi chỉ lưu LRC trên audio hiện tại, kiểm tra audioVersion để không ghi đè LRC bản cũ lên audio mới
        if (req.body.audioVersion !== undefined && req.body.audioVersion !== '') {
            const expectedVersion = parseInt(String(req.body.audioVersion), 10);
            if (
                Number.isFinite(expectedVersion) &&
                expectedVersion !== currentAudioVersion &&
                req.body.lrcLyrics !== undefined &&
                String(req.body.lrcLyrics) !== String(song.lrcLyrics || '')
            ) {
                throw new ApiError(
                    409,
                    'File âm thanh của bài hát đã thay đổi ở phiên khác. Vui lòng tải lại trang trước khi lưu LRC.'
                );
            }
        }
        if (req.body.duration !== undefined) {
            const d = parseInt(String(req.body.duration), 10);
            if (Number.isFinite(d) && d >= 0) update.duration = d;
        }
    }

    if (audio) {
        // Cập nhật audio + audioVersion + gỡ waveform cũ trong 1 lệnh atomic
        await Song.updateOne({ _id: song._id }, { $set: update, $unset: { waveformPeaks: 1 } });
        extractWaveformInBackground(song._id, audio.key, nextAudioVersion, rawAudioFile);
    } else {
        await Song.updateOne({ _id: song._id }, { $set: update });
    }
    if (update.status === 'active' && song.status !== 'active') {
        await maybeNotifyPublished(String(song._id));
    }

    // đồng bộ xóa object cũ trên MinIO sau khi DB cập nhật thành công
    await deleteMedia(
        ...(avatar || removeAvatar ? [{ key: song.coverKey, url: song.avatar }] : []),
        ...(audio
            ? [
                  { key: song.audioKey, url: song.audio },
                  { key: song.instrumentalKey, url: song.instrumentalAudio },
              ]
            : [])
    );
    await logAudit(res, 'update', 'songs', String(song._id), `Sửa bài hát "${update.title || song.title}"`);

    const saved = await Song.findById(song._id);
    ok(res, saved ? decorateSongMedia(saved, 'admin') : null, 'Cập nhật thành công!');
};

// [POST] /api/v1/admin/songs/:id/generate-waveform  (trích xuất sóng âm thật từ file nhạc trên MinIO)
export const generateWaveform = async (req: Request, res: Response) => {
    const song = await Song.findOne({ _id: req.params.id, deleted: false });
    if (!song || !song.audio) throw new ApiError(404, 'Bài hát chưa có file âm thanh');

    const key = song.audioKey || keyFromUrl(song.audio);
    if (!key) throw new ApiError(400, 'Chỉ hỗ trợ trích xuất waveform cho file âm thanh lưu trên MinIO');

    const versionFilter = buildAudioVersionFilter(song);
    const { signal, cleanup } = createRequestAbortSignal(res);
    let peaks: number[] | null;
    try {
        const obj = await getObjectBuffer(key);
        peaks = await extractWaveformWithWorker({
            buffer: obj.buffer,
            filename: key.split('/').pop() || 'song.mp3',
            mimetype: obj.contentType,
            bars: 96,
            signal,
        });
    } finally {
        cleanup();
    }
    if (!peaks) throw new ApiError(503, 'Không thể kết nối lrc-worker để trích xuất waveform');

    // Chỉ ghi waveform nếu phiên bản audio của bài hát không đổi trong lúc trích xuất
    const updated = await Song.findOneAndUpdate(versionFilter, { $set: { waveformPeaks: peaks } }, { new: true })
        .select('audioVersion')
        .lean();
    if (!updated) {
        throw new ApiError(
            409,
            'File âm thanh của bài hát đã thay đổi (hoặc bài đã bị xóa) trong lúc tạo Waveform. Vui lòng thử lại.'
        );
    }

    ok(
        res,
        { waveformPeaks: peaks, audioVersion: normalizeAudioVersion(updated.audioVersion) },
        'Đã tạo dữ liệu sóng âm Waveform thành công!'
    );
};

// [POST] /api/v1/admin/songs/:id/generate-karaoke  (tạo bản beat tắt giọng hát + lưu MinIO)
export const generateKaraoke = async (req: Request, res: Response) => {
    const song = await Song.findOne({ _id: req.params.id, deleted: false });
    if (!song || !song.audio) throw new ApiError(404, 'Bài hát chưa có file âm thanh');

    const key = song.audioKey || keyFromUrl(song.audio);
    if (!key) throw new ApiError(400, 'Chỉ hỗ trợ tạo bản Karaoke cho file âm thanh lưu trên MinIO');

    const versionFilter = buildAudioVersionFilter(song);
    const { signal, cleanup } = createRequestAbortSignal(res);
    let karaokeBuf: Buffer;
    try {
        const obj = await getObjectBuffer(key);
        karaokeBuf = await generateKaraokeWithWorker({
            buffer: obj.buffer,
            filename: key.split('/').pop() || 'song.mp3',
            mimetype: obj.contentType,
            signal,
        });
    } finally {
        cleanup();
    }

    const uploaded = await uploadObject(
        {
            buffer: karaokeBuf,
            originalname: `${song.slug || song._id}-karaoke.mp3`,
            mimetype: 'audio/mpeg',
            size: karaokeBuf.length,
        },
        'songs/'
    );

    // Chỉ gắn bản beat nếu phiên bản audio của bài KHÔNG bị thay trong lúc tạo Karaoke → tránh beat cũ gắn vào audio mới
    let current: { instrumentalKey?: string | null; instrumentalAudio?: string | null } | null = null;
    try {
        // new: false → trả về bản ghi TRƯỚC khi cập nhật (atomic) để xóa đúng beat cũ
        current = await Song.findOneAndUpdate(
            versionFilter,
            { $set: { instrumentalAudio: uploaded.url, instrumentalKey: uploaded.key } },
            { new: false }
        )
            .select('instrumentalKey instrumentalAudio')
            .lean();
    } catch (error) {
        await deleteMedia({ key: uploaded.key, url: uploaded.url });
        throw error;
    }
    if (!current) {
        await deleteMedia({ key: uploaded.key, url: uploaded.url });
        throw new ApiError(409, 'File âm thanh của bài hát đã thay đổi (hoặc bài đã bị xóa) trong lúc tạo Karaoke. Vui lòng thử lại.');
    }
    const oldKey = current?.instrumentalKey;
    const oldUrl = current?.instrumentalAudio;
    if ((oldKey || oldUrl) && oldKey !== uploaded.key) {
        await deleteMedia({ key: oldKey, url: oldUrl });
    }
    await logAudit(res, 'update', 'songs', String(song._id), `Tạo bản beat Karaoke cho "${song.title}"`);

    const decorated = decorateSongMedia(
        {
            _id: song._id,
            audioVersion: normalizeAudioVersion(song.audioVersion),
            instrumentalAudio: uploaded.url,
            instrumentalKey: uploaded.key,
        },
        'admin'
    );
    ok(
        res,
        {
            instrumentalAudio: String(decorated.instrumentalAudio || uploaded.url),
            instrumentalKey: uploaded.key,
            audioVersion: normalizeAudioVersion(song.audioVersion),
        },
        'Đã tạo bản beat Karaoke (tắt giọng ca sĩ) thành công!'
    );
};
