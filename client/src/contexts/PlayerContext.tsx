import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
} from 'react';
import type { SingerBrief, SingerDTO, SongDTO } from '@shared/types/api';
import { musicService } from '../services/music.service';

export type RepeatMode = 'off' | 'all' | 'one';
export type SleepMode = 'off' | 'end' | number;
export type EqPresetKey = 'flat' | 'bass' | 'pop' | 'rock' | 'vocal' | 'acoustic';

export const EQ_BANDS: ReadonlyArray<{ freq: number; label: string; type: BiquadFilterType }> = [
    { freq: 60, label: '60 Hz', type: 'lowshelf' },
    { freq: 230, label: '230 Hz', type: 'peaking' },
    { freq: 910, label: '910 Hz', type: 'peaking' },
    { freq: 3600, label: '3.6 kHz', type: 'peaking' },
    { freq: 14000, label: '14 kHz', type: 'highshelf' },
];

export const EQ_PRESETS: Record<EqPresetKey, number[]> = {
    flat: [0, 0, 0, 0, 0],
    bass: [8, 5, 0, 1, 2],
    pop: [-1, 3, 5, 3, -1],
    rock: [5, 2, -2, 3, 6],
    vocal: [-3, -1, 5, 4, 1],
    acoustic: [3, 2, 1, 3, 4],
};

export interface PlayerTrack {
    _id: string;
    title: string;
    slug?: string;
    audio: string;
    avatar?: string;
    singerName?: string;
    singerSlug?: string;
    duration?: number;
    lrcLyrics?: string;
    instrumentalAudio?: string;
    waveformPeaks?: number[];
}

export const toTrack = (
    song: Pick<SongDTO, '_id' | 'title' | 'slug' | 'audio' | 'avatar' | 'duration'> & {
        lrcLyrics?: string;
        instrumentalAudio?: string;
        waveformPeaks?: number[];
    },
    singer?: Pick<SingerDTO | SingerBrief, 'fullName' | 'slug'> | null
): PlayerTrack | null =>
    song.audio
        ? {
              _id: song._id,
              title: song.title,
              slug: song.slug,
              audio: song.audio,
              avatar: song.avatar,
              singerName: singer?.fullName,
              singerSlug: singer?.slug,
              duration: song.duration,
              lrcLyrics: song.lrcLyrics,
              instrumentalAudio: song.instrumentalAudio,
              waveformPeaks: song.waveformPeaks,
          }
        : null;

interface PlayerContextValue {
    queue: PlayerTrack[];
    index: number;
    current: PlayerTrack | null;
    isPlaying: boolean;
    buffering: boolean;
    error: string | null;
    volume: number;
    muted: boolean;
    shuffle: boolean;
    repeat: RepeatMode;
    queueOpen: boolean;
    nowPlayingOpen: boolean;
    eqPreset: EqPresetKey | 'custom';
    eqGains: number[];
    playbackRate: number;
    sleepMode: SleepMode;
    sleepRemainingSec: number | null;
    karaokeMode: boolean;
    /** false khi nguồn âm thanh là cross-origin → EQ/visualizer (Web Audio) không dùng được */
    audioFxAvailable: boolean;
    getAnalyser: () => AnalyserNode | null;
    setEqPreset: (preset: EqPresetKey) => void;
    setEqBandGain: (bandIdx: number, gain: number) => void;
    setPlaybackRate: (rate: number) => void;
    setSleepTimer: (mode: SleepMode) => void;
    toggleKaraokeMode: () => void;
    playTrack: (track: PlayerTrack, queue?: PlayerTrack[], startAt?: number, opts?: PlayTrackOptions) => void;
    enqueue: (track: PlayerTrack) => void;
    playNext: (track: PlayerTrack) => void;
    removeFromQueue: (idx: number) => void;
    moveQueueItem: (from: number, to: number) => void;
    clearQueue: () => void;
    jumpTo: (idx: number) => void;
    toggle: () => void;
    play: () => void;
    pause: () => void;
    next: () => void;
    prev: () => void;
    seek: (time: number) => void;
    setVolume: (volume: number) => void;
    toggleMute: () => void;
    toggleShuffle: () => void;
    cycleRepeat: () => void;
    toggleQueueDrawer: () => void;
    setQueueOpen: (open: boolean) => void;
    toggleNowPlaying: () => void;
    setNowPlayingOpen: (open: boolean) => void;
    onListened: (cb: (songId: string, listen: number) => void) => () => void;
}

interface ProgressValue {
    currentTime: number;
    duration: number;
}

export interface PlayTrackOptions {
    /** Bắt đầu phát ngay bằng bản Beat Karaoke (nếu bài có instrumentalAudio) */
    karaoke?: boolean;
}

/** URL tương đối hoặc cùng origin → được phép dùng Web Audio (CORS) */
const isSameOriginUrl = (url: string): boolean => {
    if (!url) return false;
    try {
        return new URL(url, window.location.href).origin === window.location.origin;
    } catch {
        return false;
    }
};

const createAudioElement = (): HTMLAudioElement => {
    const audio = new Audio();
    audio.preload = 'metadata';
    return audio;
};

