import type { Server as HttpServer } from 'http';
import crypto from 'crypto';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { env } from '../config/env';
import Song from '../models/song.model';
import Singer from '../models/singer.model';
import { validObjectIds } from '../helpers/adminList';
import { decorateSongMedia } from './mediaAccess.service';
import type { PartyChatMessage, PartyMember, PartyRoomState, PartyTrack } from '../types/api';

interface RoomInternal {
    code: string;
    name: string;
    hostSocketId: string;
    members: Map<string, PartyMember>;
    queue: PartyTrack[];
    currentIndex: number;
    isPlaying: boolean;
    position: number;
    updatedAt: number;
    messages: PartyChatMessage[];
}

// ===================== Giới hạn chống lạm dụng =====================
const MAX_ROOMS = 200;
const MAX_MEMBERS_PER_ROOM = 50;
const MAX_QUEUE = 100;
const MAX_LIST_ROOMS = 50;
const SYSTEM_SENDER = 'Hệ thống';
const RATE_LIMITS = {
    chat: { max: 5, windowMs: 5_000 },
    queueAdd: { max: 10, windowMs: 30_000 },
    create: { max: 3, windowMs: 60_000 },
    join: { max: 15, windowMs: 10_000 },
    sync: { max: 10, windowMs: 2_000 },
    queuePlay: { max: 15, windowMs: 5_000 },
} as const;
type RateKey = keyof typeof RATE_LIMITS;

const rooms = new Map<string, RoomInternal>();

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

const optString = (value: unknown, maxLen = 200): string | undefined =>
    typeof value === 'string' ? value.trim().slice(0, maxLen) : undefined;

const parseRoomCode = (value: unknown): string => {
    if (typeof value !== 'string') return '';
    const code = value.trim().toUpperCase();
    return /^[A-Z0-9]{4,12}$/.test(code) ? code : '';
};

const safeAck = <T>(cb: unknown, payload: T): void => {
    if (typeof cb !== 'function') return;
    try {
        (cb as (res: T) => void)(payload);
    } catch {
        // Bỏ qua ngoại lệ nếu callback ack không hợp lệ
    }
};

const serializePlayback = (room: RoomInternal) => ({
    code: room.code,
    currentIndex: room.currentIndex,
    isPlaying: room.isPlaying,
    position: room.position,
    updatedAt: room.updatedAt,
});

const makeCode = (): string => {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
        code += alphabet[crypto.randomInt(0, alphabet.length)];
    }
    return rooms.has(code) ? makeCode() : code;
};

const serializeRoom = (room: RoomInternal): PartyRoomState => ({
    code: room.code,
    name: room.name,
    hostSocketId: room.hostSocketId,
    members: [...room.members.values()],
    queue: room.queue,
    currentIndex: room.currentIndex,
    isPlaying: room.isPlaying,
    position: room.position,
    updatedAt: room.updatedAt,
    messages: room.messages.slice(-60),
});

const pushMessage = (room: RoomInternal, sender: string, text: string, system = false): PartyChatMessage => {
    const msg: PartyChatMessage = {
        id: crypto.randomUUID(),
        sender,
        text: text.slice(0, 400),
        sentAt: Date.now(),
        system,
    };
    room.messages.push(msg);
    if (room.messages.length > 100) room.messages.shift();
    return msg;
};

const foldName = (s: string) =>
    s
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/gi, 'd')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

/** Tên hiển thị: chỉ nhận string, trim, tối đa 40 ký tự, chặn mạo danh "Hệ thống". */
const sanitizeUserName = (raw: unknown): string => {
    if (typeof raw !== 'string') return 'Khách';
    const name = raw
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .trim()
        .slice(0, 40)
        .trim();
    if (!name) return 'Khách';
    const folded = foldName(name);
    if (folded === foldName(SYSTEM_SENDER) || folded === 'system' || folded === 'admin') return 'Khách';
    return name;
};

/** Avatar chỉ chấp nhận URL http(s) hoặc đường dẫn nội bộ bắt đầu bằng "/" (không "//"). */
const sanitizeAvatar = (raw: unknown): string | undefined => {
    if (typeof raw !== 'string') return undefined;
    const v = raw.trim();
    if (!v || v.length > 1000) return undefined;
    if (/^https?:\/\/[^\s]+$/i.test(v)) return v;
    if (v.startsWith('/') && !v.startsWith('//') && !/\s/.test(v)) return v;
    return undefined;
};

const extractSongId = (payload: unknown): string => {
    if (typeof payload === 'string') return payload.trim();
    if (!isPlainObject(payload)) return '';
    if (typeof payload._id === 'string') return payload._id.trim();
    if (typeof payload.songId === 'string') return payload.songId.trim();
    return '';
};

