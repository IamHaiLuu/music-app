/**
 * Shared API contract giữa Express backend (BackEnd/) và React frontend (client/).
 * Chỉ chứa type + hằng số thuần (không import thư viện) để dùng được ở cả 2 phía.
 */

// ===================== Envelope chuẩn =====================
export interface Pagination {
    currentPage: number;
    limitItems: number;
    totalPage: number;
    totalItems: number;
}

export interface ApiResponse<T> {
    success: boolean;
    data: T | null;
    message: string;
    pagination?: Pagination;
    errors?: Record<string, string>;
}

// ===================== Entities (DTO) =====================
export type RecordStatus = 'active' | 'inactive';

export interface BaseDoc {
    _id: string;
    deleted?: boolean;
    deleteAt?: string | null;
    createdAt?: string;
    updatedAt?: string;
}

export interface TopicDTO extends BaseDoc {
    title: string;
    avatar?: string;
    avatarKey?: string;
    description?: string;
    status?: RecordStatus | string;
    position?: number;
    slug?: string;
    createdBy?: string;
    updatedBy?: string;
}

export interface SingerDTO extends BaseDoc {
    fullName: string;
    description?: string;
    avatar?: string;
    avatarKey?: string;
    status?: RecordStatus | string;
    position?: number;
    slug?: string;
    followerCount?: number;
    songCount?: number;
}

export interface AlbumDTO extends BaseDoc {
    title: string;
    description?: string;
    avatar?: string;
    avatarKey?: string;
    singerId?: string;
    releaseYear?: number;
    status?: RecordStatus | string;
    position?: number;
    slug?: string;
    infoSinger?: SingerBrief | null;
    songCount?: number;
}

export interface SongDTO extends BaseDoc {
    title: string;
    avatar?: string;
    coverKey?: string;
    description?: string;
    singerId?: string;
    singerIds?: string[];
    topicId?: string;
    topicIds?: string[];
    albumId?: string;
    duration?: number;
    like: number;
    listen: number;
    lyrics?: string;
    lrcLyrics?: string;
    allowDownload?: boolean;
    audio?: string;
    audioKey?: string;
    audioVersion?: number;
    downloadUrl?: string;
    waveformPeaks?: number[];
    instrumentalAudio?: string;
    instrumentalKey?: string;
    status?: RecordStatus | string;
    position?: number;
    slug: string;
}

export interface SingerBrief {
    _id: string;
    fullName: string;
    avatar?: string;
    slug?: string;
}

export interface TopicBrief {
    _id: string;
    title: string;
    slug?: string;
}

export interface AlbumBrief {
    _id: string;
    title: string;
    slug?: string;
    avatar?: string;
}

export interface SongWithSinger extends SongDTO {
    infoSinger: SingerDTO | null;
    infoSingers?: SingerBrief[];
    infoTopic?: TopicBrief | null;
}

export interface UserDTO extends BaseDoc {
    fullName: string;
    email: string;
    phone?: string;
    avatar?: string;
    avatarKey?: string;
    status: RecordStatus | string;
    emailVerified?: boolean;
    googleLinked?: boolean;
}

export interface RoleDTO extends BaseDoc {
    title: string;
    description?: string;
    permissions: string[];
    slug?: string;
}

export interface AccountDTO extends BaseDoc {
    fullName: string;
    email: string;
    phone?: string;
    avatar?: string;
    avatarKey?: string;
    role_id?: string;
    status?: RecordStatus | string;
    role?: RoleDTO | null;
}

export interface SettingGeneralDTO {
    _id?: string;
    webSiteName?: string;
    logo?: string;
    logoKey?: string;
    phone?: string;
    email?: string;
    address?: string;
    copyRight?: string;
}

export interface FavoriteSongItem {
    _id: string;
    userId: string;
    songId: string;
    createdAt?: string;
    infoSong: SongDTO;
    infoSinger: SingerDTO;
}

export interface PlaylistDTO extends BaseDoc {
    userId: string;
    title: string;
    description?: string;
    avatar?: string;
    avatarKey?: string;
    isPublic: boolean;
    songIds: string[];
    slug?: string;
    owner?: { _id: string; fullName: string; avatar?: string } | null;
    songs?: SongWithSinger[];
    songCount?: number;
}

export interface HistoryItem {
    _id: string;
    songId: string;
    playedAt: string;
    infoSong: SongWithSinger;
}

