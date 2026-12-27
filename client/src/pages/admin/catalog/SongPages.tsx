import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { AdminSongItem, LrcAlignerType, LrcGenerateResult, LrcWorkerStatus, SongFormOptions } from '@shared/types/api';
import { adminService } from '../../../services/admin.service';
import { errorMessage } from '../../../services/http';
import { useFetch } from '../../../hooks/useFetch';
import { usePageTitle } from '../../../hooks/usePageTitle';
import { useToast } from '../../../contexts/ToastContext';
import { formatTime } from '../../../contexts/PlayerContext';
import { CatalogListPage } from '../../../components/admin/CatalogListPage';
import { AudioUpload, ImageUpload, RichTextEditor, StatusRadios } from '../../../components/admin/FormControls';
import { StatusBadge, type FilterChip, type SortOption } from '../../../components/admin/ListControls';
import { LrcStudioModal, stripHtmlToPlainLines, type LrcReviewSummary } from '../../../components/admin/LrcStudioModal';
import { AsyncView } from '../../../components/common/AsyncView';
import { SafeHtml } from '../../../components/common/SafeHtml';
import { RequirePermission } from '../../../guards/guards';

function plainTextToHtml(text: string): string {
    return text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .map((line) =>
            line
                ? `<p>${line
                      .replace(/&/g, '&amp;')
                      .replace(/</g, '&lt;')
                      .replace(/>/g, '&gt;')}</p>`
                : ''
        )
        .filter(Boolean)
        .join('');
}

const SONG_SORT_OPTIONS: SortOption[] = [
    { value: 'position-desc', label: 'Vị trí giảm dần' },
    { value: 'position-asc', label: 'Vị trí tăng dần' },
    { value: 'createdAt-desc', label: 'Mới tạo nhất' },
    { value: 'createdAt-asc', label: 'Cũ nhất' },
    { value: 'listen-desc', label: 'Nghe nhiều nhất' },
    { value: 'listen-asc', label: 'Nghe ít nhất' },
    { value: 'like-desc', label: 'Yêu thích nhiều nhất' },
    { value: 'title-asc', label: 'Tên bài A → Z' },
    { value: 'title-desc', label: 'Tên bài Z → A' },
    { value: 'duration-desc', label: 'Thời lượng dài nhất' },
    { value: 'duration-asc', label: 'Thời lượng ngắn nhất' },
];

