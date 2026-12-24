import mongoose from 'mongoose';

const commentSchema = new mongoose.Schema(
    {
        songId: { type: String, required: true, index: true },
        userId: { type: String, required: true, index: true },
        parentId: { type: String, default: null, index: true },
        content: { type: String, required: true },
        status: { type: String, default: 'active' }, // active | hidden
        deleted: { type: Boolean, default: false },
        deleteAt: Date,
        deletedBy: String,
    },
    { timestamps: true }
);

commentSchema.index({ songId: 1, parentId: 1, status: 1, deleted: 1, createdAt: -1 });

const Comment = mongoose.model('Comment', commentSchema, 'comments');
export default Comment;
