import type { AxiosProgressEvent } from 'axios';
import { api } from './http';
import type {
    AccountDTO,
    AdminListData,
    AdminListQuery,
    AdminMeData,
    AdminSongItem,
    AlbumDTO,
    AudioMetadataDTO,
    AuditLogDTO,
    ChangeMultiBody,
    ChangePasswordBody,
    CommentDTO,
    DashboardData,
    ForgotPasswordBody,
    LoginBody,
    LrcGenerateResult,
    LrcLookupResult,
    LrcWorkerStatus,
    OtpPasswordBody,
    PermissionsBody,
    RecordStatus,
    ReportDTO,
    ReportStatus,
    ResetPasswordBody,
    RoleBody,
    RoleDTO,
    SettingGeneralDTO,
    SingerDTO,
    SongDTO,
    SongFormOptions,
    TopicDTO,
    TrashItemDTO,
    TrashResource,
    UserDTO,
} from '@shared/types/api';

type Progress = (event: AxiosProgressEvent) => void;

/** CRUD chung cho topics / singers / songs / albums (list có filter, search, sort, pagination). */
const catalogResource = <TItem, TDetail>(resource: string) => ({
    list: (query: AdminListQuery) =>
        api.get<AdminListData<TItem>>(`/admin/${resource}`, query as Record<string, string | number | undefined>),
    detail: (id: string) => api.get<TDetail>(`/admin/${resource}/${id}`),
    create: (form: FormData, onUploadProgress?: Progress) =>
        api.post<TDetail>(`/admin/${resource}`, form, { onUploadProgress }),
    update: (id: string, form: FormData, onUploadProgress?: Progress) =>
        api.patch<TDetail>(`/admin/${resource}/${id}`, form, { onUploadProgress }),
    changeStatus: (id: string, status: RecordStatus) =>
        api.patch<{ status: string }>(`/admin/${resource}/${id}/status/${status}`),
    changeMulti: (body: ChangeMultiBody) => api.patch<null>(`/admin/${resource}/change-multi`, body),
    remove: (id: string) => api.delete<null>(`/admin/${resource}/${id}`),
});

/** CRUD chung cho accounts / users (có search, lọc nâng cao, sort, pagination). */
const personResource = <T>(resource: string) => ({
    list: (query?: {
        keyword?: string;
        status?: string;
        role_id?: string;
        emailVerified?: string;
        authProvider?: string;
        dateFrom?: string;
        dateTo?: string;
        sortKey?: string;
        sortValue?: 'asc' | 'desc';
        limit?: number;
        page?: number;
    }) => api.get<T[]>(`/admin/${resource}`, query as Record<string, string | number | undefined>),
    detail: (id: string) => api.get<T>(`/admin/${resource}/${id}`),
    create: (form: FormData) => api.post<T>(`/admin/${resource}`, form),
    update: (id: string, form: FormData) => api.patch<T>(`/admin/${resource}/${id}`, form),
    changeStatus: (id: string, status: RecordStatus) =>
        api.patch<{ status: string }>(`/admin/${resource}/${id}/status/${status}`),
    remove: (id: string) => api.delete<null>(`/admin/${resource}/${id}`),
});

