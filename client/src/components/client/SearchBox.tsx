import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import type { SingerDTO, SongWithSinger } from '@shared/types/api';
import { musicService } from '../../services/music.service';
import { useDebounce } from '../../hooks/useDebounce';

const RECENT_KEY = 'music-app.recent-searches';

const loadRecent = (): string[] => {
    try {
        const arr = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
        return Array.isArray(arr) ? arr.slice(0, 6) : [];
    } catch {
        return [];
    }
};

const saveRecent = (kw: string) => {
    if (!kw) return;
    const next = [kw, ...loadRecent().filter((x) => x.toLowerCase() !== kw.toLowerCase())].slice(0, 6);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
};

/** Ô tìm kiếm thông minh dạng pill: gợi ý realtime bài hát + nghệ sĩ, lịch sử tìm kiếm gần đây. */
export function SearchBox() {
    const [params] = useSearchParams();
    const location = useLocation();
    const navigate = useNavigate();
    const [keyword, setKeyword] = useState(() => (location.pathname === '/search/result' ? params.get('keyword') || '' : ''));
    const [songs, setSongs] = useState<SongWithSinger[]>([]);
    const [singers, setSingers] = useState<SingerDTO[]>([]);
    const [recent, setRecent] = useState<string[]>(loadRecent);
    const [open, setOpen] = useState(false);
    const debounced = useDebounce(keyword.trim(), 220);
    const boxRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!debounced) {
            setSongs([]);
            setSingers([]);
            return;
        }
        let cancelled = false;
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
            });
        return () => {
            cancelled = true;
        };
    }, [debounced]);

    useEffect(() => setOpen(false), [location.pathname, location.search]);
    useEffect(() => {
        const onClick = (e: MouseEvent) => {
            if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
        };
        document.addEventListener('mousedown', onClick);
        return () => document.removeEventListener('mousedown', onClick);
    }, []);

    const submitKeyword = (kw: string) => {
        const trimmed = kw.trim();
        if (trimmed) {
            saveRecent(trimmed);
            setRecent(loadRecent());
        }
        setOpen(false);
        navigate(`/search/result?keyword=${encodeURIComponent(trimmed)}`);
    };

    const onSubmit = (e: FormEvent) => {
        e.preventDefault();
        submitKeyword(keyword);
    };

    const showSuggestions = open && keyword.trim() && (songs.length > 0 || singers.length > 0);
    const showRecent = open && !keyword.trim() && recent.length > 0;

    return (
        <div className="cs-search" ref={boxRef}>
            <form onSubmit={onSubmit} role="search" className="cs-search__form">
                <i className="fa-solid fa-magnifying-glass cs-search__icon" aria-hidden="true" />
                <input
                    type="text"
                    placeholder="Tìm bài hát, ca sĩ, album..."
                    className="cs-search__input"
                    name="keyword"
                    value={keyword}
                    autoComplete="off"
                    aria-label="Tìm kiếm"
                    onChange={(e) => {
                        setKeyword(e.target.value);
                        setOpen(true);
                    }}
                    onFocus={() => setOpen(true)}
                />
                {keyword && (
                    <button
                        type="button"
                        className="cs-search__clear"
                        aria-label="Xóa từ khóa"
                        onClick={() => {
                            setKeyword('');
                            setSongs([]);
                            setSingers([]);
                        }}
                    >
                        <i className="fa-solid fa-xmark" aria-hidden="true" />
                    </button>
                )}
            </form>

            <div className={`cs-search__dropdown${showSuggestions || showRecent ? ' show' : ''}`}>
                {showRecent && (
                    <div className="p-2">
                        <div className="d-flex justify-content-between align-items-center small text-muted mb-2 px-1">
                            <span>Tìm kiếm gần đây</span>
                            <button
                                type="button"
                                className="btn btn-link btn-sm p-0 text-muted"
                                onClick={() => {
                                    localStorage.removeItem(RECENT_KEY);
                                    setRecent([]);
                                }}
                            >
                                Xóa lịch sử
                            </button>
                        </div>
                        <div className="d-flex flex-wrap" style={{ gap: 6 }}>
                            {recent.map((kw) => (
                                <button
                                    key={kw}
                                    type="button"
                                    className="cs-chip"
                                    onClick={() => {
                                        setKeyword(kw);
                                        submitKeyword(kw);
                                    }}
                                >
                                    <i className="fa-solid fa-clock-rotate-left" aria-hidden="true" />
                                    {kw}
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                {showSuggestions && singers.length > 0 && (
                    <>
                        <div className="cs-search__section">Nghệ sĩ</div>
                        {singers.map((s) => (
                            <Link key={s._id} className="cs-search__item" to={`/singers/${s.slug || s._id}`}>
                                <div className="cs-search__thumb cs-search__thumb--round">
                                    {s.avatar ? <img src={s.avatar} alt={s.fullName} /> : <i className="fa-solid fa-user" />}
                                </div>
                                <div style={{ minWidth: 0 }}>
                                    <div className="cs-search__title">{s.fullName}</div>
                                    <div className="cs-search__sub">Nghệ sĩ</div>
                                </div>
                            </Link>
                        ))}
                    </>
                )}

                {showSuggestions && songs.length > 0 && (
                    <>
                        <div className="cs-search__section">Bài hát</div>
                        {songs.map((song) => (
                            <Link key={song._id} className="cs-search__item" to={`/songs/detail/${song.slug}`}>
                                <div className="cs-search__thumb">
                                    {song.avatar ? <img src={song.avatar} alt={song.title} /> : <i className="fa-solid fa-music" />}
                                </div>
                                <div style={{ minWidth: 0 }}>
                                    <div className="cs-search__title">{song.title}</div>
                                    <div className="cs-search__sub">{song.infoSinger?.fullName || 'Đang cập nhật'}</div>
                                </div>
                            </Link>
                        ))}
                    </>
                )}
            </div>
        </div>
    );
}
