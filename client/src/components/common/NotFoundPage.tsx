import { Link } from 'react-router-dom';

export function NotFoundPage({ homePath = '/' }: { homePath?: string }) {
    return (
        <div className="container text-center py-5">
            <h1 className="display-4">404</h1>
            <p className="lead">Không tìm thấy trang bạn yêu cầu.</p>
            <Link to={homePath} className="btn btn-primary">
                Về trang chủ
            </Link>
        </div>
    );
}
