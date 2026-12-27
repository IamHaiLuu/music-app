import Singer from '../models/singer.model';
import Topic from '../models/topic.model';
import Album from '../models/album.model';
import { validObjectIds } from './adminList';
import { decorateSongMedia } from '../services/mediaAccess.service';

interface HasRelations {
    singerId?: string | null;
    singerIds?: string[] | null;
    topicId?: string | null;
    albumId?: string | null;
    toObject?: () => Record<string, unknown>;
}

const plain = (doc: HasRelations): Record<string, unknown> =>
    typeof doc.toObject === 'function' ? doc.toObject() : { ...(doc as Record<string, unknown>) };

/**
 * Gắn infoSinger + infoSingers (hỗ trợ đa ca sĩ / feat) cho danh sách bài hát.
 */
export const attachSingers = async <T extends HasRelations>(songs: T[], onlyActive = true) => {
    const allSingerIds = validObjectIds(
        songs.flatMap((s) => [s.singerId, ...(Array.isArray(s.singerIds) ? s.singerIds : [])])
    );
    const filter: Record<string, unknown> = { _id: { $in: allSingerIds } };
    if (onlyActive) Object.assign(filter, { status: 'active', deleted: false });

    const singers = allSingerIds.length ? await Singer.find(filter) : [];
    const map = new Map(singers.map((s) => [String(s._id), s]));

    return songs.map((song) => {
        const primary = (song.singerId && map.get(song.singerId)) || null;
        const multiIds = [
            ...(song.singerId ? [song.singerId] : []),
            ...(Array.isArray(song.singerIds) ? song.singerIds : []),
        ];
        const seen = new Set<string>();
        const infoSingers = multiIds
            .filter((id) => {
                if (!id || seen.has(id)) return false;
                seen.add(id);
                return true;
            })
            .map((id) => map.get(id))
            .filter((s): s is NonNullable<typeof s> => !!s)
            .map((s) => ({ _id: String(s._id), fullName: s.fullName || '', avatar: s.avatar || undefined, slug: s.slug || undefined }));

        return {
            ...decorateSongMedia(plain(song), 'client'),
            infoSinger: primary || (infoSingers[0] ? map.get(infoSingers[0]._id) || null : null),
            infoSingers,
        };
    });
};

/** Admin song list: infoSinger(fullName) + infoTopic(title) + infoAlbum(title). */
export const attachSingerAndTopic = async <T extends HasRelations>(songs: T[]) => {
    const singerIds = validObjectIds(songs.map((s) => s.singerId));
    const topicIds = validObjectIds(songs.map((s) => s.topicId));
    const albumIds = validObjectIds(songs.map((s) => s.albumId));

    const [singers, topics, albums] = await Promise.all([
        singerIds.length
            ? Singer.find({ _id: { $in: singerIds }, deleted: false }).select('fullName')
            : [],
        topicIds.length ? Topic.find({ _id: { $in: topicIds }, deleted: false }).select('title') : [],
        albumIds.length ? Album.find({ _id: { $in: albumIds }, deleted: false }).select('title') : [],
    ]);

    const singerMap = new Map(singers.map((s) => [String(s._id), s]));
    const topicMap = new Map(topics.map((t) => [String(t._id), t]));
    const albumMap = new Map(albums.map((a) => [String(a._id), a]));

    return songs.map((song) => ({
        ...decorateSongMedia(plain(song), 'admin'),
        infoSinger: (song.singerId && singerMap.get(song.singerId)) || null,
        infoTopic: (song.topicId && topicMap.get(song.topicId)) || null,
        infoAlbum: (song.albumId && albumMap.get(song.albumId)) || null,
    }));
};
