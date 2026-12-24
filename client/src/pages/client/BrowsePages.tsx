import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { SongWithSinger } from '@shared/types/api';
import { musicService } from '../../services/music.service';
import { useFetch } from '../../hooks/useFetch';
import { usePageTitle } from '../../hooks/usePageTitle';
import { formatTime, toTrack, usePlayer } from '../../contexts/PlayerContext';
import { AsyncView } from '../../components/common/AsyncView';
import { CardGridSkeleton, HomeSkeleton, TrackListSkeleton } from '../../components/common/Skeletons';
import { BoxHead } from '../../components/client/Header';
import { AlbumCard, SingerCard, SongItem, TopicCard, buildQueue } from '../../components/client/SongItem';
import { Pagination } from '../../components/admin/ListControls';
import { NotFoundPage } from '../../components/common/NotFoundPage';

const queueOf = (songs: SongWithSinger[]) => buildQueue(songs.map((s) => ({ song: s, singer: s.infoSinger })));

export function SongGrid({ songs }: { songs: SongWithSinger[] }) {
    const queue = useMemo(() => queueOf(songs), [songs]);
    return (
        <div className="cs-track-grid">
            {songs.map((song) => (
                <SongItem key={song._id} song={song} singer={song.infoSinger} singers={song.infoSingers} queue={queue} />
            ))}
        </div>
    );
}

