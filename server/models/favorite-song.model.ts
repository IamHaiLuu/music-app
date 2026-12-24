import mongoose from 'mongoose'

const favoriteSongSchema = new mongoose.Schema(
    {
        userId: String,
        songId: String,
        deleted: {
            type: Boolean,
            default: false
        },
        deleteAt: Date
    }, 
    { timestamps: true}
)

// Chống bản ghi trùng khi bấm yêu thích liên tục / song song
favoriteSongSchema.index({ userId: 1, songId: 1 }, { unique: true })
favoriteSongSchema.index({ songId: 1 })

const favoriteSong = mongoose.model('favoriteSong', favoriteSongSchema, 'favorite-song')

export default favoriteSong
