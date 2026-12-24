import { Request, Response } from 'express';
import Report from '../../../../models/report.model';
import User from '../../../../models/user.model';
import Song from '../../../../models/song.model';
import Comment from '../../../../models/comment.model';
import paginationHelper from '../../../../helpers/pagination';
import { ok, ApiError, str } from '../../../../helpers/response';
import { buildDateRange, parseAdminLimit, pushAndCondition, validObjectIds } from '../../../../helpers/adminList';
import { escapeRegex } from '../../../../helpers/escapeRegex';
import { convertToSlug } from '../../../../helpers/convertToSlug';
import { logAudit } from '../../../../helpers/audit';

// [GET] /api/v1/admin/reports?status=pending|resolved|dismissed&targetType=song|comment&reason=&keyword=&dateFrom=&dateTo=&limit=&page=
export const index = async (req: Request, res: Response) => {
    const find: Record<string, unknown> = {};
    const status = str(req.query.status);
    if (status === 'pending' || status === 'resolved' || status === 'dismissed') find.status = status;

    const targetType = str(req.query.targetType);
    if (targetType === 'song' || targetType === 'comment') find.targetType = targetType;

    const reason = str(req.query.reason);
    if (['broken_audio', 'wrong_lyrics', 'copyright', 'spam', 'inappropriate', 'other'].includes(reason)) {
        find.reason = reason;
    }

    const dateRange = buildDateRange(req);
    if (dateRange) pushAndCondition(find, { createdAt: dateRange });

    const keyword = str(req.query.keyword).trim();
    if (keyword) {
        const regex = new RegExp(escapeRegex(keyword), 'i');
        const slugText = convertToSlug(keyword);
        const slugOr = slugText ? [{ slug: new RegExp(escapeRegex(slugText), 'i') }] : [];
        const [matchedUsers, matchedSongs, matchedComments] = await Promise.all([
            User.find({ $or: [{ fullName: regex }, { email: regex }] }).distinct('_id'),
            Song.find({ $or: [{ title: regex }, ...slugOr] }).distinct('_id'),
            Comment.find({ content: regex }).distinct('_id'),
        ]);
        const orClauses: Record<string, unknown>[] = [{ details: regex }, { resolutionNote: regex }];
        if (matchedUsers.length) orClauses.push({ userId: { $in: matchedUsers.map(String) } });
        if (matchedSongs.length) orClauses.push({ targetType: 'song', targetId: { $in: matchedSongs.map(String) } });
        if (matchedComments.length) orClauses.push({ targetType: 'comment', targetId: { $in: matchedComments.map(String) } });
        pushAndCondition(find, { $or: orClauses });
    }

    const totalItems = await Report.countDocuments(find);
    const rawPage = parseInt(str(req.query.page), 10);
    const page = Number.isFinite(rawPage) && rawPage > 0 ? String(rawPage) : undefined;
    const limitItems = parseAdminLimit(req, 12, 100);
    const p = paginationHelper({ currentPage: 1, limitItems }, { page }, totalItems);

    const reports = await Report.find(find).sort({ createdAt: -1 }).skip(p.skip).limit(p.limitItems);
    const userIds = validObjectIds(reports.map((r) => r.userId));
    const songIds = validObjectIds(reports.filter((r) => r.targetType === 'song').map((r) => r.targetId));
    const commentIds = validObjectIds(reports.filter((r) => r.targetType === 'comment').map((r) => r.targetId));

    const [users, songs, comments] = await Promise.all([
        userIds.length ? User.find({ _id: { $in: userIds } }).select('fullName email') : [],
        songIds.length ? Song.find({ _id: { $in: songIds } }).select('title slug deleted status') : [],
        commentIds.length ? Comment.find({ _id: { $in: commentIds } }).select('content songId deleted status') : [],
    ]);

    const userMap = new Map(users.map((u) => [String(u._id), u]));
    const songMap = new Map(songs.map((s) => [String(s._id), s]));
    const commentMap = new Map(comments.map((c) => [String(c._id), c]));

    const items = reports.map((r) => {
        const song = r.targetType === 'song' ? songMap.get(r.targetId) : undefined;
        const comment = r.targetType === 'comment' ? commentMap.get(r.targetId) : undefined;
        let targetLabel: string;
        if (r.targetType === 'song') {
            targetLabel = !song
                ? '(Bài hát đã xóa vĩnh viễn)'
                : `${song.title || '(Không tên)'}${song.deleted ? ' (đã xóa)' : song.status !== 'active' ? ' (đang ẩn)' : ''}`;
        } else {
            targetLabel = !comment
                ? '(Bình luận đã xóa vĩnh viễn)'
                : `"${(comment.content || '').slice(0, 80)}"${
                      comment.deleted ? ' (đã xóa)' : comment.status === 'hidden' ? ' (đã ẩn)' : ''
                  }`;
        }
        return {
            ...r.toObject(),
            user: userMap.get(r.userId) || null,
            targetLabel,
            targetDeleted: r.targetType === 'song' ? !song || !!song.deleted : !comment || !!comment.deleted,
            targetLink: r.targetType === 'song' ? `/admin/songs/edit/${r.targetId}` : `/admin/comments`,
        };
    });

    ok(res, items, 'Thành công', 200, {
        currentPage: p.currentPage,
        limitItems: p.limitItems,
        totalPage: p.totalPage ?? 0,
        totalItems,
    });
};

