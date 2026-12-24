import mongoose from 'mongoose';
import * as generate from '../helpers/generate';

const accountSchema = new mongoose.Schema({
    fullName: String,
    email: String,
    password: String,
    token: {
        type: String,
        default: () => generate.generateRandomString(32) // Dùng hàm () => để gọi mỗi lần tạo document
    },
    phone: String,
    avatar: String,
    avatarKey: String, // [MinIO] object key (optional)
    role_id: String,
    status: String,
    deleted: {
        type: Boolean,
        default: false
    },
    deleteAt: Date,
    updatedBy: String,
    deletedBy: String
}, {
    timestamps: true
});

const Account = mongoose.model('Account', accountSchema, 'accounts');

export default Account;
