"""
Bộ đo độ chính xác căn LRC cấp dòng tham chiếu chuẩn MIREX (±300 ms).

Đặc tả thuật toán đo:
  - Chuẩn hóa văn bản dòng giữ dấu tiếng Việt (Unicode NFC, chữ thường, bỏ dấu câu/khoảng trắng thừa).
  - Ghép 1-1 theo ĐÚNG THỨ TỰ thời gian bằng Quy hoạch động (DP), tối ưu bộ 3:
    (số cặp TP trong ngưỡng ±300 ms, số cặp khớp văn bản, -tổng sai số tuyệt đối).
    → Xử lý chính xác dòng thiếu, dòng thừa và điệp khúc lặp (không ghép nhầm điệp khúc 1 với điệp khúc 2).
  - Tính riêng:
    1. Kết quả tự động của worker (`auto_f1`, `auto_precision`, `auto_recall`, `mae_ms`, `median_ae_ms`, `p95_ae_ms`).
    2. Tỷ lệ dòng gắn cờ cần duyệt (`needs_review_rate`) và độ chính xác riêng trên các dòng KHÔNG gắn cờ (`confident_precision`).
    3. Kết quả sau duyệt (`post_review_f1` thực tế khi có file LRC đã duyệt; và `projected_post_review_f1` dùng khi hiệu chỉnh ngưỡng trên tập dev).
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from typing import Any

LRC_TS_RE = re.compile(r"\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]")
LRC_META_RE = re.compile(r"^\[[a-zA-Z]+:.*\]$")


@dataclass(frozen=True)
class LyricLine:
    text: str
    start_sec: float | None
    status: str = "aligned"  # aligned | ambiguous | missing | transcribed | reference
    line_id: int | None = None


@dataclass
class LineMatchDetail:
    ref_index: int | None
    pred_index: int | None
    ref_text: str | None
    pred_text: str | None
    ref_sec: float | None
    pred_sec: float | None
    abs_err_ms: float | None
    is_tp: bool
    category: str  # tp | out_of_tolerance | missing | extra


@dataclass
class SongEvalResult:
    recording_id: str
    song_id: str
    tolerance_ms: float
    ref_count: int
    pred_total_count: int
    pred_stamped_count: int
    tp: int
    fp: int
    fn: int
    missing_count: int
    extra_count: int
    out_of_tolerance_count: int
    precision: float
    recall: float
    f1: float
    mae_ms: float | None
    median_ae_ms: float | None
    p95_ae_ms: float | None
    needs_review_count: int
    needs_review_rate: float
    confident_total: int
    confident_tp: int
    confident_precision: float | None
    projected_post_review_f1: float
    details: list[LineMatchDetail] = field(default_factory=list)


def normalize_lyric_text(text: str) -> str:
    """Chuẩn hóa câu hát để đối chiếu 1-1: NFC, chữ thường, loại dấu câu và chuẩn hóa khoảng trắng."""
    nfc = unicodedata.normalize("NFC", text or "").lower()
    cleaned = re.sub(r"[^\w\s]", " ", nfc, flags=re.UNICODE)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def parse_lrc_text(raw: str, *, include_unstamped: bool = False) -> list[LyricLine]:
    """
    Parse nội dung LRC chuẩn thành danh sách LyricLine theo thứ tự.
    Hỗ trợ dòng có nhiều timestamp kiểu `[00:10.00][01:20.00] Điệp khúc` bằng cách bung ra và sắp theo mốc thời gian.
    Nếu `include_unstamped=True`, giữ cả dòng văn bản chưa có timestamp với `start_sec=None, status="missing"`.
    """
    stamped: list[tuple[float, int, LyricLine]] = []
    ordered_mixed: list[LyricLine] = []
    has_multi_tag = False

    for raw_idx, raw_line in enumerate((raw or "").splitlines()):
        line = raw_line.strip()
        if not line or LRC_META_RE.match(line):
            continue
        matches = list(LRC_TS_RE.finditer(line))
        text = LRC_TS_RE.sub("", line).strip()
        if not text:
            continue

        if not matches:
            if include_unstamped:
                ordered_mixed.append(LyricLine(text=text, start_sec=None, status="missing", line_id=len(ordered_mixed)))
            continue

        if len(matches) > 1:
            has_multi_tag = True

        for m in matches:
            mins = int(m.group(1))
            secs = int(m.group(2))
            frac_raw = m.group(3) or ""
            frac = int(frac_raw.ljust(3, "0")[:3]) / 1000.0 if frac_raw else 0.0
            ts = mins * 60.0 + secs + frac
            item = LyricLine(text=text, start_sec=ts, status="aligned", line_id=raw_idx)
            stamped.append((ts, raw_idx, item))
            ordered_mixed.append(item)

    if has_multi_tag and not include_unstamped:
        stamped.sort(key=lambda x: (x[0], x[1]))
        return [item for _, _, item in stamped]
    return ordered_mixed


def lines_from_worker_report(report: dict[str, Any]) -> list[LyricLine]:
    """Chuyển trực tiếp mảng `lines` từ output của lrc-worker thành danh sách LyricLine có giữ status."""
    raw_lines = report.get("lines")
    if isinstance(raw_lines, list) and raw_lines:
        out: list[LyricLine] = []
        for idx, item in enumerate(raw_lines):
            start = item.get("startSec")
            out.append(
                LyricLine(
                    text=str(item.get("text") or ""),
                    start_sec=float(start) if isinstance(start, (int, float)) else None,
                    status=str(item.get("status") or ("missing" if start is None else "aligned")),
                    line_id=int(item["lineId"]) if isinstance(item.get("lineId"), int) else idx,
                )
            )
        return out
    return parse_lrc_text(str(report.get("lrcLyrics") or ""), include_unstamped=True)


def match_lines_ordered(
    ref_lines: list[LyricLine],
    pred_lines: list[LyricLine],
    tolerance_sec: float = 0.300,
) -> list[tuple[int, int]]:
    """
    Ghép một-một theo đúng thứ tự (strictly monotonic) giữa `ref_lines` và `pred_lines` bằng DP.
    Mỗi cặp `(i, j)` được ghép chỉ khi văn bản chuẩn hóa trùng nhau; ưu tiên tối đa hóa:
      1. Số cặp True Positive (`start_sec != None` và `|pred - ref| <= tolerance_sec`)
      2. Số cặp khớp văn bản (ưu tiên dòng có timestamp hơn dòng thiếu mốc)
      3. Tổng sai số âm (-err_ms) để điệp khúc lặp luôn bắt vào đúng lần xuất hiện gần thời gian nhất.
    """
    m = len(ref_lines)
    k = len(pred_lines)
    if m == 0 or k == 0:
        return []

    ref_norm = [normalize_lyric_text(r.text) for r in ref_lines]
    pred_norm = [normalize_lyric_text(p.text) for p in pred_lines]

    # dp[i][j] = (tp_count, stamped_match_count, text_match_count, neg_err_ms)
    neg_inf = (-1, -1, -1, -1e18)
    dp: list[list[tuple[int, int, int, float]]] = [[(0, 0, 0, 0.0)] * (k + 1) for _ in range(m + 1)]
    choice: list[list[int]] = [[0] * (k + 1) for _ in range(m + 1)]  # 1=skip_ref, 2=skip_pred, 3=match

    for i in range(m - 1, -1, -1):
        rn = ref_norm[i]
        r_ts = ref_lines[i].start_sec
        for j in range(k - 1, -1, -1):
            best = dp[i + 1][j]
            best_c = 1

            skip_p = dp[i][j + 1]
            if skip_p > best:
                best = skip_p
                best_c = 2

            if rn and rn == pred_norm[j]:
                nxt = dp[i + 1][j + 1]
                p_ts = pred_lines[j].start_sec
                if r_ts is not None and p_ts is not None:
                    err_sec = abs(p_ts - r_ts)
                    is_tp = 1 if err_sec <= tolerance_sec + 1e-9 else 0
                    cand = (nxt[0] + is_tp, nxt[1] + 1, nxt[2] + 1, nxt[3] - err_sec * 1000.0)
                else:
                    cand = (nxt[0], nxt[1], nxt[2] + 1, nxt[3] - 1e6)
                if cand > best:
                    best = cand
                    best_c = 3

            dp[i][j] = best if best != neg_inf else (0, 0, 0, 0.0)
            choice[i][j] = best_c

    pairs: list[tuple[int, int]] = []
    i, j = 0, 0
    while i < m and j < k:
        c = choice[i][j]
        if c == 3:
            pairs.append((i, j))
            i += 1
            j += 1
        elif c == 1:
            i += 1
        else:
            j += 1
    return pairs


def _percentile(values: list[float], p: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = (len(ordered) - 1) * (p / 100.0)
    lo = int(idx)
    hi = min(len(ordered) - 1, lo + 1)
    frac = idx - lo
    return ordered[lo] * (1.0 - frac) + ordered[hi] * frac


def evaluate_song_alignment(
    ref_lines: list[LyricLine],
    pred_lines: list[LyricLine],
    *,
    tolerance_sec: float = 0.300,
    recording_id: str = "",
    song_id: str = "",
) -> SongEvalResult:
    """Đánh giá một bản thu theo F1 cấp dòng với sai số tối đa ±tolerance_sec (mặc định 300ms)."""
    pairs = match_lines_ordered(ref_lines, pred_lines, tolerance_sec=tolerance_sec)
    matched_refs = {i for i, _ in pairs}
    matched_preds = {j for _, j in pairs}

    tp = 0
    missing_count = 0
    out_of_tolerance = 0
    abs_errors_ms: list[float] = []
    details: list[LineMatchDetail] = []

    confident_total = 0
    confident_tp = 0

    for i, j in pairs:
        r = ref_lines[i]
        p = pred_lines[j]
        is_confident = p.status == "aligned" and p.start_sec is not None
        if is_confident:
            confident_total += 1

        if p.start_sec is None or r.start_sec is None:
            missing_count += 1
            details.append(
                LineMatchDetail(
                    ref_index=i,
                    pred_index=j,
                    ref_text=r.text,
                    pred_text=p.text,
                    ref_sec=r.start_sec,
                    pred_sec=p.start_sec,
                    abs_err_ms=None,
                    is_tp=False,
                    category="missing",
                )
            )
            continue

        err_ms = abs(p.start_sec - r.start_sec) * 1000.0
        abs_errors_ms.append(err_ms)
        is_tp = err_ms <= tolerance_sec * 1000.0 + 1e-6
        if is_tp:
            tp += 1
            if is_confident:
                confident_tp += 1
        else:
            out_of_tolerance += 1
        details.append(
            LineMatchDetail(
                ref_index=i,
                pred_index=j,
                ref_text=r.text,
                pred_text=p.text,
                ref_sec=r.start_sec,
                pred_sec=p.start_sec,
                abs_err_ms=round(err_ms, 2),
                is_tp=is_tp,
                category="tp" if is_tp else "out_of_tolerance",
            )
        )

    # Dòng chuẩn không được ghép → thiếu (FN)
    for i, r in enumerate(ref_lines):
        if i not in matched_refs:
            missing_count += 1
            details.append(
                LineMatchDetail(
                    ref_index=i,
                    pred_index=None,
                    ref_text=r.text,
                    pred_text=None,
                    ref_sec=r.start_sec,
                    pred_sec=None,
                    abs_err_ms=None,
                    is_tp=False,
                    category="missing",
                )
            )

    # Dòng dự đoán có timestamp nhưng không khớp dòng chuẩn nào → dòng thừa (FP)
    extra_count = 0
    for j, p in enumerate(pred_lines):
        if j not in matched_preds and p.start_sec is not None:
            extra_count += 1
            if p.status == "aligned":
                confident_total += 1
            details.append(
                LineMatchDetail(
                    ref_index=None,
                    pred_index=j,
                    ref_text=None,
                    pred_text=p.text,
                    ref_sec=None,
                    pred_sec=p.start_sec,
                    abs_err_ms=None,
                    is_tp=False,
                    category="extra",
                )
            )

    ref_count = len(ref_lines)
    pred_stamped_count = sum(1 for p in pred_lines if p.start_sec is not None)
    fp = max(0, pred_stamped_count - tp)
    fn = max(0, ref_count - tp)

    precision = tp / pred_stamped_count if pred_stamped_count > 0 else 0.0
    recall = tp / ref_count if ref_count > 0 else 0.0
    f1 = (2.0 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0

    needs_review_count = sum(
        1 for p in pred_lines if p.start_sec is None or p.status in ("missing", "ambiguous", "transcribed")
    )
    # Cộng thêm số dòng chuẩn bị thiếu hẳn khỏi pred_lines
    unrepresented_refs = sum(1 for i in range(ref_count) if i not in matched_refs)
    effective_review = min(ref_count, needs_review_count + unrepresented_refs)
    needs_review_rate = effective_review / ref_count if ref_count > 0 else 0.0

    # Ước lượng F1 sau duyệt: giả sử người duyệt sửa đúng mọi dòng đã gắn cờ (ambiguous/missing),
    # còn lỗi trên các dòng KHÔNG gắn cờ (`aligned` nhưng sai >300ms hoặc thừa) vẫn sót lại.
    unflagged_errors = max(0, confident_total - confident_tp)
    projected_tp = max(0, ref_count - unflagged_errors)
    projected_p = projected_tp / max(1, ref_count)
    projected_r = projected_tp / max(1, ref_count)
    projected_f1 = (2.0 * projected_p * projected_r / (projected_p + projected_r)) if (projected_p + projected_r) > 0 else 0.0

    mae_ms = round(sum(abs_errors_ms) / len(abs_errors_ms), 2) if abs_errors_ms else None
    median_ae_ms = round(_percentile(abs_errors_ms, 50.0), 2) if abs_errors_ms else None
    p95_ae_ms = round(_percentile(abs_errors_ms, 95.0), 2) if abs_errors_ms else None
    confident_precision = round(confident_tp / confident_total, 4) if confident_total > 0 else None

    return SongEvalResult(
        recording_id=recording_id,
        song_id=song_id,
        tolerance_ms=round(tolerance_sec * 1000.0, 1),
        ref_count=ref_count,
        pred_total_count=len(pred_lines),
        pred_stamped_count=pred_stamped_count,
        tp=tp,
        fp=fp,
        fn=fn,
        missing_count=missing_count,
        extra_count=extra_count,
        out_of_tolerance_count=out_of_tolerance,
        precision=round(precision, 4),
        recall=round(recall, 4),
        f1=round(f1, 4),
        mae_ms=mae_ms,
        median_ae_ms=median_ae_ms,
        p95_ae_ms=p95_ae_ms,
        needs_review_count=effective_review,
        needs_review_rate=round(needs_review_rate, 4),
        confident_total=confident_total,
        confident_tp=confident_tp,
        confident_precision=confident_precision,
        projected_post_review_f1=round(projected_f1, 4),
        details=details,
    )


def aggregate_eval_results(results: list[SongEvalResult]) -> dict[str, Any]:
    """Tổng hợp micro-averaged F1 cấp dòng trên toàn bộ tập bài hát (dev hoặc test)."""
    total_ref = sum(r.ref_count for r in results)
    total_pred_stamped = sum(r.pred_stamped_count for r in results)
    total_tp = sum(r.tp for r in results)
    total_fp = sum(r.fp for r in results)
    total_fn = sum(r.fn for r in results)
    total_missing = sum(r.missing_count for r in results)
    total_extra = sum(r.extra_count for r in results)
    total_oot = sum(r.out_of_tolerance_count for r in results)
    total_review = sum(r.needs_review_count for r in results)
    total_conf = sum(r.confident_total for r in results)
    total_conf_tp = sum(r.confident_tp for r in results)

    precision = total_tp / total_pred_stamped if total_pred_stamped > 0 else 0.0
    recall = total_tp / total_ref if total_ref > 0 else 0.0
    f1 = (2.0 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0

    all_errors = [d.abs_err_ms for r in results for d in r.details if d.abs_err_ms is not None]
    unflagged_errors = max(0, total_conf - total_conf_tp)
    projected_tp = max(0, total_ref - unflagged_errors)
    projected_f1 = projected_tp / total_ref if total_ref > 0 else 0.0

    return {
        "songs": len(results),
        "refLines": total_ref,
        "predStampedLines": total_pred_stamped,
        "tp": total_tp,
        "fp": total_fp,
        "fn": total_fn,
        "missingLines": total_missing,
        "extraLines": total_extra,
        "outOfToleranceLines": total_oot,
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
        "f1Percent": round(f1 * 100.0, 2),
        "maeMs": round(sum(all_errors) / len(all_errors), 2) if all_errors else None,
        "medianAeMs": round(_percentile(all_errors, 50.0), 2) if all_errors else None,
        "p95AeMs": round(_percentile(all_errors, 95.0), 2) if all_errors else None,
        "needsReviewLines": total_review,
        "needsReviewRate": round(total_review / total_ref, 4) if total_ref > 0 else 0.0,
        "needsReviewPercent": round((total_review / total_ref) * 100.0, 2) if total_ref > 0 else 0.0,
        "confidentLines": total_conf,
        "confidentTp": total_conf_tp,
        "confidentPrecision": round(total_conf_tp / total_conf, 4) if total_conf > 0 else None,
        "projectedPostReviewF1": round(projected_f1, 4),
        "projectedPostReviewF1Percent": round(projected_f1 * 100.0, 2),
        "meetsTarget99": f1 >= 0.99,
    }


def validate_manifest_splits(entries: list[dict[str, Any]]) -> list[str]:
    """
    Kiểm tra tính hợp lệ của bộ dữ liệu đánh giá:
      - Mọi bản thu phải xác nhận có quyền sử dụng (`rights_confirmed: true`).
      - Không rò rỉ cùng `song_id` hoặc `recording_id` giữa tập `dev` và `test`.
      - Không trùng `recording_id`.
    Trả về danh sách lỗi (rỗng = hợp lệ).
    """
    errors: list[str] = []
    seen_recordings: set[str] = set()
    dev_songs: set[str] = set()
    test_songs: set[str] = set()
    dev_recs: set[str] = set()
    test_recs: set[str] = set()

    for idx, entry in enumerate(entries):
        rec_id = str(entry.get("recording_id") or "").strip()
        song_id = str(entry.get("song_id") or "").strip()
        split = str(entry.get("split") or "").strip().lower()
        rights = entry.get("rights_confirmed") is True

        if not rec_id:
            errors.append(f"Mục #{idx}: thiếu recording_id")
        elif rec_id in seen_recordings:
            errors.append(f"Trùng recording_id: {rec_id}")
        else:
            seen_recordings.add(rec_id)

        if not song_id:
            errors.append(f"Mục #{idx} ({rec_id}): thiếu song_id")
        if split not in ("dev", "test"):
            errors.append(f"Mục #{idx} ({rec_id}): split phải là 'dev' hoặc 'test' (nhận '{split}')")
        if not rights:
            errors.append(f"Mục #{idx} ({rec_id}): chưa xác nhận bản quyền sử dụng audio (rights_confirmed=true)")

        if split == "dev":
            if song_id:
                dev_songs.add(song_id)
            if rec_id:
                dev_recs.add(rec_id)
        elif split == "test":
            if song_id:
                test_songs.add(song_id)
            if rec_id:
                test_recs.add(rec_id)

    leaked_songs = sorted(dev_songs & test_songs)
    if leaked_songs:
        errors.append(f"Rò rỉ dữ liệu giữa tập dev và test — chung song_id: {', '.join(leaked_songs)}")
    leaked_recs = sorted(dev_recs & test_recs)
    if leaked_recs:
        errors.append(f"Rò rỉ dữ liệu giữa tập dev và test — chung recording_id: {', '.join(leaked_recs)}")

    return errors
