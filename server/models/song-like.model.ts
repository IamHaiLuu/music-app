import mongoose from 'mongoose';

const songLikeSchema = new mongoose.Schema(
    {
        userId: { type: String, required: true, index: true },
        songId: { type: String, required: true, index: true },
    },
    { timestamps: true }
);

songLikeSchema.index({ userId: 1, songId: 1 }, { unique: true });

const SongLike = mongoose.model('SongLike', songLikeSchema, 'song-likes');
export default SongLike;
