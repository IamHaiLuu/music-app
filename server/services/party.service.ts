import type { Server as HttpServer } from 'http';
import crypto from 'crypto';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { env } from '../config/env';
import Song from '../models/song.model';
import Singer from '../models/singer.model';
import { validObjectIds } from '../helpers/adminList';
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
} as const;
type RateKey = keyof typeof RATE_LIMITS;

const rooms = new Map<string, RoomInternal>();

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

/** Tên hiển thị: trim, tối đa 40 ký tự, chặn mạo danh "Hệ thống". */
const sanitizeUserName = (raw: unknown): string => {
    const name = String(raw ?? '')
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
    if (!payload) return '';
    if (typeof payload === 'string') return payload.trim();
    const p = payload as { _id?: unknown; songId?: unknown };
    return String(p._id ?? p.songId ?? '').trim();
};

/** Dựng PartyTrack từ DB (không tin dữ liệu track do client gửi lên). */
const loadPartyTrack = async (songId: string): Promise<PartyTrack | null> => {
    if (!validObjectIds([songId]).length) return null;
    const song = await Song.findOne({ _id: songId, status: 'active', deleted: false })
        .select('title slug audio avatar duration lrcLyrics instrumentalAudio waveformPeaks singerId')
        .lean();
    if (!song || !song.audio) return null;
    const singer = validObjectIds([song.singerId]).length
        ? await Singer.findOne({ _id: song.singerId, status: 'active', deleted: false }).select('fullName slug').lean()
        : null;
    return {
        _id: String(song._id),
        title: song.title || '',
        slug: song.slug || undefined,
        audio: song.audio,
        avatar: song.avatar || undefined,
        singerName: singer?.fullName || undefined,
        singerSlug: singer?.slug || undefined,
        duration: song.duration || undefined,
        lrcLyrics: song.lrcLyrics || undefined,
        instrumentalAudio: song.instrumentalAudio || undefined,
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
        socket.on(
            'party:create',
            async (
                payload: {
                    roomName?: string;
                    userName?: string;
                    avatar?: string;
                    initialTrack?: Partial<PartyTrack> | null;
                    initialSongId?: string;
                    songId?: string;
                },
                cb?: (res: { ok: boolean; state?: PartyRoomState; error?: string }) => void
            ) => {
                try {
                    if (!allow(socket.id, 'create')) {
                        cb?.({ ok: false, error: 'Bạn tạo phòng quá nhanh, vui lòng thử lại sau ít phút' });
                        return;
                    }
                    if (rooms.size >= MAX_ROOMS) {
                        cb?.({ ok: false, error: 'Hệ thống đang có quá nhiều phòng nghe chung, vui lòng thử lại sau' });
                        return;
                    }
                    const songId = extractSongId(payload?.initialTrack) || extractSongId(payload?.initialSongId ?? payload?.songId);
                    const initialTrack = songId ? await loadPartyTrack(songId).catch(() => null) : null;

                    // Kiểm tra lại sau await (có thể đã đạt giới hạn / socket đã ngắt)
                    if (!socket.connected) return;
                    if (rooms.size >= MAX_ROOMS) {
                        cb?.({ ok: false, error: 'Hệ thống đang có quá nhiều phòng nghe chung, vui lòng thử lại sau' });
                        return;
                    }

                    leaveCurrentRooms(socket);
                    const code = makeCode();
                    const name = String(payload?.roomName || '').trim().slice(0, 60) || 'Phòng nghe chung';
                    const userName = sanitizeUserName(payload?.userName);
                    const host: PartyMember = {
                        socketId: socket.id,
                        name: userName,
                        avatar: sanitizeAvatar(payload?.avatar),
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
                    cb?.({ ok: true, state });
                } catch {
                    cb?.({ ok: false, error: 'Tạo phòng thất bại' });
                }
            }
        );

        socket.on(
            'party:join',
            (
                payload: { code?: string; userName?: string; avatar?: string },
                cb?: (res: { ok: boolean; state?: PartyRoomState; error?: string }) => void
            ) => {
                const code = String(payload?.code || '').trim().toUpperCase();
                const room = rooms.get(code);
                if (!room) {
                    cb?.({ ok: false, error: 'Không tìm thấy phòng với mã này (hoặc phòng đã đóng)' });
                    return;
                }
                const userName = sanitizeUserName(payload?.userName);
                if (!room.members.has(socket.id)) {
                    if (room.members.size >= MAX_MEMBERS_PER_ROOM) {
                        cb?.({ ok: false, error: `Phòng đã đủ ${MAX_MEMBERS_PER_ROOM} người` });
                        return;
                    }
                    leaveCurrentRooms(socket);
                    // Phòng có thể vừa bị xóa nếu socket này là thành viên cuối cùng của chính nó (không xảy ra vì đã check has)
                    if (!rooms.has(code)) {
                        cb?.({ ok: false, error: 'Phòng đã đóng' });
                        return;
                    }
                    room.members.set(socket.id, {
                        socketId: socket.id,
                        name: userName,
                        avatar: sanitizeAvatar(payload?.avatar),
                        isHost: room.hostSocketId === socket.id,
                    });
                    void socket.join(code);
                    const joinMsg = pushMessage(room, SYSTEM_SENDER, `${userName} đã tham gia phòng`, true);
                    io.to(code).emit('party:chat', joinMsg);
                }
                const state = serializeRoom(room);
                io.to(code).emit('party:state', state);
                cb?.({ ok: true, state });
            }
        );

        socket.on('party:leave', () => {
            leaveCurrentRooms(socket);
        });

        socket.on(
            'party:sync',
            (payload: { code?: string; isPlaying?: boolean; position?: number; currentIndex?: number }) => {
                const code = String(payload?.code || '').trim().toUpperCase();
                const room = rooms.get(code);
                if (!room || room.hostSocketId !== socket.id) return;
                if (typeof payload.isPlaying === 'boolean') room.isPlaying = payload.isPlaying;
                if (typeof payload.position === 'number' && Number.isFinite(payload.position)) {
                    room.position = Math.min(Math.max(0, payload.position), 24 * 3600);
                }
                if (
                    typeof payload.currentIndex === 'number' &&
                    Number.isInteger(payload.currentIndex) &&
                    payload.currentIndex >= 0 &&
                    payload.currentIndex < room.queue.length
                ) {
                    room.currentIndex = payload.currentIndex;
                }
                room.updatedAt = Date.now();
                io.to(code).emit('party:state', serializeRoom(room));
            }
        );

        // Client chỉ cần gửi songId (hoặc track._id) – server tự nạp bài hát đang hoạt động từ DB
        socket.on('party:queue:add', async (payload: { code?: string; track?: Partial<PartyTrack>; songId?: string }) => {
            try {
                const code = String(payload?.code || '').trim().toUpperCase();
                const room = rooms.get(code);
                if (!room || !room.members.has(socket.id)) return;
                const songId = extractSongId(payload?.track) || extractSongId(payload?.songId);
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

        socket.on('party:queue:play', (payload: { code?: string; index?: number }) => {
            const code = String(payload?.code || '').trim().toUpperCase();
            const room = rooms.get(code);
            if (!room || room.hostSocketId !== socket.id) return;
            const idx = Number(payload?.index);
            if (!Number.isInteger(idx) || idx < 0 || idx >= room.queue.length) return;
            room.currentIndex = idx;
            room.position = 0;
            room.isPlaying = true;
            room.updatedAt = Date.now();
            io.to(code).emit('party:state', serializeRoom(room));
        });

        socket.on('party:chat', (payload: { code?: string; text?: string }) => {
            const code = String(payload?.code || '').trim().toUpperCase();
            const room = rooms.get(code);
            const text = String(payload?.text || '').trim();
            if (!room || !room.members.has(socket.id) || !text) return;
            if (!allow(socket.id, 'chat')) return;
            const sender = room.members.get(socket.id)?.name || 'Thành viên';
            const msg = pushMessage(room, sender, text, false);
            io.to(code).emit('party:chat', msg);
        });

        socket.on('disconnect', () => {
            leaveCurrentRooms(socket);
            rateState.delete(socket.id);
        });
    });

    return io;
};
