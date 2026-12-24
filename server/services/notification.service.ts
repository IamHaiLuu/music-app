import Notification from '../models/notification.model';
import SingerFollow from '../models/singer-follow.model';
import Singer from '../models/singer.model';
import Song from '../models/song.model';
import { validObjectIds } from '../helpers/adminList';
import type { NotificationType } from '../types/api';

/**
 * Gửi thông báo tới toàn bộ người đang theo dõi nghệ sĩ khi có bài hát / album mới.
 * Hỗ trợ nhiều ca sĩ (singerId chính + singerIds feat): gửi tới hợp các follower (khử trùng),
 * chỉ tính ca sĩ đang active & chưa xóa.
 */
export const notifySingerFollowers = async (params: {
    singerId?: string | null;
    singerIds?: Array<string | null | undefined> | null;
    type: NotificationType;
    title: string;
    message: string;
    link?: string;
    image?: string;
}): Promise<void> => {
    try {
        const ids = validObjectIds([params.singerId, ...(params.singerIds || [])]);
        if (!ids.length) return;
        const singers = await Singer.find({ _id: { $in: ids }, status: 'active', deleted: false }).select('fullName avatar');
        if (!singers.length) return;
        const activeIds = singers.map((s) => String(s._id));
        const userIds = (await SingerFollow.distinct('userId', { singerId: { $in: activeIds } })).map(String);
        if (!userIds.length) return;

        const primary =
            singers.find((s) => String(s._id) === String(params.singerId || '')) || singers[0];
        const docs = userIds.map((userId) => ({
            userId,
            type: params.type,
            title: params.title,
            message: primary?.fullName ? `${primary.fullName}: ${params.message}` : params.message,
            link: params.link,
            image: params.image || primary?.avatar,
            read: false,
        }));
        await Notification.insertMany(docs, { ordered: false });
    } catch {
        // Không làm ảnh hưởng luồng chính nếu gửi thông báo gặp lỗi
    }
};

/**
 * Gửi thông báo "bài hát mới" cho follower đúng 1 lần, khi bài hát lần đầu ở trạng thái active
 * (tạo mới active, sửa status → active, đổi trạng thái → active). Claim atomic bằng `notifiedAt`
 * để không gửi trùng khi nhiều request đồng thời. Trả về true nếu đã gửi.
 */
export const maybeNotifyPublished = async (songId: string): Promise<boolean> => {
    try {
        if (!validObjectIds([songId]).length) return false;
        const song = await Song.findOneAndUpdate(
            { _id: songId, status: 'active', deleted: false, notifiedAt: { $exists: false } },
            { $set: { notifiedAt: new Date() } },
            { new: true }
        );
        if (!song) return false;
        await notifySingerFollowers({
            singerId: song.singerId,
            singerIds: song.singerIds,
            type: 'new_song',
            title: 'Bài hát mới phát hành',
            message: `Vừa ra mắt ca khúc "${song.title}"`,
            link: `/songs/detail/${song.slug || song._id}`,
            image: song.avatar || undefined,
        });
        return true;
    } catch {
        return false;
    }
};

/**
 * Thông báo cho chủ bình luận khi có người trả lời.
 * Gộp thông báo: nếu đã có thông báo comment_reply CHƯA ĐỌC cùng link cho user này thì cập nhật nội dung
 * + đẩy lên đầu (createdAt mới) thay vì tạo thêm → chống spam hàng nghìn thông báo.
 */
export const notifyCommentReply = async (params: {
    parentUserId: string;
    replierUserId: string;
    replierName: string;
    songTitle: string;
    songSlug: string;
    songAvatar?: string;
}): Promise<void> => {
    try {
        if (!params.parentUserId || params.parentUserId === params.replierUserId) return;
        const link = `/songs/detail/${params.songSlug}`;
        const now = new Date();
        // Dùng collection gốc để cập nhật được createdAt (timestamps của mongoose coi createdAt là immutable)
        const coalesced = await Notification.collection.updateOne(
            { userId: params.parentUserId, type: 'comment_reply', link, read: false },
            {
                $set: {
                    message: `${params.replierName} và những người khác đã trả lời bình luận của bạn tại "${params.songTitle}"`,
                    image: params.songAvatar,
                    createdAt: now,
                    updatedAt: now,
                },
            }
        );
        if (coalesced.matchedCount > 0) return;

        await new Notification({
            userId: params.parentUserId,
            type: 'comment_reply',
            title: 'Phản hồi bình luận mới',
            message: `${params.replierName} đã trả lời bình luận của bạn tại "${params.songTitle}"`,
            link,
            image: params.songAvatar,
            read: false,
        }).save();
    } catch {
        // ignore
    }
};
