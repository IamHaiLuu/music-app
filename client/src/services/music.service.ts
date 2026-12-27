import { api } from './http';
import type {
    AlbumDTO,
    AlbumDetailData,
    AuthConfigDTO,
    ChangePasswordBody,
    ChartsData,
    CommentDTO,
    FavoriteSongItem,
    FavoriteType,
    ForgotPasswordBody,
    HistoryItem,
    HomeData,
    LikeData,
    LikeType,
    ListenData,
    LoginBody,
    NotificationDTO,
    OtpPasswordBody,
    PersonalStatsDTO,
    PlaylistDTO,
    RecommendationsDTO,
    RegisterBody,
    ReportDTO,
    ReportReason,
    ReportTargetType,
    ResetPasswordBody,
    SearchData,
    SettingGeneralDTO,
    SingerDTO,
    SingerDetailData,
    SongDetailData,
    SongWithSinger,
    SongsByTopicData,
    TopicDTO,
    UserDTO,
    UserSessionDTO,
} from '@shared/types/api';

export const musicService = {
    home: () => api.get<HomeData>('/home'),
    topics: () => api.get<TopicDTO[]>('/topics'),
    songsByTopic: (slugTopic: string, page = 1) =>
        api.get<SongsByTopicData>(`/topics/${encodeURIComponent(slugTopic)}/songs`, { page }),
    singers: () => api.get<SingerDTO[]>('/singers'),
    singerDetail: (slugOrId: string) => api.get<SingerDetailData>(`/singers/${encodeURIComponent(slugOrId)}`),
    toggleFollowSinger: (idSinger: string) =>
        api.patch<{ isFollowing: boolean; followerCount: number }>(`/singers/${idSinger}/follow`),
    albums: () => api.get<AlbumDTO[]>('/albums'),
    albumDetail: (slugOrId: string) => api.get<AlbumDetailData>(`/albums/${encodeURIComponent(slugOrId)}`),
    charts: (period: 'week' | 'month' | 'all' = 'all') => api.get<ChartsData>('/charts', { period }),
    songDetail: (slugSong: string) => api.get<SongDetailData>(`/songs/${encodeURIComponent(slugSong)}`),
    refreshStreamUrl: (idSong: string) =>
        api.get<{ audio?: string; instrumentalAudio?: string; downloadUrl?: string; audioVersion?: number }>(
            `/songs/${encodeURIComponent(idSong)}/stream-url`
        ),
    relatedSongs: (idSong: string, limit = 6) => api.get<SongWithSinger[]>(`/songs/${idSong}/related`, { limit }),
    like: (idSong: string, type: LikeType) => api.patch<LikeData>(`/songs/${idSong}/like/${type}`),
    favorite: (idSong: string, type: FavoriteType) =>
        api.patch<{ isFavoriteSong: boolean }>(`/songs/${idSong}/favorite/${type}`),
    listen: (idSong: string) => api.patch<ListenData>(`/songs/${idSong}/listen`),
    favoriteSongs: () => api.get<FavoriteSongItem[]>('/favorite-songs'),
    history: () => api.get<HistoryItem[]>('/history'),
    clearHistory: () => api.delete<null>('/history'),
    comments: (idSong: string, page = 1) => api.get<CommentDTO[]>(`/songs/${idSong}/comments`, { page }),
    addComment: (idSong: string, content: string, parentId?: string) =>
        api.post<CommentDTO>(`/songs/${idSong}/comments`, { content, parentId }),
    deleteComment: (id: string) => api.delete<null>(`/comments/${id}`),
    playlists: (scope: 'mine' | 'public' = 'mine') => api.get<PlaylistDTO[]>('/playlists', { scope }),
    playlistDetail: (idOrSlug: string) => api.get<PlaylistDTO>(`/playlists/${encodeURIComponent(idOrSlug)}`),
    createPlaylist: (form: FormData) => api.post<PlaylistDTO>('/playlists', form),
    updatePlaylist: (id: string, form: FormData) => api.patch<PlaylistDTO>(`/playlists/${id}`, form),
    deletePlaylist: (id: string) => api.delete<null>(`/playlists/${id}`),
    addSongToPlaylist: (playlistId: string, songId: string) =>
        api.post<PlaylistDTO>(`/playlists/${playlistId}/songs`, { songId }),
    removeSongFromPlaylist: (playlistId: string, songId: string) =>
        api.delete<PlaylistDTO>(`/playlists/${playlistId}/songs/${songId}`),
    reorderPlaylist: (playlistId: string, songIds: string[]) =>
        api.patch<PlaylistDTO>(`/playlists/${playlistId}/reorder`, { songIds }),
    search: (params: { keyword?: string; topicId?: string; sort?: string; page?: number }) =>
        api.get<SearchData>('/search', params),
    suggest: (keyword: string) => api.get<SearchData>('/search/suggest', { keyword }),
    settingGeneral: () => api.get<SettingGeneralDTO | null>('/settings/general'),
    // Module #1: Personal Stats & Recommendations
    personalStats: (period: 'week' | 'month' | 'all' = 'all') => api.get<PersonalStatsDTO>('/me/stats', { period }),
    recommendations: () => api.get<RecommendationsDTO>('/recommendations'),
    // Module #5: Notifications
    notifications: () => api.get<{ items: NotificationDTO[]; unreadCount: number }>('/notifications'),
    markNotificationRead: (id: string) => api.patch<null>(`/notifications/${id}/read`),
    markAllNotificationsRead: () => api.patch<null>('/notifications/read-all'),
    // Module #6: Content Reports
    submitReport: (body: { targetType: ReportTargetType; targetId: string; reason: ReportReason; details?: string }) =>
        api.post<ReportDTO>('/reports', body),
    // Module #4: Active Party Rooms
    partyRooms: () =>
        api.get<Array<{ code: string; name: string; memberCount: number; isPlaying: boolean; currentTrack?: { title: string; avatar?: string } | null }>>(
            '/party/rooms'
        ),
};

export const authService = {
    config: () => api.get<AuthConfigDTO>('/auth/config'),
    googleLogin: (idToken: string, password?: string) =>
        api.post<UserDTO>('/auth/google', password ? { idToken, password } : { idToken }),
    linkGoogle: (idToken: string, currentPassword: string) =>
        api.post<UserDTO>('/auth/google/link', { idToken, currentPassword }),
    sessions: () => api.get<UserSessionDTO[]>('/auth/sessions'),
    revokeSession: (id: string) => api.delete<null>(`/auth/sessions/${id}`),
    revokeOtherSessions: () => api.delete<{ revokedCount: number }>('/auth/sessions'),
    me: () => api.get<UserDTO | null>('/auth/me'),
    updateMe: (form: FormData) => api.patch<UserDTO>('/auth/me', form),
    login: (body: LoginBody) => api.post<UserDTO>('/auth/login', body),
    register: (body: RegisterBody) => api.post<UserDTO>('/auth/register', body),
    logout: () => api.post<null>('/auth/logout'),
    verifyEmail: (token: string) => api.post<UserDTO | null>('/auth/verify-email', { token }),
    resendVerification: () => api.post<null>('/auth/resend-verification'),
    forgotPassword: (body: ForgotPasswordBody) => api.post<{ email: string }>('/auth/password/forgot', body),
    otpPassword: (body: OtpPasswordBody) => api.post<{ email: string }>('/auth/password/otp', body),
    resetPassword: (body: ResetPasswordBody) => api.post<null>('/auth/password/reset', body),
    changePassword: (body: ChangePasswordBody) => api.patch<null>('/auth/password/change', body),
};
