"""
CLI đo baseline, so sánh aligner (Whisper DTW vs CTC MMS-FA), hiệu chỉnh ngưỡng trên tập dev
và báo cáo tách biệt: F1 tự động, tỷ lệ dòng cần duyệt, và F1 sau duyệt (±300 ms theo MIREX).

Cách dùng:
  # 1. Kiểm tra manifest không rò rỉ bài hát/phiên bản giữa dev và test
  python -m eval.benchmark validate --manifest eval/manifest.json

  # 2. Chạy đánh giá (baseline Whisper hoặc CTC) trên tập dev hoặc test
  python -m eval.benchmark evaluate --manifest eval/manifest.json --split dev --aligner ctc --out report-dev.json

  # 3. Hiệu chỉnh ngưỡng trên tập dev (tuyệt đối không chạy trên test!)
  python -m eval.benchmark calibrate --manifest eval/manifest.json --target-post-review-f1 0.99 --out thresholds.json

  # 4. Đánh giá lại bằng ngưỡng đã khóa trên tập test giữ riêng
  python -m eval.benchmark evaluate --manifest eval/manifest.json --split test --aligner ctc --thresholds thresholds.json --out report-test.json
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import time
from dataclasses import asdict
from pathlib import Path
from typing import Any

# Cho phép chạy trực tiếp từ thư mục lrc-worker/
ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from eval.metrics import (  # noqa: E402
    aggregate_eval_results,
    evaluate_song_alignment,
    lines_from_worker_report,
    parse_lrc_text,
    validate_manifest_splits,
)


def _load_manifest(manifest_path: Path) -> tuple[list[dict[str, Any]], Path]:
    with manifest_path.open("r", encoding="utf-8") as f:
        data = json.load(f)
    entries = data["items"] if isinstance(data, dict) and "items" in data else data
    if not isinstance(entries, list):
        raise ValueError("Manifest phải là mảng JSON hoặc object có khóa 'items'")
    errors = validate_manifest_splits(entries)
    if errors:
        raise ValueError("Manifest không hợp lệ:\n  - " + "\n  - ".join(errors))
    return entries, manifest_path.parent


def _resolve_path(base_dir: Path, raw_path: str) -> Path:
    p = Path(raw_path)
    return p if p.is_absolute() else (base_dir / p).resolve()


def _file_sha256_prefix(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()[:24]


def _load_thresholds(path: Path | None) -> Any:
    from ctc_aligner import CtcThresholds

    if path is None:
        return CtcThresholds()
    with path.open("r", encoding="utf-8") as f:
        raw = json.load(f)
    cfg = raw.get("thresholds", raw)
    return CtcThresholds(
        syllable_min_score=float(cfg.get("syllable_min_score", 0.35)),
        line_high_conf=float(cfg.get("line_high_conf", 0.50)),
        line_min_conf=float(cfg.get("line_min_conf", 0.20)),
        vocal_min_rms=float(cfg.get("vocal_min_rms", 0.008)),
        max_syllable_span_sec=float(cfg.get("max_syllable_span_sec", 4.5)),
        min_clear_ratio=float(cfg.get("min_clear_ratio", 0.50)),
    )


def _run_aligner_for_entry(
    entry: dict[str, Any],
    base_dir: Path,
    aligner: str,
    model_name: str,
    vocal_enhance: bool,
    thresholds: Any,
) -> dict[str, Any]:
    # Cho phép đánh giá trực tiếp trên file dự đoán có sẵn (không cần chạy lại GPU)
    pred_json_path = entry.get("predicted_json_path")
    if pred_json_path:
        with _resolve_path(base_dir, str(pred_json_path)).open("r", encoding="utf-8") as f:
            return json.load(f)

    pred_lrc_path = entry.get("predicted_lrc_path")
    if pred_lrc_path:
        text = _resolve_path(base_dir, str(pred_lrc_path)).read_text(encoding="utf-8")
        return {"lrcLyrics": text}

    import app as worker_app
    from ctc_aligner import align_lines_ctc, supports_ctc_language

    audio_path = _resolve_path(base_dir, str(entry["audio_path"]))
    ref_lrc_path = _resolve_path(base_dir, str(entry["reference_lrc_path"]))
    ref_lines = parse_lrc_text(ref_lrc_path.read_text(encoding="utf-8"), include_unstamped=False)
    plain_lines = [r.text for r in ref_lines]
    lang = str(entry.get("language") or "vi").strip().lower()

    audio_for_align = str(audio_path)
    if vocal_enhance:
        digest = _file_sha256_prefix(audio_path)
        vocals_16k, _ = worker_app.separate_stems_demucs(digest, str(audio_path), time.monotonic() + 300.0)
        audio_for_align = vocals_16k

    if aligner == "ctc" and supports_ctc_language(lang):
        return align_lines_ctc(
            audio_path=audio_for_align,
            cleaned_lines=plain_lines,
            language=lang,
            device=worker_app.resolve_device(),
            thresholds=thresholds,
        )

    whisper_model, _ = worker_app.load_whisper(model_name)
    return worker_app.align_lines_acoustic(whisper_model, audio_for_align, plain_lines, lang)


def cmd_validate(args: argparse.Namespace) -> int:
    entries, _ = _load_manifest(Path(args.manifest))
    dev_n = sum(1 for e in entries if e["split"] == "dev")
    test_n = sum(1 for e in entries if e["split"] == "test")
    print(f"Manifest hợp lệ: {len(entries)} bản thu (dev={dev_n}, test={test_n}), không rò rỉ song_id/recording_id.")
    return 0


def cmd_evaluate(args: argparse.Namespace) -> int:
    entries, base_dir = _load_manifest(Path(args.manifest))
    split = args.split.lower()
    subset = [e for e in entries if e["split"].lower() == split]
    if not subset:
        print(f"Không có bản thu nào thuộc tập '{split}' trong manifest.", file=sys.stderr)
        return 1

    tolerance_sec = float(args.tolerance_ms) / 1000.0
    thresholds = _load_thresholds(Path(args.thresholds)) if args.thresholds else _load_thresholds(None)

    auto_results = []
    reviewed_results = []
    per_song_summary = []

    for entry in subset:
        rec_id = str(entry["recording_id"])
        song_id = str(entry["song_id"])
        ref_path = _resolve_path(base_dir, str(entry["reference_lrc_path"]))
        ref_lines = parse_lrc_text(ref_path.read_text(encoding="utf-8"), include_unstamped=False)

        worker_report = _run_aligner_for_entry(
            entry=entry,
            base_dir=base_dir,
            aligner=args.aligner,
            model_name=args.model,
            vocal_enhance=not args.no_vocal_enhance,
            thresholds=thresholds,
        )
        pred_lines = lines_from_worker_report(worker_report)
        auto_eval = evaluate_song_alignment(
            ref_lines,
            pred_lines,
            tolerance_sec=tolerance_sec,
            recording_id=rec_id,
            song_id=song_id,
        )
        auto_results.append(auto_eval)

        song_row: dict[str, Any] = {
            "recording_id": rec_id,
            "song_id": song_id,
            "automatic": {
                "f1": auto_eval.f1,
                "precision": auto_eval.precision,
                "recall": auto_eval.recall,
                "maeMs": auto_eval.mae_ms,
                "needsReviewRate": auto_eval.needs_review_rate,
                "confidentPrecision": auto_eval.confident_precision,
                "missingLines": auto_eval.missing_count,
                "extraLines": auto_eval.extra_count,
                "outOfToleranceLines": auto_eval.out_of_tolerance_count,
            },
        }

        reviewed_path_raw = entry.get("reviewed_lrc_path")
        if reviewed_path_raw:
            rev_path = _resolve_path(base_dir, str(reviewed_path_raw))
            if rev_path.exists():
                rev_lines = parse_lrc_text(rev_path.read_text(encoding="utf-8"), include_unstamped=True)
                rev_eval = evaluate_song_alignment(
                    ref_lines,
                    rev_lines,
                    tolerance_sec=tolerance_sec,
                    recording_id=rec_id,
                    song_id=song_id,
                )
                reviewed_results.append(rev_eval)
                song_row["postReview"] = {
                    "f1": rev_eval.f1,
                    "precision": rev_eval.precision,
                    "recall": rev_eval.recall,
                    "maeMs": rev_eval.mae_ms,
                }

        per_song_summary.append(song_row)

    auto_agg = aggregate_eval_results(auto_results)
    reviewed_agg = aggregate_eval_results(reviewed_results) if reviewed_results else None

    report = {
        "split": split,
        "aligner": args.aligner,
        "toleranceMs": float(args.tolerance_ms),
        "thresholds": asdict(thresholds),
        "automatic": auto_agg,
        "postReview": reviewed_agg,
        "verdict": {
            "workerMeets99": auto_agg["f1"] >= 0.99,
            "publishedMeets99": (reviewed_agg["f1"] >= 0.99) if reviewed_agg else None,
            "projectedPostReviewMeets99": auto_agg["projectedPostReviewF1"] >= 0.99,
        },
        "songs": per_song_summary,
    }

    print(f"\n=== BÁO CÁO ĐÁNH GIÁ LRC (split={split}, aligner={args.aligner}, ±{int(args.tolerance_ms)}ms) ===")
    print(
        f"1. Kết quả TỰ ĐỘNG (Worker):  F1 = {auto_agg['f1Percent']:.2f}% "
        f"(P={auto_agg['precision']*100:.2f}%, R={auto_agg['recall']*100:.2f}%) | "
        f"MAE={auto_agg['maeMs']}ms | Median={auto_agg['medianAeMs']}ms | P95={auto_agg['p95AeMs']}ms"
    )
    print(
        f"2. Tỷ lệ dòng CẦN DUYỆT:       {auto_agg['needsReviewPercent']:.2f}% "
        f"({auto_agg['needsReviewLines']}/{auto_agg['refLines']} dòng) | "
        f"Độ chính xác riêng dòng KHÔNG gắn cờ: "
        f"{(auto_agg['confidentPrecision']*100):.2f}%"
        if auto_agg["confidentPrecision"] is not None
        else f"2. Tỷ lệ dòng CẦN DUYỆT:       {auto_agg['needsReviewPercent']:.2f}%"
    )
    if reviewed_agg:
        print(
            f"3. Kết quả SAU DUYỆT (Thực tế): F1 = {reviewed_agg['f1Percent']:.2f}% "
            f"(P={reviewed_agg['precision']*100:.2f}%, R={reviewed_agg['recall']*100:.2f}%) | "
            f"MAE={reviewed_agg['maeMs']}ms"
        )
    else:
        print(
            f"3. Kết quả SAU DUYỆT (Ước lượng cận trên trên các dòng gắn cờ): "
            f"F1 = {auto_agg['projectedPostReviewF1Percent']:.2f}% "
            "(bổ sung reviewed_lrc_path trong manifest để đo F1 sau duyệt thực tế)"
        )
    print(
        f"→ Mốc 99%: Worker đạt={report['verdict']['workerMeets99']} | "
        f"Sau duyệt thực tế đạt={report['verdict']['publishedMeets99']}\n"
    )

    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Đã xuất báo cáo JSON tại: {out_path}")

    return 0


def cmd_calibrate(args: argparse.Namespace) -> int:
    """
    Hiệu chỉnh bộ ngưỡng CTC trên tập `dev` (tính emission 1 lần rồi quét lưới ngưỡng):
    Tìm cấu hình đạt `projectedPostReviewF1 >= target` với tỷ lệ dòng cần duyệt THẤP NHẤT.
    """
    import app as worker_app
    from ctc_aligner import (
        CtcThresholds,
        align_lines_from_emissions,
        compute_chunked_emissions,
        compute_frame_rms,
        load_mms_fa,
        load_mono_16k_audio,
    )

    entries, base_dir = _load_manifest(Path(args.manifest))
    dev_entries = [e for e in entries if e["split"].lower() == "dev"]
    if not dev_entries:
        print("Không có bản thu nào thuộc tập 'dev' để hiệu chỉnh ngưỡng.", file=sys.stderr)
        return 1

    tolerance_sec = float(args.tolerance_ms) / 1000.0
    target_f1 = float(args.target_post_review_f1)
    model, dictionary, used_device = load_mms_fa(worker_app.resolve_device())
    blank_id = dictionary.get("-", 0)

    cached_items: list[dict[str, Any]] = []
    for entry in dev_entries:
        audio_path = _resolve_path(base_dir, str(entry["audio_path"]))
        ref_path = _resolve_path(base_dir, str(entry["reference_lrc_path"]))
        ref_lines = parse_lrc_text(ref_path.read_text(encoding="utf-8"), include_unstamped=False)
        lang = str(entry.get("language") or "vi").strip().lower()

        audio_for_align = str(audio_path)
        if not args.no_vocal_enhance:
            digest = _file_sha256_prefix(audio_path)
            vocals_16k, _ = worker_app.separate_stems_demucs(digest, str(audio_path), time.monotonic() + 300.0)
            audio_for_align = vocals_16k

        waveform_np = load_mono_16k_audio(audio_for_align)
        emission, sec_per_frame = compute_chunked_emissions(model, waveform_np, used_device)
        frame_rms = compute_frame_rms(waveform_np, int(emission.shape[0]))
        cached_items.append(
            {
                "recording_id": str(entry["recording_id"]),
                "song_id": str(entry["song_id"]),
                "language": lang,
                "ref_lines": ref_lines,
                "plain_lines": [r.text for r in ref_lines],
                "emission": emission,
                "frame_rms": frame_rms,
                "sec_per_frame": sec_per_frame,
            }
        )

    best_cfg: CtcThresholds | None = None
    best_agg: dict[str, Any] | None = None
    best_key: tuple[int, float, float] | None = None

    for syl_score in (0.25, 0.35, 0.45, 0.55):
        for line_high in (0.40, 0.50, 0.60, 0.70, 0.80):
            for vocal_rms in (0.005, 0.008, 0.015, 0.025):
                cfg = CtcThresholds(
                    syllable_min_score=syl_score,
                    line_high_conf=line_high,
                    vocal_min_rms=vocal_rms,
                )
                evals = []
                for item in cached_items:
                    out = align_lines_from_emissions(
                        emission=item["emission"],
                        frame_rms=item["frame_rms"],
                        sec_per_frame=item["sec_per_frame"],
                        cleaned_lines=item["plain_lines"],
                        language=item["language"],
                        thresholds=cfg,
                        dictionary=dictionary,
                        blank_id=blank_id,
                    )
                    evals.append(
                        evaluate_song_alignment(
                            item["ref_lines"],
                            lines_from_worker_report(out),
                            tolerance_sec=tolerance_sec,
                            recording_id=item["recording_id"],
                            song_id=item["song_id"],
                        )
                    )
                agg = aggregate_eval_results(evals)
                meets = 1 if agg["projectedPostReviewF1"] >= target_f1 else 0
                # Ưu tiên: đạt đích sau duyệt >= target_f1 → giảm tối đa tỷ lệ cần duyệt → tăng F1 tự động
                score_key = (meets, -agg["needsReviewRate"] if meets else agg["projectedPostReviewF1"], agg["f1"])
                if best_key is None or score_key > best_key:
                    best_key = score_key
                    best_cfg = cfg
                    best_agg = agg

    assert best_cfg is not None and best_agg is not None
    payload = {
        "calibratedOnSplit": "dev",
        "targetPostReviewF1": target_f1,
        "toleranceMs": float(args.tolerance_ms),
        "thresholds": asdict(best_cfg),
        "devMetrics": best_agg,
    }
    print(json.dumps(payload, ensure_ascii=False, indent=2))
    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Đã lưu bộ ngưỡng đã hiệu chỉnh tại: {out_path} (hãy khóa và đo 1 lần trên --split test).")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Đo baseline & hiệu chỉnh ngưỡng căn LRC (±300ms theo MIREX)")
    sub = parser.add_subparsers(dest="command", required=True)

    p_val = sub.add_parser("validate", help="Kiểm tra manifest không rò rỉ bài hát/phiên bản giữa dev và test")
    p_val.add_argument("--manifest", required=True, help="Đường dẫn file manifest JSON")
    p_val.set_defaults(func=cmd_validate)

    p_eval = sub.add_parser("evaluate", help="Đo F1 tự động, tỷ lệ dòng cần duyệt và F1 sau duyệt")
    p_eval.add_argument("--manifest", required=True)
    p_eval.add_argument("--split", choices=("dev", "test"), default="dev")
    p_eval.add_argument("--aligner", choices=("ctc", "whisper"), default="ctc")
    p_eval.add_argument("--model", default="large-v3-turbo", help="Model Whisper (chỉ dùng khi aligner=whisper)")
    p_eval.add_argument("--tolerance-ms", type=float, default=300.0, help="Sai số mốc bắt đầu tối đa (mặc định 300ms)")
    p_eval.add_argument("--thresholds", default=None, help="File JSON ngưỡng CTC đã hiệu chỉnh từ tập dev")
    p_eval.add_argument("--no-vocal-enhance", action="store_true", help="Bỏ qua tách vocal Demucs")
    p_eval.add_argument("--out", default=None, help="Đường dẫn lưu báo cáo JSON")
    p_eval.set_defaults(func=cmd_evaluate)

    p_cal = sub.add_parser("calibrate", help="Hiệu chỉnh ngưỡng CTC trên tập dev để đạt F1 sau duyệt >= 99%")
    p_cal.add_argument("--manifest", required=True)
    p_cal.add_argument("--tolerance-ms", type=float, default=300.0)
    p_cal.add_argument("--target-post-review-f1", type=float, default=0.99)
    p_cal.add_argument("--no-vocal-enhance", action="store_true")
    p_cal.add_argument("--out", default=None)
    p_cal.set_defaults(func=cmd_calibrate)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
