import { EQ_BANDS, EQ_PRESETS, type EqPresetKey, usePlayer } from '../../contexts/PlayerContext';

interface Props {
    open: boolean;
    onClose: () => void;
}

const PRESET_LABELS: Record<EqPresetKey, string> = {
    flat: 'Cân bằng',
    bass: 'Bass Boost',
    pop: 'Pop',
    rock: 'Rock',
    vocal: 'Vocal',
    acoustic: 'Acoustic',
};

/** Ngăn kéo công cụ âm thanh Pro: Equalizer 5-Band EQ + Hẹn giờ tắt nhạc + Tốc độ phát + Chế độ Karaoke. */
export function AudioToolsDrawer({ open, onClose }: Props) {
    const {
        current,
        eqPreset,
        eqGains,
        setEqPreset,
        setEqBandGain,
        playbackRate,
        setPlaybackRate,
        sleepMode,
        sleepRemainingSec,
        setSleepTimer,
        karaokeMode,
        toggleKaraokeMode,
        audioFxAvailable,
    } = usePlayer();

    if (!open) return null;

    const formatCountdown = (sec: number) => {
        const m = Math.floor(sec / 60);
        const s = sec % 60;
        return `${m}:${String(s).padStart(2, '0')}`;
    };

    return (
        <div className="pro-queue-drawer" style={{ width: 'min(420px, calc(100vw - 24px))' }} role="dialog" aria-label="Bộ chỉnh âm thanh & Hẹn giờ">
            <div className="pro-queue-drawer__head">
                <strong>
                    <i className="fa-solid fa-sliders mr-2 text-success" aria-hidden="true" />
                    Âm thanh Pro · EQ & Hẹn giờ
                </strong>
                <button type="button" className="cs-micro-btn" onClick={onClose} aria-label="Đóng">
                    <i className="fa-solid fa-xmark" aria-hidden="true" />
                </button>
            </div>

            <div className="pro-queue-drawer__body p-3">
                {/* 1. Karaoke Vocal Remover */}
                <div className="mb-3 pb-3 border-bottom">
                    <div className="d-flex align-items-center justify-content-between">
                        <div>
                            <div className="font-weight-bold small">
                                <i className="fa-solid fa-microphone-slash mr-1 text-success" aria-hidden="true" />
                                Chế độ Karaoke (Tắt giọng ca sĩ)
                            </div>
                            <div className="small text-muted" style={{ fontSize: 12 }}>
                                {current?.instrumentalAudio
                                    ? 'Chuyển mượt sang bản Beat không lời tại đúng giây đang phát'
                                    : 'Bài này chưa tạo bản Beat Karaoke (Admin → Sửa bài hát → Tạo Beat Karaoke)'}
                            </div>
                        </div>
                        <button
                            type="button"
                            className={`pro-btn pro-btn--sm ${karaokeMode ? 'pro-btn--primary' : 'pro-btn--secondary'}`}
                            disabled={!current?.instrumentalAudio}
                            onClick={toggleKaraokeMode}
                        >
                            {karaokeMode ? 'Đang bật' : 'Bật'}
                        </button>
                    </div>
                </div>

                {/* 2. 5-Band Equalizer */}
                <div className="mb-3 pb-3 border-bottom">
                    <div className="d-flex align-items-center justify-content-between mb-2">
                        <span className="font-weight-bold small">Equalizer 5 dải tần</span>
                        <button
                            type="button"
                            className="btn btn-link btn-sm p-0 text-muted"
                            onClick={() => setEqPreset('flat')}
                        >
                            Đặt lại
                        </button>
                    </div>

                    {!audioFxAvailable && (
                        <div className="small text-muted mb-2" style={{ fontSize: 12 }} role="note">
                            <i className="fa-solid fa-circle-info mr-1" aria-hidden="true" />
                            Nguồn nhạc này từ máy chủ ngoài nên EQ & hiệu ứng sóng nhạc tạm thời không khả dụng.
                        </div>
                    )}

                    <div className="d-flex flex-wrap mb-3" style={{ gap: 6 }}>
                        {(Object.keys(EQ_PRESETS) as EqPresetKey[]).map((key) => (
                            <button
                                key={key}
                                type="button"
                                className={`cs-tab${eqPreset === key ? ' active' : ''}`}
                                style={{ height: 28, padding: '0 10px', fontSize: 12 }}
                                onClick={() => setEqPreset(key)}
                            >
                                {PRESET_LABELS[key]}
                            </button>
                        ))}
                    </div>

                    <div className="d-flex flex-column" style={{ gap: 8 }}>
                        {EQ_BANDS.map((band, i) => {
                            const val = eqGains[i] ?? 0;
                            const pct = ((val + 12) / 24) * 100;
                            return (
                                <div key={band.freq} className="d-flex align-items-center" style={{ gap: 10 }}>
                                    <span className="small text-muted tabular-nums" style={{ minWidth: 52, fontSize: 12 }}>
                                        {band.label}
                                    </span>
                                    <input
                                        type="range"
                                        className="pro-range"
                                        min={-12}
                                        max={12}
                                        step={1}
                                        value={val}
                                        onChange={(e) => setEqBandGain(i, Number(e.target.value))}
                                        aria-label={`Tần số ${band.label}`}
                                        style={{ ['--progress' as string]: `${pct}%` }}
                                    />
                                    <span className="small tabular-nums text-right" style={{ minWidth: 40, fontSize: 12 }}>
                                        {val > 0 ? `+${val}` : val}dB
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                </div>

                {/* 3. Playback Speed */}
                <div className="mb-3 pb-3 border-bottom">
                    <div className="font-weight-bold small mb-2">Tốc độ phát</div>
                    <div className="d-flex flex-wrap" style={{ gap: 6 }}>
                        {[0.75, 1, 1.25, 1.5].map((r) => (
                            <button
                                key={r}
                                type="button"
                                className={`cs-tab${playbackRate === r ? ' active' : ''}`}
                                style={{ height: 30, padding: '0 12px', fontSize: 12 }}
                                onClick={() => setPlaybackRate(r)}
                            >
                                {r}x
                            </button>
                        ))}
                    </div>
                </div>

                {/* 4. Sleep Timer */}
                <div>
                    <div className="d-flex align-items-center justify-content-between mb-2">
                        <span className="font-weight-bold small">
                            <i className="fa-regular fa-moon mr-1 text-success" aria-hidden="true" />
                            Hẹn giờ tắt nhạc
                        </span>
                        {sleepMode === 'end' && <span className="badge badge-success">Tắt sau bài này</span>}
                        {typeof sleepRemainingSec === 'number' && sleepRemainingSec > 0 && (
                            <span className="badge badge-success tabular-nums">Còn {formatCountdown(sleepRemainingSec)}</span>
                        )}
                    </div>
                    <div className="d-flex flex-wrap" style={{ gap: 6 }}>
                        {(
                            [
                                ['off', 'Tắt'],
                                ['end', 'Hết bài này'],
                                [15, '15 phút'],
                                [30, '30 phút'],
                                [45, '45 phút'],
                                [60, '60 phút'],
                            ] as const
                        ).map(([mode, label]) => (
                            <button
                                key={String(mode)}
                                type="button"
                                className={`cs-tab${sleepMode === mode ? ' active' : ''}`}
                                style={{ height: 30, padding: '0 12px', fontSize: 12 }}
                                onClick={() => setSleepTimer(mode)}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                </div>
            </div>
        </div>
    );
}
