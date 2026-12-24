import Song from '../models/song.model';
import Album from '../models/album.model';
import Comment from '../models/comment.model';
import FavoriteSong from '../models/favorite-song.model';
import SongLike from '../models/song-like.model';
import ListeningHistory from '../models/listening-history.model';
import ListenLog from '../models/listen-log.model';
import Report from '../models/report.model';
import Notification from '../models/notification.model';
import Playlist from '../models/playlist.model';
import SingerFollow from '../models/singer-follow.model';
import { validObjectIds } from '../helpers/adminList';

/**
 * Dọn dữ liệu liên quan khi XÓA VĨNH VIỄN (không dùng cho xóa mềm vào thùng rác).
 * Tất cả hàm đều best-effort theo từng bước: lỗi ở một bước không chặn các bước sau,
 * và trả về số liệu để ghi log/audit.
 */

type IdOrDoc = string | { _id: unknown; slug?: string | null };

const normalize = (items: IdOrDoc[]): { ids: string[]; slugs: string[] } => {
    const ids: string[] = [];
    const slugs: string[] = [];
    for (const item of items) {
        if (!item) continue;
        if (typeof item === 'string') ids.push(item);
        else {
            ids.push(String(item._id));
            if (item.slug) slugs.push(String(item.slug));
        }
    }
    return { ids: [...new Set(ids.filter(Boolean))], slugs: [...new Set(slugs)] };
};

const safe = async <T>(label: string, fn: () => Promise<T>): Promise<T | undefined> => {
    try {
        return await fn();
    } catch (error) {
        console.error(`[purge] ${label} failed:`, error instanceof Error ? error.message : error);
        return undefined;
    }
};

export interface SongPurgeResult {
    favorites: number;
    likes: number;
    comments: number;
    histories: number;
    listenLogs: number;
    reports: number;
    notifications: number;
    playlists: number;
}

/**
 * Xóa vĩnh viễn mọi dữ liệu phụ thuộc vào các bài hát: yêu thích, like, bình luận (+ báo cáo trên bình luận),
 * lịch sử nghe, log lượt nghe, báo cáo bài hát, thông báo trỏ tới slug bài hát, và gỡ khỏi playlist.
 * Có thể truyền id thuần hoặc `{ _id, slug }` (khuyến nghị – để dọn thông báo theo slug).
 */
export const purgeSongRelations = async (songs: IdOrDoc[]): Promise<SongPurgeResult> => {
    const { ids, slugs: givenSlugs } = normalize(songs);
    const result: SongPurgeResult = {
        favorites: 0,
        likes: 0,
        comments: 0,
        histories: 0,
        listenLogs: 0,
        reports: 0,
        notifications: 0,
        playlists: 0,
    };
    if (!ids.length) return result;

    // Lấy slug từ DB nếu bài hát vẫn còn (gọi trước khi deleteOne) – best effort
    let slugs = givenSlugs;
    if (!slugs.length) {
        const objIds = validObjectIds(ids);
        const docs = objIds.length ? ((await safe('load slugs', () => Song.find({ _id: { $in: objIds } }).select('slug').lean())) ?? []) : [];
        slugs = docs.map((d) => (d as { slug?: string }).slug).filter((s): s is string => !!s);
    }

    const commentIds = ((await safe('load comments', () => Comment.find({ songId: { $in: ids } }).distinct('_id'))) ?? []).map(String);

    const [fav, like, hist, logs, songReports, commentReports, comments, notifs, pls] = await Promise.all([
        safe('favorites', () => FavoriteSong.deleteMany({ songId: { $in: ids } })),
        safe('likes', () => SongLike.deleteMany({ songId: { $in: ids } })),
        safe('history', () => ListeningHistory.deleteMany({ songId: { $in: ids } })),
        safe('listen logs', () => ListenLog.deleteMany({ songId: { $in: ids } })),
        safe('song reports', () => Report.deleteMany({ targetType: 'song', targetId: { $in: ids } })),
        commentIds.length
            ? safe('comment reports', () => Report.deleteMany({ targetType: 'comment', targetId: { $in: commentIds } }))
            : undefined,
        commentIds.length ? safe('comments', () => Comment.deleteMany({ songId: { $in: ids } })) : undefined,
        slugs.length
            ? safe('notifications', () =>
                  Notification.deleteMany({ link: { $in: slugs.map((s) => `/songs/detail/${s}`) } })
              )
            : undefined,
        safe('playlists', () => Playlist.updateMany({ songIds: { $in: ids } }, { $pull: { songIds: { $in: ids } } })),
    ]);

    result.favorites = fav?.deletedCount ?? 0;
    result.likes = like?.deletedCount ?? 0;
    result.histories = hist?.deletedCount ?? 0;
    result.listenLogs = logs?.deletedCount ?? 0;
    result.reports = (songReports?.deletedCount ?? 0) + (commentReports?.deletedCount ?? 0);
    result.comments = comments?.deletedCount ?? 0;
    result.notifications = notifs?.deletedCount ?? 0;
    result.playlists = pls?.modifiedCount ?? 0;
    return result;
};