export interface CommentDTO extends BaseDoc {
    songId: string;
    userId: string;
    parentId?: string | null;
    content: string;
    status: 'active' | 'hidden' | string;
    user?: { _id: string; fullName: string; avatar?: string } | null;
    song?: { _id: string; title: string; slug: string } | null;
    replies?: CommentDTO[];
}

export interface AuditLogDTO {
    _id: string;
    accountId: string;
    accountName?: string;
    accountEmail?: string;
    action: string;
    resource: string;
    resourceId?: string;
    details?: string;
    createdAt: string;
}

export type TrashResource = 'songs' | 'topics' | 'singers' | 'albums' | 'accounts' | 'users' | 'roles';

export interface TrashItemDTO {
    _id: string;
    resource: TrashResource;
    label: string;
    avatar?: string;
    deleteAt?: string | null;
    deletedBy?: string;
}

// ===================== Client response data =====================
export interface HomeData {
    topics: TopicDTO[];
    songs: SongWithSinger[];
    newSongs: SongWithSinger[];
    topSingers: SingerDTO[];
    albums: AlbumDTO[];
}

export interface SongsByTopicData {
    topic: TopicDTO;
    songs: SongWithSinger[];
}

export interface SingerDetailData {
    singer: SingerDTO;
    songs: SongWithSinger[];
    albums: AlbumDTO[];
    followerCount: number;
    isFollowing: boolean;
}

export interface AlbumDetailData {
    album: AlbumDTO;
    singer: SingerBrief | null;
    songs: SongWithSinger[];
}

export interface SongDetailData {
    song: SongDTO;
    singer: SingerBrief | null;
    singers: SingerBrief[];
    topic: TopicBrief | null;
    topics: TopicBrief[];
    album: AlbumBrief | null;
    isFavoriteSong: boolean;
    isLikedSong: boolean;
}

export interface ChartsData {
    period: 'week' | 'month' | 'all';
    topListen: SongWithSinger[];
    topLike: SongWithSinger[];
    newReleases: SongWithSinger[];
}

export interface LikeData {
    like: number;
    isLikedSong: boolean;
}

export interface ListenData {
    listen: number;
    counted?: boolean;
}

export interface SearchData {
    keyword: string;
    songs: SongWithSinger[];
    singers?: SingerDTO[];
    topics?: TopicDTO[];
    albums?: AlbumDTO[];
    playlists?: PlaylistDTO[];
}

export interface AudioMetadataDTO {
    duration: number;
    title?: string;
    artist?: string;
    album?: string;
    coverDataUrl?: string;
    lrcLyrics?: string;
    plainLyrics?: string;
}

export interface LrcLookupResult {
    found: boolean;
    lrcLyrics?: string;
    plainLyrics?: string;
    source?: 'lrclib';
    trackName?: string;
    artistName?: string;
}

export type LrcSource = 'embedded' | 'lrclib' | 'lrclib+ai-align' | 'ai-align' | 'ai-transcribe';
export type LrcAlignerType = 'ctc' | 'whisper';
export type LrcLineStatus = 'aligned' | 'ambiguous' | 'missing' | 'transcribed';

export interface LrcLineReport {
    lineId: number;
    text: string;
    startSec: number | null;
    confidence: number;
    status: LrcLineStatus;
    reason?: string | null;
    firstClearSyllable?: number | null;
    syllableCount?: number;
    clearSyllableCount?: number;
}

export interface LrcGenerateResult {
    lrcLyrics: string;
    plainLyrics: string;
    language: string;
    duration: number;
    mode: 'transcribe' | 'align';
    segments: number;
    model?: string;
    aligner?: string;
    matchedLines?: number;
    alignedLines?: number;
    ambiguousLines?: number;
    missingLines?: number;
    needsReviewCount?: number;
    needsReviewRate?: number;
    avgConfidence?: number;
    totalLines?: number;
    /** Phần trăm dòng đạt độ tin cậy cao ở chế độ căn lời; null khi tự chép lời hoặc nguồn ngoài chưa đối chiếu âm học. */
    matchRate?: number | null;
    lowConfidenceIndices?: number[];
    reviewIndices?: number[];
    missingIndices?: number[];
    lines?: LrcLineReport[];
    source?: LrcSource;
    steps?: string[];
    audioVersion?: number;
}

export interface LrcWorkerStatus {
    available: boolean;
    model?: string;
    defaultModel?: string;
    availableModels?: string[];
    aligner?: string;
    availableAligners?: string[];
    device?: string;
    loaded?: boolean;
}

