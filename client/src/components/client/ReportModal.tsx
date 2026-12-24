import { useState, type FormEvent } from 'react';
import type { ReportReason, ReportTargetType } from '@shared/types/api';
import { musicService } from '../../services/music.service';
import { errorMessage } from '../../services/http';
import { useToast } from '../../contexts/ToastContext';
import { useModalA11y } from '../../hooks/useModalA11y';

interface Props {
    targetType: ReportTargetType;
    targetId: string;
    targetLabel: string;
    onClose: () => void;
}

const REASONS: Array<{ value: ReportReason; label: string }> = [
    { value: 'broken_audio', label: 'Lỗi âm thanh / Không phát được nhạc' },
    { value: 'wrong_lyrics', label: 'Lời bài hát / LRC bị sai hoặc lệch nhịp' },
    { value: 'copyright', label: 'Vấn đề bản quyền' },
    { value: 'spam', label: 'Spam / Quảng cáo' },
    { value: 'inappropriate', label: 'Nội dung không phù hợp' },
    { value: 'other', label: 'Lý do khác' },
];

export function ReportModal({ targetType, targetId, targetLabel, onClose }: Props) {
    const toast = useToast();
    const [reason, setReason] = useState<ReportReason>(targetType === 'song' ? 'broken_audio' : 'spam');
    const [details, setDetails] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const dialogRef = useModalA11y<HTMLDivElement>(onClose, { initialFocus: '#reportReason' });

    const onSubmit = async (e: FormEvent) => {
        e.preventDefault();
        setSubmitting(true);
        try {
            const r = await musicService.submitReport({ targetType, targetId, reason, details });
            toast.success(r.message);
            onClose();
        } catch (err) {
            toast.error(errorMessage(err));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div
            className="mp-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Báo cáo nội dung"
            onClick={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
        >
            <div className="card mp-modal" ref={dialogRef}>
                <div className="card-header d-flex align-items-center justify-content-between">
                    <strong>
                        <i className="fa-solid fa-flag mr-2 text-danger" aria-hidden="true" />
                        Báo cáo {targetType === 'song' ? 'bài hát' : 'bình luận'}
                    </strong>
                    <button type="button" className="close" aria-label="Đóng" onClick={onClose}>
                        <span aria-hidden="true">&times;</span>
                    </button>
                </div>
                <form onSubmit={onSubmit}>
                    <div className="card-body">
                        <p className="small text-muted mb-3">
                            Đối tượng: <b>{targetLabel}</b>
                        </p>
                        <div className="form-group">
                            <label htmlFor="reportReason">Lý do báo cáo</label>
                            <select
                                id="reportReason"
                                className="form-control"
                                value={reason}
                                onChange={(e) => setReason(e.target.value as ReportReason)}
                            >
                                {REASONS.map((r) => (
                                    <option key={r.value} value={r.value}>
                                        {r.label}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="form-group mb-0">
                            <label htmlFor="reportDetails">Mô tả chi tiết (tùy chọn)</label>
                            <textarea
                                id="reportDetails"
                                className="form-control"
                                rows={3}
                                maxLength={600}
                                placeholder="Ví dụ: Lời LRC bị chậm khoảng 2 giây từ đoạn điệp khúc..."
                                value={details}
                                onChange={(e) => setDetails(e.target.value)}
                            />
                        </div>
                    </div>
                    <div className="card-footer d-flex justify-content-end" style={{ gap: 8 }}>
                        <button type="button" className="pro-btn pro-btn--secondary pro-btn--sm" onClick={onClose}>
                            Hủy
                        </button>
                        <button type="submit" className="pro-btn pro-btn--rose pro-btn--sm" disabled={submitting}>
                            {submitting ? 'Đang gửi...' : 'Gửi báo cáo'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}
