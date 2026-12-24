import { Component, type ErrorInfo, type ReactNode } from 'react';
import { isRouteErrorResponse, Link, useRouteError } from 'react-router-dom';

const isChunkLoadError = (error: unknown): boolean =>
    error instanceof Error &&
    /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|ChunkLoadError/i.test(
        error.message
    );

function ErrorScreen({ title, message, showReload }: { title: string; message: string; showReload?: boolean }) {
    return (
        <div className="container text-center py-5">
            <i className="fa-solid fa-triangle-exclamation fa-3x text-danger mb-3" />
            <h1 className="h3">{title}</h1>
            <p className="text-muted">{message}</p>
            <div className="d-flex justify-content-center">
                {showReload && (
                    <button type="button" className="btn btn-primary mr-2" onClick={() => window.location.reload()}>
                        <i className="fa-solid fa-rotate-right mr-1" /> Tải lại trang
                    </button>
                )}
                <a href="/" className="btn btn-outline-secondary">
                    Về trang chủ
                </a>
            </div>
        </div>
    );
}

/** errorElement cho react-router: lỗi render trong route, lỗi tải lazy chunk sau khi deploy bản mới, 404. */
export function RouteErrorPage() {
    const error = useRouteError();

    if (isRouteErrorResponse(error) && error.status === 404) {
        return (
            <div className="container text-center py-5">
                <h1 className="display-4">404</h1>
                <p className="lead">Không tìm thấy trang bạn yêu cầu.</p>
                <Link to="/" className="btn btn-primary">
                    Về trang chủ
                </Link>
            </div>
        );
    }

    if (isChunkLoadError(error)) {
        return (
            <ErrorScreen
                title="Ứng dụng vừa được cập nhật"
                message="Phiên bản bạn đang dùng đã cũ, vui lòng tải lại trang để tiếp tục."
                showReload
            />
        );
    }

    if (import.meta.env.DEV) console.error(error);
    return <ErrorScreen title="Đã có lỗi xảy ra" message="Trang gặp sự cố khi hiển thị. Vui lòng thử lại." showReload />;
}

/** Chặn lỗi ngoài router (provider...) để không bị trắng trang. */
export class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
    state = { error: null as Error | null };

    static getDerivedStateFromError(error: Error) {
        return { error };
    }

    componentDidCatch(error: Error, info: ErrorInfo) {
        console.error('[AppErrorBoundary]', error, info.componentStack);
    }

    render() {
        if (this.state.error) {
            return (
                <ErrorScreen
                    title="Đã có lỗi xảy ra"
                    message="Ứng dụng gặp sự cố ngoài ý muốn. Vui lòng tải lại trang."
                    showReload
                />
            );
        }
        return this.props.children;
    }
}