// ===================== Module 1, 4, 5, 6, 11 DTOs =====================
export interface PersonalStatsDTO {
    period: 'week' | 'month' | 'all';
    totalPlays: number;
    totalMinutes: number;
    uniqueSongs: number;
    topSongs: Array<SongWithSinger & { playCount: number }>;
    topSingers: Array<{ _id: string; fullName: string; slug?: string; avatar?: string; playCount: number }>;
    topTopics: Array<{ _id: string; title: string; slug?: string; playCount: number; percent: number }>;
    dailyActivity: Array<{ date: string; count: number }>;
}

export interface RecommendationsDTO {
    reason: string;
    songs: SongWithSinger[];
}

export type NotificationType = 'new_song' | 'new_album' | 'comment_reply' | 'system';

export interface NotificationDTO {
    _id: string;
    userId: string;
    type: NotificationType;
    title: string;
    message: string;
    link?: string;
    image?: string;
    read: boolean;
    createdAt: string;
}

export type ReportTargetType = 'song' | 'comment';
export type ReportReason = 'broken_audio' | 'wrong_lyrics' | 'copyright' | 'spam' | 'inappropriate' | 'other';
export type ReportStatus = 'pending' | 'resolved' | 'dismissed';

export interface ReportDTO {
    _id: string;
    userId: string;
    user?: { _id: string; fullName: string; email?: string } | null;
    targetType: ReportTargetType;
    targetId: string;
    targetLabel?: string;
    targetLink?: string;
    reason: ReportReason;
    details: string;
    status: ReportStatus;
    resolutionNote?: string;
    createdAt: string;
}

export interface UserSessionDTO {
    _id: string;
    device: string;
    browser: string;
    os: string;
    ip: string;
    lastActiveAt: string;
    createdAt: string;
    isCurrent: boolean;
}

export interface AuthConfigDTO {
    googleClientId: string;
}

