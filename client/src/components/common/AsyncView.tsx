import type { ReactNode } from 'react';
import { TrackListSkeleton } from './Skeletons';

export function Loading({ text = 'Đang tải dữ liệu...' }: { text?: string }) {
    return (
        <div role="status" aria-busy="true" aria-label={text}>
            <TrackListSkeleton count={4} />
        </div>
    );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
    return (
        <div className="pro-state-card pro-state-card--error" role="alert">
            <div className="pro-state-card__icon">
                <i className="fa-solid fa-triangle-exclamation" aria-hidden="true" />
            </div>
            <p className="mb-3 font-weight-bold">{message}</p>
            {onRetry && (
                <button type="button" className="pro-btn pro-btn--secondary pro-btn--sm" onClick={onRetry}>
                    <i className="fa-solid fa-rotate-right" aria-hidden="true" /> Thử lại
                </button>
            )}
        </div>
    );
}

export function EmptyState({ message = 'Chưa có dữ liệu', icon = 'fa-music' }: { message?: string; icon?: string }) {
    return (
        <div className="pro-state-card" role="status">
            <div className="pro-state-card__icon">
                <i className={`fa-solid ${icon}`} aria-hidden="true" />
            </div>
            <p className="mb-0">{message}</p>
        </div>
    );
}

interface AsyncViewProps {
    loading: boolean;
    error: string | null;
    empty?: boolean;
    emptyMessage?: string;
    skeleton?: ReactNode;
    onRetry?: () => void;
    children: ReactNode;
}

/** Xử lý đủ 3 trạng thái loading (skeleton) / error / empty cho mọi trang gọi API. */
export function AsyncView({ loading, error, empty, emptyMessage, skeleton, onRetry, children }: AsyncViewProps) {
    if (loading) return <>{skeleton ?? <Loading />}</>;
    if (error) return <ErrorState message={error} onRetry={onRetry} />;
    if (empty) return <EmptyState message={emptyMessage} />;
    return <>{children}</>;
}
