import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { AlbumDTO, SingerBrief, SingerDTO, SongDTO, TopicDTO } from '@shared/types/api';
import { formatTime, toTrack, usePlayer, type PlayerTrack } from '../../contexts/PlayerContext';
import { useToast } from '../../contexts/ToastContext';
import { AddToPlaylistModal } from './AddToPlaylistModal';

interface SongItemProps {
    song: SongDTO;
    singer?: Pick<SingerDTO | SingerBrief, '_id' | 'fullName' | 'slug'> | null;
    singers?: SingerBrief[];
    queue?: PlayerTrack[];
    meta?: ReactNode;
    footer?: ReactNode;
    extraActions?: ReactNode;
}

/** Card bài hát chuẩn streaming pro: cover + play overlay + equalizer động khi đang phát + quick actions. */
export function SongItem({ song, singer, singers, queue, meta, footer, extraActions }: SongItemProps) {
    const { current, isPlaying, playTrack, toggle, enqueue, playNext } = usePlayer();
    const toast = useToast();
    const [playlistOpen, setPlaylistOpen] = useState(false);

    const primarySinger = singer || singers?.[0] || null;
    const track = toTrack(song, primarySinger);
    const isCurrent = current?._id === song._id;

    const onPlay = () => {
        if (!track) return;
        if (isCurrent) toggle();
        else playTrack(track, queue);
    };

    const singerList: Array<Pick<SingerBrief, '_id' | 'fullName' | 'slug'>> =
        singers && singers.length > 0 ? singers : primarySinger ? [primarySinger] : [];

    return (
        <>
            <div className={`cs-track-card${isCurrent ? ' is-current' : ''}`}>
                <div className="cs-track-card__cover">
                    <Link to={`/songs/detail/${song.slug}`}>
                        {song.avatar ? (
                            <img src={song.avatar} alt={song.title} loading="lazy" />
                        ) : (
                            <div className="w-100 h-100 d-flex align-items-center justify-content-center text-muted">
                                <i className="fa-solid fa-music" aria-hidden="true" />
                            </div>
                        )}
                    </Link>
                    {track && (
                        <button
                            type="button"
                            className="cs-track-card__play"
                            onClick={onPlay}
                            aria-label={isCurrent && isPlaying ? `Tạm dừng ${song.title}` : `Phát ${song.title}`}
                        >
                            <i className={`fa-solid ${isCurrent && isPlaying ? 'fa-pause' : 'fa-play'}`} aria-hidden="true" />
                        </button>
                    )}
                </div>

                <div className="cs-track-card__info">
                    <div className="d-flex align-items-center" style={{ gap: 8 }}>
                        <Link to={`/songs/detail/${song.slug}`} className="cs-track-card__title" title={song.title}>
                            {song.title}
                        </Link>
                        {isCurrent && isPlaying && (
                            <span className="cs-eq" aria-label="Đang phát">
                                <span />
                                <span />
                                <span />
                            </span>
                        )}
                    </div>

                    <div className="cs-track-card__artist">
                        {singerList.length > 0 ? (
                            singerList.map((s, i) => (
                                <span key={s._id}>
                                    {i > 0 && ', '}
                                    <Link to={`/singers/${s.slug || s._id}`}>{s.fullName}</Link>
                                </span>
                            ))
                        ) : (
                            <span>Đang cập nhật</span>
                        )}
                    </div>

                    {meta ?? (
                        <div className="cs-track-card__stats">
                            <span title="Lượt nghe">
                                <i className="fa-solid fa-headphones mr-1" aria-hidden="true" />
                                {(song.listen ?? 0).toLocaleString('vi-VN')}
                            </span>
                            <span title="Lượt thích">
                                <i className="fa-solid fa-thumbs-up mr-1" aria-hidden="true" />
                                {(song.like ?? 0).toLocaleString('vi-VN')}
                            </span>
                            {song.duration ? (
                                <span title="Thời lượng">
                                    <i className="fa-regular fa-clock mr-1" aria-hidden="true" />
                                    {formatTime(song.duration)}
                                </span>
                            ) : null}
                        </div>
                    )}
                    {footer}
                </div>

                <div className="cs-track-card__actions">
                    {track && (
                        <>
                            <button
                                type="button"
                                className="cs-micro-btn"
                                title="Phát tiếp theo"
                                aria-label={`Phát tiếp ${song.title}`}
                                onClick={() => {
                                    playNext(track);
                                    toast.success(`Đã đưa "${song.title}" lên phát tiếp theo`);
                                }}
                            >
                                <i className="fa-solid fa-forward-step" aria-hidden="true" />
                            </button>
                            <button
                                type="button"
                                className="cs-micro-btn"
                                title="Thêm vào hàng đợi"
                                aria-label={`Thêm ${song.title} vào hàng đợi`}
                                onClick={() => {
                                    enqueue(track);
                                    toast.success(`Đã thêm "${song.title}" vào hàng đợi`);
                                }}
                            >
                                <i className="fa-solid fa-list-ul" aria-hidden="true" />
                            </button>
                        </>
                    )}
                    <button
                        type="button"
                        className="cs-micro-btn"
                        title="Thêm vào playlist"
                        aria-label={`Thêm ${song.title} vào playlist`}
                        onClick={() => setPlaylistOpen(true)}
                    >
                        <i className="fa-solid fa-plus" aria-hidden="true" />
                    </button>
                    {extraActions}
                </div>
            </div>
            {playlistOpen && (
                <AddToPlaylistModal songId={song._id} songTitle={song.title} onClose={() => setPlaylistOpen(false)} />
            )}
        </>
    );
}

