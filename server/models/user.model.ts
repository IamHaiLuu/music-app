import mongoose from 'mongoose';
import * as generate from '../helpers/generate';

const userSchema = new mongoose.Schema({
    fullName: String,
    email: String,
    password: String,
    tokenUser: {
        type: String,
        default: () => generate.generateRandomString(32) 
    },
    phone: String,
    avatar: String,
    avatarKey: String, // [MinIO] object key (optional)
    googleId: String, // [OAuth2] Google sub ID (optional)
    status: {
        type: String,
        default: 'active'
    },
    emailVerified: {
        type: Boolean,
        default: false
    },
    verifyToken: String,
    verifyTokenExpiresAt: Date, // [Security] hạn của verifyToken (optional, bản ghi cũ không có)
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

userSchema.index(
    { googleId: 1 },
    {
        unique: true,
        partialFilterExpression: { googleId: { $type: 'string', $gt: '' }, deleted: false },
    }
);

const User = mongoose.model('User', userSchema, 'users');
export default User;