import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { ReportDTO, ReportReason, ReportStatus } from '@shared/types/api';
import { adminService } from '../../../services/admin.service';
import { errorMessage } from '../../../services/http';
import { useFetch } from '../../../hooks/useFetch';
import { usePageTitle } from '../../../hooks/usePageTitle';
import { useAdminAuth } from '../../../contexts/AdminAuthContext';
import { useToast } from '../../../contexts/ToastContext';
import { AsyncView } from '../../../components/common/AsyncView';
import { ActiveFilterChips, Pagination, SearchForm, type FilterChip } from '../../../components/admin/ListControls';
import { RequirePermission } from '../../../guards/guards';

const REASON_LABELS: Record<ReportReason, string> = {
    broken_audio: 'Lỗi âm thanh',
    wrong_lyrics: 'Sai lời / LRC',
    copyright: 'Bản quyền',
    spam: 'Spam',
    inappropriate: 'Không phù hợp',
    other: 'Khác',
};

const STATUS_BADGE: Record<ReportStatus, { cls: string; label: string }> = {
    pending: { cls: 'badge-warning', label: 'Chờ xử lý' },
    resolved: { cls: 'badge-success', label: 'Đã xử lý' },
    dismissed: { cls: 'badge-secondary', label: 'Đã bỏ qua' },
};

