import mongoose from 'mongoose';

const singerFollowSchema = new mongoose.Schema(
    {
        userId: { type: String, required: true, index: true },
        singerId: { type: String, required: true, index: true },
    },
    { timestamps: true }
);

singerFollowSchema.index({ userId: 1, singerId: 1 }, { unique: true });

const SingerFollow = mongoose.model('SingerFollow', singerFollowSchema, 'singer-follows');
export default SingerFollow;