/** Số bài tối đa lưu vào localStorage (cửa sổ quanh bài đang phát) */
const PERSIST_QUEUE_WINDOW = 100;
/** Ngưỡng phát thật để tính 1 lượt nghe: min(30s, 50% thời lượng) */
const listenThreshold = (duration: number): number =>
    duration > 0 && Number.isFinite(duration) ? Math.min(30, duration * 0.5) : 30;

/** Phím tắt toàn cục không được cướp phím của các control có tương tác bàn phím riêng (WCAG 2.1.1) */
const INTERACTIVE_SELECTOR =
    'button, a, input, textarea, select, [role="button"], [role="tab"], [role="slider"], [role="dialog"], [role="menu"], [role="listbox"], .cmd-modal, [contenteditable=""], [contenteditable="true"]';

const PlayerContext = createContext<PlayerContextValue | null>(null);
const ProgressContext = createContext<ProgressValue>({ currentTime: 0, duration: 0 });

const VOLUME_KEY = 'music-app.volume';
const STATE_KEY = 'music-app.player-state';

interface PersistedState {
    queue: PlayerTrack[];
    index: number;
    currentTime: number;
    shuffle: boolean;
    repeat: RepeatMode;
}

const loadPersisted = (): Partial<PersistedState> => {
    try {
        const raw = localStorage.getItem(STATE_KEY);
        if (!raw) return {};
        return JSON.parse(raw) as Partial<PersistedState>;
    } catch {
        return {};
    }
};

/**
 * Global Audio Player nâng cấp:
 * - Một HTMLAudioElement duy nhất ở ClientLayout → nhạc phát liên tục khi đổi trang.
 * - Shuffle, Repeat (off/all/one), Queue Drawer (thêm/xóa/sắp xếp/phát tiếp).
 * - Lưu phiên nghe vào localStorage (F5 giữ lại bài & vị trí giây).
 * - Tự đếm lượt nghe sau 30s phát thật (hoặc khi hết bài nếu ngắn hơn 30s), chỉ 1 lần/lượt phát.
 * - Auto-play bài liên quan khi hết hàng đợi.
 * - Phím tắt: Space, ArrowLeft/Right (±5s), ArrowUp/Down (volume), M (mute).
 */