/** Dựng PartyTrack từ DB (không tin dữ liệu track do client gửi lên). */
const loadPartyTrack = async (songId: string): Promise<PartyTrack | null> => {
    if (!validObjectIds([songId]).length) return null;
    const song = await Song.findOne({ _id: songId, status: 'active', deleted: false })
        .select('title slug audio audioKey audioVersion avatar duration lrcLyrics instrumentalAudio instrumentalKey waveformPeaks singerId')
        .lean();
    if (!song || !song.audio) return null;
    const decorated = decorateSongMedia(song, 'client');
    const singer = validObjectIds([song.singerId]).length
        ? await Singer.findOne({ _id: song.singerId, status: 'active', deleted: false }).select('fullName slug').lean()
        : null;
    return {
        _id: String(song._id),
        title: song.title || '',
        slug: song.slug || undefined,
        audio: String(decorated.audio || song.audio),
        avatar: song.avatar || undefined,
        singerName: singer?.fullName || undefined,
        singerSlug: singer?.slug || undefined,
        duration: song.duration || undefined,
        lrcLyrics: song.lrcLyrics || undefined,
        instrumentalAudio: (decorated.instrumentalAudio as string | undefined) || undefined,
        waveformPeaks: Array.isArray(song.waveformPeaks) && song.waveformPeaks.length ? song.waveformPeaks : undefined,
    };
};

/** Danh sách các phòng nghe chung đang hoạt động (cho trang /party) – tối đa 50 phòng đông nhất. */
export const listPartyRooms = (limit = MAX_LIST_ROOMS) =>
    [...rooms.values()]
        .sort((a, b) => b.members.size - a.members.size || b.updatedAt - a.updatedAt)
        .slice(0, Math.max(1, Math.min(MAX_LIST_ROOMS, limit)))
        .map((r) => ({
            code: r.code,
            name: r.name,
            memberCount: r.members.size,
            currentTrack: r.currentIndex >= 0 ? r.queue[r.currentIndex] || null : null,
            isPlaying: r.isPlaying,
        }));

