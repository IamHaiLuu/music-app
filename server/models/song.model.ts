import mongoose from 'mongoose'
import slug from 'mongoose-slug-updater'

mongoose.plugin(slug)

const songSchema = new mongoose.Schema(
    {
        title: String,
        avatar: String,
        description: String,
        singerId: String,
        singerIds: {
            type: [String],
            default: [],
        },
        topicId: String,
        topicIds: {
            type: [String],
            default: [],
        },
        albumId: String,
        duration: {
            type: Number,
            default: 0,
        },
        like: {
            type: Number,
            default: 0
        },
        listen: {
            type: Number,
            default: 0
        },
        lyrics: String,
        lrcLyrics: String,
        allowDownload: {
            type: Boolean,
            default: false,
        },
        audio: String,
        // [MinIO] object key (optional, bổ sung – không thay thế field cũ)
        coverKey: String,
        audioKey: String,
        // Phiên bản file âm thanh (tăng mỗi khi thay audio để chống ghi đè waveform/karaoke/LRC của bản cũ)
        audioVersion: {
            type: Number,
            default: 1,
        },
        // [Waveform & Karaoke] optional fields
        waveformPeaks: {
            type: [Number],
            default: undefined,
        },
        instrumentalAudio: String,
        instrumentalKey: String,
        status: String,
        position: Number,
        slug: {
            type: String,
            slug: 'title',
            unique: true,
            // Giữ nguyên slug khi đổi tiêu đề để link cũ (thông báo, chia sẻ) không bị 404
            permanent: true,
        },
        // Thời điểm đã gửi thông báo phát hành cho follower (chỉ gửi 1 lần khi lần đầu active)
        notifiedAt: Date,
        createdBy: String,
        updatedBy: String,
        deletedBy: String,
        deleted: {
            type: Boolean,
            default: false
        },
        deleteAt: Date
    }, 
    { timestamps: true}
)

songSchema.index({ status: 1, deleted: 1, listen: -1 });

const Song = mongoose.model('Song', songSchema, 'songs')

export default Song