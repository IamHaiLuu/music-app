import mongoose from 'mongoose';
import slug from 'mongoose-slug-updater';

mongoose.plugin(slug);

const playlistSchema = new mongoose.Schema(
    {
        userId: { type: String, required: true, index: true },
        title: { type: String, required: true },
        description: String,
        avatar: String,
        avatarKey: String,
        isPublic: { type: Boolean, default: true },
        songIds: { type: [String], default: [] },
        slug: {
            type: String,
            slug: 'title',
            unique: true,
        },
        deleted: { type: Boolean, default: false },
        deleteAt: Date,
    },
    { timestamps: true }
);

// Hỗ trợ $pull songIds khi xóa vĩnh viễn bài hát
playlistSchema.index({ songIds: 1 });

const Playlist = mongoose.model('Playlist', playlistSchema, 'playlists');
export default Playlist;