/** Khởi tạo Socket.IO cho Phòng nghe chung (Listening Party) trên cùng HTTP server của Express. */
export const attachPartySocket = (httpServer: HttpServer): SocketIOServer => {
    const io = new SocketIOServer(httpServer, {
        cors: { origin: env.clientUrls, credentials: true },
        path: '/socket.io',
        maxHttpBufferSize: 64 * 1024,
    });

    // Rate limit theo socket (sliding window đơn giản)
    const rateState = new Map<string, Map<RateKey, number[]>>();
    const allow = (socketId: string, key: RateKey): boolean => {
        const { max, windowMs } = RATE_LIMITS[key];
        const now = Date.now();
        let perSocket = rateState.get(socketId);
        if (!perSocket) {
            perSocket = new Map();
            rateState.set(socketId, perSocket);
        }
        const hits = (perSocket.get(key) || []).filter((t) => now - t < windowMs);
        if (hits.length >= max) {
            perSocket.set(key, hits);
            return false;
        }
        hits.push(now);
        perSocket.set(key, hits);
        return true;
    };

    /** Rời mọi phòng hiện tại (kể cả Socket.IO room – để không còn nhận state/chat của phòng cũ). */
    const leaveCurrentRooms = (socket: Socket) => {
        const socketId = socket.id;
        for (const [code, room] of rooms.entries()) {
            const member = room.members.get(socketId);
            if (!member) continue;
            room.members.delete(socketId);
            void socket.leave(code);
            if (room.members.size === 0) {
                rooms.delete(code);
                continue;
            }
            const leaveMsg = pushMessage(room, SYSTEM_SENDER, `${member.name} đã rời phòng`, true);
            if (room.hostSocketId === socketId) {
                const nextHost = room.members.values().next().value as PartyMember | undefined;
                if (nextHost) {
                    room.hostSocketId = nextHost.socketId;
                    nextHost.isHost = true;
                    pushMessage(room, SYSTEM_SENDER, `${nextHost.name} trở thành chủ phòng mới`, true);
                }
            }
            io.to(code).emit('party:chat', leaveMsg);
            io.to(code).emit('party:state', serializeRoom(room));
        }
    };

    io.on('connection', (socket) => {
        socket.on('error', () => {
            // Không để lỗi transport chưa bắt làm dừng tiến trình API
        });

        socket.on('party:create', async (payload: unknown, cb?: unknown) => {
            try {
                if (payload !== undefined && payload !== null && !isPlainObject(payload)) {
                    safeAck(cb, { ok: false, error: 'Dữ liệu tạo phòng không hợp lệ' });
                    return;
                }
                const data = isPlainObject(payload) ? payload : {};
                if (!allow(socket.id, 'create')) {
                    safeAck(cb, { ok: false, error: 'Bạn tạo phòng quá nhanh, vui lòng thử lại sau ít phút' });
                    return;
                }
                if (rooms.size >= MAX_ROOMS) {
                    safeAck(cb, { ok: false, error: 'Hệ thống đang có quá nhiều phòng nghe chung, vui lòng thử lại sau' });
                    return;
                }
                const songId =
                    extractSongId(data.initialTrack) || extractSongId(data.initialSongId ?? data.songId);
                const initialTrack = songId ? await loadPartyTrack(songId).catch(() => null) : null;

                // Kiểm tra lại sau await (có thể đã đạt giới hạn / socket đã ngắt)
                if (!socket.connected) return;
                if (rooms.size >= MAX_ROOMS) {
                    safeAck(cb, { ok: false, error: 'Hệ thống đang có quá nhiều phòng nghe chung, vui lòng thử lại sau' });
                    return;
                }

                leaveCurrentRooms(socket);
                const code = makeCode();
                const rawName = optString(data.roomName, 60)?.replace(/[\u0000-\u001f\u007f]/g, '').trim();
                const name = rawName || 'Phòng nghe chung';
                const userName = sanitizeUserName(data.userName);
                const host: PartyMember = {
                    socketId: socket.id,
                    name: userName,
                    avatar: sanitizeAvatar(data.avatar),
                    isHost: true,
                };
                const initialQueue = initialTrack ? [initialTrack] : [];
                const room: RoomInternal = {
                    code,
                    name,
                    hostSocketId: socket.id,
                    members: new Map([[socket.id, host]]),
                    queue: initialQueue,
                    currentIndex: initialQueue.length ? 0 : -1,
                    isPlaying: false,
                    position: 0,
                    updatedAt: Date.now(),
                    messages: [],
                };
                pushMessage(room, SYSTEM_SENDER, `${userName} đã tạo phòng "${name}"`, true);
                rooms.set(code, room);
                void socket.join(code);
                const state = serializeRoom(room);
                socket.emit('party:state', state);
                safeAck(cb, { ok: true, state });
            } catch {
                safeAck(cb, { ok: false, error: 'Tạo phòng thất bại' });
            }
        });

        socket.on('party:join', (payload: unknown, cb?: unknown) => {
            try {
                if (!isPlainObject(payload)) {
                    safeAck(cb, { ok: false, error: 'Dữ liệu tham gia phòng không hợp lệ' });
                    return;
                }
                if (!allow(socket.id, 'join')) {
                    safeAck(cb, { ok: false, error: 'Bạn thao tác quá nhanh, vui lòng thử lại sau giây lát' });
                    return;
                }
                const code = parseRoomCode(payload.code);
                const room = code ? rooms.get(code) : undefined;
                if (!room) {
                    safeAck(cb, { ok: false, error: 'Không tìm thấy phòng với mã này (hoặc phòng đã đóng)' });
                    return;
                }
                const userName = sanitizeUserName(payload.userName);
                if (!room.members.has(socket.id)) {
                    if (room.members.size >= MAX_MEMBERS_PER_ROOM) {
                        safeAck(cb, { ok: false, error: `Phòng đã đủ ${MAX_MEMBERS_PER_ROOM} người` });
                        return;
                    }
                    leaveCurrentRooms(socket);
                    if (!rooms.has(code)) {
                        safeAck(cb, { ok: false, error: 'Phòng đã đóng' });
                        return;
                    }
                    room.members.set(socket.id, {
                        socketId: socket.id,
                        name: userName,
                        avatar: sanitizeAvatar(payload.avatar),
                        isHost: room.hostSocketId === socket.id,
                    });
                    void socket.join(code);
                    const joinMsg = pushMessage(room, SYSTEM_SENDER, `${userName} đã tham gia phòng`, true);
                    io.to(code).emit('party:chat', joinMsg);
                }
                const state = serializeRoom(room);
                io.to(code).emit('party:state', state);
                safeAck(cb, { ok: true, state });
            } catch {
                safeAck(cb, { ok: false, error: 'Tham gia phòng thất bại' });
            }
        });

        socket.on('party:leave', () => {
            try {
                leaveCurrentRooms(socket);
            } catch {
                // bỏ qua lỗi khi rời phòng
            }
        });

        socket.on('party:sync', (payload: unknown) => {
            try {
                if (!isPlainObject(payload)) return;
                const code = parseRoomCode(payload.code);
                const room = code ? rooms.get(code) : undefined;
                if (!room || room.hostSocketId !== socket.id) return;
                if (!allow(socket.id, 'sync')) return;

                let changed = false;
                if (typeof payload.isPlaying === 'boolean') {
                    room.isPlaying = payload.isPlaying;
                    changed = true;
                }
                if (typeof payload.position === 'number' && Number.isFinite(payload.position)) {
                    room.position = Math.min(Math.max(0, payload.position), 24 * 3600);
                    changed = true;
                }
                if (
                    typeof payload.currentIndex === 'number' &&
                    Number.isInteger(payload.currentIndex) &&
                    payload.currentIndex >= 0 &&
                    payload.currentIndex < room.queue.length
                ) {
                    room.currentIndex = payload.currentIndex;
                    changed = true;
                }
                if (!changed) return;

                room.updatedAt = Date.now();
                io.to(code).emit('party:playback', serializePlayback(room));
            } catch {
                // bỏ qua gói sync lỗi
            }
        });

        // Client chỉ cần gửi songId (hoặc track._id) – server tự nạp bài hát đang hoạt động từ DB
        socket.on('party:queue:add', async (payload: unknown) => {
            try {
                if (!isPlainObject(payload)) return;
                const code = parseRoomCode(payload.code);
                const room = code ? rooms.get(code) : undefined;
                if (!room || !room.members.has(socket.id)) return;
                const songId = extractSongId(payload.track) || extractSongId(payload.songId);
                if (!songId || room.queue.some((t) => t._id === songId)) return;
                if (room.queue.length >= MAX_QUEUE) {
                    socket.emit('party:chat', {
                        id: crypto.randomUUID(),
                        sender: SYSTEM_SENDER,
                        text: `Hàng đợi đã đủ ${MAX_QUEUE} bài`,
                        sentAt: Date.now(),
                        system: true,
                    } satisfies PartyChatMessage);
                    return;
                }
                if (!allow(socket.id, 'queueAdd')) return;

                const track = await loadPartyTrack(songId);
                // Kiểm tra lại trạng thái sau await
                const current = rooms.get(code);
                if (!track || !current || !current.members.has(socket.id)) return;
                if (current.queue.length >= MAX_QUEUE || current.queue.some((t) => t._id === track._id)) return;

                current.queue.push(track);
                if (current.currentIndex < 0) {
                    current.currentIndex = 0;
                    current.position = 0;
                    current.isPlaying = true;
                    current.updatedAt = Date.now();
                }
                const sender = current.members.get(socket.id)?.name || 'Thành viên';
                const msg = pushMessage(current, SYSTEM_SENDER, `${sender} đã thêm "${track.title}" vào hàng đợi`, true);
                io.to(code).emit('party:chat', msg);
                io.to(code).emit('party:state', serializeRoom(current));
            } catch {
                // bỏ qua lỗi tải bài hát
            }
        });

        socket.on('party:queue:play', (payload: unknown) => {
            try {
                if (!isPlainObject(payload)) return;
                const code = parseRoomCode(payload.code);
                const room = code ? rooms.get(code) : undefined;
                if (!room || room.hostSocketId !== socket.id) return;
                if (!allow(socket.id, 'queuePlay')) return;
                if (typeof payload.index !== 'number' || !Number.isInteger(payload.index)) return;
                if (payload.index < 0 || payload.index >= room.queue.length) return;
                room.currentIndex = payload.index;
                room.position = 0;
                room.isPlaying = true;
                room.updatedAt = Date.now();
                io.to(code).emit('party:playback', serializePlayback(room));
            } catch {
                // bỏ qua gói lỗi
            }
        });

        socket.on('party:chat', (payload: unknown) => {
            try {
                if (!isPlainObject(payload)) return;
                const code = parseRoomCode(payload.code);
                const room = code ? rooms.get(code) : undefined;
                const text = optString(payload.text, 400)?.replace(/[\u0000-\u001f\u007f]/g, '').trim();
                if (!room || !room.members.has(socket.id) || !text) return;
                if (!allow(socket.id, 'chat')) return;
                const sender = room.members.get(socket.id)?.name || 'Thành viên';
                const msg = pushMessage(room, sender, text, false);
                io.to(code).emit('party:chat', msg);
            } catch {
                // bỏ qua tin nhắn lỗi
            }
        });

        socket.on('disconnect', () => {
            try {
                leaveCurrentRooms(socket);
            } catch {
                // bỏ qua lỗi khi dọn phòng
            } finally {
                rateState.delete(socket.id);
            }
        });
    });

    return io;
};
