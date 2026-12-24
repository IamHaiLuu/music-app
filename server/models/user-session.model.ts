import mongoose from 'mongoose';

const userSessionSchema = new mongoose.Schema(
    {
        userId: { type: String, required: true, index: true },
        tokenHash: { type: String, required: true, index: true },
        device: { type: String, default: 'Thiết bị web' },
        browser: { type: String, default: 'Trình duyệt' },
        os: { type: String, default: 'Không rõ' },
        ip: { type: String, default: '' },
        lastActiveAt: { type: Date, default: Date.now },
        revoked: { type: Boolean, default: false, index: true },
    },
    { timestamps: true }
);

userSessionSchema.index({ userId: 1, revoked: 1, lastActiveAt: -1 });

const UserSession = mongoose.model('UserSession', userSessionSchema, 'user-sessions');
export default UserSession;