export interface PartyTrack {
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

export interface PartyMember {
    socketId: string;
    name: string;
    avatar?: string;
    isHost: boolean;
}

export interface PartyChatMessage {
    id: string;
    sender: string;
    text: string;
    sentAt: number;
    system?: boolean;
}

export interface PartyPlaybackSync {
    code: string;
    currentIndex: number;
    isPlaying: boolean;
    position: number;
    updatedAt: number;
}

export interface PartyRoomState {
    code: string;
    name: string;
    hostSocketId: string;
    members: PartyMember[];
    queue: PartyTrack[];
    currentIndex: number;
    isPlaying: boolean;
    position: number;
    updatedAt: number;
    messages: PartyChatMessage[];
}

export type LikeType = 'yes' | 'no';
export type FavoriteType = 'yes' | 'no';

// ===================== Client request bodies =====================
export interface LoginBody {
    email: string;
    password: string;
}
export interface RegisterBody {
    fullName: string;
    email: string;
    password: string;
}
export interface ForgotPasswordBody {
    email: string;
}
export interface OtpPasswordBody {
    email: string;
    otp: string;
}
export interface ResetPasswordBody {
    password: string;
    confirmPassword: string;
}
export interface ChangePasswordBody {
    currentPassword: string;
    newPassword: string;
    confirmPassword: string;
}
export interface PlaylistBody {
    title: string;
    description?: string;
    isPublic?: boolean;
}

// ===================== Admin =====================
export interface FilterStatusItem {
    name: string;
    status: string;
    class: string;
}

export interface AdminListData<T> {
    items: T[];
    filterStatus: FilterStatusItem[];
    keyword: string;
}

export interface AdminListQuery {
    status?: string;
    keyword?: string;
    sortKey?: string;
    sortValue?: 'asc' | 'desc';
    page?: number;
    limit?: number;
    topicId?: string;
    singerId?: string;
    albumId?: string;
    hasLrc?: 'yes' | 'no' | '';
    hasKaraoke?: 'yes' | 'no' | '';
    hasWaveform?: 'yes' | 'no' | '';
    allowDownload?: 'yes' | 'no' | '';
    releaseYear?: string | number;
    dateFrom?: string;
    dateTo?: string;
}

export interface AdminSongItem extends SongDTO {
    infoSinger: { _id: string; fullName: string } | null;
    infoTopic: { _id: string; title: string } | null;
    infoAlbum?: { _id: string; title: string } | null;
}

export interface SongFormOptions {
    topics: TopicBrief[];
    singers: { _id: string; fullName: string }[];
    albums: { _id: string; title: string; singerId?: string }[];
}

export interface AdminMeData {
    account: AccountDTO;
    role: RoleDTO | null;
    isSuperAdmin: boolean;
}

export interface DailyListenStat {
    date: string; // YYYY-MM-DD
    count: number;
}

export interface DashboardData {
    totalSongs: number;
    totalTopics: number;
    totalSingers: number;
    totalAlbums: number;
    totalUsers: number;
    totalAccounts: number;
    totalComments: number;
    totalListens: number;
    totalLikes: number;
    dailyListens: DailyListenStat[];
    topSongs: AdminSongItem[];
    topSingers: Array<{ _id: string; fullName: string; avatar?: string; totalListens: number; songCount: number }>;
    recentUsers: UserDTO[];
}

export type ChangeMultiType = 'active' | 'inactive' | 'delete-all' | 'change-position';

export interface ChangeMultiBody {
    /** Mảng id, hoặc chuỗi "id1, id2" (tương thích bản cũ). Với change-position: "id-position". */
    ids: string[] | string;
    type: ChangeMultiType;
}

export interface RoleBody {
    title: string;
    description?: string;
}

export interface PermissionsBody {
    permissions: { id: string; permissions: string[] }[];
}

// ===================== Permissions =====================
export const PERMISSION_GROUPS = [
    {
        title: 'Quản lý chủ đề',
        items: [
            { key: 'topics_view', label: 'Xem' },
            { key: 'topics_create', label: 'Tạo mới' },
            { key: 'topics_edit', label: 'Sửa' },
            { key: 'topics_delete', label: 'Xóa' },
        ],
    },
    {
        title: 'Quản lý bài hát',
        items: [
            { key: 'songs_view', label: 'Xem' },
            { key: 'songs_create', label: 'Tạo mới' },
            { key: 'songs_edit', label: 'Sửa' },
            { key: 'songs_delete', label: 'Xóa' },
        ],
    },
    {
        title: 'Quản lý ca sĩ',
        items: [
            { key: 'singers_view', label: 'Xem' },
            { key: 'singers_create', label: 'Tạo mới' },
            { key: 'singers_edit', label: 'Sửa' },
            { key: 'singers_delete', label: 'Xóa' },
        ],
    },
    {
        title: 'Quản lý Album',
        items: [
            { key: 'albums_view', label: 'Xem' },
            { key: 'albums_create', label: 'Tạo mới' },
            { key: 'albums_edit', label: 'Sửa' },
            { key: 'albums_delete', label: 'Xóa' },
        ],
    },
    {
        title: 'Quản lý bình luận',
        items: [
            { key: 'comments_view', label: 'Xem' },
            { key: 'comments_delete', label: 'Ẩn / Xóa' },
        ],
    },
    {
        title: 'Báo cáo & Kiểm duyệt',
        items: [
            { key: 'reports_view', label: 'Xem báo cáo' },
            { key: 'reports_manage', label: 'Xử lý báo cáo' },
        ],
    },
    {
        title: 'Nhóm quyền',
        items: [
            { key: 'roles_view', label: 'Xem' },
            { key: 'roles_create', label: 'Tạo mới' },
            { key: 'roles_edit', label: 'Sửa' },
            { key: 'roles_delete', label: 'Xóa' },
            { key: 'roles_permissions', label: 'Phân quyền' },
        ],
    },
    {
        title: 'Tài khoản Admin',
        items: [
            { key: 'accounts_view', label: 'Xem' },
            { key: 'accounts_create', label: 'Tạo mới' },
            { key: 'accounts_edit', label: 'Sửa' },
            { key: 'accounts_delete', label: 'Xóa' },
        ],
    },
    {
        title: 'Tài khoản Khách hàng',
        items: [
            { key: 'users_view', label: 'Xem' },
            { key: 'users_create', label: 'Tạo mới' },
            { key: 'users_edit', label: 'Sửa' },
            { key: 'users_delete', label: 'Xóa' },
        ],
    },
    {
        title: 'Hệ thống & Cài đặt',
        items: [
            { key: 'setting', label: 'Cài đặt chung' },
            { key: 'trash', label: 'Thùng rác & Khôi phục' },
            { key: 'audit_view', label: 'Xem nhật ký thao tác' },
        ],
    },
] as const;

export type Permission = (typeof PERMISSION_GROUPS)[number]['items'][number]['key'];
