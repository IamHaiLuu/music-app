export function TrackListSkeleton({ count = 6 }: { count?: number }) {
    return (
        <div className="cs-track-grid" aria-busy="true" aria-label="Đang tải danh sách bài hát">
            {Array.from({ length: count }).map((_, i) => (
                <div key={i} className="cs-track-card">
                    <div className="sk" style={{ width: 60, height: 60, borderRadius: 10, flexShrink: 0 }} />
                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div className="sk" style={{ height: 15, width: '64%' }} />
                        <div className="sk" style={{ height: 12, width: '42%' }} />
                        <div className="sk" style={{ height: 10, width: '28%' }} />
                    </div>
                </div>
            ))}
        </div>
    );
}

export function CardGridSkeleton({ count = 6, round = false }: { count?: number; round?: boolean }) {
    return (
        <div className={round ? 'cs-card-grid cs-card-grid--singers' : 'cs-card-grid'} aria-busy="true" aria-label="Đang tải">
            {Array.from({ length: count }).map((_, i) => (
                <div key={i} className={round ? 'cs-singer-card' : 'cs-media-card'}>
                    <div
                        className={`sk${round ? ' sk-circle' : ''}`}
                        style={round ? { width: 112, height: 112, marginBottom: 12 } : { width: '100%', aspectRatio: '1 / 1', marginBottom: 12 }}
                    />
                    <div className="sk" style={{ height: 15, width: '70%', marginBottom: 6 }} />
                    <div className="sk" style={{ height: 12, width: '48%' }} />
                </div>
            ))}
        </div>
    );
}

export function HomeSkeleton() {
    return (
        <div aria-busy="true" aria-label="Đang tải trang chủ">
            <div className="cs-hero">
                <div className="sk" style={{ width: 200, height: 200, borderRadius: 16 }} />
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div className="sk sk-pill" style={{ height: 24, width: 140 }} />
                    <div className="sk" style={{ height: 36, width: '58%' }} />
                    <div className="sk" style={{ height: 16, width: '38%' }} />
                    <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
                        <div className="sk sk-pill" style={{ height: 40, width: 132 }} />
                        <div className="sk sk-pill" style={{ height: 40, width: 116 }} />
                    </div>
                </div>
            </div>
            <div className="sk" style={{ height: 24, width: 180, marginBottom: 16 }} />
            <TrackListSkeleton count={6} />
        </div>
    );
}

export function DetailHeroSkeleton() {
    return (
        <div aria-busy="true" aria-label="Đang tải chi tiết">
            <div className="cs-detail-hero">
                <div className="sk" style={{ width: 196, height: 196, borderRadius: 16, flexShrink: 0 }} />
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div className="sk" style={{ height: 32, width: '55%' }} />
                    <div className="sk" style={{ height: 16, width: '35%' }} />
                    <div style={{ display: 'flex', gap: 8 }}>
                        <div className="sk sk-pill" style={{ height: 36, width: 120 }} />
                        <div className="sk sk-pill" style={{ height: 36, width: 110 }} />
                        <div className="sk sk-pill" style={{ height: 36, width: 100 }} />
                    </div>
                </div>
            </div>
            <TrackListSkeleton count={4} />
        </div>
    );
}

export function DashboardSkeleton() {
    return (
        <div aria-busy="true" aria-label="Đang tải tổng quan">
            <div className="ad-kpi-grid">
                {Array.from({ length: 8 }).map((_, i) => (
                    <div key={i} className="ad-kpi-card">
                        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
                            <div className="sk" style={{ height: 12, width: '55%' }} />
                            <div className="sk" style={{ height: 28, width: '40%' }} />
                        </div>
                        <div className="sk" style={{ width: 44, height: 44, borderRadius: 12 }} />
                    </div>
                ))}
            </div>
            <div className="sk" style={{ height: 240, borderRadius: 12 }} />
        </div>
    );
}
