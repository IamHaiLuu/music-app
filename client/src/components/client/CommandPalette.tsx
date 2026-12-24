import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { SingerDTO, SongWithSinger } from '@shared/types/api';
import { musicService } from '../../services/music.service';
import { useDebounce } from '../../hooks/useDebounce';
import { toTrack, usePlayer } from '../../contexts/PlayerContext';
import { useTheme } from '../../contexts/ThemeContext';

interface CommandItem {
    id: string;
    group: string;
    title: string;
    subtitle?: string;
    avatar?: string;
    icon?: string;
    action: () => void;
}

interface Props {
    open: boolean;
    onClose: () => void;
}

/** Command Palette (Ctrl+K / ⌘K): tìm nhanh bài hát, ca sĩ, điều hướng & thao tác phát nhạc bằng bàn phím. */
export function CommandPalette({ open, onClose }: Props) {
    const navigate = useNavigate();
    const { current, isPlaying, playTrack, toggle, toggleNowPlaying } = usePlayer();
    const { isDark, toggleTheme } = useTheme();
    const [query, setQuery] = useState('');
    const [songs, setSongs] = useState<SongWithSinger[]>([]);
    const [singers, setSingers] = useState<SingerDTO[]>([]);
    const [searching, setSearching] = useState(false);
    const [selectedIdx, setSelectedIdx] = useState(0);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const debounced = useDebounce(query.trim(), 180);

    useEffect(() => {
        if (!open) return;
        setQuery('');
        setSongs([]);
        setSingers([]);
        setSelectedIdx(0);
        const t = window.setTimeout(() => inputRef.current?.focus(), 20);
        return () => window.clearTimeout(t);
    }, [open]);

    useEffect(() => {
        if (!open || !debounced) {
            setSongs([]);
            setSingers([]);
            return;
        }
        let cancelled = false;
        setSearching(true);
        musicService
            .suggest(debounced)
            .then((r) => {
                if (!cancelled) {
                    setSongs(r.data.songs || []);
                    setSingers(r.data.singers || []);
                }
            })
            .catch(() => {
                if (!cancelled) {
                    setSongs([]);
                    setSingers([]);
                }
            })
            .finally(() => {
                if (!cancelled) setSearching(false);
            });
        return () => {
            cancelled = true;
        };
    }, [open, debounced]);

    const items = useMemo<CommandItem[]>(() => {
        const list: CommandItem[] = [];
        const q = query.trim().toLowerCase();

        // Kết quả bài hát tìm được
        for (const song of songs) {
            const track = toTrack(song, song.infoSinger);
            list.push({
                id: `song-play-${song._id}`,
                group: 'Bài hát (Enter để phát ngay)',
                title: song.title,
                subtitle: song.infoSinger?.fullName || 'Nghệ sĩ',
                avatar: song.avatar,
                icon: 'fa-play',
                action: () => {
                    if (track) playTrack(track);
                    else navigate(`/songs/detail/${song.slug}`);
                    onClose();
                },
            });
        }

        // Kết quả ca sĩ
        for (const s of singers) {
            list.push({
                id: `singer-${s._id}`,
                group: 'Nghệ sĩ',
                title: s.fullName,
                subtitle: 'Xem trang nghệ sĩ',
                avatar: s.avatar,
                icon: 'fa-microphone-lines',
                action: () => {
                    navigate(`/singers/${s.slug || s._id}`);
                    onClose();
                },
            });
        }

        if (query.trim()) {
            list.push({
                id: 'search-full',
                group: 'Tìm kiếm đầy đủ',
                title: `Xem tất cả kết quả cho "${query.trim()}"`,
                subtitle: 'Bài hát, ca sĩ, chủ đề, album & playlist',
                icon: 'fa-magnifying-glass',
                action: () => {
                    navigate(`/search/result?keyword=${encodeURIComponent(query.trim())}`);
                    onClose();
                },
            });
        }

        // Điều hướng & thao tác nhanh
        const quick: CommandItem[] = [
            ...(current
                ? [
                      {
                          id: 'act-toggle',
                          group: 'Điều khiển nhạc',
                          title: isPlaying ? `Tạm dừng "${current.title}"` : `Tiếp tục phát "${current.title}"`,
                          icon: isPlaying ? 'fa-pause' : 'fa-play',
                          action: () => {
                              toggle();
                              onClose();
                          },
                      },
                      {
                          id: 'act-np',
                          group: 'Điều khiển nhạc',
                          title: 'Mở Karaoke / Now Playing toàn màn hình',
                          subtitle: 'Phím tắt F',
                          icon: 'fa-expand',
                          action: () => {
                              toggleNowPlaying();
                              onClose();
                          },
                      },
                  ]
                : []),
            {
                id: 'nav-home',
                group: 'Điều hướng nhanh',
                title: 'Trang chủ',
                icon: 'fa-house',
                action: () => {
                    navigate('/');
                    onClose();
                },
            },
            {
                id: 'nav-charts',
                group: 'Điều hướng nhanh',
                title: 'Bảng xếp hạng (Top Nghe Nhiều & Yêu Thích)',
                icon: 'fa-chart-line',
                action: () => {
                    navigate('/charts');
                    onClose();
                },
            },
            {
                id: 'nav-topics',
                group: 'Điều hướng nhanh',
                title: 'Chủ đề & Thể loại',
                icon: 'fa-compass',
                action: () => {
                    navigate('/topics');
                    onClose();
                },
            },
            {
                id: 'nav-singers',
                group: 'Điều hướng nhanh',
                title: 'Nghệ sĩ / Ca sĩ',
                icon: 'fa-microphone-lines',
                action: () => {
                    navigate('/singers');
                    onClose();
                },
            },
            {
                id: 'nav-albums',
                group: 'Điều hướng nhanh',
                title: 'Album / EP',
                icon: 'fa-compact-disc',
                action: () => {
                    navigate('/albums');
                    onClose();
                },
            },
            {
                id: 'nav-playlists',
                group: 'Điều hướng nhanh',
                title: 'Playlist của tôi',
                icon: 'fa-record-vinyl',
                action: () => {
                    navigate('/playlists');
                    onClose();
                },
            },
            {
                id: 'nav-fav',
                group: 'Điều hướng nhanh',
                title: 'Bài hát yêu thích',
                icon: 'fa-heart',
                action: () => {
                    navigate('/favorite-songs');
                    onClose();
                },
            },
            {
                id: 'nav-history',
                group: 'Điều hướng nhanh',
                title: 'Lịch sử nghe gần đây',
                icon: 'fa-clock-rotate-left',
                action: () => {
                    navigate('/history');
                    onClose();
                },
            },
            {
                id: 'nav-party',
                group: 'Điều hướng nhanh',
                title: 'Phòng nghe chung (Listening Party)',
                subtitle: 'Nghe đồng bộ realtime & chat với bạn bè',
                icon: 'fa-headphones-simple',
                action: () => {
                    navigate('/party');
                    onClose();
                },
            },
            {
                id: 'nav-stats',
                group: 'Điều hướng nhanh',
                title: 'Thống kê gu nhạc cá nhân (Wrapped)',
                subtitle: 'Top bài hát, nghệ sĩ & thể loại bạn nghe nhiều nhất',
                icon: 'fa-chart-pie',
                action: () => {
                    navigate('/stats');
                    onClose();
                },
            },
            {
                id: 'act-theme',
                group: 'Giao diện',
                title: isDark ? 'Chuyển sang Giao diện Sáng (Light Mode)' : 'Chuyển sang Giao diện Tối (Dark Mode)',
                icon: isDark ? 'fa-sun' : 'fa-moon',
                action: () => {
                    toggleTheme();
                    onClose();
                },
            },
        ];

        const filteredQuick = q
            ? quick.filter((it) => `${it.title} ${it.subtitle || ''}`.toLowerCase().includes(q))
            : quick;

        return [...list, ...filteredQuick];
    }, [songs, singers, query, current, isPlaying, isDark, navigate, playTrack, toggle, toggleNowPlaying, toggleTheme, onClose]);

    useEffect(() => {
        setSelectedIdx((i) => Math.min(i, Math.max(0, items.length - 1)));
    }, [items.length]);

    if (!open) return null;

    const grouped: Array<{ label: string; entries: Array<{ item: CommandItem; flatIdx: number }> }> = [];
    items.forEach((item, flatIdx) => {
        const last = grouped[grouped.length - 1];
        if (last && last.label === item.group) last.entries.push({ item, flatIdx });
        else grouped.push({ label: item.group, entries: [{ item, flatIdx }] });
    });

    return (
        <div
            className="mp-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Tìm nhanh & Lệnh (Ctrl+K)"
            onClick={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            <div
                className="cmd-modal"
                onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                        e.preventDefault();
                        onClose();
                    } else if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setSelectedIdx((i) => (items.length ? (i + 1) % items.length : 0));
                    } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setSelectedIdx((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
                    } else if (e.key === 'Enter' && items[selectedIdx]) {
                        e.preventDefault();
                        items[selectedIdx].action();
                    }
                }}
            >
                <div className="cmd-input-row">
                    <i className={`fa-solid ${searching ? 'fa-spinner fa-spin' : 'fa-magnifying-glass'} text-muted`} aria-hidden="true" />
                    <input
                        ref={inputRef}
                        type="text"
                        className="cmd-input"
                        placeholder="Tìm bài hát, nghệ sĩ, chủ đề hoặc nhập lệnh..."
                        value={query}
                        onChange={(e) => {
                            setQuery(e.target.value);
                            setSelectedIdx(0);
                        }}
                        aria-label="Tìm nhanh"
                    />
                    <span className="cs-kbd">ESC</span>
                </div>

                <div className="cmd-results">
                    {grouped.length === 0 ? (
                        <div className="text-center py-4 text-muted small">Không có kết quả phù hợp.</div>
                    ) : (
                        grouped.map((g) => (
                            <div key={g.label}>
                                <div className="cmd-group-label">{g.label}</div>
                                {g.entries.map(({ item, flatIdx }) => (
                                    <button
                                        key={item.id}
                                        type="button"
                                        className={`cmd-item${flatIdx === selectedIdx ? ' is-selected' : ''}`}
                                        onMouseEnter={() => setSelectedIdx(flatIdx)}
                                        onClick={item.action}
                                    >
                                        <span className="cmd-item__icon">
                                            {item.avatar ? (
                                                <img src={item.avatar} alt="" />
                                            ) : (
                                                <i className={`fa-solid ${item.icon || 'fa-music'}`} aria-hidden="true" />
                                            )}
                                        </span>
                                        <span style={{ flex: 1, minWidth: 0 }}>
                                            <span className="d-block font-weight-bold text-truncate">{item.title}</span>
                                            {item.subtitle && <span className="d-block small text-muted text-truncate">{item.subtitle}</span>}
                                        </span>
                                        {flatIdx === selectedIdx && <span className="cs-kbd">↵</span>}
                                    </button>
                                ))}
                            </div>
                        ))
                    )}
                </div>

                <div className="cmd-footer">
                    <span>↑↓ Di chuyển · ↵ Chọn · ESC Đóng</span>
                    <span>Music App Command</span>
                </div>
            </div>
        </div>
    );
}
