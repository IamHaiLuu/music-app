import mongoose from 'mongoose';
import slug from 'mongoose-slug-updater';

mongoose.plugin(slug);

const albumSchema = new mongoose.Schema(
    {
        title: { type: String, required: true },
        description: String,
        avatar: String,
        avatarKey: String,
        singerId: { type: String, index: true },
        releaseYear: Number,
        status: { type: String, default: 'active' },
        position: Number,
        slug: {
            type: String,
            slug: 'title',
            unique: true,
            // Giữ nguyên slug khi đổi tên album để link cũ không bị 404
            permanent: true,
        },
        deleted: { type: Boolean, default: false },
        deleteAt: Date,
        createdBy: String,
        updatedBy: String,
        deletedBy: String,
    },
    { timestamps: true }
);

const Album = mongoose.model('Album', albumSchema, 'albums');
export default Album;
