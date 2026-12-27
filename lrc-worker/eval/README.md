# Đánh giá và hiệu chỉnh LRC hướng tới F1 ≥ 99% (±300 ms)

Bộ công cụ trong `lrc-worker/eval/` triển khai quy trình đo chuẩn theo tham chiếu MIREX ở cấp dòng:

1. **Chuẩn bị dữ liệu hợp lệ**:
   - Chỉ sử dụng bản thu có quyền sử dụng (`rights_confirmed: true`, ghi rõ `license`).
   - LRC chuẩn (`reference_lrc_path`) phải được gán mốc thủ công cho đúng bản thu đó (`recording_id`).
   - Tách riêng hoàn toàn `song_id` và `recording_id` giữa tập hiệu chỉnh (`dev`) và tập kiểm thử giữ riêng (`test`).

2. **Kiểm tra chống rò rỉ dữ liệu**:
   ```bash
   python -m eval.benchmark validate --manifest /data/lrc-eval/manifest.json
   ```

3. **Đo baseline (Whisper DTW) và so sánh với CTC tiếng Việt (`MMS_FA` trên stem vocal Demucs)**:
   ```bash
   python -m eval.benchmark evaluate --manifest /data/lrc-eval/manifest.json --split dev --aligner whisper --out reports/dev-whisper.json
   python -m eval.benchmark evaluate --manifest /data/lrc-eval/manifest.json --split dev --aligner ctc --out reports/dev-ctc.json
   ```

4. **Hiệu chỉnh ngưỡng trên tập `dev`, sau đó khóa và đo 1 lần trên tập `test`**:
   ```bash
   python -m eval.benchmark calibrate --manifest /data/lrc-eval/manifest.json --target-post-review-f1 0.99 --out reports/thresholds.json
   python -m eval.benchmark evaluate --manifest /data/lrc-eval/manifest.json --split test --aligner ctc --thresholds reports/thresholds.json --out reports/test-ctc.json
   ```

5. **Chỉ số công bố tách biệt**:
   - **F1 tự động (`automatic.f1`)**: độ chính xác cấp dòng của riêng worker trong ngưỡng ±300 ms (ghép 1-1 theo thứ tự, tính cả dòng thiếu, dòng thừa và điệp khúc lặp).
   - **Tỷ lệ dòng cần sửa (`automatic.needsReviewRate`)**: phần trăm dòng bị worker gắn cờ `ambiguous` hoặc `missing` để duyệt nhanh trong LRC Studio.
   - **F1 sau duyệt (`postReview.f1`)**: độ chính xác của LRC đã xuất bản sau khi kiểm duyệt các dòng gắn cờ (khi cung cấp `reviewed_lrc_path`).
