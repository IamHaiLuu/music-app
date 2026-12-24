import mongoose from 'mongoose';

const forgotPasswordSchema = new mongoose.Schema({
    email: String,
    otp: String,
    // [Security] số lần nhập sai OTP (xóa bản ghi sau 5 lần)
    attempts: { type: Number, default: 0 },
    // [Security] reset-token dùng 1 lần cấp sau khi xác thực OTP (chỉ lưu sha256)
    resetTokenHash: String,
    resetExpiresAt: Date,
    scope: {
        type: String,
        default: 'user'
    },
    expriredAt: {
        type: Date,
        expires: 180
    },
}, {
    timestamps: true
});

const forgotPassword = mongoose.model('forgotPassword', forgotPasswordSchema, 'forgot-password');

export default forgotPassword;