/** Giải mã HTML từ TinyMCE sang text thuần sạch (không còn thẻ <p> hay &nbsp;). */
export const plainText = (html?: string): string => {
    if (!html) return '';
    if (typeof DOMParser !== 'undefined') {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        return (doc.body.textContent || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    }
    return html
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
};

export function TopicCard({ topic }: { topic: TopicDTO }) {
    const desc = plainText(topic.description);
    return (
        <Link to={`/songs/${topic.slug}`} className="cs-topic-card">
            {topic.avatar ? (
                <img src={topic.avatar} alt={topic.title} className="cs-topic-card__img" loading="lazy" />
            ) : (
                <div
                    className="w-100 h-100"
                    style={{ background: 'linear-gradient(135deg, rgba(16,185,129,0.4), rgba(56,189,248,0.35))' }}
                />
            )}
            <div className="cs-topic-card__overlay">
                <h3 className="cs-topic-card__title">{topic.title}</h3>
                {desc && <p className="cs-topic-card__desc">{desc}</p>}
            </div>
        </Link>
    );
}

export function SingerCard({ singer }: { singer: SingerDTO }) {
    return (
        <Link to={`/singers/${singer.slug || singer._id}`} className="cs-singer-card">
            <div className="cs-singer-card__avatar">
                {singer.avatar ? (
                    <img src={singer.avatar} alt={singer.fullName} loading="lazy" />
                ) : (
                    <i className="fa-solid fa-microphone-lines fa-2x" aria-hidden="true" />
                )}
            </div>
            <h3 className="cs-singer-card__name">{singer.fullName}</h3>
            <div className="cs-singer-card__meta">
                {singer.songCount !== undefined && <span>{singer.songCount} bài hát</span>}
                {singer.songCount !== undefined && singer.followerCount !== undefined && ' · '}
                {singer.followerCount !== undefined && <span>{singer.followerCount} theo dõi</span>}
            </div>
        </Link>
    );
}

export function AlbumCard({ album }: { album: AlbumDTO }) {
    return (
        <Link to={`/albums/${album.slug || album._id}`} className="cs-media-card">
            <div className="cs-media-card__art">
                {album.avatar ? (
                    <img src={album.avatar} alt={album.title} loading="lazy" />
                ) : (
                    <i className="fa-solid fa-compact-disc fa-3x" aria-hidden="true" />
                )}
                <span className="cs-media-card__fab" aria-hidden="true">
                    <i className="fa-solid fa-play" />
                </span>
            </div>
            <h3 className="cs-media-card__title">{album.title}</h3>
            <div className="cs-media-card__sub">
                {album.infoSinger?.fullName || 'Nghệ sĩ'}
                {album.releaseYear ? ` · ${album.releaseYear}` : ''}
            </div>
        </Link>
    );
}

export const buildQueue = (
    items: Array<{ song: SongDTO; singer?: Pick<SingerDTO | SingerBrief, 'fullName' | 'slug'> | null }>
): PlayerTrack[] => items.map(({ song, singer }) => toTrack(song, singer)).filter((t): t is PlayerTrack => t !== null);