// [/] Trang chủ: Hero Spotlight + Thịnh hành + Chủ đề + Mới phát hành + Ca sĩ + Album
export function HomePage() {
    usePageTitle('Trang chủ');
    const { data, loading, error, reload } = useFetch(() => musicService.home(), []);
    const { data: recs } = useFetch(() => musicService.recommendations(), []);
    const { playTrack, current, isPlaying, toggle } = usePlayer();

    const spotlight = data?.songs?.[0] || data?.newSongs?.[0] || null;
    const spotlightQueue = useMemo(() => queueOf(data?.songs || data?.newSongs || []), [data]);
    const recQueue = useMemo(() => queueOf(recs?.songs || []), [recs]);
    const spotlightTrack = spotlight ? toTrack(spotlight, spotlight.infoSinger) : null;
    const isSpotlightPlaying = !!spotlightTrack && current?._id === spotlightTrack._id && isPlaying;

    return (
        <AsyncView loading={loading} error={error} skeleton={<HomeSkeleton />} onRetry={reload}>
            {/* Hero Spotlight */}
            {spotlight && (
                <section className="cs-hero" aria-label="Bài hát nổi bật">
                    {spotlight.avatar && (
                        <div className="cs-hero__backdrop" style={{ backgroundImage: `url(${spotlight.avatar})` }} />
                    )}
                    <div className="cs-hero__scrim" />

                    <div className="cs-hero__cover-wrap">
                        {spotlight.avatar ? (
                            <img src={spotlight.avatar} alt={spotlight.title} className="cs-hero__cover" />
                        ) : (
                            <div className="w-100 h-100 d-flex align-items-center justify-content-center text-muted">
                                <i className="fa-solid fa-music fa-3x" aria-hidden="true" />
                            </div>
                        )}
                    </div>

                    <div className="cs-hero__body">
                        <div className="cs-hero__eyebrow">
                            <i className="fa-solid fa-fire-flame-curved" aria-hidden="true" /> Thịnh hành #1
                        </div>
                        <h1 className="cs-hero__title">{spotlight.title}</h1>
                        <div className="cs-hero__meta">
                            <span>
                                <i className="fa-solid fa-microphone-lines mr-1" aria-hidden="true" />
                                {spotlight.infoSinger?.fullName || 'Nghệ sĩ'}
                            </span>
                            <span className="tabular-nums">
                                <i className="fa-solid fa-headphones mr-1" aria-hidden="true" />
                                {(spotlight.listen ?? 0).toLocaleString('vi-VN')} lượt nghe
                            </span>
                            {spotlight.duration ? (
                                <span className="tabular-nums">
                                    <i className="fa-regular fa-clock mr-1" aria-hidden="true" />
                                    {formatTime(spotlight.duration)}
                                </span>
                            ) : null}
                        </div>
                        <div className="cs-hero__actions">
                            {spotlightTrack && (
                                <button
                                    type="button"
                                    className="pro-btn pro-btn--primary"
                                    onClick={() =>
                                        current?._id === spotlightTrack._id
                                            ? toggle()
                                            : playTrack(spotlightTrack, spotlightQueue)
                                    }
                                >
                                    <i className={`fa-solid ${isSpotlightPlaying ? 'fa-pause' : 'fa-play'}`} aria-hidden="true" />
                                    {isSpotlightPlaying ? 'Tạm dừng' : 'Phát ngay'}
                                </button>
                            )}
                            <Link to={`/songs/detail/${spotlight.slug}`} className="pro-btn pro-btn--secondary">
                                Xem chi tiết & Lời bài hát
                            </Link>
                        </div>
                    </div>
                </section>
            )}

            {/* Dành riêng cho bạn (Personalized Daily Mix) */}
            {recs && recs.songs.length > 0 && (
                <section className="cs-section">
                    <div className="cs-section__head">
                        <div>
                            <h2 className="cs-section__title">
                                <i className="fa-solid fa-sparkles text-success mr-2" aria-hidden="true" />
                                Dành riêng cho bạn
                            </h2>
                            <p className="cs-section__sub">{recs.reason}</p>
                        </div>
                        <div className="d-flex align-items-center" style={{ gap: 10 }}>
                            {recQueue.length > 0 && (
                                <button
                                    type="button"
                                    className="pro-btn pro-btn--secondary pro-btn--sm"
                                    onClick={() => playTrack(recQueue[0], recQueue)}
                                >
                                    <i className="fa-solid fa-play" aria-hidden="true" /> Phát Daily Mix
                                </button>
                            )}
                            <Link to="/stats" className="cs-section__more">
                                Gu nhạc của tôi <i className="fa-solid fa-arrow-right" aria-hidden="true" />
                            </Link>
                        </div>
                    </div>
                    <SongGrid songs={recs.songs} />
                </section>
            )}

            {/* Trending Songs */}
            <section className="cs-section">
                <div className="cs-section__head">
                    <div>
                        <h2 className="cs-section__title">Bài hát thịnh hành</h2>
                        <p className="cs-section__sub">Những giai điệu được nghe nhiều nhất hôm nay</p>
                    </div>
                    <Link to="/charts" className="cs-section__more">
                        Bảng xếp hạng <i className="fa-solid fa-arrow-right" aria-hidden="true" />
                    </Link>
                </div>
                {data?.songs.length ? <SongGrid songs={data.songs} /> : <p className="text-muted">Chưa có bài hát.</p>}
            </section>

            {/* Topics */}
            <section className="cs-section">
                <div className="cs-section__head">
                    <div>
                        <h2 className="cs-section__title">Chủ đề & Tâm trạng</h2>
                        <p className="cs-section__sub">Khám phá âm nhạc theo phong cách của bạn</p>
                    </div>
                    <Link to="/topics" className="cs-section__more">
                        Xem tất cả <i className="fa-solid fa-arrow-right" aria-hidden="true" />
                    </Link>
                </div>
                {data?.topics.length ? (
                    <div className="cs-card-grid cs-card-grid--topics">
                        {data.topics.map((topic) => (
                            <TopicCard key={topic._id} topic={topic} />
                        ))}
                    </div>
                ) : (
                    <p className="text-muted">Chưa có chủ đề.</p>
                )}
            </section>

            {/* New Releases */}
            {data?.newSongs && data.newSongs.length > 0 && (
                <section className="cs-section">
                    <div className="cs-section__head">
                        <div>
                            <h2 className="cs-section__title">Mới phát hành</h2>
                            <p className="cs-section__sub">Cập nhật những bản nhạc mới nhất</p>
                        </div>
                        <Link to="/charts" className="cs-section__more">
                            Khám phá thêm <i className="fa-solid fa-arrow-right" aria-hidden="true" />
                        </Link>
                    </div>
                    <SongGrid songs={data.newSongs} />
                </section>
            )}

            {/* Singers */}
            {data?.topSingers && data.topSingers.length > 0 && (
                <section className="cs-section">
                    <div className="cs-section__head">
                        <div>
                            <h2 className="cs-section__title">Nghệ sĩ nổi bật</h2>
                            <p className="cs-section__sub">Theo dõi các nghệ sĩ yêu thích</p>
                        </div>
                        <Link to="/singers" className="cs-section__more">
                            Xem tất cả <i className="fa-solid fa-arrow-right" aria-hidden="true" />
                        </Link>
                    </div>
                    <div className="cs-card-grid cs-card-grid--singers">
                        {data.topSingers.map((s) => (
                            <SingerCard key={s._id} singer={s} />
                        ))}
                    </div>
                </section>
            )}

            {/* Albums */}
            {data?.albums && data.albums.length > 0 && (
                <section className="cs-section">
                    <div className="cs-section__head">
                        <div>
                            <h2 className="cs-section__title">Album & EP chọn lọc</h2>
                            <p className="cs-section__sub">Trọn vẹn cảm xúc trong từng đĩa nhạc</p>
                        </div>
                        <Link to="/albums" className="cs-section__more">
                            Xem tất cả <i className="fa-solid fa-arrow-right" aria-hidden="true" />
                        </Link>
                    </div>
                    <div className="cs-card-grid">
                        {data.albums.map((a) => (
                            <AlbumCard key={a._id} album={a} />
                        ))}
                    </div>
                </section>
            )}
        </AsyncView>
    );
}