/** Xóa vĩnh viễn album → gỡ liên kết albumId khỏi mọi bài hát (kể cả bài trong thùng rác) + dọn thông báo. */
export const purgeAlbumRelations = async (albums: IdOrDoc[]): Promise<{ songsUnlinked: number; notifications: number }> => {
    const { ids, slugs } = normalize(albums);
    if (!ids.length) return { songsUnlinked: 0, notifications: 0 };
    // Dùng collection gốc để không kích hoạt middleware slug khi chỉ đổi albumId
    const unlinked = await safe('unlink album songs', () =>
        Song.collection.updateMany({ albumId: { $in: ids } }, { $set: { albumId: '' } })
    );
    const links = [...ids, ...slugs].map((s) => `/albums/${s}`);
    const notifs = await safe('album notifications', () => Notification.deleteMany({ link: { $in: links } }));
    return { songsUnlinked: unlinked?.modifiedCount ?? 0, notifications: notifs?.deletedCount ?? 0 };
};

/** Pipeline loại id khỏi mảng `arrayField` và thay field chính nếu đang trỏ tới id bị xóa. */
const pullRefPipeline = (primaryField: string, arrayField: string, ids: string[]) => [
    {
        $set: {
            [arrayField]: {
                $filter: {
                    input: { $ifNull: [`$${arrayField}`, []] },
                    cond: { $not: [{ $in: ['$$this', ids] }] },
                },
            },
        },
    },
    {
        $set: {
            [primaryField]: {
                $cond: [
                    { $in: [{ $ifNull: [`$${primaryField}`, ''] }, ids] },
                    { $ifNull: [{ $arrayElemAt: [`$${arrayField}`, 0] }, ''] },
                    `$${primaryField}`,
                ],
            },
        },
    },
];

/**
 * Xóa vĩnh viễn chủ đề → gỡ khỏi topicIds của bài hát; nếu topicId chính trỏ tới chủ đề bị xóa
 * thì chuyển sang chủ đề phụ đầu tiên còn lại (hoặc '' nếu không còn – admin cần gán lại).
 */
export const purgeTopicRelations = async (
    topicIds: string[]
): Promise<{ songsUpdated: number; songsWithoutTopic: number }> => {
    const ids = [...new Set(topicIds.filter(Boolean).map(String))];
    if (!ids.length) return { songsUpdated: 0, songsWithoutTopic: 0 };
    const upd = await safe('pull topic refs', () =>
        Song.collection.updateMany(
            { $or: [{ topicId: { $in: ids } }, { topicIds: { $in: ids } }] },
            pullRefPipeline('topicId', 'topicIds', ids)
        )
    );
    const orphan = (await safe('count orphan topic', () => Song.countDocuments({ topicId: '', deleted: false }))) ?? 0;
    return { songsUpdated: upd?.modifiedCount ?? 0, songsWithoutTopic: orphan };
};

/**
 * Xóa vĩnh viễn ca sĩ → xóa follow, gỡ khỏi singerIds của bài hát (singerId chính chuyển sang ca sĩ feat
 * đầu tiên còn lại nếu có), gỡ singerId khỏi album. Bài hát vẫn được giữ lại.
 */
export const purgeSingerRelations = async (
    singerIds: string[]
): Promise<{ follows: number; songsUpdated: number; albumsUpdated: number; songsWithoutSinger: number }> => {
    const ids = [...new Set(singerIds.filter(Boolean).map(String))];
    if (!ids.length) return { follows: 0, songsUpdated: 0, albumsUpdated: 0, songsWithoutSinger: 0 };
    const [follows, songs, albums] = await Promise.all([
        safe('singer follows', () => SingerFollow.deleteMany({ singerId: { $in: ids } })),
        safe('pull singer refs', () =>
            Song.collection.updateMany(
                { $or: [{ singerId: { $in: ids } }, { singerIds: { $in: ids } }] },
                pullRefPipeline('singerId', 'singerIds', ids)
            )
        ),
        safe('unlink albums singer', () =>
            Album.collection.updateMany({ singerId: { $in: ids } }, { $set: { singerId: '' } })
        ),
    ]);
    const orphan = (await safe('count orphan singer', () => Song.countDocuments({ singerId: '', deleted: false }))) ?? 0;
    return {
        follows: follows?.deletedCount ?? 0,
        songsUpdated: songs?.modifiedCount ?? 0,
        albumsUpdated: albums?.modifiedCount ?? 0,
        songsWithoutSinger: orphan,
    };
};
