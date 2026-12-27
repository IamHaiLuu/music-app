"""
Bộ unit test cho CTC Forced Alignment tiếng Việt và thước đo F1 cấp dòng (±300 ms).
Chạy trong container lrc-worker:
  python -m unittest eval.test_lrc_eval -v
"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any

import numpy as np

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from ctc_aligner import (  # noqa: E402
    MMS_DEFAULT_DICT,
    CtcThresholds,
    align_lines_from_emissions,
    normalize_line_to_syllables,
)
from eval.metrics import (  # noqa: E402
    LyricLine,
    aggregate_eval_results,
    evaluate_song_alignment,
    lines_from_worker_report,
    parse_lrc_text,
    validate_manifest_splits,
)


def _make_synthetic_emission(
    num_frames: int,
    placements: list[tuple[int, str, float]],
    vocab: dict[str, int] = MMS_DEFAULT_DICT,
) -> Any:
    """
    Tạo log-prob emission tổng hợp (T, V) cho phép kiểm chứng chính xác CTC forced_align:
      - Mặc định mỗi frame có xác suất cao ở blank ('-').
      - Tại mỗi (start_frame, token, target_prob), gán xác suất `target_prob` cho từng ký tự liên tiếp.
    """
    import torch

    v_size = len(vocab)
    probs = torch.full((num_frames, v_size), 1e-4, dtype=torch.float32)
    probs[:, vocab["-"]] = 0.90
    if "*" in vocab:
        probs[:, vocab["*"]] = 0.05

    for start_f, tok, p in placements:
        f = start_f
        for ch in tok:
            if f >= num_frames:
                break
            cid = vocab[ch]
            rem = max(1e-4, 1.0 - p)
            probs[f, :] = rem / (v_size - 1)
            probs[f, cid] = p
            f += 2  # 1 frame ký tự + 1 frame blank

    probs = probs / probs.sum(dim=-1, keepdim=True)
    return probs.log()


class TestVietnameseCtcAligner(unittest.TestCase):
    def test_vietnamese_syllable_normalization(self) -> None:
        syls = normalize_line_to_syllables("Đêm nay (oh yeah) m-m-mưa rơi 2 giờ!", language="vi")
        self.assertEqual(syls, ["dem", "nay", "mua", "roi", "hai", "gio"])

        # Dòng hoàn toàn nằm trong ngoặc vẫn giữ nội dung
        self.assertEqual(normalize_line_to_syllables("(Mãi bên nhau)", language="vi"), ["mai", "ben", "nhau"])

        # Dòng chỉ có ký tự đặc biệt → rỗng (sẽ bị đánh dấu missing, không bịa mốc)
        self.assertEqual(normalize_line_to_syllables("... --- !!!", language="vi"), [])

    def test_ctc_distinguishes_aligned_ambiguous_and_missing_without_fabricating_timestamps(self) -> None:
        import torch  # noqa: F401

        sec_per_frame = 0.02  # 50 fps → 300 frames = 6.0s
        num_frames = 300

        # 3 dòng lời:
        #   Line 0 ("em oi"): cả 2 âm tiết rõ mạnh ở 1.00s (frame 50) → status = aligned
        #   Line 1 ("ve di"): âm tiết đầu 've' yếu/im lặng (rms=0), âm tiết 2 'di' rõ ở 3.00s (frame 150) → onset 3.00s, status = ambiguous
        #   Line 2 ("xa nhau"): không có tín hiệu giọng hát (rms=0, score thấp) → status = missing, startSec = None (KHÔNG bịa mốc!)
        emission = _make_synthetic_emission(
            num_frames,
            placements=[
                (50, "em", 0.92),
                (56, "oi", 0.92),
                (120, "ve", 0.15),
                (150, "di", 0.90),
                (230, "xa", 0.08),
                (240, "nhau", 0.08),
            ],
        )

        frame_rms = np.zeros(num_frames, dtype=np.float32)
        frame_rms[48:70] = 0.8  # vocal rõ ở Line 0
        frame_rms[148:165] = 0.8  # chỉ âm tiết thứ 2 của Line 1 có vocal rõ
        # Line 2 có rms = 0 (nhạc không lời / ca sĩ bỏ qua câu)

        res = align_lines_from_emissions(
            emission=emission,
            frame_rms=frame_rms,
            sec_per_frame=sec_per_frame,
            cleaned_lines=["Em ơi", "Về đi", "Xa nhau"],
            language="vi",
            thresholds=CtcThresholds(syllable_min_score=0.35, line_high_conf=0.50, vocal_min_rms=0.05),
        )

        lines = res["lines"]
        self.assertEqual(len(lines), 3)

        # Line 0: aligned chính xác quanh 1.00s (±60ms)
        self.assertEqual(lines[0]["lineId"], 0)
        self.assertEqual(lines[0]["status"], "aligned")
        self.assertIsNotNone(lines[0]["startSec"])
        self.assertLessEqual(abs(lines[0]["startSec"] - 1.00), 0.10)

        # Line 1: lấy mốc từ âm tiết rõ đầu tiên ('di' ~ 3.00s) và gắn cờ ambiguous để mở LRC Studio
        self.assertEqual(lines[1]["lineId"], 1)
        self.assertEqual(lines[1]["status"], "ambiguous")
        self.assertEqual(lines[1]["firstClearSyllable"], 1)
        self.assertIsNotNone(lines[1]["startSec"])
        self.assertLessEqual(abs(lines[1]["startSec"] - 3.00), 0.10)

        # Line 2: missing → startSec PHẢI là None và KHÔNG có timestamp [mm:ss.xx] giả trong lrcLyrics
        self.assertEqual(lines[2]["lineId"], 2)
        self.assertEqual(lines[2]["status"], "missing")
        self.assertIsNone(lines[2]["startSec"])
        self.assertEqual(res["missingIndices"], [2])
        self.assertEqual(res["reviewIndices"], [1, 2])
        self.assertEqual(res["alignedLines"], 1)
        self.assertEqual(res["ambiguousLines"], 1)
        self.assertEqual(res["missingLines"], 1)
        self.assertAlmostEqual(res["matchRate"], 33.3, places=1)
        self.assertAlmostEqual(res["needsReviewRate"], 66.7, places=1)
        self.assertEqual(res["lrcLyrics"].splitlines()[2], "Xa nhau")


class TestMirexLineF1Metrics(unittest.TestCase):
    def test_ordered_matching_handles_repeated_chorus_missing_extra_and_300ms_tolerance(self) -> None:
        ref = parse_lrc_text(
            "\n".join(
                [
                    "[00:10.00] Câu mở đầu",
                    "[00:20.00] Điệp khúc yêu thương",
                    "[00:35.00] Câu giữa bài",
                    "[00:50.00] Điệp khúc yêu thương",
                ]
            )
        )
        # Dự đoán:
        #  - Câu 1 đúng trong ±300ms (+200ms) -> TP
        #  - Điệp khúc lần 1 bị THIẾU (missing) -> FN
        #  - Câu giữa bài bị lệch +500ms (>300ms) -> FP & FN (out_of_tolerance)
        #  - Chèn thêm 1 câu thừa (extra) -> FP
        #  - Điệp khúc lần 2 khớp đúng 00:50.15 (+150ms) -> DP phải ghép đúng với lần 2, không ghép nhầm sang lần 1! -> TP
        pred = [
            LyricLine(text="Câu mở đầu", start_sec=10.20, status="aligned"),
            LyricLine(text="Điệp khúc yêu thương", start_sec=None, status="missing"),
            LyricLine(text="Câu giữa bài", start_sec=35.50, status="ambiguous"),
            LyricLine(text="Câu ảo giác thừa", start_sec=42.00, status="aligned"),
            LyricLine(text="Điệp khúc yêu thương", start_sec=50.15, status="aligned"),
        ]

        ev = evaluate_song_alignment(ref, pred, tolerance_sec=0.300, recording_id="rec1", song_id="song1")
        self.assertEqual(ev.ref_count, 4)
        self.assertEqual(ev.pred_stamped_count, 4)
        self.assertEqual(ev.tp, 2)
        self.assertEqual(ev.missing_count, 1)
        self.assertEqual(ev.extra_count, 1)
        self.assertEqual(ev.out_of_tolerance_count, 1)
        self.assertAlmostEqual(ev.precision, 0.5, places=4)
        self.assertAlmostEqual(ev.recall, 0.5, places=4)
        self.assertAlmostEqual(ev.f1, 0.5, places=4)

        # Kiểm tra độ chính xác riêng trên dòng KHÔNG gắn cờ (`aligned`): có 3 dòng aligned (2 TP, 1 extra) -> 2/3
        self.assertEqual(ev.confident_total, 3)
        self.assertEqual(ev.confident_tp, 2)
        self.assertAlmostEqual(ev.confident_precision or 0.0, 2 / 3, places=3)

    def test_post_review_reaches_100_when_flagged_lines_fixed(self) -> None:
        ref = parse_lrc_text("[00:05.00] Dòng một\n[00:10.00] Dòng hai\n[00:15.00] Dòng ba")
        worker_report = {
            "lines": [
                {"lineId": 0, "text": "Dòng một", "startSec": 5.10, "confidence": 0.9, "status": "aligned"},
                {"lineId": 1, "text": "Dòng hai", "startSec": 10.60, "confidence": 0.3, "status": "ambiguous"},
                {"lineId": 2, "text": "Dòng ba", "startSec": None, "confidence": 0.0, "status": "missing"},
            ]
        }
        auto_ev = evaluate_song_alignment(ref, lines_from_worker_report(worker_report), tolerance_sec=0.300)
        self.assertEqual(auto_ev.tp, 1)
        self.assertAlmostEqual(auto_ev.needs_review_rate, 2 / 3, places=3)
        # Không có lỗi nào bị lọt qua ở dòng aligned → projected post-review F1 = 1.0
        self.assertAlmostEqual(auto_ev.projected_post_review_f1, 1.0, places=4)

        reviewed = parse_lrc_text("[00:05.10] Dòng một\n[00:10.05] Dòng hai\n[00:15.08] Dòng ba")
        post_ev = evaluate_song_alignment(ref, reviewed, tolerance_sec=0.300)
        agg_post = aggregate_eval_results([post_ev])
        self.assertTrue(agg_post["meetsTarget99"])
        self.assertAlmostEqual(agg_post["f1"], 1.0, places=4)

    def test_manifest_validation_blocks_song_and_recording_leakage_and_missing_rights(self) -> None:
        good = [
            {"recording_id": "r1", "song_id": "s1", "split": "dev", "rights_confirmed": True},
            {"recording_id": "r2", "song_id": "s2", "split": "test", "rights_confirmed": True},
        ]
        self.assertEqual(validate_manifest_splits(good), [])

        leaked = [
            {"recording_id": "r1", "song_id": "same-song", "split": "dev", "rights_confirmed": True},
            {"recording_id": "r2", "song_id": "same-song", "split": "test", "rights_confirmed": True},
        ]
        errs = validate_manifest_splits(leaked)
        self.assertTrue(any("same-song" in e for e in errs))

        no_rights = [{"recording_id": "r1", "song_id": "s1", "split": "dev", "rights_confirmed": False}]
        self.assertTrue(any("rights_confirmed" in e for e in validate_manifest_splits(no_rights)))

    def test_transcribe_mode_never_returns_fake_100_match_rate(self) -> None:
        import app as worker_app

        class FakeWord:
            def __init__(self, start: float, prob: float) -> None:
                self.start = start
                self.probability = prob

        class FakeSeg:
            def __init__(self, text: str, start: float, probs: list[float]) -> None:
                self.text = text
                self.start = start
                self.words = [FakeWord(start, p) for p in probs]

        class FakeResult:
            language = "vi"
            segments = [FakeSeg("Một dòng duy nhất", 1.2, [0.42])]

        class FakeModel:
            def transcribe(self, *_args: Any, **_kwargs: Any) -> Any:
                return FakeResult()

        orig_load = worker_app.load_whisper
        try:
            worker_app.load_whisper = lambda _name=None: (FakeModel(), "small")  # type: ignore[assignment]
            out = worker_app._execute_transcribe_job(
                {
                    "tmp_path": "dummy.wav",
                    "digest": "abc",
                    "cleaned_lines": [],
                    "lang": "vi",
                    "model": "small",
                    "aligner": "ctc",
                    "use_vocal_sep": False,
                    "duration": 10.0,
                    "timeout_sec": 30.0,
                }
            )
            self.assertEqual(out["mode"], "transcribe")
            self.assertIsNone(out["matchRate"])
            self.assertEqual(out["matchedLines"], 0)
            self.assertEqual(out["needsReviewCount"], 1)
            self.assertEqual(out["lowConfidenceIndices"], [0])
        finally:
            worker_app.load_whisper = orig_load

    def test_benchmark_cli_reports_automatic_and_post_review_separately(self) -> None:
        from eval.benchmark import main as bench_main

        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "ref.lrc").write_text("[00:05.00] Câu một\n[00:10.00] Câu hai\n", encoding="utf-8")
            (root / "pred.json").write_text(
                json.dumps(
                    {
                        "lines": [
                            {"lineId": 0, "text": "Câu một", "startSec": 5.10, "confidence": 0.9, "status": "aligned"},
                            {"lineId": 1, "text": "Câu hai", "startSec": None, "confidence": 0.1, "status": "missing"},
                        ]
                    }
                ),
                encoding="utf-8",
            )
            (root / "reviewed.lrc").write_text("[00:05.10] Câu một\n[00:10.05] Câu hai\n", encoding="utf-8")
            manifest = {
                "items": [
                    {
                        "recording_id": "rec-a",
                        "song_id": "song-a",
                        "split": "test",
                        "language": "vi",
                        "rights_confirmed": True,
                        "license": "test",
                        "audio_path": "unused.wav",
                        "reference_lrc_path": "ref.lrc",
                        "predicted_json_path": "pred.json",
                        "reviewed_lrc_path": "reviewed.lrc",
                    }
                ]
            }
            mpath = root / "manifest.json"
            out_path = root / "report.json"
            mpath.write_text(json.dumps(manifest), encoding="utf-8")

            code = bench_main(["evaluate", "--manifest", str(mpath), "--split", "test", "--out", str(out_path)])
            self.assertEqual(code, 0)
            report = json.loads(out_path.read_text(encoding="utf-8"))
            self.assertAlmostEqual(report["automatic"]["f1"], 0.6667, places=3)
            self.assertAlmostEqual(report["automatic"]["needsReviewRate"], 0.5, places=3)
            self.assertAlmostEqual(report["postReview"]["f1"], 1.0, places=4)
            self.assertFalse(report["verdict"]["workerMeets99"])
            self.assertTrue(report["verdict"]["publishedMeets99"])


if __name__ == "__main__":
    unittest.main()