export const adminService = {
    auth: {
        login: (body: LoginBody) => api.post<AdminMeData>('/admin/auth/login', body),
        logout: () => api.post<null>('/admin/auth/logout'),
        me: () => api.get<AdminMeData | null>('/admin/auth/me'),
        updateMe: (form: FormData) => api.patch<AdminMeData>('/admin/auth/me', form),
        changePassword: (body: ChangePasswordBody) => api.patch<null>('/admin/auth/password/change', body),
        forgotPassword: (body: ForgotPasswordBody) => api.post<{ email: string }>('/admin/auth/password/forgot', body),
        otpPassword: (body: OtpPasswordBody) => api.post<{ email: string }>('/admin/auth/password/otp', body),
        resetPassword: (body: ResetPasswordBody) => api.post<null>('/admin/auth/password/reset', body),
    },
    dashboard: () => api.get<DashboardData>('/admin/dashboard'),
    topics: catalogResource<TopicDTO, TopicDTO>('topics'),
    singers: catalogResource<SingerDTO, SingerDTO>('singers'),
    albums: catalogResource<AlbumDTO, AlbumDTO>('albums'),
    songs: {
        ...catalogResource<AdminSongItem, SongDTO>('songs'),
        formOptions: () => api.get<SongFormOptions>('/admin/songs/form-options'),
        parseMetadata: (file: File) => {
            const fd = new FormData();
            fd.append('audio', file);
            return api.post<AudioMetadataDTO>('/admin/songs/parse-metadata', fd);
        },
        lrcWorkerStatus: () => api.get<LrcWorkerStatus>('/admin/songs/lrc-worker/status'),
        lookupLrc: (params: { title: string; artist?: string; duration?: number }) =>
            api.get<LrcLookupResult>('/admin/songs/lookup-lrc', params),
        generateLrc: (form: FormData) =>
            api.post<LrcGenerateResult>('/admin/songs/generate-lrc', form, { timeout: 480_000 }),
        autoLrc: (form: FormData) =>
            api.post<LrcGenerateResult>('/admin/songs/auto-lrc', form, { timeout: 480_000 }),
        generateWaveform: (id: string) =>
            api.post<{ waveformPeaks: number[] }>(`/admin/songs/${id}/generate-waveform`, undefined, { timeout: 60_000 }),
        generateKaraoke: (id: string) =>
            api.post<{ instrumentalAudio: string; instrumentalKey: string }>(
                `/admin/songs/${id}/generate-karaoke`,
                undefined,
                { timeout: 150_000 }
            ),
    },
    reports: {
        list: (query?: {
            status?: string;
            targetType?: string;
            reason?: string;
            keyword?: string;
            dateFrom?: string;
            dateTo?: string;
            limit?: number;
            page?: number;
        }) => api.get<ReportDTO[]>('/admin/reports', query as Record<string, string | number | undefined>),
        update: (
            id: string,
            body: { status: ReportStatus; resolutionNote?: string; action?: 'hide_comment' | 'deactivate_song' | 'none' }
        ) => api.patch<ReportDTO>(`/admin/reports/${id}`, body),
    },
    comments: {
        list: (query?: {
            status?: string;
            keyword?: string;
            songId?: string;
            type?: string;
            dateFrom?: string;
            dateTo?: string;
            sort?: string;
            limit?: number;
            page?: number;
        }) => api.get<CommentDTO[]>('/admin/comments', query as Record<string, string | number | undefined>),
        changeStatus: (id: string, status: 'active' | 'hidden') =>
            api.patch<{ status: string }>(`/admin/comments/${id}/status/${status}`),
        remove: (id: string) => api.delete<null>(`/admin/comments/${id}`),
    },
    accounts: personResource<AccountDTO>('accounts'),
    users: personResource<UserDTO>('users'),
    roles: {
        list: (keyword?: string) => api.get<RoleDTO[]>('/admin/roles', { keyword }),
        detail: (id: string) => api.get<RoleDTO>(`/admin/roles/${id}`),
        create: (body: RoleBody) => api.post<RoleDTO>('/admin/roles', body),
        update: (id: string, body: RoleBody) => api.patch<RoleDTO>(`/admin/roles/${id}`, body),
        remove: (id: string) => api.delete<null>(`/admin/roles/${id}`),
        updatePermissions: (body: PermissionsBody) => api.patch<RoleDTO[]>('/admin/roles/permissions', body),
    },
    trash: {
        list: (query?: { resource?: TrashResource | ''; keyword?: string; sort?: string } | TrashResource | '') => {
            const params = typeof query === 'string' ? { resource: query } : query;
            return api.get<TrashItemDTO[]>('/admin/trash', params as Record<string, string | number | undefined>);
        },
        restore: (resource: TrashResource, id: string) => api.post<null>(`/admin/trash/${resource}/${id}/restore`),
        permanentDelete: (resource: TrashResource, id: string) =>
            api.delete<null>(`/admin/trash/${resource}/${id}/permanent`),
        empty: (resource?: TrashResource | '') =>
            api.delete<{ deletedCount: number }>(
                resource ? `/admin/trash/empty?resource=${encodeURIComponent(resource)}` : '/admin/trash/empty'
            ),
    },
    auditLogs: {
        list: (query?: {
            resource?: string;
            action?: string;
            keyword?: string;
            dateFrom?: string;
            dateTo?: string;
            limit?: number;
            page?: number;
        }) => api.get<AuditLogDTO[]>('/admin/audit-logs', query as Record<string, string | number | undefined>),
    },
    settings: {
        general: () => api.get<SettingGeneralDTO | null>('/admin/settings/general'),
        update: (form: FormData) => api.patch<SettingGeneralDTO>('/admin/settings/general', form),
    },
};