// [/topics]
export function TopicsPage() {
    usePageTitle('Chủ đề bài hát');
    const { data, loading, error, isEmpty, reload } = useFetch(() => musicService.topics(), []);
    return (
        <div>
            <BoxHead title="Chủ đề & Thể loại" subtitle="Chọn không gian âm nhạc phù hợp với tâm trạng của bạn" />
            <AsyncView
                loading={loading}
                error={error}
                empty={isEmpty}
                emptyMessage="Chưa có chủ đề nào"
                skeleton={<CardGridSkeleton count={6} />}
                onRetry={reload}
            >
                <div className="cs-card-grid cs-card-grid--topics">
                    {data?.map((topic) => (
                        <TopicCard key={topic._id} topic={topic} />
                    ))}
                </div>
            </AsyncView>
        </div>
    );
}

// [/songs/:slugTopic] (có phân trang + Phát tất cả)
export function SongsByTopicPage() {
    const { slugTopic = '' } = useParams();
    const [params, setParams] = useSearchParams();
    const page = Math.max(1, parseInt(params.get('page') || '1', 10) || 1);
    const { playTrack } = usePlayer();

    const { data, loading, error, status, pagination, reload } = useFetch(
        () => musicService.songsByTopic(slugTopic, page),
        [slugTopic, page]
    );
    usePageTitle(data?.topic.title || 'Bài hát');

    if (status === 404) return <NotFoundPage />;

    const onPlayAll = () => {
        if (!data?.songs.length) return;
        const q = queueOf(data.songs);
        if (q.length) playTrack(q[0], q);
    };

    return (
        <div>
            <div className="cs-page-head">
                <div>
                    <div className="cs-hero__eyebrow mb-2">Chủ đề</div>
                    <h1 className="cs-page-head__title">{data?.topic.title || 'Danh sách bài hát'}</h1>
                </div>
                {data && data.songs.length > 0 && (
                    <button type="button" className="pro-btn pro-btn--primary" onClick={onPlayAll}>
                        <i className="fa-solid fa-play" aria-hidden="true" /> Phát tất cả
                    </button>
                )}
            </div>
            <AsyncView
                loading={loading}
                error={error}
                empty={!!data && data.songs.length === 0}
                emptyMessage="Chủ đề chưa có bài hát"
                skeleton={<TrackListSkeleton count={6} />}
                onRetry={reload}
            >
                {data && <SongGrid songs={data.songs} />}
                <div className="mt-4">
                    <Pagination pagination={pagination} onChange={(nextPage) => setParams({ page: String(nextPage) })} />
                </div>
            </AsyncView>
        </div>
    );
}

type SearchTab = 'songs' | 'singers' | 'topics' | 'albums' | 'playlists';

