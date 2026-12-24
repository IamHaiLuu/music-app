import mongoose from 'mongoose'
import slug from 'mongoose-slug-updater'

mongoose.plugin(slug)

const singerSchema = new mongoose.Schema(
    {
        fullName: String,
        description: String,
        avatar: String,
        avatarKey: String, // [MinIO] object key (optional)
        status: String,
        position: Number,
        slug: {
            type: String,
            slug: 'fullName', // fix: schema không có field `title`
            unique: true
        },
        deleted: {
            type: Boolean,
            default: false
        },
        deleteAt: Date,
        createdBy: String,
        updatedBy: String,
        deletedBy: String
    }, 
    { timestamps: true}
)

const Singer = mongoose.model('Singer', singerSchema, 'singers')

export default Singer