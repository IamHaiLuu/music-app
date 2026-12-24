import mongoose from 'mongoose';

const listenLogSchema = new mongoose.Schema(
    {
        songId: { type: String, required: true, index: true },
        userId: String,
        actorKey: { type: String, required: true, index: true },
        playedAt: { type: Date, default: Date.now, index: true },
        // Khung thời gian chống spam (floor(now / cooldown)) – dùng cho upsert atomic (optional, dữ liệu cũ không có)
        bucket: Number,
    },
    { timestamps: false }
);

listenLogSchema.index({ songId: 1, actorKey: 1, playedAt: -1 });
// Thống kê cá nhân /me/stats
listenLogSchema.index({ userId: 1, playedAt: -1 });
// Chống đếm trùng khi gửi request song song trong cùng một khung cooldown
listenLogSchema.index(
    { songId: 1, actorKey: 1, bucket: 1 },
    { unique: true, partialFilterExpression: { bucket: { $exists: true } } }
);
// Không đặt TTL: /me/stats?period=all tổng hợp toàn bộ lịch sử từ ListenLog.

const ListenLog = mongoose.model('ListenLog', listenLogSchema, 'listen-logs');
export default ListenLog;
