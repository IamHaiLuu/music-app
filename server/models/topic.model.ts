import mongoose from 'mongoose'
import slug from 'mongoose-slug-updater'

mongoose.plugin(slug)

const topicSchema = new mongoose.Schema(
    {
        title: String,
        avatar: String,
        avatarKey: String, // [MinIO] object key (optional)
        description: String,
        status: String,
        position: Number,
        slug: {
            type: String,
            slug: 'title',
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

const Topic = mongoose.model('Topic', topicSchema, 'topics')

export default Topic