export function PlayerProvider({ children }: { children: ReactNode }) {
    const saved = useRef(loadPersisted()).current;

    const audioRef = useRef<HTMLAudioElement | null>(null);
    const audioCtxRef = useRef<AudioContext | null>(null);
    const analyserRef = useRef<AnalyserNode | null>(null);
    const eqNodesRef = useRef<BiquadFilterNode[]>([]);
    const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);

    if (!audioRef.current && typeof Audio !== 'undefined') {
        audioRef.current = createAudioElement();
    }

    const [audioFxAvailable, setAudioFxAvailable] = useState(true);

    /**
     * Gán src cho audio: chỉ đặt crossOrigin="anonymous" với URL cùng origin (Web Audio cần CORS).
     * URL ngoài → bỏ thuộc tính để vẫn phát được (EQ/visualizer tắt). Nếu đã nối MediaElementSource
     * thì giữ crossOrigin (nếu bỏ, Web Audio sẽ xuất ra im lặng với media không CORS).
     */
    const assignSrc = useCallback((audio: HTMLAudioElement, url: string) => {
        const sameOrigin = isSameOriginUrl(url);
        if (sameOrigin || sourceNodeRef.current) audio.crossOrigin = 'anonymous';
        else audio.removeAttribute('crossorigin');
        audio.src = url;
        setAudioFxAvailable(sameOrigin);
    }, []);

    const [eqPreset, setEqPresetState] = useState<EqPresetKey | 'custom'>(() => {
        try {
            const saved = JSON.parse(localStorage.getItem('music-app.eq') || '{}') as { preset?: EqPresetKey | 'custom' };
            return saved.preset || 'flat';
        } catch {
            return 'flat';
        }
    });
    const [eqGains, setEqGains] = useState<number[]>(() => {
        try {
            const saved = JSON.parse(localStorage.getItem('music-app.eq') || '{}') as { gains?: number[] };
            return Array.isArray(saved.gains) && saved.gains.length === 5 ? saved.gains : [0, 0, 0, 0, 0];
        } catch {
            return [0, 0, 0, 0, 0];
        }
    });
    const eqGainsRef = useRef(eqGains);
    eqGainsRef.current = eqGains;

    const ensureAnalyser = useCallback((): AnalyserNode | null => {
        const audio = audioRef.current;
        if (!audio || typeof window === 'undefined') return null;
        if (analyserRef.current) {
            if (audioCtxRef.current?.state === 'suspended') {
                void audioCtxRef.current.resume().catch(() => undefined);
            }
            return analyserRef.current;
        }
        try {
            const Ctx =
                window.AudioContext ||
                (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
            if (!Ctx) return null;
            const ctx = new Ctx();
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 128;
            analyser.smoothingTimeConstant = 0.8;
            const src = ctx.createMediaElementSource(audio);

            // Tạo chuỗi 5-Band EQ BiquadFilterNode: source → EQ[0..4] → analyser → destination
            const filters = EQ_BANDS.map((band, i) => {
                const f = ctx.createBiquadFilter();
                f.type = band.type;
                f.frequency.value = band.freq;
                f.Q.value = 1.0;
                f.gain.value = eqGainsRef.current[i] ?? 0;
                return f;
            });

            let node: AudioNode = src;
            for (const f of filters) {
                node.connect(f);
                node = f;
            }
            node.connect(analyser);
            analyser.connect(ctx.destination);

            audioCtxRef.current = ctx;
            analyserRef.current = analyser;
            eqNodesRef.current = filters;
            sourceNodeRef.current = src;
            return analyser;
        } catch {
            return null;
        }
    }, []);

    const [queue, setQueue] = useState<PlayerTrack[]>(() => (Array.isArray(saved.queue) ? saved.queue : []));
    const [index, setIndex] = useState<number>(() =>
        typeof saved.index === 'number' && Array.isArray(saved.queue) && saved.index < saved.queue.length ? saved.index : -1
    );
    const [isPlaying, setIsPlaying] = useState(false);
    const [buffering, setBuffering] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [shuffle, setShuffle] = useState<boolean>(() => !!saved.shuffle);
    const [repeat, setRepeat] = useState<RepeatMode>(() =>
        saved.repeat === 'all' || saved.repeat === 'one' ? saved.repeat : 'off'
    );
    const [queueOpen, setQueueOpen] = useState(false);
    const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
    const [playbackRate, setPlaybackRateState] = useState(1);
    const [sleepMode, setSleepMode] = useState<SleepMode>('off');
    const [sleepEndAt, setSleepEndAt] = useState<number | null>(null);
    const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
    const [karaokeMode, setKaraokeMode] = useState(false);
    const sleepModeRef = useRef<SleepMode>('off');
    sleepModeRef.current = sleepMode;
    const karaokeModeRef = useRef(false);
    karaokeModeRef.current = karaokeMode;
    const [volume, setVolumeState] = useState<number>(() => {
        const v = Number(localStorage.getItem(VOLUME_KEY));
        return Number.isFinite(v) && v >= 0 && v <= 1 && localStorage.getItem(VOLUME_KEY) !== null ? v : 0.8;
    });
    const [muted, setMuted] = useState(false);
    const [progress, setProgress] = useState<ProgressValue>({
        currentTime: typeof saved.currentTime === 'number' ? saved.currentTime : 0,
        duration: 0,
    });

    const listenersRef = useRef(new Set<(songId: string, listen: number) => void>());
    const listenReportedForRef = useRef<string | null>(null);
    /** Số giây đã phát thật của lượt phát hiện tại (không tính tua/seek) */
    const playedSecondsRef = useRef(0);
    const lastTimeRef = useRef<number | null>(null);
    const seekingRef = useRef(false);
    const listenRetryAtRef = useRef(0);
    const resetListenTracking = useCallback(() => {
        listenReportedForRef.current = null;
        playedSecondsRef.current = 0;
        lastTimeRef.current = null;
        listenRetryAtRef.current = 0;
    }, []);
    const pendingSeekRef = useRef<number | null>(null);
    const refreshedTrackRef = useRef<string | null>(null);
    const stateRef = useRef({ queue, index, shuffle, repeat, volume, muted });
    stateRef.current = { queue, index, shuffle, repeat, volume, muted };

    const current = index >= 0 && index < queue.length ? queue[index] : null;

    // Khôi phục audio.src sau F5 (giữ trạng thái paused, sẵn sàng bấm play)
    useEffect(() => {
        const audio = audioRef.current;
        if (!audio || !current || audio.src) return;
        assignSrc(audio, current.audio);
        if (typeof saved.currentTime === 'number' && saved.currentTime > 0) {
            pendingSeekRef.current = saved.currentTime;
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Lưu phiên vào localStorage (throttle ~2s qua timeupdate + ngay khi đổi bài/mode)
    const lastPersistRef = useRef(0);
    const persistState = useCallback((force = false) => {
        const now = Date.now();
        if (!force && now - lastPersistRef.current < 2000) return;
        lastPersistRef.current = now;
        try {
            const { queue: q, index: i, shuffle: sh, repeat: rp } = stateRef.current;
            // Lưu cửa sổ tối đa 100 bài quanh bài đang phát (không cắt mất bài hiện tại khi index > 100)
            const start =
                i >= 0 ? Math.max(0, Math.min(i - Math.floor(PERSIST_QUEUE_WINDOW / 3), q.length - PERSIST_QUEUE_WINDOW)) : 0;
            const windowed = q.slice(start, start + PERSIST_QUEUE_WINDOW);
            const data: PersistedState = {
                queue: windowed,
                index: i >= 0 ? i - start : -1,
                currentTime: audioRef.current?.currentTime || 0,
                shuffle: sh,
                repeat: rp,
            };
            localStorage.setItem(STATE_KEY, JSON.stringify(data));
        } catch {
            // ignore storage quota errors
        }
    }, []);

    useEffect(() => {
        persistState(true);
    }, [queue, index, shuffle, repeat, persistState]);

    const reportListenOnce = useCallback((track: PlayerTrack | null) => {
        if (!track || listenReportedForRef.current === track._id) return;
        if (Date.now() < listenRetryAtRef.current) return;
        listenReportedForRef.current = track._id;
        musicService
            .listen(track._id)
            .then((r) => listenersRef.current.forEach((cb) => cb(track._id, r.data.listen)))
            .catch(() => {
                // API lỗi → cho phép gửi lại (sau 15s để không spam theo mỗi timeupdate)
                if (listenReportedForRef.current === track._id) {
                    listenReportedForRef.current = null;
                    listenRetryAtRef.current = Date.now() + 15_000;
                }
            });
    }, []);

    const safePlay = useCallback(() => {
        const audio = audioRef.current;
        if (!audio || !audio.src) return;
        // Chỉ khởi tạo Web Audio analyser cho media same-origin (/media/*) để tránh lỗi CORS với URL ngoài
        if (audio.src.startsWith(window.location.origin) || audio.src.startsWith('/')) {
            ensureAnalyser();
        }
        audio.play().catch((err: unknown) => {
            if (err instanceof DOMException && err.name === 'NotAllowedError') {
                setIsPlaying(false);
                return;
            }
            if (err instanceof DOMException && err.name === 'AbortError') return;
            setError('Không phát được bài hát');
        });
    }, [ensureAnalyser]);

    const loadIndex = useCallback(
        (nextQueue: PlayerTrack[], nextIndex: number, startAt?: number) => {
            const audio = audioRef.current;
            const track = nextQueue[nextIndex];
            if (!audio || !track) return;
            setError(null);
            resetListenTracking();
            const useKaraoke = karaokeModeRef.current && !!track.instrumentalAudio;
            if (!useKaraoke && karaokeModeRef.current) {
                karaokeModeRef.current = false;
                setKaraokeMode(false);
            }
            const targetSrc = useKaraoke ? track.instrumentalAudio! : track.audio;
            const sameSrc = audio.src === targetSrc || audio.src.endsWith(targetSrc);
            if (!sameSrc) {
                assignSrc(audio, targetSrc);
                pendingSeekRef.current = startAt && startAt > 0 ? startAt : null;
                audio.currentTime = 0;
                setProgress({ currentTime: startAt || 0, duration: track.duration || 0 });
            } else if (startAt && startAt > 0) {
                audio.currentTime = startAt;
            }
            safePlay();
        },
        [safePlay, assignSrc, resetListenTracking]
    );

    const playTrack = useCallback(
        (track: PlayerTrack, nextQueue?: PlayerTrack[], startAt?: number, opts?: PlayTrackOptions) => {
            const { queue: q, index: i } = stateRef.current;
            let newQueue = q;
            let newIndex: number;

            if (nextQueue && nextQueue.length) {
                newQueue = nextQueue;
                newIndex = Math.max(0, nextQueue.findIndex((t) => t._id === track._id));
                if (nextQueue[newIndex]?._id !== track._id) {
                    newQueue = [track, ...nextQueue];
                    newIndex = 0;
                }
            } else {
                const existing = q.findIndex((t) => t._id === track._id);
                if (existing >= 0) {
                    newIndex = existing;
                } else {
                    newQueue = [...q.slice(0, i + 1), track, ...q.slice(i + 1)];
                    newIndex = i + 1;
                }
            }

            setQueue(newQueue);
            setIndex(newIndex);
            // Đặt chế độ Karaoke TRƯỚC khi loadIndex để chọn đúng nguồn (instrumental) của bài mới
            if (opts?.karaoke !== undefined) {
                const wantKaraoke = opts.karaoke && !!track.instrumentalAudio;
                karaokeModeRef.current = wantKaraoke;
                setKaraokeMode(wantKaraoke);
            }
            loadIndex(newQueue, newIndex, startAt);
        },
        [loadIndex]
    );

    const enqueue = useCallback(
        (track: PlayerTrack) => {
            const { queue: q, index: i } = stateRef.current;
            if (q.length === 0 || i < 0) {
                playTrack(track, [track]);
                return;
            }
            if (q.some((t) => t._id === track._id)) return;
            setQueue([...q, track]);
        },
        [playTrack]
    );

    const playNext = useCallback(
        (track: PlayerTrack) => {
            const { queue: q, index: i } = stateRef.current;
            if (q.length === 0 || i < 0) {
                playTrack(track, [track]);
                return;
            }
            const currentId = q[i]?._id;
            // Chính bài đang phát → không làm gì (tránh lệch chỉ số hàng đợi)
            if (currentId === track._id) return;
            const filtered = q.filter((t) => t._id !== track._id);
            const newCurrentIdx = Math.max(0, filtered.findIndex((t) => t._id === currentId));
            const nextQueue = [...filtered.slice(0, newCurrentIdx + 1), track, ...filtered.slice(newCurrentIdx + 1)];
            setQueue(nextQueue);
            setIndex(newCurrentIdx);
        },
        [playTrack]
    );

    const removeFromQueue = useCallback(
        (idx: number) => {
            const { queue: q, index: i } = stateRef.current;
            if (idx < 0 || idx >= q.length) return;
            const nextQueue = q.filter((_, k) => k !== idx);
            if (nextQueue.length === 0) {
                audioRef.current?.pause();
                if (audioRef.current) audioRef.current.src = '';
                setQueue([]);
                setIndex(-1);
                setIsPlaying(false);
                return;
            }
            if (idx < i) {
                setQueue(nextQueue);
                setIndex(i - 1);
            } else if (idx === i) {
                const nextIdx = Math.min(i, nextQueue.length - 1);
                setQueue(nextQueue);
                setIndex(nextIdx);
                loadIndex(nextQueue, nextIdx);
            } else {
                setQueue(nextQueue);
            }
        },
        [loadIndex]
    );

    const moveQueueItem = useCallback((from: number, to: number) => {
        const { queue: q, index: i } = stateRef.current;
        if (from === to || from < 0 || to < 0 || from >= q.length || to >= q.length) return;
        const copy = [...q];
        const [moved] = copy.splice(from, 1);
        copy.splice(to, 0, moved);
        let nextIndex = i;
        if (i === from) nextIndex = to;
        else if (from < i && to >= i) nextIndex = i - 1;
        else if (from > i && to <= i) nextIndex = i + 1;
        setQueue(copy);
        setIndex(nextIndex);
    }, []);

    const clearQueue = useCallback(() => {
        audioRef.current?.pause();
        if (audioRef.current) audioRef.current.src = '';
        setQueue([]);
        setIndex(-1);
        setIsPlaying(false);
        setProgress({ currentTime: 0, duration: 0 });
    }, []);

    const jumpTo = useCallback(
        (idx: number) => {
            const { queue: q } = stateRef.current;
            if (idx < 0 || idx >= q.length) return;
            setIndex(idx);
            loadIndex(q, idx);
        },
        [loadIndex]
    );

    const play = useCallback(() => safePlay(), [safePlay]);
    const pause = useCallback(() => audioRef.current?.pause(), []);
    const toggle = useCallback(() => {
        const audio = audioRef.current;
        if (!audio) return;
        if (audio.paused) safePlay();
        else audio.pause();
    }, [safePlay]);

    const pickNextIndex = useCallback((): number => {
        const { queue: q, index: i, shuffle: sh, repeat: rp } = stateRef.current;
        if (q.length === 0) return -1;
        if (sh && q.length > 1) {
            let nextIdx = i;
            while (nextIdx === i) nextIdx = Math.floor(Math.random() * q.length);
            return nextIdx;
        }
        if (i + 1 < q.length) return i + 1;
        if (rp === 'all') return 0;
        return -1;
    }, []);

    const next = useCallback(() => {
        const { queue: q } = stateRef.current;
        const nextIdx = pickNextIndex();
        if (nextIdx >= 0) {
            setIndex(nextIdx);
            loadIndex(q, nextIdx);
        }
    }, [pickNextIndex, loadIndex]);

    const prev = useCallback(() => {
        const audio = audioRef.current;
        const { queue: q, index: i, repeat: rp } = stateRef.current;
        if (audio && audio.currentTime > 3) {
            audio.currentTime = 0;
            return;
        }
        if (i > 0) {
            setIndex(i - 1);
            loadIndex(q, i - 1);
        } else if (rp === 'all' && q.length > 1) {
            setIndex(q.length - 1);
            loadIndex(q, q.length - 1);
        }
    }, [loadIndex]);

    const seek = useCallback((time: number) => {
        const audio = audioRef.current;
        if (!audio || !Number.isFinite(time)) return;
        audio.currentTime = Math.max(0, Math.min(time, audio.duration || time));
    }, []);

    const setVolume = useCallback((v: number) => {
        const value = Math.max(0, Math.min(1, v));
        setVolumeState(value);
        setMuted(value === 0);
        localStorage.setItem(VOLUME_KEY, String(value));
    }, []);

    const toggleMute = useCallback(() => setMuted((m) => !m), []);
    const toggleShuffle = useCallback(() => setShuffle((s) => !s), []);
    const cycleRepeat = useCallback(
        () => setRepeat((r) => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off')),
        []
    );
    const toggleQueueDrawer = useCallback(() => setQueueOpen((o) => !o), []);
    const toggleNowPlaying = useCallback(() => setNowPlayingOpen((o) => !o), []);
    const getAnalyser = useCallback(() => {
        const audio = audioRef.current;
        // Nguồn cross-origin (không CORS) → Web Audio không đọc được dữ liệu
        if (audio && audio.src && !isSameOriginUrl(audio.src)) return null;
        return analyserRef.current;
    }, []);

    const applyEq = useCallback((gains: number[], preset: EqPresetKey | 'custom') => {
        setEqGains(gains);
        setEqPresetState(preset);
        eqNodesRef.current.forEach((node, idx) => {
            node.gain.value = gains[idx] ?? 0;
        });
        try {
            localStorage.setItem('music-app.eq', JSON.stringify({ preset, gains }));
        } catch {
            // ignore
        }
    }, []);

    const setEqPreset = useCallback(
        (preset: EqPresetKey) => {
            applyEq([...EQ_PRESETS[preset]], preset);
        },
        [applyEq]
    );

    const setEqBandGain = useCallback(
        (bandIdx: number, gain: number) => {
            const clamped = Math.max(-12, Math.min(12, gain));
            const next = [...eqGainsRef.current];
            next[bandIdx] = clamped;
            applyEq(next, 'custom');
        },
        [applyEq]
    );

    const setPlaybackRate = useCallback((rate: number) => {
        const clamped = Math.max(0.5, Math.min(2, rate));
        setPlaybackRateState(clamped);
        if (audioRef.current) audioRef.current.playbackRate = clamped;
    }, []);

    const setSleepTimer = useCallback((mode: SleepMode) => {
        setSleepMode(mode);
        if (typeof mode === 'number' && mode > 0) {
            setSleepEndAt(Date.now() + mode * 60_000);
            setSleepRemainingSec(mode * 60);
        } else {
            setSleepEndAt(null);
            setSleepRemainingSec(null);
        }
    }, []);

    /** Chuyển mượt giữa bản gốc và bản Beat Karaoke (tắt giọng ca sĩ) tại đúng giây đang phát! */
    const toggleKaraokeMode = useCallback(() => {
        const audio = audioRef.current;
        const { queue: q, index: i } = stateRef.current;
        const track = q[i];
        if (!audio || !track || !track.instrumentalAudio) return;

        const nextMode = !karaokeModeRef.current;
        const wasPlaying = !audio.paused;
        const savedTime = audio.currentTime || 0;
        karaokeModeRef.current = nextMode;
        setKaraokeMode(nextMode);
        assignSrc(audio, nextMode ? track.instrumentalAudio : track.audio);
        pendingSeekRef.current = savedTime;
        lastTimeRef.current = null;
        audio.playbackRate = playbackRate;
        if (wasPlaying) safePlay();
    }, [playbackRate, safePlay, assignSrc]);

    // Đồng bộ playbackRate & đếm ngược Sleep Timer
    useEffect(() => {
        if (audioRef.current) audioRef.current.playbackRate = playbackRate;
    }, [playbackRate]);

    useEffect(() => {
        if (!sleepEndAt) return;
        const id = window.setInterval(() => {
            const rem = Math.max(0, Math.ceil((sleepEndAt - Date.now()) / 1000));
            setSleepRemainingSec(rem);
            if (rem <= 0) {
                audioRef.current?.pause();
                setSleepMode('off');
                setSleepEndAt(null);
                setSleepRemainingSec(null);
            }
        }, 1000);
        return () => window.clearInterval(id);
    }, [sleepEndAt]);

    const onListened = useCallback((cb: (songId: string, listen: number) => void) => {
        listenersRef.current.add(cb);
        return () => {
            listenersRef.current.delete(cb);
        };
    }, []);

    // Đồng bộ volume / mute
    useEffect(() => {
        const audio = audioRef.current;
        if (!audio) return;
        audio.volume = volume;
        audio.muted = muted;
    }, [volume, muted]);

    // Phím tắt trình phát nhạc (bỏ qua khi đang gõ chữ / focus vào control tương tác / có phím bổ trợ)
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
            const target = e.target as HTMLElement | null;
            if (
                target &&
                target instanceof Element &&
                (target.isContentEditable || target.closest(INTERACTIVE_SELECTOR))
            ) {
                return;
            }
            const audio = audioRef.current;
            if (!audio || !stateRef.current.queue.length) return;
            if (e.code === 'Space') {
                e.preventDefault();
                toggle();
            } else if (e.code === 'ArrowRight') {
                e.preventDefault();
                seek(audio.currentTime + 5);
            } else if (e.code === 'ArrowLeft') {
                e.preventDefault();
                seek(audio.currentTime - 5);
            } else if (e.code === 'ArrowUp') {
                e.preventDefault();
                setVolume(stateRef.current.volume + 0.05);
            } else if (e.code === 'ArrowDown') {
                e.preventDefault();
                setVolume(stateRef.current.volume - 0.05);
            } else if (e.key.toLowerCase() === 'm') {
                toggleMute();
            } else if (e.key.toLowerCase() === 'f') {
                e.preventDefault();
                toggleNowPlaying();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [toggle, seek, setVolume, toggleMute, toggleNowPlaying]);

    // Gắn event của <audio>
    useEffect(() => {
        const audio = audioRef.current;
        if (!audio) return;

        const onPlay = () => setIsPlaying(true);
        const onPause = () => {
            setIsPlaying(false);
            persistState(true);
        };
        const onTime = () => {
            setProgress((p) => ({ ...p, currentTime: audio.currentTime }));
            persistState(false);
            // Đếm lượt nghe theo số giây phát THẬT (cộng dồn delta giữa các timeupdate, bỏ qua seek/tua)
            const now = audio.currentTime;
            const last = lastTimeRef.current;
            lastTimeRef.current = now;
            if (last == null || seekingRef.current || audio.paused) return;
            const delta = now - last;
            if (delta > 0 && delta < 1.5) playedSecondsRef.current += delta;
            const { queue: q, index: i } = stateRef.current;
            const track = q[i] || null;
            const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : track?.duration || 0;
            if (playedSecondsRef.current >= listenThreshold(dur)) reportListenOnce(track);
        };
        const onSeeking = () => {
            seekingRef.current = true;
        };
        const onSeeked = () => {
            seekingRef.current = false;
            lastTimeRef.current = audio.currentTime;
        };
        const onDuration = () => {
            const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
            setProgress((p) => ({ ...p, duration: dur }));
            if (pendingSeekRef.current != null && dur > 0) {
                audio.currentTime = Math.min(pendingSeekRef.current, dur);
                pendingSeekRef.current = null;
            }
        };
        const onWaiting = () => setBuffering(true);
        const onPlaying = () => {
            refreshedTrackRef.current = null;
            setBuffering(false);
            setIsPlaying(true);
        };
        const onError = () => {
            setBuffering(false);
            setIsPlaying(false);
            if (!audio.src) return;

            const { queue: q, index: i } = stateRef.current;
            const track = q[i] || null;
            const currentSrc = karaokeModeRef.current && track?.instrumentalAudio ? track.instrumentalAudio : track?.audio;
            const refreshKey = track ? `${track._id}:${karaokeModeRef.current ? 'k' : 'a'}` : '';
            if (
                track &&
                currentSrc &&
                currentSrc.includes('/api/v1/media/songs/') &&
                refreshedTrackRef.current !== refreshKey
            ) {
                refreshedTrackRef.current = refreshKey;
                const savedTime = audio.currentTime || 0;
                musicService
                    .refreshStreamUrl(track._id)
                    .then((r) => {
                        const freshAudio = r.data.audio;
                        const freshKaraoke = r.data.instrumentalAudio;
                        const nextSrc = karaokeModeRef.current && freshKaraoke ? freshKaraoke : freshAudio;
                        if (!nextSrc) {
                            setError('Bài hát không còn khả dụng');
                            return;
                        }
                        setQueue((prev) =>
                            prev.map((item) =>
                                item._id === track._id
                                    ? {
                                          ...item,
                                          audio: freshAudio || item.audio,
                                          instrumentalAudio: freshKaraoke ?? item.instrumentalAudio,
                                      }
                                    : item
                            )
                        );
                        setError(null);
                        assignSrc(audio, nextSrc);
                        if (savedTime > 0) pendingSeekRef.current = savedTime;
                        safePlay();
                    })
                    .catch(() => {
                        setError('Bài hát không còn khả dụng hoặc đã bị ẩn');
                    });
                return;
            }
            setError('Không tải được file âm thanh');
        };
        const onEnded = () => {
            setIsPlaying(false);
            const { queue: q, index: i, repeat: rp } = stateRef.current;
            const track = q[i] || null;
            const endDur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : track?.duration || 0;
            if (playedSecondsRef.current >= listenThreshold(endDur)) reportListenOnce(track);

            // Hẹn giờ tắt nhạc: chế độ "Hết bài này" → dừng luôn
            if (sleepModeRef.current === 'end') {
                setSleepMode('off');
                return;
            }

            if (rp === 'one' && track) {
                resetListenTracking();
                audio.currentTime = 0;
                safePlay();
                return;
            }

            const nextIdx = pickNextIndex();
            if (nextIdx >= 0) {
                setIndex(nextIdx);
                loadIndex(q, nextIdx);
                return;
            }

            // Auto-play: hết hàng đợi + repeat off → tự lấy bài gợi ý liên quan phát tiếp
            if (track) {
                musicService
                    .relatedSongs(track._id, 5)
                    .then((r) => {
                        const existingIds = new Set(q.map((t) => t._id));
                        const extras = r.data
                            .map((s) => toTrack(s, s.infoSinger))
                            .filter((t): t is PlayerTrack => !!t && !existingIds.has(t._id));
                        if (!extras.length) return;
                        const nextQueue = [...q, ...extras];
                        const targetIdx = q.length;
                        setQueue(nextQueue);
                        setIndex(targetIdx);
                        loadIndex(nextQueue, targetIdx);
                    })
                    .catch(() => undefined);
            }
        };

        audio.addEventListener('play', onPlay);
        audio.addEventListener('pause', onPause);
        audio.addEventListener('timeupdate', onTime);
        audio.addEventListener('seeking', onSeeking);
        audio.addEventListener('seeked', onSeeked);
        audio.addEventListener('durationchange', onDuration);
        audio.addEventListener('loadedmetadata', onDuration);
        audio.addEventListener('waiting', onWaiting);
        audio.addEventListener('playing', onPlaying);
        audio.addEventListener('canplay', onPlaying);
        audio.addEventListener('error', onError);
        audio.addEventListener('ended', onEnded);
        return () => {
            audio.removeEventListener('play', onPlay);
            audio.removeEventListener('pause', onPause);
            audio.removeEventListener('timeupdate', onTime);
            audio.removeEventListener('seeking', onSeeking);
            audio.removeEventListener('seeked', onSeeked);
            audio.removeEventListener('durationchange', onDuration);
            audio.removeEventListener('loadedmetadata', onDuration);
            audio.removeEventListener('waiting', onWaiting);
            audio.removeEventListener('playing', onPlaying);
            audio.removeEventListener('canplay', onPlaying);
            audio.removeEventListener('error', onError);
            audio.removeEventListener('ended', onEnded);
        };
    }, [loadIndex, pickNextIndex, persistState, reportListenOnce, safePlay, resetListenTracking, assignSrc]);

    // Dọn dẹp khi rời khu vực client (ví dụ sang /admin): dừng nhạc, giải phóng Media Session & AudioContext
    useEffect(() => {
        return () => {
            const audio = audioRef.current;
            if (audio) {
                audio.pause();
                audio.removeAttribute('src');
                audio.load();
            }
            if ('mediaSession' in navigator) {
                try {
                    navigator.mediaSession.metadata = null;
                    (['play', 'pause', 'nexttrack', 'previoustrack', 'seekto'] as MediaSessionAction[]).forEach((a) =>
                        navigator.mediaSession.setActionHandler(a, null)
                    );
                } catch {
                    // ignore
                }
            }
            const ctx = audioCtxRef.current;
            if (ctx) void ctx.close().catch(() => undefined);
            audioCtxRef.current = null;
            analyserRef.current = null;
            eqNodesRef.current = [];
            sourceNodeRef.current = null;
            // Element đã gắn với AudioContext cũ không dùng lại được → tạo element mới (an toàn với StrictMode remount)
            if (ctx && typeof Audio !== 'undefined') audioRef.current = createAudioElement();
        };
    }, []);

    // Media Session API
    useEffect(() => {
        if (!('mediaSession' in navigator) || !current) return;
        navigator.mediaSession.metadata = new MediaMetadata({
            title: current.title,
            artist: current.singerName || '',
            artwork: current.avatar ? [{ src: current.avatar, sizes: '512x512' }] : [],
        });
        navigator.mediaSession.setActionHandler('play', play);
        navigator.mediaSession.setActionHandler('pause', pause);
        navigator.mediaSession.setActionHandler('nexttrack', next);
        navigator.mediaSession.setActionHandler('previoustrack', prev);
        navigator.mediaSession.setActionHandler('seekto', (d) => d.seekTime != null && seek(d.seekTime));
    }, [current, play, pause, next, prev, seek]);

    const value = useMemo<PlayerContextValue>(
        () => ({
            queue,
            index,
            current,
            isPlaying,
            buffering,
            error,
            volume,
            muted,
            shuffle,
            repeat,
            queueOpen,
            nowPlayingOpen,
            eqPreset,
            eqGains,
            playbackRate,
            sleepMode,
            sleepRemainingSec,
            karaokeMode,
            audioFxAvailable,
            getAnalyser,
            setEqPreset,
            setEqBandGain,
            setPlaybackRate,
            setSleepTimer,
            toggleKaraokeMode,
            playTrack,
            enqueue,
            playNext,
            removeFromQueue,
            moveQueueItem,
            clearQueue,
            jumpTo,
            toggle,
            play,
            pause,
            next,
            prev,
            seek,
            setVolume,
            toggleMute,
            toggleShuffle,
            cycleRepeat,
            toggleQueueDrawer,
            setQueueOpen,
            toggleNowPlaying,
            setNowPlayingOpen,
            onListened,
        }),
        [
            queue,
            index,
            current,
            isPlaying,
            buffering,
            error,
            volume,
            muted,
            shuffle,
            repeat,
            queueOpen,
            nowPlayingOpen,
            eqPreset,
            eqGains,
            playbackRate,
            sleepMode,
            sleepRemainingSec,
            karaokeMode,
            audioFxAvailable,
            getAnalyser,
            setEqPreset,
            setEqBandGain,
            setPlaybackRate,
            setSleepTimer,
            toggleKaraokeMode,
            playTrack,
            enqueue,
            playNext,
            removeFromQueue,
            moveQueueItem,
            clearQueue,
            jumpTo,
            toggle,
            play,
            pause,
            next,
            prev,
            seek,
            setVolume,
            toggleMute,
            toggleShuffle,
            cycleRepeat,
            toggleQueueDrawer,
            toggleNowPlaying,
            onListened,
        ]
    );

    return (
        <PlayerContext.Provider value={value}>
            <ProgressContext.Provider value={progress}>{children}</ProgressContext.Provider>
        </PlayerContext.Provider>
    );
}

export function usePlayer() {
    const ctx = useContext(PlayerContext);
    if (!ctx) throw new Error('usePlayer must be used within PlayerProvider');
    return ctx;
}

export const usePlayerProgress = () => useContext(ProgressContext);

export const formatTime = (seconds?: number): string => {
    if (!seconds || !Number.isFinite(seconds) || seconds < 0) return '0:00';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
};