// [/admin/reports] Kiểm duyệt báo cáo lỗi bài hát & vi phạm bình luận
export function ReportListPage() {
    usePageTitle('Quản lý báo cáo vi phạm');
    const { can } = useAdminAuth();
    const toast = useToast();
    const [params, setParams] = useSearchParams();
    const statusFilter = params.get('status') ?? 'pending';
    const targetType = params.get('targetType') || '';
    const reason = params.get('reason') || '';
    const keyword = params.get('keyword') || '';
    const dateFrom = params.get('dateFrom') || '';
    const dateTo = params.get('dateTo') || '';
    const limitRaw = parseInt(params.get('limit') || '', 10);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : undefined;
    const page = Math.max(1, parseInt(params.get('page') || '1', 10) || 1);
    const [busyId, setBusyId] = useState<string | null>(null);

    const { data, loading, error, pagination, reload } = useFetch(
        () =>
            adminService.reports.list({
                status: statusFilter === 'all' ? undefined : statusFilter,
                targetType: targetType || undefined,
                reason: reason || undefined,
                keyword: keyword || undefined,
                dateFrom: dateFrom || undefined,
                dateTo: dateTo || undefined,
                limit,
                page,
            }),
        [statusFilter, targetType, reason, keyword, dateFrom, dateTo, limit, page]
    );

    const updateParam = (patch: Record<string, string | number | undefined>) => {
        const next = new URLSearchParams(params);
        Object.entries(patch).forEach(([k, v]) => (v !== undefined && v !== '' ? next.set(k, String(v)) : next.delete(k)));
        if (!('page' in patch)) next.delete('page');
        setParams(next);
    };

    const clearAll = () => {
        const next = new URLSearchParams();
        if (limit) next.set('limit', String(limit));
        setParams(next);
    };

    const chips: FilterChip[] = [
        ...(keyword ? [{ key: 'keyword', label: `Từ khóa: "${keyword}"`, onRemove: () => updateParam({ keyword: undefined }) }] : []),
        ...(targetType
            ? [
                  {
                      key: 'targetType',
                      label: `Loại: ${targetType === 'song' ? 'Bài hát' : 'Bình luận'}`,
                      onRemove: () => updateParam({ targetType: undefined }),
                  },
              ]
            : []),
        ...(reason
            ? [
                  {
                      key: 'reason',
                      label: `Lý do: ${REASON_LABELS[reason as ReportReason] || reason}`,
                      onRemove: () => updateParam({ reason: undefined }),
                  },
              ]
            : []),
        ...(dateFrom ? [{ key: 'dateFrom', label: `Từ ngày: ${dateFrom}`, onRemove: () => updateParam({ dateFrom: undefined }) }] : []),
        ...(dateTo ? [{ key: 'dateTo', label: `Đến ngày: ${dateTo}`, onRemove: () => updateParam({ dateTo: undefined }) }] : []),
    ];

    const canManage = can('reports_manage', 'comments_delete');

    const handleResolve = async (
        report: ReportDTO,
        nextStatus: ReportStatus,
        action: 'hide_comment' | 'deactivate_song' | 'none' = 'none'
    ) => {
        const promptLabel =
            action === 'deactivate_song'
                ? 'Ẩn bài hát này và đóng báo cáo. Nhập ghi chú (tùy chọn):'
                : action === 'hide_comment'
                  ? 'Ẩn bình luận này và đóng báo cáo. Nhập ghi chú (tùy chọn):'
                  : nextStatus === 'resolved'
                    ? 'Ghi chú xử lý (tùy chọn, ví dụ: Đã sửa lại file LRC):'
                    : 'Lý do bỏ qua báo cáo (tùy chọn):';
        const note = window.prompt(promptLabel, report.resolutionNote || '');
        if (note === null) return;
        setBusyId(report._id);
        try {
            const res = await adminService.reports.update(report._id, {
                status: nextStatus,
                resolutionNote: note.trim(),
                action,
            });
            toast.success(res.message || (nextStatus === 'resolved' ? 'Đã xử lý báo cáo' : 'Đã bỏ qua báo cáo'));
            reload();
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setBusyId(null);
        }
    };

    return (
        <RequirePermission permission={['reports_view', 'comments_view']}>
            <div className="d-flex flex-wrap align-items-center justify-content-between mb-3" style={{ gap: 10 }}>
                <div>
                    <h1 className="mb-1">Quản lý báo cáo vi phạm</h1>
                    <p className="text-muted small mb-0">
                        Tiếp nhận, lọc theo lý do/đối tượng và xử lý phản hồi lỗi nhạc, sai lời LRC, bản quyền và bình luận vi phạm.
                    </p>
                </div>
                <div className="btn-group" role="group" aria-label="Lọc trạng thái báo cáo">
                    {[
                        { key: 'pending', label: 'Chờ xử lý' },
                        { key: 'resolved', label: 'Đã xử lý' },
                        { key: 'dismissed', label: 'Đã bỏ qua' },
                        { key: 'all', label: 'Tất cả' },
                    ].map((opt) => (
                        <button
                            key={opt.key}
                            type="button"
                            className={`btn btn-sm ${statusFilter === opt.key ? 'btn-primary' : 'btn-outline-secondary'}`}
                            onClick={() => updateParam({ status: opt.key })}
                        >
                            {opt.label}
                        </button>
                    ))}
                </div>
            </div>

            <div className="card mb-3">
                <div className="card-body py-3">
                    <div className="row align-items-center" style={{ rowGap: 10 }}>
                        <div className="col-lg-4">
                            <SearchForm
                                keyword={keyword}
                                placeholder="Tìm người báo cáo, bài hát, nội dung..."
                                onSearch={(kw) => updateParam({ keyword: kw })}
                            />
                        </div>
                        <div className="col-sm-6 col-lg-2">
                            <select
                                className="form-control form-control-sm"
                                value={targetType}
                                aria-label="Loại đối tượng"
                                onChange={(e) => updateParam({ targetType: e.target.value })}
                            >
                                <option value="">Tất cả loại</option>
                                <option value="song">Bài hát</option>
                                <option value="comment">Bình luận</option>
                            </select>
                        </div>
                        <div className="col-sm-6 col-lg-2">
                            <select
                                className="form-control form-control-sm"
                                value={reason}
                                aria-label="Lý do báo cáo"
                                onChange={(e) => updateParam({ reason: e.target.value })}
                            >
                                <option value="">Tất cả lý do</option>
                                {(Object.entries(REASON_LABELS) as Array<[ReportReason, string]>).map(([k, label]) => (
                                    <option key={k} value={k}>
                                        {label}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="col-sm-6 col-lg-2">
                            <input
                                type="date"
                                className="form-control form-control-sm"
                                title="Từ ngày"
                                aria-label="Từ ngày"
                                value={dateFrom}
                                onChange={(e) => updateParam({ dateFrom: e.target.value })}
                            />
                        </div>
                        <div className="col-sm-6 col-lg-2">
                            <input
                                type="date"
                                className="form-control form-control-sm"
                                title="Đến ngày"
                                aria-label="Đến ngày"
                                value={dateTo}
                                onChange={(e) => updateParam({ dateTo: e.target.value })}
                            />
                        </div>
                    </div>
                    <ActiveFilterChips chips={chips} onClearAll={clearAll} />
                </div>
            </div>

            <div className="card">
                <div className="card-body p-0">
                    <AsyncView
                        loading={loading}
                        error={error}
                        empty={!data || data.length === 0}
                        emptyMessage="Không có báo cáo nào khớp bộ lọc."
                        onRetry={reload}
                    >
                        <div className="table-responsive">
                            <table className="table table-hover mb-0">
                                <thead>
                                    <tr>
                                        <th>Thời gian</th>
                                        <th>Người báo cáo</th>
                                        <th>Loại & Đối tượng</th>
                                        <th>Lý do & Chi tiết</th>
                                        <th>Trạng thái</th>
                                        {canManage && <th className="text-right">Thao tác</th>}
                                    </tr>
                                </thead>
                                <tbody>
                                    {data?.map((r) => {
                                        const st = STATUS_BADGE[r.status] || STATUS_BADGE.pending;
                                        return (
                                            <tr key={r._id}>
                                                <td className="small text-muted text-nowrap">
                                                    {new Date(r.createdAt).toLocaleString('vi-VN')}
                                                </td>
                                                <td>
                                                    <div className="font-weight-bold">{r.user?.fullName || 'Người dùng'}</div>
                                                    {r.user?.email && <div className="small text-muted">{r.user.email}</div>}
                                                </td>
                                                <td>
                                                    <span className={`badge ${r.targetType === 'song' ? 'badge-info' : 'badge-dark'} mr-1`}>
                                                        {r.targetType === 'song' ? 'Bài hát' : 'Bình luận'}
                                                    </span>
                                                    <div className="small mt-1">
                                                        {r.targetType === 'song' ? (
                                                            <Link to={`/admin/songs/edit/${r.targetId}`} className="font-weight-bold">
                                                                {r.targetLabel || r.targetId}
                                                            </Link>
                                                        ) : (
                                                            <Link to="/admin/comments" className="text-body">
                                                                {r.targetLabel || r.targetId}
                                                            </Link>
                                                        )}
                                                    </div>
                                                </td>
                                                <td style={{ maxWidth: 320 }}>
                                                    <span className="badge badge-danger mb-1">
                                                        {REASON_LABELS[r.reason] || r.reason}
                                                    </span>
                                                    {r.details && <div className="small">{r.details}</div>}
                                                    {r.resolutionNote && (
                                                        <div className="small text-success mt-1">
                                                            <i className="fa-solid fa-check mr-1" />
                                                            Ghi chú: {r.resolutionNote}
                                                        </div>
                                                    )}
                                                </td>
                                                <td>
                                                    <span className={`badge ${st.cls}`}>{st.label}</span>
                                                </td>
                                                {canManage && (
                                                    <td className="text-right text-nowrap">
                                                        {r.status !== 'resolved' && (
                                                            <>
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-warning btn-sm mr-1"
                                                                    disabled={busyId === r._id}
                                                                    title={
                                                                        r.targetType === 'song'
                                                                            ? 'Ẩn bài hát và đóng toàn bộ báo cáo liên quan'
                                                                            : 'Ẩn bình luận và đóng toàn bộ báo cáo liên quan'
                                                                    }
                                                                    onClick={() =>
                                                                        void handleResolve(
                                                                            r,
                                                                            'resolved',
                                                                            r.targetType === 'song' ? 'deactivate_song' : 'hide_comment'
                                                                        )
                                                                    }
                                                                >
                                                                    <i className="fa-solid fa-eye-slash mr-1" />
                                                                    {r.targetType === 'song' ? 'Ẩn bài' : 'Ẩn BL'}
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-success btn-sm mr-1"
                                                                    disabled={busyId === r._id}
                                                                    onClick={() => void handleResolve(r, 'resolved', 'none')}
                                                                >
                                                                    <i className="fa-solid fa-check mr-1" />
                                                                    Đã xử lý
                                                                </button>
                                                            </>
                                                        )}
                                                        {r.status !== 'dismissed' && (
                                                            <button
                                                                type="button"
                                                                className="btn btn-outline-secondary btn-sm"
                                                                disabled={busyId === r._id}
                                                                onClick={() => void handleResolve(r, 'dismissed', 'none')}
                                                            >
                                                                Bỏ qua
                                                            </button>
                                                        )}
                                                    </td>
                                                )}
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </AsyncView>
                </div>
            </div>

            <Pagination
                pagination={pagination}
                onChange={(nextPage) => updateParam({ page: nextPage })}
                onLimitChange={(nextLimit) => updateParam({ limit: nextLimit })}
            />
        </RequirePermission>
    );
}
