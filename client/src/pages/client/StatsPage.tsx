import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { musicService } from '../../services/music.service';
import { useFetch } from '../../hooks/useFetch';
import { usePageTitle } from '../../hooks/usePageTitle';
import { AsyncView } from '../../components/common/AsyncView';
import { DashboardSkeleton } from '../../components/common/Skeletons';
import { SongItem, buildQueue } from '../../components/client/SongItem';
import { RequireUser } from '../../guards/guards';

function StatsInner() {
    usePageTitle('Thống kê gu âm nhạc');
    const [period, setPeriod] = useState<'week' | 'month' | 'all'>('month');
    const { data, loading, error, reload } = useFetch(() => musicService.personalStats(period), [period]);

    const topQueue = useMemo(
        () => buildQueue((data?.topSongs || []).map((s) => ({ song: s, singer: s.infoSinger }))),
        [data?.topSongs]
    );

    const maxDay = data ? Math.max(1, ...data.dailyActivity.map((d) => d.count)) : 1;

    return (
        <div>
            <div className="cs-page-head">
                <div>
                    <div className="cs-hero__eyebrow mb-2">
                        <i className="fa-solid fa-sparkles" aria-hidden="true" /> Your Music Wrapped
                    </div>
                    <h1 className="cs-page-head__title">Thống kê gu âm nhạc cá nhân</h1>
                    <p className="cs-section__sub">Tổng hợp thói quen nghe nhạc, nghệ sĩ và thể loại yêu thích của riêng bạn</p>
                </div>

                <div className="cs-tabs mb-0">
                    {(
                        [
                            ['week', '7 ngày qua'],
                            ['month', '30 ngày qua'],
                            ['all', 'Tất cả'],
                        ] as const
                    ).map(([p, label]) => (
                        <button
                            key={p}
                            type="button"
                            className={`cs-tab${period === p ? ' active' : ''}`}
                            onClick={() => setPeriod(p)}
                        >
                            {label}
                        </button>
                    ))}
                </div>
            </div>

            <AsyncView loading={loading} error={error} skeleton={<DashboardSkeleton />} onRetry={reload}>
                {data && (
                    <>
                        {/* KPI Cards */}
                        <div className="ad-kpi-grid">
                            <div className="ad-kpi-card">
                                <div>
                                    <div className="ad-kpi-card__label">Tổng lượt phát</div>
                                    <div className="ad-kpi-card__value">{data.totalPlays.toLocaleString('vi-VN')}</div>
                                </div>
                                <div className="ad-kpi-card__icon" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                                    <i className="fa-solid fa-headphones" aria-hidden="true" />
                                </div>
                            </div>
                            <div className="ad-kpi-card">
                                <div>
                                    <div className="ad-kpi-card__label">Ước tính thời gian nghe</div>
                                    <div className="ad-kpi-card__value">{data.totalMinutes.toLocaleString('vi-VN')} phút</div>
                                </div>
                                <div className="ad-kpi-card__icon" style={{ background: 'var(--sky-soft)', color: 'var(--sky)' }}>
                                    <i className="fa-solid fa-clock" aria-hidden="true" />
                                </div>
                            </div>
                            <div className="ad-kpi-card">
                                <div>
                                    <div className="ad-kpi-card__label">Bài hát khác nhau</div>
                                    <div className="ad-kpi-card__value">{data.uniqueSongs.toLocaleString('vi-VN')}</div>
                                </div>
                                <div className="ad-kpi-card__icon" style={{ background: 'var(--violet-soft)', color: 'var(--violet)' }}>
                                    <i className="fa-solid fa-music" aria-hidden="true" />
                                </div>
                            </div>
                            <div className="ad-kpi-card">
                                <div>
                                    <div className="ad-kpi-card__label">Thể loại đứng đầu</div>
                                    <div className="ad-kpi-card__value" style={{ fontSize: 18 }}>
                                        {data.topTopics[0]?.title || 'Chưa có'}
                                    </div>
                                </div>
                                <div className="ad-kpi-card__icon" style={{ background: 'var(--rose-soft)', color: 'var(--rose)' }}>
                                    <i className="fa-solid fa-fire-flame-curved" aria-hidden="true" />
                                </div>
                            </div>
                        </div>

                        <div className="row">
                            {/* Hoạt động 7 ngày */}
                            <div className="col-lg-7 mb-4">
                                <div className="cs-panel h-100 mb-0">
                                    <div className="cs-panel__header">
                                        <h2 className="cs-panel__title">
                                            <i className="fa-solid fa-chart-column text-success" aria-hidden="true" />
                                            Tần suất nghe 7 ngày gần nhất
                                        </h2>
                                    </div>
                                    <div className="admin-bar-chart">
                                        {data.dailyActivity.map((d) => {
                                            const pct = Math.round((d.count / maxDay) * 100);
                                            return (
                                                <div key={d.date} className="admin-bar-chart__col">
                                                    <div className="admin-bar-chart__val">{d.count}</div>
                                                    <div className="admin-bar-chart__track">
                                                        <div className="admin-bar-chart__fill" style={{ height: `${Math.max(4, pct)}%` }} />
                                                    </div>
                                                    <div className="admin-bar-chart__label">{d.date.slice(5)}</div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            </div>

                            {/* Phân bổ thể loại */}
                            <div className="col-lg-5 mb-4">
                                <div className="cs-panel h-100 mb-0">
                                    <div className="cs-panel__header">
                                        <h2 className="cs-panel__title">
                                            <i className="fa-solid fa-compass text-success" aria-hidden="true" />
                                            Tỷ lệ thể loại yêu thích
                                        </h2>
                                    </div>
                                    {data.topTopics.length === 0 ? (
                                        <p className="text-muted small mb-0">Hãy nghe thêm nhạc để thống kê thể loại yêu thích của bạn.</p>
                                    ) : (
                                        <div className="d-flex flex-column" style={{ gap: 12 }}>
                                            {data.topTopics.map((t) => (
                                                <div key={t._id}>
                                                    <div className="d-flex justify-content-between small mb-1">
                                                        <Link to={`/songs/${t.slug}`} className="font-weight-bold text-reset">
                                                            {t.title}
                                                        </Link>
                                                        <span className="text-muted tabular-nums">
                                                            {t.playCount} lượt ({t.percent}%)
                                                        </span>
                                                    </div>
                                                    <div
                                                        style={{
                                                            height: 8,
                                                            borderRadius: 99,
                                                            background: 'var(--bg-muted)',
                                                            overflow: 'hidden',
                                                        }}
                                                    >
                                                        <div
                                                            style={{
                                                                height: '100%',
                                                                width: `${Math.max(4, t.percent)}%`,
                                                                background: 'var(--accent)',
                                                                borderRadius: 99,
                                                            }}
                                                        />
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>

                        {/* Top 5 Bài hát */}
                        <section className="cs-section">
                            <div className="cs-section__head">
                                <h2 className="cs-section__title">Top bài hát bạn nghe nhiều nhất</h2>
                            </div>
                            {data.topSongs.length > 0 ? (
                                <div className="cs-track-grid">
                                    {data.topSongs.map((song, idx) => (
                                        <div key={song._id} className="cs-chart-row">
                                            <span className={`cs-rank${idx < 3 ? ` cs-rank--${idx + 1}` : ''}`}>{idx + 1}</span>
                                            <div style={{ flex: 1, minWidth: 0 }}>
                                                <SongItem
                                                    song={song}
                                                    singer={song.infoSinger}
                                                    queue={topQueue}
                                                    footer={
                                                        <div className="small text-success font-weight-bold mt-1">
                                                            Bạn đã phát {song.playCount} lần
                                                        </div>
                                                    }
                                                />
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <div className="pro-state-card">Chưa có lịch sử phát nhạc trong khoảng thời gian này.</div>
                            )}
                        </section>

                        {/* Top 5 Nghệ sĩ */}
                        {data.topSingers.length > 0 && (
                            <section className="cs-section">
                                <div className="cs-section__head">
                                    <h2 className="cs-section__title">Nghệ sĩ nghe nhiều nhất</h2>
                                </div>
                                <div className="cs-card-grid cs-card-grid--singers">
                                    {data.topSingers.map((s) => (
                                        <Link key={s._id} to={`/singers/${s.slug || s._id}`} className="cs-singer-card">
                                            <div className="cs-singer-card__avatar">
                                                {s.avatar ? (
                                                    <img src={s.avatar} alt={s.fullName} />
                                                ) : (
                                                    <i className="fa-solid fa-microphone-lines fa-2x" aria-hidden="true" />
                                                )}
                                            </div>
                                            <h3 className="cs-singer-card__name">{s.fullName}</h3>
                                            <div className="cs-singer-card__meta">{s.playCount} lượt nghe</div>
                                        </Link>
                                    ))}
                                </div>
                            </section>
                        )}
                    </>
                )}
            </AsyncView>
        </div>
    );
}

export function StatsPage() {
    return (
        <RequireUser>
            <StatsInner />
        </RequireUser>
    );
}