// [/search/result?keyword=&topicId=&sort=&page=] Tìm kiếm tổng hợp chia tab + lọc + phân trang
export function SearchResultPage() {
    const [params, setParams] = useSearchParams();
    const keyword = (params.get('keyword') || '').trim();
    const topicId = params.get('topicId') || '';
    const sort = params.get('sort') || 'newest';
    const page = Math.max(1, parseInt(params.get('page') || '1', 10) || 1);
    const [tab, setTab] = useState<SearchTab>('songs');

    usePageTitle(`Tìm kiếm: ${keyword}`);
    const { data: topicsList } = useFetch(() => musicService.topics(), []);
    const { data, loading, error, pagination, reload } = useFetch(
        () => musicService.search({ keyword, topicId: topicId || undefined, sort, page }),
        [keyword, topicId, sort, page]
    );

    const updateParam = (patch: Record<string, string>) => {
        const next = new URLSearchParams(params);
        Object.entries(patch).forEach(([k, v]) => {
            if (!v) next.delete(k);
            else next.set(k, v);
        });
        if (!('page' in patch)) next.delete('page');
        setParams(next);
    };

    const counts = {
        songs: pagination?.totalItems ?? data?.songs.length ?? 0,
        singers: data?.singers?.length ?? 0,
        topics: data?.topics?.length ?? 0,
        albums: data?.albums?.length ?? 0,
        playlists: data?.playlists?.length ?? 0,
    };

    return (
        <div>
            <BoxHead
                title={keyword ? `Kết quả cho "${keyword}"` : 'Khám phá & Tìm kiếm'}
                subtitle="Lọc theo chủ đề, độ phổ biến hoặc chuyển nhanh giữa các danh mục"
            />

            {/* Bộ lọc chủ đề + sắp xếp */}
            <div className="cs-panel py-3 mb-3">
                <div className="row align-items-center">
                    <div className="col-md-5 mb-2 mb-md-0">
                        <select
                            className="form-control form-control-sm"
                            value={topicId}
                            onChange={(e) => updateParam({ topicId: e.target.value })}
                            aria-label="Lọc theo chủ đề"
                        >
                            <option value="">Tất cả chủ đề</option>
                            {topicsList?.map((t) => (
                                <option key={t._id} value={t._id}>
                                    {t.title}
                                </option>
                            ))}
                        </select>
                    </div>
                    <div className="col-md-4">
                        <select
                            className="form-control form-control-sm"
                            value={sort}
                            onChange={(e) => updateParam({ sort: e.target.value })}
                            aria-label="Sắp xếp"
                        >
                            <option value="newest">Mới nhất</option>
                            <option value="listen">Nghe nhiều nhất</option>
                            <option value="like">Yêu thích nhất</option>
                        </select>
                    </div>
                </div>
            </div>

            {/* Pill Tabs */}
            <div className="cs-tabs" role="tablist">
                {(
                    [
                        ['songs', `Bài hát (${counts.songs})`],
                        ['singers', `Nghệ sĩ (${counts.singers})`],
                        ['topics', `Chủ đề (${counts.topics})`],
                        ['albums', `Album (${counts.albums})`],
                        ['playlists', `Playlist (${counts.playlists})`],
                    ] as Array<[SearchTab, string]>
                ).map(([key, label]) => (
                    <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={tab === key}
                        className={`cs-tab${tab === key ? ' active' : ''}`}
                        onClick={() => setTab(key)}
                    >
                        {label}
                    </button>
                ))}
            </div>

            <AsyncView loading={loading} error={error} skeleton={<TrackListSkeleton count={6} />} onRetry={reload}>
                {tab === 'songs' && (
                    <>
                        {data && data.songs.length > 0 ? (
                            <>
                                <SongGrid songs={data.songs} />
                                <div className="mt-4">
                                    <Pagination pagination={pagination} onChange={(nextPage) => updateParam({ page: String(nextPage) })} />
                                </div>
                            </>
                        ) : (
                            <div className="pro-state-card">
                                <p className="mb-0">
                                    {keyword || topicId ? 'Không tìm thấy bài hát phù hợp.' : 'Nhập từ khóa hoặc chọn chủ đề để tìm kiếm.'}
                                </p>
                            </div>
                        )}
                    </>
                )}

                {tab === 'singers' &&
                    (data?.singers?.length ? (
                        <div className="cs-card-grid cs-card-grid--singers">
                            {data.singers.map((s) => (
                                <SingerCard key={s._id} singer={s} />
                            ))}
                        </div>
                    ) : (
                        <div className="pro-state-card">Không tìm thấy nghệ sĩ nào.</div>
                    ))}

                {tab === 'topics' &&
                    (data?.topics?.length ? (
                        <div className="cs-card-grid cs-card-grid--topics">
                            {data.topics.map((t) => (
                                <TopicCard key={t._id} topic={t} />
                            ))}
                        </div>
                    ) : (
                        <div className="pro-state-card">Không tìm thấy chủ đề nào.</div>
                    ))}

                {tab === 'albums' &&
                    (data?.albums?.length ? (
                        <div className="cs-card-grid">
                            {data.albums.map((a) => (
                                <AlbumCard key={a._id} album={a} />
                            ))}
                        </div>
                    ) : (
                        <div className="pro-state-card">Không tìm thấy album nào.</div>
                    ))}

                {tab === 'playlists' &&
                    (data?.playlists?.length ? (
                        <div className="cs-card-grid">
                            {data.playlists.map((p) => (
                                <Link key={p._id} to={`/playlists/${p.slug || p._id}`} className="cs-media-card">
                                    <div className="cs-media-card__art">
                                        {p.avatar ? (
                                            <img src={p.avatar} alt={p.title} />
                                        ) : (
                                            <i className="fa-solid fa-record-vinyl fa-3x" aria-hidden="true" />
                                        )}
                                    </div>
                                    <h3 className="cs-media-card__title">{p.title}</h3>
                                    <div className="cs-media-card__sub">{p.description || 'Playlist công khai'}</div>
                                </Link>
                            ))}
                        </div>
                    ) : (
                        <div className="pro-state-card">Không tìm thấy playlist công khai nào.</div>
                    ))}
            </AsyncView>
        </div>
    );
}
