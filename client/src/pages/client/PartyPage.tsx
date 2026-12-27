import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { io, type Socket } from 'socket.io-client';
import type { PartyChatMessage, PartyPlaybackSync, PartyRoomState, PartyTrack, SongWithSinger } from '@shared/types/api';
import { musicService } from '../../services/music.service';
import { useAuth } from '../../contexts/AuthContext';
import { usePlayer, formatTime } from '../../contexts/PlayerContext';
import { useToast } from '../../contexts/ToastContext';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useDebounce } from '../../hooks/useDebounce';

/**
 * Phòng nghe chung Realtime (Listening Party — Socket.IO):
 * - Tạo phòng lấy mã 6 ký tự / chia sẻ link cho bạn bè cùng nghe 1 bài hát đồng bộ từng giây.
 * - Chủ phòng điều khiển phát / tạm dừng / tua / đổi bài → toàn phòng tự đồng bộ (bù trễ mạng).
 * - Bất kỳ thành viên nào đều có thể tìm và đề xuất bài vào hàng đợi chung + chat realtime.
 */
export function PartyPage() {
    const { code: routeCode } = useParams();
    const navigate = useNavigate();
    const { user } = useAuth();
    const { pause: pauseGlobalPlayer, current: globalCurrent, isPlaying: globalIsPlaying } = usePlayer();
    const toast = useToast();
    usePageTitle(routeCode ? `Phòng nghe #${routeCode}` : 'Phòng nghe chung');

    const [socket, setSocket] = useState<Socket | null>(null);
    const [mySocketId, setMySocketId] = useState('');
    const [room, setRoom] = useState<PartyRoomState | null>(null);
    const [publicRooms, setPublicRooms] = useState<
        Array<{ code: string; name: string; memberCount: number; isPlaying: boolean; currentTrack?: { title: string; avatar?: string } | null }>
    >([]);

    const [roomName, setRoomName] = useState('Phòng chill tối nay');
    const [guestName, setGuestName] = useState(user?.fullName || '');
    const [joinCode, setJoinCode] = useState(routeCode || '');

    // Chat & Song search inside room
    const [chatText, setChatText] = useState('');
    const [searchKw, setSearchKw] = useState('');
    const [searchResults, setSearchResults] = useState<SongWithSinger[]>([]);
    const debouncedKw = useDebounce(searchKw.trim(), 220);

    // Local synced audio element inside party room
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const [localTime, setLocalTime] = useState(0);
    const [localDuration, setLocalDuration] = useState(0);
    const chatEndRef = useRef<HTMLDivElement | null>(null);

    const displayName = (user?.fullName || guestName || 'Khách').trim();
    const isHost = !!room && room.hostSocketId === mySocketId;
    const currentTrack = room && room.currentIndex >= 0 ? room.queue[room.currentIndex] || null : null;

    const [connected, setConnected] = useState(true);
    const [autoplayBlocked, setAutoplayBlocked] = useState(false);

    /** Mã phòng đang tham gia (hoặc đang join) → bỏ qua state/chat của phòng khác */
    const roomCodeRef = useRef<string | null>(null);
    /** Thời điểm (đồng hồ máy này) nhận được mốc đồng bộ updatedAt hiện tại → chống lệch đồng hồ giữa các máy */
    const syncPointRef = useRef<{ updatedAt: number; receivedAt: number }>({ updatedAt: 0, receivedAt: 0 });
    const roomRef = useRef<PartyRoomState | null>(null);
    const isHostRef = useRef(false);
    const identityRef = useRef({ displayName, avatar: user?.avatar });
    useEffect(() => {
        roomRef.current = room;
        isHostRef.current = isHost;
        identityRef.current = { displayName, avatar: user?.avatar };
    });

    const applyRoom = useCallback((next: PartyRoomState | null) => {
        if (next) {
            roomCodeRef.current = next.code;
            if (syncPointRef.current.updatedAt !== next.updatedAt) {
                syncPointRef.current = { updatedAt: next.updatedAt, receivedAt: Date.now() };
            }
        } else {
            roomCodeRef.current = null;
        }
        setRoom(next);
    }, []);

    /**
     * Vị trí mong đợi: position + thời gian đã trôi kể từ lúc NHẬN state (đồng hồ cục bộ).
     * Chỉ cộng thêm độ trễ truyền (receivedAt - updatedAt) khi giá trị hợp lý (0..5s) — nếu đồng hồ hai máy lệch nhau thì bỏ qua.
     */
    const expectedPosition = (r: PartyRoomState): number => {
        if (!r.isPlaying) return r.position;
        const now = Date.now();
        const { updatedAt, receivedAt } = syncPointRef.current;
        const recv = updatedAt === r.updatedAt && receivedAt ? receivedAt : now;
        const transit = (recv - r.updatedAt) / 1000;
        const latency = transit >= 0 && transit <= 5 ? transit : 0;
        return Math.max(0, r.position + latency + (now - recv) / 1000);
    };

    const tryPlay = (el: HTMLAudioElement) => {
        el.play()
            .then(() => setAutoplayBlocked(false))
            .catch((err: unknown) => {
                if (err instanceof DOMException && err.name === 'NotAllowedError') setAutoplayBlocked(true);
            });
    };

    // Kết nối Socket.IO tới cùng origin (đi qua nginx/Vite /socket.io proxy)
    useEffect(() => {
        const s = io(window.location.origin, { path: '/socket.io', withCredentials: true });
        setSocket(s);
        let hasConnected = false;

        s.on('connect', () => {
            setMySocketId(s.id || '');
            setConnected(true);
            // Kết nối lại sau khi rớt mạng → tự vào lại phòng đang tham gia
            if (hasConnected && roomCodeRef.current) {
                const code = roomCodeRef.current;
                const { displayName: name, avatar } = identityRef.current;
                s.emit(
                    'party:join',
                    { code, userName: name, avatar },
                    (res: { ok: boolean; state?: PartyRoomState; error?: string }) => {
                        if (res.ok && res.state) {
                            if (roomCodeRef.current === code) applyRoom(res.state);
                        } else if (roomCodeRef.current === code) {
                            toast.error(res.error || 'Phòng không còn tồn tại');
                            applyRoom(null);
                            navigate('/party', { replace: true });
                        }
                    }
                );
            }
            hasConnected = true;
        });
        s.on('disconnect', () => setConnected(false));
        s.on('party:state', (nextState: PartyRoomState) => {
            if (!nextState || nextState.code !== roomCodeRef.current) return;
            applyRoom(nextState);
        });
        s.on('party:playback', (patch: PartyPlaybackSync) => {
            if (!patch || patch.code !== roomCodeRef.current) return;
            if (syncPointRef.current.updatedAt !== patch.updatedAt) {
                syncPointRef.current = { updatedAt: patch.updatedAt, receivedAt: Date.now() };
            }
            setRoom((prev) =>
                prev && prev.code === patch.code
                    ? {
                          ...prev,
                          currentIndex: patch.currentIndex,
                          isPlaying: patch.isPlaying,
                          position: patch.position,
                          updatedAt: patch.updatedAt,
                      }
                    : prev
            );
        });
        s.on('party:chat', (msg: PartyChatMessage & { code?: string }) => {
            const code = roomCodeRef.current;
            if (!code || (msg.code && msg.code !== code)) return;
            setRoom((prev) =>
                prev && prev.code === code ? { ...prev, messages: [...prev.messages.slice(-59), msg] } : prev
            );
        });

        return () => {
            s.emit('party:leave');
            s.disconnect();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Lấy danh sách phòng đang mở
    const loadPublicRooms = () => {
        musicService
            .partyRooms()
            .then((r) => setPublicRooms(r.data || []))
            .catch(() => undefined);
    };
    useEffect(() => {
        if (!room) loadPublicRooms();
    }, [room]);

    // Tự động join nếu truy cập trực tiếp /party/:code
    useEffect(() => {
        if (!socket || !routeCode || room?.code === routeCode.toUpperCase()) return;
        const code = routeCode.toUpperCase();
        const doJoin = () => {
            roomCodeRef.current = code;
            socket.emit(
                'party:join',
                { code, userName: displayName, avatar: user?.avatar },
                (res: { ok: boolean; state?: PartyRoomState; error?: string }) => {
                    if (roomCodeRef.current !== code) return;
                    if (res.ok && res.state) {
                        applyRoom(res.state);
                    } else if (!res.ok) {
                        roomCodeRef.current = null;
                        toast.error(res.error || 'Không tham gia được phòng');
                        navigate('/party', { replace: true });
                    }
                }
            );
        };
        if (socket.connected) doJoin();
        else socket.once('connect', doJoin);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [socket, routeCode]);

    // Tạm dừng player toàn cục khi vào phòng nghe chung để tránh phát 2 nhạc cùng lúc
    const inRoom = !!room;
    useEffect(() => {
        if (inRoom) pauseGlobalPlayer();
    }, [inRoom, pauseGlobalPlayer]);

    // Player toàn cục bị bật lại trong lúc phòng đang phát → dừng player toàn cục (ưu tiên nhạc của phòng)
    useEffect(() => {
        const el = audioRef.current;
        if (globalIsPlaying && el && !el.paused) pauseGlobalPlayer();
    }, [globalIsPlaying, pauseGlobalPlayer]);

    // Đồng bộ thẻ <audio> theo state phòng (bù độ trễ mạng)
    useEffect(() => {
        const el = audioRef.current;
        if (!el || !room || !currentTrack) return;

        const targetUrl = currentTrack.audio;
        if (!el.src || !el.src.endsWith(targetUrl)) {
            el.src = targetUrl;
        }
        const expectedTime = expectedPosition(room);
        if (Math.abs((el.currentTime || 0) - expectedTime) > 1.4) {
            el.currentTime = expectedTime;
        }
        if (room.isPlaying) {
            tryPlay(el);
        } else {
            el.pause();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [room?.currentIndex, room?.isPlaying, room?.position, room?.updatedAt, currentTrack]);

    // Hiệu chỉnh lệch định kỳ (3s) cho khách khi đang phát + chặn player toàn cục phát song song
    const roomPlaying = !!room?.isPlaying;
    useEffect(() => {
        if (!roomPlaying) return;
        const id = window.setInterval(() => {
            const el = audioRef.current;
            const r = roomRef.current;
            if (!el || !r || !r.isPlaying) return;
            if (!el.paused) pauseGlobalPlayer();
            if (isHostRef.current || el.paused || el.seeking) return;
            const expected = expectedPosition(r);
            const dur = Number.isFinite(el.duration) ? el.duration : Infinity;
            if (expected < dur && Math.abs(el.currentTime - expected) > 1.5) el.currentTime = expected;
        }, 3000);
        return () => window.clearInterval(id);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [roomPlaying, pauseGlobalPlayer]);

    useEffect(() => {
        chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [room?.messages.length]);

    // Tìm bài hát để thêm vào hàng đợi phòng
    useEffect(() => {
        if (!debouncedKw) {
            setSearchResults([]);
            return;
        }
        let cancelled = false;
        musicService
            .suggest(debouncedKw)
            .then((r) => {
                if (!cancelled) setSearchResults(r.data.songs || []);
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [debouncedKw]);

    const handleCreate = (e: FormEvent) => {
        e.preventDefault();
        if (!socket) return;
        const initialTrack: PartyTrack | null = globalCurrent
            ? {
                  _id: globalCurrent._id,
                  title: globalCurrent.title,
                  slug: globalCurrent.slug,
                  audio: globalCurrent.audio,
                  avatar: globalCurrent.avatar,
                  singerName: globalCurrent.singerName,
                  duration: globalCurrent.duration,
              }
            : null;
        socket.emit(
            'party:create',
            { roomName, userName: displayName, avatar: user?.avatar, initialTrack, initialSongId: initialTrack?._id },
            (res: { ok: boolean; state?: PartyRoomState; error?: string }) => {
                if (res.ok && res.state) {
                    applyRoom(res.state);
                    navigate(`/party/${res.state.code}`, { replace: true });
                    toast.success(`Đã tạo phòng #${res.state.code}`);
                } else {
                    toast.error(res.error || 'Tạo phòng thất bại');
                }
            }
        );
    };

    const handleJoin = (codeToJoin: string) => {
        if (!socket || !codeToJoin.trim()) return;
        const clean = codeToJoin.trim().toUpperCase();
        roomCodeRef.current = clean;
        socket.emit(
            'party:join',
            { code: clean, userName: displayName, avatar: user?.avatar },
            (res: { ok: boolean; state?: PartyRoomState; error?: string }) => {
                if (roomCodeRef.current !== clean) return;
                if (res.ok && res.state) {
                    applyRoom(res.state);
                    navigate(`/party/${res.state.code}`, { replace: true });
                } else {
                    roomCodeRef.current = room?.code ?? null;
                    toast.error(res.error || 'Không tìm thấy phòng');
                }
            }
        );
    };

    const emitSync = (patch: { isPlaying?: boolean; position?: number; currentIndex?: number }) => {
        if (!socket || !room || !isHost) return;
        socket.emit('party:sync', {
            code: room.code,
            isPlaying: patch.isPlaying ?? room.isPlaying,
            position: patch.position ?? audioRef.current?.currentTime ?? room.position,
            currentIndex: patch.currentIndex ?? room.currentIndex,
        });
    };
    const emitSyncRef = useRef(emitSync);
    useEffect(() => {
        emitSyncRef.current = emitSync;
    });

    // Tua: cập nhật cục bộ ngay, gửi lên server tối đa 1 lần/250ms (+ gửi giá trị cuối khi thả tay)
    const seekTimerRef = useRef<number | null>(null);
    const lastSeekEmitRef = useRef(0);
    const pendingSeekRef = useRef<number | null>(null);
    const flushSeek = () => {
        if (seekTimerRef.current) {
            window.clearTimeout(seekTimerRef.current);
            seekTimerRef.current = null;
        }
        if (pendingSeekRef.current == null) return;
        const t = pendingSeekRef.current;
        pendingSeekRef.current = null;
        lastSeekEmitRef.current = Date.now();
        emitSyncRef.current({ position: t });
    };
    const queueSeekEmit = (t: number) => {
        pendingSeekRef.current = t;
        const wait = 250 - (Date.now() - lastSeekEmitRef.current);
        if (wait <= 0) flushSeek();
        else if (!seekTimerRef.current) seekTimerRef.current = window.setTimeout(flushSeek, wait);
    };
    useEffect(
        () => () => {
            if (seekTimerRef.current) window.clearTimeout(seekTimerRef.current);
        },
        []
    );

    const addTrackToParty = (song: SongWithSinger) => {
        if (!socket || !room || !song.audio) return;
        const track: PartyTrack = {
            _id: song._id,
            title: song.title,
            slug: song.slug,
            audio: song.audio,
            avatar: song.avatar,
            singerName: song.infoSinger?.fullName,
            duration: song.duration,
        };
        socket.emit('party:queue:add', { code: room.code, track, songId: song._id });
        setSearchKw('');
        setSearchResults([]);
        toast.success(`Đã thêm "${song.title}" vào phòng`);
    };

    const sendChat = (e: FormEvent) => {
        e.preventDefault();
        if (!socket || !room || !chatText.trim()) return;
        socket.emit('party:chat', { code: room.code, text: chatText.trim() });
        setChatText('');
    };

    const copyInvite = async () => {
        if (!room) return;
        const url = `${window.location.origin}/party/${room.code}`;
        await navigator.clipboard.writeText(url).catch(() => undefined);
        toast.success(`Đã sao chép link mời phòng #${room.code}`);
    };

    if (!room) {
        return (
            <div>
                <div className="cs-page-head">
                    <div>
                        <div className="cs-hero__eyebrow mb-2">
                            <i className="fa-solid fa-tower-broadcast" aria-hidden="true" /> Realtime Sync
                        </div>
                        <h1 className="cs-page-head__title">Phòng nghe chung (Listening Party)</h1>
                        <p className="cs-section__sub">Nghe cùng một bài hát đồng bộ từng giây và trò chuyện trực tiếp với bạn bè</p>
                    </div>
                </div>

                <div className="row">
                    <div className="col-lg-6 mb-4">
                        <div className="cs-panel h-100 mb-0">
                            <div className="cs-panel__header">
                                <h2 className="cs-panel__title">
                                    <i className="fa-solid fa-plus-circle text-success" aria-hidden="true" />
                                    Tạo phòng mới
                                </h2>
                            </div>
                            <form onSubmit={handleCreate}>
                                {!user && (
                                    <div className="form-group">
                                        <label htmlFor="guestName">Tên hiển thị của bạn</label>
                                        <input
                                            id="guestName"
                                            type="text"
                                            className="form-control"
                                            placeholder="Nhập tên..."
                                            value={guestName}
                                            onChange={(e) => setGuestName(e.target.value)}
                                        />
                                    </div>
                                )}
                                <div className="form-group">
                                    <label htmlFor="roomName">Tên phòng</label>
                                    <input
                                        id="roomName"
                                        type="text"
                                        className="form-control"
                                        required
                                        value={roomName}
                                        onChange={(e) => setRoomName(e.target.value)}
                                    />
                                </div>
                                <button type="submit" className="pro-btn pro-btn--primary w-100">
                                    <i className="fa-solid fa-tower-broadcast" aria-hidden="true" /> Tạo phòng nghe chung
                                </button>
                            </form>
                        </div>
                    </div>

                    <div className="col-lg-6 mb-4">
                        <div className="cs-panel h-100 mb-0">
                            <div className="cs-panel__header">
                                <h2 className="cs-panel__title">
                                    <i className="fa-solid fa-right-to-bracket text-success" aria-hidden="true" />
                                    Tham gia bằng mã phòng
                                </h2>
                            </div>
                            <form
                                onSubmit={(e) => {
                                    e.preventDefault();
                                    handleJoin(joinCode);
                                }}
                            >
                                <div className="form-group">
                                    <label htmlFor="joinCode">Mã phòng (6 ký tự)</label>
                                    <input
                                        id="joinCode"
                                        type="text"
                                        className="form-control text-uppercase"
                                        maxLength={6}
                                        placeholder="VD: AB12CD"
                                        value={joinCode}
                                        onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                                    />
                                </div>
                                <button type="submit" className="pro-btn pro-btn--secondary w-100" disabled={!joinCode.trim()}>
                                    Tham gia phòng
                                </button>
                            </form>

                            {publicRooms.length > 0 && (
                                <div className="mt-4 pt-3 border-top">
                                    <div className="small font-weight-bold text-muted mb-2">Phòng đang hoạt động ({publicRooms.length})</div>
                                    <div className="d-flex flex-column" style={{ gap: 8 }}>
                                        {publicRooms.map((r) => (
                                            <button
                                                key={r.code}
                                                type="button"
                                                className="cs-track-card w-100 text-left"
                                                onClick={() => handleJoin(r.code)}
                                            >
                                                <div style={{ flex: 1, minWidth: 0 }}>
                                                    <div className="font-weight-bold">{r.name}</div>
                                                    <div className="small text-muted">
                                                        #{r.code} · {r.memberCount} người nghe
                                                        {r.currentTrack ? ` · Đang phát: ${r.currentTrack.title}` : ''}
                                                    </div>
                                                </div>
                                                <span className="pro-btn pro-btn--primary pro-btn--sm">Vào</span>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    const percent = localDuration > 0 ? (localTime / localDuration) * 100 : 0;

    return (
        <div>
            <audio
                ref={audioRef}
                onPlay={() => pauseGlobalPlayer()}
                onTimeUpdate={(e) => setLocalTime(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) => setLocalDuration(e.currentTarget.duration || 0)}
                onEnded={() => {
                    if (isHost && room.currentIndex + 1 < room.queue.length) {
                        emitSync({ currentIndex: room.currentIndex + 1, position: 0, isPlaying: true });
                    }
                }}
            />

            <div className="cs-page-head">
                <div>
                    <div className="cs-hero__eyebrow mb-2">
                        <i className="fa-solid fa-tower-broadcast" aria-hidden="true" /> Phòng #{room.code} · {room.members.length} thành viên
                    </div>
                    <h1 className="cs-page-head__title">{room.name}</h1>
                </div>
                <div className="d-flex flex-wrap" style={{ gap: 8 }}>
                    <button type="button" className="pro-btn pro-btn--primary pro-btn--sm" onClick={() => void copyInvite()}>
                        <i className="fa-solid fa-share-nodes" aria-hidden="true" /> Sao chép link mời
                    </button>
                    <button
                        type="button"
                        className="pro-btn pro-btn--rose pro-btn--sm"
                        onClick={() => {
                            socket?.emit('party:leave');
                            applyRoom(null);
                            navigate('/party', { replace: true });
                        }}
                    >
                        Rời phòng
                    </button>
                </div>
            </div>

            {!connected && (
                <div className="alert alert-warning py-2 small d-flex align-items-center" role="status" aria-live="polite">
                    <span className="spinner-border spinner-border-sm mr-2" aria-hidden="true" />
                    Đang kết nối lại…
                </div>
            )}

            <div className="row">
                {/* Cột trái: Trình phát đồng bộ + Hàng đợi chung */}
                <div className="col-lg-7 mb-4">
                    <div className="cs-panel">
                        {currentTrack ? (
                            <div className="d-flex flex-column align-items-center text-center">
                                <div className="cs-detail-hero__cover mb-3" style={{ width: 180, height: 180 }}>
                                    {currentTrack.avatar ? (
                                        <img src={currentTrack.avatar} alt={currentTrack.title} />
                                    ) : (
                                        <i className="fa-solid fa-music fa-3x text-muted" aria-hidden="true" />
                                    )}
                                </div>
                                <h2 className="h4 font-weight-bold mb-1">{currentTrack.title}</h2>
                                <p className="text-muted small mb-3">{currentTrack.singerName || 'Nghệ sĩ'}</p>

                                <div className="pro-player__progress w-100 mb-3" style={{ maxWidth: 460 }}>
                                    <span className="pro-player__time">{formatTime(localTime)}</span>
                                    <input
                                        type="range"
                                        className="pro-range"
                                        min={0}
                                        max={localDuration || 0}
                                        step={0.5}
                                        value={Math.min(localTime, localDuration || 0)}
                                        disabled={!isHost || !localDuration}
                                        onChange={(e) => {
                                            const t = Number(e.target.value);
                                            if (audioRef.current) audioRef.current.currentTime = t;
                                            setLocalTime(t);
                                            queueSeekEmit(t);
                                        }}
                                        onPointerUp={flushSeek}
                                        onKeyUp={flushSeek}
                                        onBlur={flushSeek}
                                        style={{ ['--progress' as string]: `${percent}%` }}
                                    />
                                    <span className="pro-player__time">{formatTime(localDuration)}</span>
                                </div>

                                {autoplayBlocked && room.isPlaying && (
                                    <button
                                        type="button"
                                        className="pro-btn pro-btn--primary pro-btn--sm mb-3"
                                        onClick={() => {
                                            const el = audioRef.current;
                                            if (!el) return;
                                            el.currentTime = expectedPosition(room);
                                            tryPlay(el);
                                        }}
                                    >
                                        <i className="fa-solid fa-volume-high" aria-hidden="true" /> Bấm để nghe cùng phòng
                                    </button>
                                )}

                                {isHost ? (
                                    <div className="pro-player__controls">
                                        <button
                                            type="button"
                                            className="pro-player__ctrl"
                                            disabled={room.currentIndex <= 0}
                                            onClick={() => emitSync({ currentIndex: room.currentIndex - 1, position: 0, isPlaying: true })}
                                            aria-label="Bài trước"
                                        >
                                            <i className="fa-solid fa-backward-step" aria-hidden="true" />
                                        </button>
                                        <button
                                            type="button"
                                            className="pro-player__play"
                                            onClick={() => emitSync({ isPlaying: !room.isPlaying })}
                                            aria-label={room.isPlaying ? 'Tạm dừng' : 'Phát'}
                                        >
                                            <i className={`fa-solid ${room.isPlaying ? 'fa-pause' : 'fa-play'}`} aria-hidden="true" />
                                        </button>
                                        <button
                                            type="button"
                                            className="pro-player__ctrl"
                                            disabled={room.currentIndex >= room.queue.length - 1}
                                            onClick={() => emitSync({ currentIndex: room.currentIndex + 1, position: 0, isPlaying: true })}
                                            aria-label="Bài tiếp"
                                        >
                                            <i className="fa-solid fa-forward-step" aria-hidden="true" />
                                        </button>
                                    </div>
                                ) : (
                                    <span className="cs-chip">
                                        <i className="fa-solid fa-crown text-warning" aria-hidden="true" /> Đang đồng bộ theo chủ phòng
                                    </span>
                                )}
                            </div>
                        ) : (
                            <div className="text-center py-4 text-muted">
                                Chưa có bài hát nào trong phòng. Tìm và thêm bài hát ngay bên dưới!
                            </div>
                        )}
                    </div>

                    {/* Tìm & thêm bài vào phòng + Hàng đợi */}
                    <div className="cs-panel mb-0">
                        <div className="cs-panel__header">
                            <h2 className="cs-panel__title">Hàng đợi chung ({room.queue.length})</h2>
                        </div>
                        <div className="mb-3" style={{ position: 'relative' }}>
                            <input
                                type="text"
                                className="form-control"
                                placeholder="Tìm bài hát để thêm vào phòng..."
                                value={searchKw}
                                onChange={(e) => setSearchKw(e.target.value)}
                            />
                            {searchResults.length > 0 && (
                                <div className="cs-search__dropdown show">
                                    {searchResults.map((s) => (
                                        <button
                                            key={s._id}
                                            type="button"
                                            className="cs-search__item w-100 border-0 text-left"
                                            onClick={() => addTrackToParty(s)}
                                        >
                                            <span className="cs-search__thumb">
                                                {s.avatar ? <img src={s.avatar} alt="" /> : <i className="fa-solid fa-music" />}
                                            </span>
                                            <span style={{ flex: 1, minWidth: 0 }}>
                                                <span className="cs-search__title d-block">{s.title}</span>
                                                <span className="cs-search__sub d-block">{s.infoSinger?.fullName}</span>
                                            </span>
                                            <span className="pro-btn pro-btn--primary pro-btn--sm">+ Thêm</span>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>

                        <div className="d-flex flex-column" style={{ gap: 6 }}>
                            {room.queue.map((t, idx) => (
                                <div
                                    key={`${t._id}-${idx}`}
                                    className={`pro-queue-item${idx === room.currentIndex ? ' is-active' : ''}`}
                                >
                                    <button
                                        type="button"
                                        className="pro-queue-item__play"
                                        disabled={!isHost}
                                        onClick={() => socket?.emit('party:queue:play', { code: room.code, index: idx })}
                                    >
                                        {t.avatar ? <img src={t.avatar} alt="" /> : <i className="fa-solid fa-music p-2" />}
                                        <div style={{ minWidth: 0 }}>
                                            <div className="pro-queue-item__title">{t.title}</div>
                                            <div className="pro-queue-item__artist">{t.singerName || '—'}</div>
                                        </div>
                                    </button>
                                    {idx === room.currentIndex && <span className="badge badge-success">Đang phát</span>}
                                </div>
                            ))}
                        </div>
                    </div>
                </div>

                {/* Cột phải: Thành viên + Chat realtime */}
                <div className="col-lg-5 mb-4">
                    <div className="cs-panel mb-3 py-3">
                        <div className="small font-weight-bold text-muted mb-2">Thành viên trong phòng</div>
                        <div className="d-flex flex-wrap" style={{ gap: 6 }}>
                            {room.members.map((m) => (
                                <span key={m.socketId} className="cs-chip">
                                    {m.isHost && <i className="fa-solid fa-crown text-warning" aria-hidden="true" />}
                                    {m.name}
                                    {m.socketId === mySocketId && ' (Bạn)'}
                                </span>
                            ))}
                        </div>
                    </div>

                    <div className="cs-panel d-flex flex-column mb-0" style={{ height: 420 }}>
                        <div className="cs-panel__header mb-2">
                            <h2 className="cs-panel__title">
                                <i className="fa-solid fa-comments text-success" aria-hidden="true" /> Chat phòng
                            </h2>
                        </div>
                        <div className="flex-grow-1 pr-1 mb-2" style={{ overflowY: 'auto' }}>
                            {room.messages.map((m) => (
                                <div key={m.id} className="mb-2 small">
                                    {m.system ? (
                                        <div className="text-muted text-center" style={{ fontSize: 12 }}>
                                            {m.text}
                                        </div>
                                    ) : (
                                        <div>
                                            <strong className="text-success">{m.sender}: </strong>
                                            <span>{m.text}</span>
                                        </div>
                                    )}
                                </div>
                            ))}
                            <div ref={chatEndRef} />
                        </div>
                        <form onSubmit={sendChat} className="d-flex" style={{ gap: 8 }}>
                            <input
                                type="text"
                                className="form-control form-control-sm"
                                placeholder="Nhắn tin cho cả phòng..."
                                value={chatText}
                                maxLength={400}
                                onChange={(e) => setChatText(e.target.value)}
                            />
                            <button type="submit" className="pro-btn pro-btn--primary pro-btn--sm" disabled={!chatText.trim()}>
                                Gửi
                            </button>
                        </form>
                    </div>
                </div>
            </div>
        </div>
    );
}
