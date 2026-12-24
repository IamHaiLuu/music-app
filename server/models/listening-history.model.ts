import mongoose from 'mongoose';

const listeningHistorySchema = new mongoose.Schema(
    {
        userId: { type: String, required: true, index: true },
        songId: { type: String, required: true, index: true },
        playedAt: { type: Date, default: Date.now, index: true },
    },
    { timestamps: true }
);

listeningHistorySchema.index({ userId: 1, songId: 1 }, { unique: true });

const ListeningHistory = mongoose.model('ListeningHistory', listeningHistorySchema, 'listening-history');
export default ListeningHistory;
