import mongoose from 'mongoose';

const reportSchema = new mongoose.Schema(
    {
        userId: { type: String, required: true, index: true },
        targetType: { type: String, enum: ['song', 'comment'], required: true, index: true },
        targetId: { type: String, required: true, index: true },
        reason: {
            type: String,
            enum: ['broken_audio', 'wrong_lyrics', 'copyright', 'spam', 'inappropriate', 'other'],
            required: true,
        },
        details: { type: String, default: '' },
        status: {
            type: String,
            enum: ['pending', 'resolved', 'dismissed'],
            default: 'pending',
            index: true,
        },
        resolvedBy: String,
        resolutionNote: String,
        // Hành động đã thực hiện khi xử lý (hide_comment | deactivate_song | none) – optional
        action: String,
        resolvedAt: Date,
    },
    { timestamps: true }
);

reportSchema.index({ status: 1, createdAt: -1 });
// Mỗi user chỉ có 1 báo cáo đang chờ trên cùng một đối tượng
reportSchema.index(
    { userId: 1, targetType: 1, targetId: 1 },
    { unique: true, partialFilterExpression: { status: 'pending' } }
);
reportSchema.index({ targetType: 1, targetId: 1, status: 1 });

const Report = mongoose.model('Report', reportSchema, 'reports');
export default Report;