const REPORT_ACTIONS = ['hide_comment', 'deactivate_song', 'none'] as const;
type ReportAction = (typeof REPORT_ACTIONS)[number];

// [PATCH] /api/v1/admin/reports/:id
//   body: { status: 'resolved' | 'dismissed' | 'pending', resolutionNote?, action?: 'hide_comment' | 'deactivate_song' | 'none' }
export const update = async (req: Request, res: Response) => {
    const id = req.params.id;
    if (!validObjectIds([id]).length) throw new ApiError(400, 'ID báo cáo không hợp lệ');
    const status = req.body?.status;
    if (status !== 'resolved' && status !== 'dismissed' && status !== 'pending') {
        throw new ApiError(400, 'Trạng thái xử lý không hợp lệ');
    }
    const rawAction = req.body?.action;
    if (rawAction !== undefined && rawAction !== null && rawAction !== '' && !REPORT_ACTIONS.includes(rawAction)) {
        throw new ApiError(400, 'Hành động xử lý không hợp lệ');
    }
    const action: ReportAction = status === 'resolved' && rawAction ? (rawAction as ReportAction) : 'none';
    const resolutionNote = String(req.body?.resolutionNote || '').trim().slice(0, 400);
    const actorId = res.locals.account?._id ? String(res.locals.account._id) : undefined;

    const existing = await Report.findById(id);
    if (!existing) throw new ApiError(404, 'Không tìm thấy báo cáo');

    if (action === 'hide_comment' && existing.targetType !== 'comment') {
        throw new ApiError(400, 'Chỉ có thể ẩn bình luận với báo cáo về bình luận');
    }
    if (action === 'deactivate_song' && existing.targetType !== 'song') {
        throw new ApiError(400, 'Chỉ có thể ẩn bài hát với báo cáo về bài hát');
    }

    // Đặt lại "đang chờ" → xóa thông tin người xử lý
    const updateDoc =
        status === 'pending'
            ? { $set: { status, resolutionNote }, $unset: { resolvedBy: 1, resolvedAt: 1, action: 1 } }
            : { $set: { status, resolutionNote, resolvedBy: actorId, resolvedAt: new Date(), action } };

    // Thực hiện hành động lên đối tượng bị báo cáo
    if (action === 'hide_comment') {
        const r = await Comment.updateOne({ _id: existing.targetId, deleted: false }, { status: 'hidden' });
        if (r.matchedCount === 0) throw new ApiError(404, 'Bình luận bị báo cáo không còn tồn tại');
        await logAudit(res, 'status', 'comments', existing.targetId, `Ẩn bình luận theo báo cáo ${id}`);
    } else if (action === 'deactivate_song') {
        const r = await Song.updateOne(
            { _id: existing.targetId, deleted: false },
            { status: 'inactive', updatedBy: actorId }
        );
        if (r.matchedCount === 0) throw new ApiError(404, 'Bài hát bị báo cáo không còn tồn tại');
        await logAudit(res, 'status', 'songs', existing.targetId, `Ẩn bài hát theo báo cáo ${id}`);
    }

    // Unique index chỉ cho phép 1 báo cáo pending / user / đối tượng
    let report;
    try {
        report = await Report.findByIdAndUpdate(id, updateDoc, { new: true });
    } catch (err) {
        if ((err as { code?: number })?.code === 11000) {
            throw new ApiError(409, 'Người dùng này đã có một báo cáo khác đang chờ xử lý cho cùng đối tượng');
        }
        throw err;
    }
    if (!report) throw new ApiError(404, 'Không tìm thấy báo cáo');

    // Đã xử lý / bỏ qua → đóng luôn các báo cáo đang chờ khác trên cùng đối tượng
    let siblingCount = 0;
    if (status !== 'pending') {
        const siblings = await Report.updateMany(
            { _id: { $ne: report._id }, targetType: report.targetType, targetId: report.targetId, status: 'pending' },
            {
                $set: {
                    status,
                    resolutionNote: resolutionNote || `Xử lý cùng báo cáo ${String(report._id)}`,
                    resolvedBy: actorId,
                    resolvedAt: new Date(),
                    action,
                },
            }
        );
        siblingCount = siblings.modifiedCount;
    }

    await logAudit(
        res,
        'update',
        'reports',
        String(report._id),
        `Cập nhật báo cáo -> ${status}${action !== 'none' ? ` (${action})` : ''}${
            siblingCount ? `, đóng thêm ${siblingCount} báo cáo cùng đối tượng` : ''
        }`
    );
    ok(res, report, siblingCount ? `Đã cập nhật báo cáo (kèm ${siblingCount} báo cáo cùng đối tượng)` : 'Đã cập nhật trạng thái báo cáo');
};
