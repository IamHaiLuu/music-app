import mongoose from 'mongoose';

const notificationSchema = new mongoose.Schema(
    {
        userId: { type: String, required: true, index: true },
        type: {
            type: String,
            enum: ['new_song', 'new_album', 'comment_reply', 'system'],
            default: 'system',
        },
        title: { type: String, required: true },
        message: { type: String, required: true },
        link: String,
        image: String,
        read: { type: Boolean, default: false, index: true },
    },
    { timestamps: true }
);

notificationSchema.index({ userId: 1, createdAt: -1 });
// Gộp thông báo trả lời bình luận (tìm thông báo chưa đọc cùng link + type)
notificationSchema.index({ userId: 1, type: 1, link: 1, read: 1 });
// Tự xóa thông báo cũ hơn 90 ngày
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60 });

const Notification = mongoose.model('Notification', notificationSchema, 'notifications');
export default Notification;