// ===================== List =====================
export function SongListPage() {
    usePageTitle('Trang quản lý bài hát');
    const { data: opts } = useFetch(() => adminService.songs.formOptions(), []);

    const topicMap = useMemo(() => new Map((opts?.topics || []).map((t) => [t._id, t.title])), [opts?.topics]);
    const singerMap = useMemo(() => new Map((opts?.singers || []).map((s) => [s._id, s.fullName])), [opts?.singers]);
    const albumMap = useMemo(() => new Map((opts?.albums || []).map((a) => [a._id, a.title])), [opts?.albums]);

    return (
        <RequirePermission permission="songs_view">
            <CatalogListPage<AdminSongItem>
                title="Trang quản lý bài hát"
                basePath="/admin/songs"
                resource="songs"
                service={adminService.songs}
                createLabel="Thêm bài hát mới"
                nameOf={(s) => s.title}
                deleteConfirm="Chuyển bài hát này vào thùng rác?"
                searchPlaceholder="Tìm bài hát, ca sĩ, chủ đề, album..."
                sortOptions={SONG_SORT_OPTIONS}
                renderFilters={(q, update) => (
                    <>
                        <div className="col-sm-6 col-md-4 col-lg-3">
                            <label className="small text-muted mb-1 d-block">Chủ đề</label>
                            <select
                                className="form-control form-control-sm"
                                value={q.topicId || ''}
                                onChange={(e) => update({ topicId: e.target.value || undefined })}
                            >
                                <option value="">Tất cả chủ đề</option>
                                {(opts?.topics || []).map((t) => (
                                    <option key={t._id} value={t._id}>
                                        {t.title}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="col-sm-6 col-md-4 col-lg-3">
                            <label className="small text-muted mb-1 d-block">Ca sĩ</label>
                            <select
                                className="form-control form-control-sm"
                                value={q.singerId || ''}
                                onChange={(e) => update({ singerId: e.target.value || undefined })}
                            >
                                <option value="">Tất cả ca sĩ</option>
                                {(opts?.singers || []).map((s) => (
                                    <option key={s._id} value={s._id}>
                                        {s.fullName}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="col-sm-6 col-md-4 col-lg-3">
                            <label className="small text-muted mb-1 d-block">Album / EP</label>
                            <select
                                className="form-control form-control-sm"
                                value={q.albumId || ''}
                                onChange={(e) => update({ albumId: e.target.value || undefined })}
                            >
                                <option value="">Tất cả album</option>
                                <option value="none">Chưa gắn album</option>
                                {(opts?.albums || []).map((a) => (
                                    <option key={a._id} value={a._id}>
                                        {a.title}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="col-sm-6 col-md-4 col-lg-3">
                            <label className="small text-muted mb-1 d-block">Lời đồng bộ (LRC)</label>
                            <select
                                className="form-control form-control-sm"
                                value={q.hasLrc || ''}
                                onChange={(e) => update({ hasLrc: (e.target.value as 'yes' | 'no' | '') || undefined })}
                            >
                                <option value="">Tất cả</option>
                                <option value="yes">Đã có LRC</option>
                                <option value="no">Chưa có LRC</option>
                            </select>
                        </div>
                        <div className="col-sm-6 col-md-3 col-lg-2">
                            <label className="small text-muted mb-1 d-block">Beat Karaoke</label>
                            <select
                                className="form-control form-control-sm"
                                value={q.hasKaraoke || ''}
                                onChange={(e) => update({ hasKaraoke: (e.target.value as 'yes' | 'no' | '') || undefined })}
                            >
                                <option value="">Tất cả</option>
                                <option value="yes">Đã có Beat</option>
                                <option value="no">Chưa có Beat</option>
                            </select>
                        </div>
                        <div className="col-sm-6 col-md-3 col-lg-2">
                            <label className="small text-muted mb-1 d-block">Sóng âm (Wave)</label>
                            <select
                                className="form-control form-control-sm"
                                value={q.hasWaveform || ''}
                                onChange={(e) => update({ hasWaveform: (e.target.value as 'yes' | 'no' | '') || undefined })}
                            >
                                <option value="">Tất cả</option>
                                <option value="yes">Đã có sóng âm</option>
                                <option value="no">Chưa có sóng âm</option>
                            </select>
                        </div>
                        <div className="col-sm-6 col-md-3 col-lg-2">
                            <label className="small text-muted mb-1 d-block">Cho phép tải</label>
                            <select
                                className="form-control form-control-sm"
                                value={q.allowDownload || ''}
                                onChange={(e) => update({ allowDownload: (e.target.value as 'yes' | 'no' | '') || undefined })}
                            >
                                <option value="">Tất cả</option>
                                <option value="yes">Cho phép tải</option>
                                <option value="no">Không cho tải</option>
                            </select>
                        </div>
                    </>
                )}
                extraChips={(q, update) => {
                    const chips: FilterChip[] = [];
                    if (q.topicId) {
                        chips.push({
                            key: 'topicId',
                            label: `Chủ đề: ${topicMap.get(q.topicId) || q.topicId}`,
                            onRemove: () => update({ topicId: undefined }),
                        });
                    }
                    if (q.singerId) {
                        chips.push({
                            key: 'singerId',
                            label: `Ca sĩ: ${singerMap.get(q.singerId) || q.singerId}`,
                            onRemove: () => update({ singerId: undefined }),
                        });
                    }
                    if (q.albumId) {
                        chips.push({
                            key: 'albumId',
                            label: `Album: ${q.albumId === 'none' ? 'Chưa gắn album' : albumMap.get(q.albumId) || q.albumId}`,
                            onRemove: () => update({ albumId: undefined }),
                        });
                    }
                    if (q.hasLrc) {
                        chips.push({
                            key: 'hasLrc',
                            label: `LRC: ${q.hasLrc === 'yes' ? 'Đã có' : 'Chưa có'}`,
                            onRemove: () => update({ hasLrc: undefined }),
                        });
                    }
                    if (q.hasKaraoke) {
                        chips.push({
                            key: 'hasKaraoke',
                            label: `Beat Karaoke: ${q.hasKaraoke === 'yes' ? 'Đã có' : 'Chưa có'}`,
                            onRemove: () => update({ hasKaraoke: undefined }),
                        });
                    }
                    if (q.hasWaveform) {
                        chips.push({
                            key: 'hasWaveform',
                            label: `Waveform: ${q.hasWaveform === 'yes' ? 'Đã có' : 'Chưa có'}`,
                            onRemove: () => update({ hasWaveform: undefined }),
                        });
                    }
                    if (q.allowDownload) {
                        chips.push({
                            key: 'allowDownload',
                            label: `Tải xuống: ${q.allowDownload === 'yes' ? 'Cho phép' : 'Không'}`,
                            onRemove: () => update({ allowDownload: undefined }),
                        });
                    }
                    return chips;
                }}
                extraColumns={[
                    { header: 'Nghệ sĩ', render: (s) => s.infoSinger?.fullName ?? '—' },
                    { header: 'Chủ đề', render: (s) => s.infoTopic?.title ?? '—' },
                    {
                        header: 'Nghe / Thích',
                        render: (s) => (
                            <span className="small tabular-nums text-nowrap">
                                <i className="fa-solid fa-headphones mr-1 text-muted" aria-hidden="true" />
                                {(s.listen ?? 0).toLocaleString('vi-VN')}
                                <span className="mx-1 text-muted">·</span>
                                <i className="fa-solid fa-thumbs-up mr-1 text-muted" aria-hidden="true" />
                                {(s.like ?? 0).toLocaleString('vi-VN')}
                            </span>
                        ),
                    },
                    { header: 'Thời lượng', render: (s) => (s.duration ? formatTime(s.duration) : '—') },
                    {
                        header: 'Media',
                        render: (s) => (
                            <div className="d-flex flex-wrap" style={{ gap: 4 }}>
                                {s.lrcLyrics && <span className="badge badge-success">LRC</span>}
                                {s.instrumentalAudio && <span className="badge badge-primary">Beat</span>}
                                {s.waveformPeaks && s.waveformPeaks.length > 0 && <span className="badge badge-info">Wave</span>}
                                {s.allowDownload && <span className="badge badge-secondary">Tải</span>}
                                {!s.lrcLyrics && !s.instrumentalAudio && !s.waveformPeaks?.length && !s.allowDownload && (
                                    <span className="text-muted small">—</span>
                                )}
                            </div>
                        ),
                    },
                ]}
            />
        </RequirePermission>
    );
}

// ===================== Create / Edit (ID3 auto-parse, multi-singer, album, LRC, allowDownload, removeAvatar) =====================
export function SongFormPage() {
    const { id } = useParams();
    const isEdit = !!id;
    const navigate = useNavigate();
    const toast = useToast();
    usePageTitle(isEdit ? 'Chỉnh sửa bài hát' : 'Thêm mới bài hát');

    const [options, setOptions] = useState<SongFormOptions>({ topics: [], singers: [], albums: [] });
    const [title, setTitle] = useState('');
    const [topicId, setTopicId] = useState('');
    const [singerId, setSingerId] = useState('');
    const [extraSingers, setExtraSingers] = useState<string[]>([]);
    const [albumId, setAlbumId] = useState('');
    const [duration, setDuration] = useState(0);
    const [description, setDescription] = useState('');
    const [lyrics, setLyrics] = useState('');
    const [lrcLyrics, setLrcLyrics] = useState('');
    const [allowDownload, setAllowDownload] = useState(false);
    const [position, setPosition] = useState('');
    const [status, setStatus] = useState('active');
    const [avatar, setAvatar] = useState<File | null>(null);
    const [removeAvatar, setRemoveAvatar] = useState(false);
    const [audio, setAudio] = useState<File | null>(null);
    const [audioVersion, setAudioVersion] = useState<number>(1);
    const [lrcForNewAudio, setLrcForNewAudio] = useState(false);
    const [current, setCurrent] = useState<{
        avatar?: string;
        audio?: string;
        waveformPeaks?: number[];
        instrumentalAudio?: string;
    }>({});
    const [generatingWaveform, setGeneratingWaveform] = useState(false);
    const [generatingKaraoke, setGeneratingKaraoke] = useState(false);
    const [parsing, setParsing] = useState(false);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [progress, setProgress] = useState(0);

    // LRC tools state (Hybrid pipeline, LRCLIB, Local Whisper AI, Tap-to-Sync Studio, Import/Export)
    const [workerStatus, setWorkerStatus] = useState<LrcWorkerStatus | null>(null);
    const [lrcLang, setLrcLang] = useState('');
    const [lrcModel, setLrcModel] = useState('');
    const [lrcAligner, setLrcAligner] = useState<LrcAlignerType>('ctc');
    const [vocalEnhance, setVocalEnhance] = useState(true);
    const [alignWithLyrics, setAlignWithLyrics] = useState(true);
    const [lookingUpLrc, setLookingUpLrc] = useState(false);
    const [generatingLrc, setGeneratingLrc] = useState(false);
    const [genLabel, setGenLabel] = useState('');
    const [genElapsedSec, setGenElapsedSec] = useState(0);
    const [lastLrcReport, setLastLrcReport] = useState<LrcGenerateResult | null>(null);
    const [postReviewSummary, setPostReviewSummary] = useState<LrcReviewSummary | null>(null);
    const [studioOpen, setStudioOpen] = useState(false);
    const [studioReviewOnly, setStudioReviewOnly] = useState(false);
    const [audioObjectUrl, setAudioObjectUrl] = useState<string | null>(null);
    const lrcFileInputRef = useRef<HTMLInputElement | null>(null);

    useEffect(() => {
        if (!audio) {
            setAudioObjectUrl(null);
            return;
        }
        const url = URL.createObjectURL(audio);
        setAudioObjectUrl(url);
        return () => URL.revokeObjectURL(url);
    }, [audio]);

    useEffect(() => {
        if (!generatingLrc) {
            setGenElapsedSec(0);
            return;
        }
        const t = window.setInterval(() => setGenElapsedSec((s) => s + 1), 1000);
        return () => window.clearInterval(t);
    }, [generatingLrc]);

    useEffect(() => {
        adminService.songs
            .lrcWorkerStatus()
            .then((r) => setWorkerStatus(r.data))
            .catch(() => setWorkerStatus({ available: false }));
    }, []);

    useEffect(() => {
        const tasks: Promise<unknown>[] = [adminService.songs.formOptions().then((r) => setOptions(r.data))];
        if (id) {
            tasks.push(
                adminService.songs.detail(id).then((r) => {
                    const s = r.data;
                    setTitle(s.title || '');
                    setTopicId(s.topicId || '');
                    setSingerId(s.singerId || '');
                    setExtraSingers((s.singerIds || []).filter((sid) => sid !== s.singerId));
                    setAlbumId(s.albumId || '');
                    setDuration(s.duration || 0);
                    setDescription(s.description || '');
                    setLyrics(s.lyrics || '');
                    setLrcLyrics(s.lrcLyrics || '');
                    setAllowDownload(!!s.allowDownload);
                    setPosition(s.position != null ? String(s.position) : '');
                    setStatus(s.status || 'active');
                    setAudioVersion(s.audioVersion ?? 1);
                    setLrcForNewAudio(false);
                    setCurrent({
                        avatar: s.avatar,
                        audio: s.audio,
                        waveformPeaks: s.waveformPeaks,
                        instrumentalAudio: s.instrumentalAudio,
                    });
                })
            );
        }
        Promise.all(tasks)
            .catch((e) => setLoadError(errorMessage(e)))
            .finally(() => setLoading(false));
    }, [id]);

    // Tự động đọc metadata (ID3 tags / duration / embedded LRC) khi chọn file âm thanh
    const onSelectAudio = async (file: File | null) => {
        setAudio(file);
        setLrcForNewAudio(false);
        if (!file) return;
        const hadExistingLrc = isEdit && !!lrcLyrics.trim();
        if (hadExistingLrc) {
            setLrcLyrics('');
            setLastLrcReport(null);
        }
        setParsing(true);
        try {
            const r = await adminService.songs.parseMetadata(file);
            const notes: string[] = [];
            if (r.data.duration) {
                setDuration(r.data.duration);
                notes.push(formatTime(r.data.duration));
            }
            if (!title.trim() && r.data.title) setTitle(r.data.title);
            if (r.data.lrcLyrics) {
                setLrcLyrics(r.data.lrcLyrics);
                setLrcForNewAudio(true);
                notes.push('nhúng sẵn LRC');
            } else if (hadExistingLrc) {
                notes.push('đã gỡ LRC của bản âm thanh cũ');
            }
            if (!lyrics.trim() && r.data.plainLyrics) {
                setLyrics(plainTextToHtml(r.data.plainLyrics));
                notes.push('nhúng sẵn lời văn bản');
            }
            if (notes.length > 0) {
                toast.success(`Đã đọc metadata file nhạc (${notes.join(' · ')})`);
            }
        } catch {
            if (hadExistingLrc) {
                toast.success('Đã gỡ LRC của bản âm thanh cũ — hãy tạo hoặc nhập LRC cho file mới nếu cần.');
            }
        } finally {
            setParsing(false);
        }
    };

    const studioAudioUrl = audioObjectUrl || current.audio || '';

    const handleLookupLrc = async () => {
        if (!title.trim()) {
            toast.error('Vui lòng nhập tiêu đề bài hát trước khi tìm LRC.');
            return;
        }
        const artist = options.singers.find((s) => s._id === singerId)?.fullName;
        setLookingUpLrc(true);
        try {
            const r = await adminService.songs.lookupLrc({
                title: title.trim(),
                artist,
                duration: duration > 0 ? duration : undefined,
            });
            if (!r.data.found) {
                toast.error('Không tìm thấy LRC trên LRCLIB. Bạn có thể dùng "Tạo LRC bằng AI" hoặc "Căn thủ công".', 5000);
                return;
            }
            if (r.data.lrcLyrics) {
                setLrcLyrics(r.data.lrcLyrics);
                if (audio) setLrcForNewAudio(true);
            }
            if (!lyrics.trim() && r.data.plainLyrics) {
                setLyrics(plainTextToHtml(r.data.plainLyrics));
            }
            if (r.data.lrcLyrics) {
                toast.success(
                    `Đã tìm thấy LRC đồng bộ từ LRCLIB${r.data.trackName ? ` (${r.data.trackName})` : ''}!`
                );
            } else if (r.data.plainLyrics) {
                toast.success('LRCLIB chỉ có lời văn bản (chưa có mốc thời gian) — đã điền vào ô Lời bài hát.', 5000);
            }
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setLookingUpLrc(false);
        }
    };

    const buildPlainLyricsForWorker = () => {
        if (!alignWithLyrics) return '';
        const cleanLines = stripHtmlToPlainLines(lyrics);
        return cleanLines.join('\n');
    };

    const handleAutoHybridLrc = async () => {
        if (!title.trim() && !studioAudioUrl) {
            toast.error('Cần có tên bài hát (để tra LRCLIB) hoặc file âm thanh (để chạy AI Whisper).');
            return;
        }
        const artist = options.singers.find((s) => s._id === singerId)?.fullName || '';
        const form = new FormData();
        if (audio) form.append('audio', audio);
        else if (id && current.audio) form.append('songId', id);
        if (title.trim()) form.append('title', title.trim());
        if (artist) form.append('artist', artist);
        if (duration > 0) form.append('duration', String(duration));
        if (lrcLang) form.append('language', lrcLang);
        if (lrcModel) form.append('model', lrcModel);
        form.append('aligner', lrcAligner);
        form.append('vocalEnhance', String(vocalEnhance));
        const cleanPlain = buildPlainLyricsForWorker();
        if (cleanPlain) form.append('plainLyrics', cleanPlain);

        setGeneratingLrc(true);
        setGenLabel('Đang chạy kết hợp');
        try {
            const r = await adminService.songs.autoLrc(form);
            setLrcLyrics(r.data.lrcLyrics);
            if (audio) setLrcForNewAudio(true);
            if (r.data.audioVersion) setAudioVersion(r.data.audioVersion);
            setLastLrcReport(r.data);
            setPostReviewSummary(null);
            if (!lyrics.trim() && r.data.plainLyrics) {
                setLyrics(plainTextToHtml(r.data.plainLyrics));
            }
            const sourceLabel: Record<string, string> = {
                embedded: 'Thẻ nhúng trong file nhạc',
                lrclib: 'LRCLIB',
                'lrclib+ai-align': 'LRCLIB (lời) + Căn mốc âm học',
                'ai-align': 'Căn mốc theo lời chuẩn',
                'ai-transcribe': 'AI Whisper tự chép lời (chưa đối chiếu lời gốc)',
            };
            const reviewCnt = r.data.needsReviewCount ?? r.data.reviewIndices?.length ?? 0;
            const rateStr =
                r.data.mode === 'align' && typeof r.data.matchRate === 'number'
                    ? ` · chắc chắn ${r.data.alignedLines ?? r.data.matchedLines}/${r.data.totalLines} câu (${r.data.matchRate}%)${reviewCnt > 0 ? `, ${reviewCnt} câu cần duyệt` : ''}`
                    : ` · ${r.data.segments} câu`;
            toast.success(`${sourceLabel[r.data.source || ''] || 'Đã tạo LRC'}${rateStr}`, 6000);
            if (r.data.model) {
                setWorkerStatus((prev) => ({ ...(prev || {}), available: true, model: r.data.model, loaded: true }));
            }
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setGeneratingLrc(false);
            setGenLabel('');
        }
    };

    const handleGenerateLrcAi = async () => {
        if (!audio && !(id && current.audio)) {
            toast.error('Vui lòng chọn file âm thanh (hoặc lưu bài hát có sẵn file nhạc) trước khi tạo LRC bằng AI.');
            return;
        }
        const form = new FormData();
        if (audio) form.append('audio', audio);
        else if (id) form.append('songId', id);
        if (lrcLang) form.append('language', lrcLang);
        if (lrcModel) form.append('model', lrcModel);
        form.append('aligner', lrcAligner);
        form.append('vocalEnhance', String(vocalEnhance));
        const cleanPlain = buildPlainLyricsForWorker();
        if (cleanPlain) form.append('plainLyrics', cleanPlain);

        setGeneratingLrc(true);
        setGenLabel('Đang phân tích AI');
        try {
            const r = await adminService.songs.generateLrc(form);
            setLrcLyrics(r.data.lrcLyrics);
            if (audio) setLrcForNewAudio(true);
            if (r.data.audioVersion) setAudioVersion(r.data.audioVersion);
            setLastLrcReport(r.data);
            setPostReviewSummary(null);
            if (!lyrics.trim() && r.data.plainLyrics) {
                setLyrics(plainTextToHtml(r.data.plainLyrics));
            }
            const reviewCnt = r.data.needsReviewCount ?? r.data.reviewIndices?.length ?? 0;
            const matchInfo =
                r.data.mode === 'align' && typeof r.data.matchRate === 'number'
                    ? `chắc chắn ${r.data.alignedLines ?? r.data.matchedLines}/${r.data.totalLines} câu (${r.data.matchRate}%)${reviewCnt > 0 ? `, ${reviewCnt} câu cần duyệt` : ''}`
                    : `${r.data.segments} câu · AI tự chép lời (cần kiểm duyệt)`;
            toast.success(
                `Đã tạo LRC (${matchInfo}${r.data.aligner ? ` · ${r.data.aligner}` : r.data.model ? ` · ${r.data.model}` : ''})`,
                6000
            );
            setWorkerStatus((prev) => ({
                ...(prev || {}),
                available: true,
                model: r.data.model || prev?.model,
                loaded: true,
            }));
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setGeneratingLrc(false);
            setGenLabel('');
        }
    };

    const handleImportLrcFile = (e: ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            const text = typeof reader.result === 'string' ? reader.result.trim() : '';
            if (!text) {
                toast.error('File LRC trống.');
                return;
            }
            setLrcLyrics(text);
            if (audio) setLrcForNewAudio(true);
            toast.success(`Đã nhập file ${file.name}`);
        };
        reader.readAsText(file, 'utf-8');
    };

    const handleExportLrcFile = () => {
        if (!lrcLyrics.trim()) return;
        const safeName = (title.trim() || 'lyrics').replace(/[\\/:*?"<>|]+/g, '-');
        const blob = new Blob([lrcLyrics], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${safeName}.lrc`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const toggleExtraSinger = (sid: string) => {
        setExtraSingers((list) => (list.includes(sid) ? list.filter((x) => x !== sid) : [...list, sid]));
    };

    const handleGenerateWaveform = async () => {
        if (!id) return;
        setGeneratingWaveform(true);
        try {
            const r = await adminService.songs.generateWaveform(id);
            setCurrent((prev) => ({ ...prev, waveformPeaks: r.data.waveformPeaks }));
            toast.success(`Đã trích xuất sóng âm thật (${r.data.waveformPeaks.length} điểm)`);
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setGeneratingWaveform(false);
        }
    };

    const handleGenerateKaraoke = async () => {
        if (!id) return;
        setGeneratingKaraoke(true);
        try {
            const r = await adminService.songs.generateKaraoke(id);
            setCurrent((prev) => ({ ...prev, instrumentalAudio: r.data.instrumentalAudio }));
            toast.success('Đã tạo bản Beat Karaoke (tắt giọng ca sĩ) và lưu lên MinIO!');
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setGeneratingKaraoke(false);
        }
    };

    const onSubmit = async (e: FormEvent) => {
        e.preventDefault();
        if (!isEdit && !audio) {
            toast.error('Vui lòng chọn file âm thanh!');
            return;
        }
        const form = new FormData();
        form.append('title', title.trim());
        form.append('topicId', topicId);
        form.append('topicIds', JSON.stringify([topicId].filter(Boolean)));
        form.append('singerId', singerId);
        form.append('singerIds', JSON.stringify([singerId, ...extraSingers].filter(Boolean)));
        form.append('albumId', albumId);
        if (duration > 0) form.append('duration', String(duration));
        form.append('description', description);
        form.append('lyrics', lyrics);
        if (audio) {
            form.append('lrcLyrics', lrcForNewAudio ? lrcLyrics : '');
            if (lrcForNewAudio) form.append('lrcForNewAudio', 'true');
        } else {
            form.append('lrcLyrics', lrcLyrics);
            if (isEdit) form.append('audioVersion', String(audioVersion));
        }
        form.append('allowDownload', String(allowDownload));
        if (position) form.append('position', position);
        form.append('status', status);
        if (avatar) form.append('avatar', avatar);
        else if (removeAvatar) form.append('removeAvatar', 'true');
        if (audio) form.append('audio', audio);

        setSubmitting(true);
        setProgress(0);
        const onUploadProgress = (ev: { loaded: number; total?: number }) => {
            if (ev.total) setProgress(Math.round((ev.loaded / ev.total) * 100));
        };
        try {
            if (id) await adminService.songs.update(id, form, onUploadProgress);
            else await adminService.songs.create(form, onUploadProgress);
            toast.success(isEdit ? 'Cập nhật thành công!' : 'Thêm mới bài hát thành công!');
            navigate('/admin/songs');
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <RequirePermission permission={isEdit ? 'songs_edit' : 'songs_create'}>
            <h1 className="mb-4">{isEdit ? 'Chỉnh sửa bài hát' : 'Thêm mới bài hát'}</h1>
            <AsyncView loading={loading} error={loadError}>
                <form onSubmit={onSubmit} encType="multipart/form-data">
                    <div className="form-group">
                        <label htmlFor="title">Tiêu đề *</label>
                        <input
                            type="text"
                            className="form-control"
                            id="title"
                            name="title"
                            required
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                        />
                    </div>
                    <div className="row">
                        <div className="col-md-4">
                            <div className="form-group">
                                <label htmlFor="topic">Chủ đề *</label>
                                <select name="topicId" id="topic" className="form-control" required value={topicId} onChange={(e) => setTopicId(e.target.value)}>
                                    <option value="">-- Chọn chủ đề --</option>
                                    {options.topics.map((t) => (
                                        <option key={t._id} value={t._id}>
                                            {t.title}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        </div>
                        <div className="col-md-4">
                            <div className="form-group">
                                <label htmlFor="singer">Ca sĩ chính *</label>
                                <select name="singerId" id="singer" className="form-control" required value={singerId} onChange={(e) => setSingerId(e.target.value)}>
                                    <option value="">-- Chọn ca sĩ --</option>
                                    {options.singers.map((s) => (
                                        <option key={s._id} value={s._id}>
                                            {s.fullName}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        </div>
                        <div className="col-md-4">
                            <div className="form-group">
                                <label htmlFor="album">Album / EP (tùy chọn)</label>
                                <select name="albumId" id="album" className="form-control" value={albumId} onChange={(e) => setAlbumId(e.target.value)}>
                                    <option value="">-- Không thuộc album --</option>
                                    {options.albums.map((a) => (
                                        <option key={a._id} value={a._id}>
                                            {a.title}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        </div>
                    </div>

                    {options.singers.length > 1 && (
                        <div className="form-group">
                            <label className="d-block">Ca sĩ kết hợp (feat / song ca)</label>
                            <div className="d-flex flex-wrap">
                                {options.singers
                                    .filter((s) => s._id !== singerId)
                                    .map((s) => (
                                        <label key={s._id} className="mr-3 small">
                                            <input
                                                type="checkbox"
                                                className="mr-1"
                                                checked={extraSingers.includes(s._id)}
                                                onChange={() => toggleExtraSinger(s._id)}
                                            />
                                            {s.fullName}
                                        </label>
                                    ))}
                            </div>
                        </div>
                    )}

                    <div className="form-group">
                        <label htmlFor="desc">Mô tả</label>
                        <RichTextEditor id="desc" value={description} onChange={setDescription} />
                    </div>
                    <div className="form-group">
                        <label htmlFor="lyrics">Lời bài hát (văn bản)</label>
                        <RichTextEditor id="lyrics" value={lyrics} onChange={setLyrics} height={220} />
                    </div>
                    <div className="form-group">
                        <div className="d-flex flex-wrap align-items-center justify-content-between mb-1" style={{ gap: 8 }}>
                            <label htmlFor="lrcLyrics" className="mb-0">
                                Lời bài hát đồng bộ (định dạng LRC – tùy chọn)
                            </label>
                            {workerStatus && (
                                <span
                                    className={`badge ${workerStatus.available ? 'badge-success' : 'badge-secondary'}`}
                                    title={
                                        workerStatus.available
                                            ? `Whisper model: ${workerStatus.model || 'small'} (${workerStatus.device || 'cpu'})`
                                            : 'Chưa kết nối tới dịch vụ lrc-worker (Docker container lrc-worker)'
                                    }
                                >
                                    <i
                                        className={`fa-solid ${
                                            workerStatus.available && workerStatus.device === 'cuda'
                                                ? 'fa-bolt'
                                                : 'fa-wand-magic-sparkles'
                                        } mr-1`}
                                    />
                                    {workerStatus.available
                                        ? `AI ${workerStatus.device === 'cuda' ? 'GPU CUDA' : 'CPU'} sẵn sàng (${workerStatus.model || 'small'})`
                                        : 'AI Local chưa chạy'}
                                </span>
                            )}
                        </div>

                        {/* LRC Automation & Hybrid Studio Toolbar */}
                        <div className="lrc-toolbar p-2 mb-2 border rounded bg-light">
                            <div className="d-flex flex-wrap align-items-center" style={{ gap: 6 }}>
                                <button
                                    type="button"
                                    className="btn btn-success btn-sm"
                                    disabled={generatingLrc || lookingUpLrc}
                                    onClick={() => void handleAutoHybridLrc()}
                                    title="Kết hợp tự động: Thẻ nhúng ID3 → LRCLIB (hoặc lấy lời LRCLIB đưa vào AI căn mốc) → AI Whisper nội bộ"
                                >
                                    {generatingLrc && genLabel.includes('kết hợp') ? (
                                        <>
                                            <span className="spinner-border spinner-border-sm mr-1" />
                                            {genLabel} ({genElapsedSec}s)...
                                        </>
                                    ) : (
                                        <>
                                            <i className="fa-solid fa-wand-magic-sparkles mr-1" />
                                            Tự động kết hợp
                                        </>
                                    )}
                                </button>

                                <button
                                    type="button"
                                    className="btn btn-outline-info btn-sm"
                                    disabled={lookingUpLrc || generatingLrc}
                                    onClick={() => void handleLookupLrc()}
                                    title="Chỉ tra cứu LRC miễn phí trên kho mở LRCLIB"
                                >
                                    {lookingUpLrc ? (
                                        <span className="spinner-border spinner-border-sm mr-1" />
                                    ) : (
                                        <i className="fa-solid fa-magnifying-glass mr-1" />
                                    )}
                                    Tìm LRCLIB
                                </button>

                                <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    disabled={generatingLrc || lookingUpLrc || !studioAudioUrl}
                                    onClick={() => void handleGenerateLrcAi()}
                                    title={
                                        studioAudioUrl
                                            ? 'Chạy trực tiếp AI Whisper nội bộ từ file nhạc'
                                            : 'Chọn file âm thanh trước để tạo LRC bằng AI'
                                    }
                                >
                                    {generatingLrc && !genLabel.includes('kết hợp') ? (
                                        <>
                                            <span className="spinner-border spinner-border-sm mr-1" />
                                            {genLabel} ({genElapsedSec}s)...
                                        </>
                                    ) : (
                                        <>
                                            <i className="fa-solid fa-robot mr-1" />
                                            Chạy AI Whisper
                                        </>
                                    )}
                                </button>

                                <button
                                    type="button"
                                    className="btn btn-outline-primary btn-sm"
                                    disabled={!studioAudioUrl || generatingLrc}
                                    onClick={() => {
                                        setStudioReviewOnly(false);
                                        setStudioOpen(true);
                                    }}
                                    title="Mở Studio nghe nhạc để tinh chỉnh / nhấn Space căn từng câu"
                                >
                                    <i className="fa-solid fa-stopwatch mr-1" />
                                    Studio tinh chỉnh
                                </button>

                                <button
                                    type="button"
                                    className="btn btn-outline-secondary btn-sm"
                                    disabled={generatingLrc}
                                    onClick={() => lrcFileInputRef.current?.click()}
                                >
                                    <i className="fa-solid fa-file-import mr-1" />
                                    Nhập .lrc
                                </button>
                                <input
                                    ref={lrcFileInputRef}
                                    type="file"
                                    accept=".lrc,.txt"
                                    className="d-none"
                                    onChange={handleImportLrcFile}
                                />

                                <button
                                    type="button"
                                    className="btn btn-outline-secondary btn-sm"
                                    disabled={!lrcLyrics.trim()}
                                    onClick={handleExportLrcFile}
                                >
                                    <i className="fa-solid fa-file-export mr-1" />
                                    Xuất .lrc
                                </button>
                            </div>

                            {/* AI Vietnamese tuning controls */}
                            <div className="d-flex flex-wrap align-items-center mt-2 pt-2 border-top" style={{ gap: 10 }}>
                                <select
                                    className="form-control form-control-sm"
                                    style={{ width: 'auto' }}
                                    value={lrcLang}
                                    disabled={generatingLrc}
                                    onChange={(e) => setLrcLang(e.target.value)}
                                    aria-label="Ngôn ngữ AI nhận diện"
                                >
                                    <option value="">Ngôn ngữ: Tự động (ưu tiên TV)</option>
                                    <option value="vi">Tiếng Việt</option>
                                    <option value="en">English</option>
                                    <option value="ja">日本語</option>
                                    <option value="ko">한국어</option>
                                </select>

                                <select
                                    className="form-control form-control-sm"
                                    style={{ width: 'auto' }}
                                    value={lrcAligner}
                                    disabled={generatingLrc || !alignWithLyrics}
                                    onChange={(e) => setLrcAligner(e.target.value as LrcAlignerType)}
                                    aria-label="Bộ căn lời"
                                    title="CTC MMS-FA căn theo từng âm tiết tiếng Việt trên stem vocal, đánh dấu chính xác dòng thiếu/mơ hồ"
                                >
                                    <option value="ctc">Căn lời: CTC âm tiết TV (MMS-FA)</option>
                                    <option value="whisper">Căn lời: Whisper DTW (stable-ts)</option>
                                </select>

                                <select
                                    className="form-control form-control-sm"
                                    style={{ width: 'auto' }}
                                    value={lrcModel}
                                    disabled={generatingLrc}
                                    onChange={(e) => setLrcModel(e.target.value)}
                                    aria-label="Model AI Whisper"
                                    title="Dùng khi tự chép lời hoặc khi chọn bộ căn Whisper DTW"
                                >
                                    <option value="">Whisper: Mặc định ({workerStatus?.defaultModel || 'small'})</option>
                                    <option value="small">small — Nhanh (~460MB)</option>
                                    <option value="large-v3-turbo">large-v3-turbo — Chuẩn tiếng Việt (~830MB)</option>
                                    <option value="medium">medium — Chính xác cao (~1.5GB)</option>
                                </select>

                                <label className="small mb-0 text-muted d-flex align-items-center" style={{ gap: 6 }}>
                                    <input
                                        type="checkbox"
                                        checked={alignWithLyrics}
                                        disabled={generatingLrc}
                                        onChange={(e) => setAlignWithLyrics(e.target.checked)}
                                    />
                                    <span>
                                        Căn theo <b>Lời văn bản</b> (giữ chính tả 100%)
                                    </span>
                                </label>

                                <label className="small mb-0 text-muted d-flex align-items-center" style={{ gap: 6 }}>
                                    <input
                                        type="checkbox"
                                        checked={vocalEnhance}
                                        disabled={generatingLrc}
                                        onChange={(e) => setVocalEnhance(e.target.checked)}
                                    />
                                    <span>Lọc giọng hát (giảm beat/bass)</span>
                                </label>
                            </div>

                            {generatingLrc && (
                                <div className="small text-primary mt-2">
                                    Đang xử lý âm thanh bằng AI Whisper nội bộ... Nếu chọn model mới lần đầu, hệ thống sẽ tự tải và cache vào Docker volume.
                                </div>
                            )}

                            {lastLrcReport && !generatingLrc && (
                                <div className="d-flex flex-wrap align-items-center justify-content-between mt-2 pt-2 border-top small" style={{ gap: 8 }}>
                                    <div className="text-muted">
                                        {lastLrcReport.mode === 'align' && typeof lastLrcReport.matchRate === 'number' ? (
                                            <span>
                                                <b>Tự động ({lastLrcReport.aligner || lastLrcReport.model || 'ctc'})</b>: chắc chắn{' '}
                                                <b className="text-success">
                                                    {lastLrcReport.alignedLines ?? lastLrcReport.matchedLines}/
                                                    {lastLrcReport.totalLines ?? lastLrcReport.segments}
                                                </b>{' '}
                                                ({lastLrcReport.matchRate}%)
                                                {' · '}mơ hồ <b>{lastLrcReport.ambiguousLines ?? 0}</b>
                                                {' · '}thiếu mốc <b className={(lastLrcReport.missingLines ?? 0) > 0 ? 'text-danger' : ''}>{lastLrcReport.missingLines ?? 0}</b>
                                                {' · '}cần duyệt <b>{lastLrcReport.needsReviewRate ?? 0}%</b>
                                            </span>
                                        ) : lastLrcReport.mode === 'transcribe' ? (
                                            <span>
                                                <b>Tự chép lời ({lastLrcReport.model || 'whisper'})</b>: {lastLrcReport.segments} câu
                                                {' · '}chưa đối chiếu lời gốc (cần rà soát trong Studio)
                                            </span>
                                        ) : lastLrcReport.steps && lastLrcReport.steps.length > 0 ? (
                                            <span>{lastLrcReport.steps.join(' → ')}</span>
                                        ) : (
                                            <span>Đã nạp {lastLrcReport.segments} câu LRC (nguồn ngoài — chưa đối chiếu âm học)</span>
                                        )}
                                        {postReviewSummary && (
                                            <div className="text-success mt-1">
                                                <i className="fa-solid fa-circle-check mr-1" />
                                                <b>Sau duyệt Studio</b>: {postReviewSummary.stampedCount}/{postReviewSummary.totalLines} câu có mốc
                                                {postReviewSummary.resolvedReviewCount > 0
                                                    ? ` · đã duyệt ${postReviewSummary.resolvedReviewCount} câu`
                                                    : ''}
                                                {postReviewSummary.missingCount > 0
                                                    ? ` · còn ${postReviewSummary.missingCount} câu thiếu mốc`
                                                    : ' · không còn câu thiếu mốc'}
                                            </div>
                                        )}
                                    </div>
                                    {((lastLrcReport.needsReviewCount ?? lastLrcReport.lowConfidenceIndices?.length ?? 0) > 0) &&
                                        studioAudioUrl && (
                                            <button
                                                type="button"
                                                className="btn btn-warning btn-sm py-0 px-2"
                                                onClick={() => {
                                                    setStudioReviewOnly(true);
                                                    setStudioOpen(true);
                                                }}
                                            >
                                                <i className="fa-solid fa-sliders mr-1" />
                                                Duyệt {lastLrcReport.needsReviewCount ?? lastLrcReport.lowConfidenceIndices?.length} dòng
                                                {(lastLrcReport.missingLines ?? 0) > 0 || (lastLrcReport.ambiguousLines ?? 0) > 0
                                                    ? ` (${lastLrcReport.missingLines ?? 0} thiếu · ${lastLrcReport.ambiguousLines ?? 0} mơ hồ)`
                                                    : ''}{' '}
                                                trong Studio
                                            </button>
                                        )}
                                </div>
                            )}
                        </div>

                        <textarea
                            id="lrcLyrics"
                            className="form-control font-monospace"
                            rows={6}
                            placeholder={'[00:05.00] Câu hát đầu tiên\n[00:12.50] Câu hát thứ hai'}
                            value={lrcLyrics}
                            onChange={(e) => {
                                setLrcLyrics(e.target.value);
                                if (audio) setLrcForNewAudio(true);
                            }}
                        />
                    </div>
                    <ImageUpload
                        label="Hình ảnh"
                        file={avatar}
                        currentUrl={removeAvatar ? undefined : current.avatar}
                        onChange={(f) => {
                            setAvatar(f);
                            if (f) setRemoveAvatar(false);
                        }}
                    />
                    {current.avatar && !avatar && !removeAvatar && (
                        <button type="button" className="btn btn-outline-danger btn-sm mb-3" onClick={() => setRemoveAvatar(true)}>
                            Gỡ ảnh bìa hiện tại
                        </button>
                    )}

                    <AudioUpload
                        label={`Âm thanh ${duration > 0 ? `(Thời lượng: ${formatTime(duration)})` : ''} ${parsing ? '— Đang đọc metadata...' : ''}`}
                        file={audio}
                        currentUrl={current.audio}
                        required={!isEdit}
                        onChange={(f) => void onSelectAudio(f)}
                    />

                    {isEdit && current.audio && (
                        <div className="p-3 mb-3 border rounded bg-light">
                            <div className="d-flex flex-wrap align-items-center justify-content-between mb-2" style={{ gap: 8 }}>
                                <div>
                                    <strong>
                                        <i className="fa-solid fa-wave-square text-success mr-2" />
                                        Sóng âm (Waveform) & Beat Karaoke (Tắt giọng hát)
                                    </strong>
                                    <div className="small text-muted">
                                        {current.waveformPeaks?.length
                                            ? `Đã có sóng âm thực tế (${current.waveformPeaks.length} điểm)`
                                            : 'Chưa có dữ liệu sóng âm — bấm nút bên cạnh để trích xuất bằng FFmpeg'}
                                    </div>
                                </div>
                                <div className="d-flex flex-wrap" style={{ gap: 8 }}>
                                    <button
                                        type="button"
                                        className="btn btn-outline-success btn-sm"
                                        disabled={generatingWaveform || generatingKaraoke}
                                        onClick={() => void handleGenerateWaveform()}
                                    >
                                        {generatingWaveform ? (
                                            <span className="spinner-border spinner-border-sm mr-1" />
                                        ) : (
                                            <i className="fa-solid fa-wave-square mr-1" />
                                        )}
                                        {current.waveformPeaks?.length ? 'Tạo lại Waveform' : 'Tạo sóng âm Waveform'}
                                    </button>
                                    <button
                                        type="button"
                                        className="btn btn-outline-primary btn-sm"
                                        disabled={generatingKaraoke || generatingWaveform}
                                        onClick={() => void handleGenerateKaraoke()}
                                    >
                                        {generatingKaraoke ? (
                                            <span className="spinner-border spinner-border-sm mr-1" />
                                        ) : (
                                            <i className="fa-solid fa-microphone-slash mr-1" />
                                        )}
                                        {current.instrumentalAudio ? 'Tạo lại Beat Karaoke' : 'Tạo bản Beat Karaoke'}
                                    </button>
                                </div>
                            </div>
                            {current.instrumentalAudio && (
                                <div className="mt-2 pt-2 border-top">
                                    <div className="small text-success font-weight-bold mb-1">
                                        <i className="fa-solid fa-circle-check mr-1" />
                                        Bản Beat Karaoke (không lời) đã sẵn sàng:
                                    </div>
                                    <audio controls src={current.instrumentalAudio} preload="metadata" className="w-100" />
                                </div>
                            )}
                        </div>
                    )}

                    <div className="row">
                        <div className="col-md-4">
                            <div className="form-group">
                                <label htmlFor="position">Vị trí</label>
                                <input
                                    type="number"
                                    className="form-control"
                                    id="position"
                                    name="position"
                                    placeholder="Tự động tăng"
                                    min={1}
                                    value={position}
                                    onChange={(e) => setPosition(e.target.value)}
                                />
                            </div>
                        </div>
                        <div className="col-md-8 d-flex align-items-center">
                            <div className="form-group form-check mb-0">
                                <input
                                    id="allowDownload"
                                    type="checkbox"
                                    className="form-check-input"
                                    checked={allowDownload}
                                    onChange={(e) => setAllowDownload(e.target.checked)}
                                />
                                <label htmlFor="allowDownload" className="form-check-label">
                                    Cho phép người nghe tải xuống file âm thanh
                                </label>
                            </div>
                        </div>
                    </div>

                    <StatusRadios value={status} onChange={setStatus} />
                    {submitting && progress > 0 && (
                        <div className="progress mb-3" style={{ height: 20 }}>
                            <div className="progress-bar progress-bar-striped progress-bar-animated" style={{ width: `${progress}%` }}>
                                {progress < 100 ? `Đang tải lên ${progress}%` : 'Đang lưu lên MinIO...'}
                            </div>
                        </div>
                    )}
                    <div className="form-group">
                        <button type="submit" className="btn btn-primary" disabled={submitting}>
                            {submitting && <span className="spinner-border spinner-border-sm mr-2" />}
                            {isEdit ? 'Cập nhật' : 'Thêm bài hát'}
                        </button>
                        <Link to="/admin/songs" className="btn btn-secondary ml-2">
                            Quay lại
                        </Link>
                    </div>
                </form>
                {studioOpen && studioAudioUrl && (
                    <LrcStudioModal
                        audioUrl={studioAudioUrl}
                        initialLyricsHtml={lyrics}
                        initialLrc={lrcLyrics}
                        flaggedIndices={lastLrcReport?.reviewIndices ?? lastLrcReport?.lowConfidenceIndices}
                        lineReports={lastLrcReport?.lines}
                        initialReviewOnly={studioReviewOnly}
                        onApply={(nextLrc, reviewSummary) => {
                            setLrcLyrics(nextLrc);
                            if (audio) setLrcForNewAudio(true);
                            if (reviewSummary) setPostReviewSummary(reviewSummary);
                            toast.success('Đã áp dụng LRC từ Studio!');
                        }}
                        onClose={() => setStudioOpen(false)}
                    />
                )}
            </AsyncView>
        </RequirePermission>
    );
}

// ===================== Detail =====================
export function SongDetailAdminPage() {
    const { id = '' } = useParams();
    const { data: song, loading, error, reload } = useFetch(() => adminService.songs.detail(id), [id]);
    usePageTitle(song?.title || 'Chi tiết bài hát');

    return (
        <RequirePermission permission="songs_view">
            <AsyncView loading={loading} error={error} onRetry={reload}>
                {song && (
                    <div className="account-detail-container">
                        <h1 className="mb-4">{song.title}</h1>
                        {song.avatar && <img src={song.avatar} alt={song.title} style={{ maxWidth: 240 }} className="mb-3" />}
                        {song.audio && <audio controls src={song.audio} preload="metadata" className="d-block mb-3" />}
                        <p>
                            Trạng thái: <StatusBadge status={song.status} />
                        </p>
                        <p>
                            Thời lượng: <b>{song.duration ? formatTime(song.duration) : '—'}</b> · Lượt thích: <b>{song.like}</b> · Lượt nghe:{' '}
                            <b>{song.listen}</b> · Vị trí: <b>{song.position}</b>
                        </p>
                        {song.description && (
                            <>
                                <h5>Mô tả</h5>
                                <SafeHtml html={song.description} />
                            </>
                        )}
                        {song.lyrics && (
                            <>
                                <h5>Lời bài hát</h5>
                                <SafeHtml html={song.lyrics} />
                            </>
                        )}
                        <div className="action-buttons mt-3">
                            <Link to={`/admin/songs/edit/${song._id}`} className="btn btn-warning">
                                <i className="fa fa-edit mr-2" />
                                Chỉnh sửa
                            </Link>
                            <Link to="/admin/songs" className="btn btn-secondary ml-2">
                                Quay lại
                            </Link>
                        </div>
                    </div>
                )}
            </AsyncView>
        </RequirePermission>
    );
}
