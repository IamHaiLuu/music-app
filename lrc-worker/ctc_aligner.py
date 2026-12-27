"""
Bộ căn lời tiếng Việt cấp âm tiết bằng CTC Forced Alignment (`torchaudio.pipelines.MMS_FA`).

Nguyên tắc thiết kế hướng tới F1 ≥ 99% (±300 ms):
  1. Chạy trực tiếp trên stem `vocals_16k.wav` (Demucs tách sạch nhạc nền).
  2. Giữ cố định `lineId` (`0..N-1`) cho từng câu lời gốc đã xác nhận, chuẩn hóa từng âm tiết
     tiếng Việt sang bảng ký tự Latin của MMS_FA và chèn star token (`*`) giữa các câu để hấp thụ
     nhạc dạo, khoảng nghỉ, giọng bè mà không kéo lệch mốc câu hát.
  3. Tính đồng thời xác suất CTC (`score`) và biên độ năng lượng giọng hát (`vocal_rms`) cho từng âm tiết.
     Lấy mốc câu từ **âm tiết đầu tiên có tín hiệu đủ rõ** (`score` & `vocal_rms` đạt ngưỡng, không bị kéo giãn bất thường).
  4. Tuyệt đối KHÔNG chia timestamp theo số từ và KHÔNG tự cộng giây cho câu thiếu:
     - `aligned`: âm tiết đầu rõ tín hiệu, độ tin cậy câu đạt ngưỡng cao, đơn điệu thời gian.
     - `ambiguous`: có mốc ứng viên nhưng yếu/mơ hồ/âm tiết đầu bị bỏ qua/chồng lấn → gắn cờ mở thẳng LRC Studio.
     - `missing`: không có âm tiết nào đủ tín hiệu giọng hát → `startSec = None`, không bịa mốc `[mm:ss.xx]`.
"""

from __future__ import annotations

import gc
import os
import re
import subprocess
import tempfile
import unicodedata
from dataclasses import dataclass
from typing import Any

import numpy as np

MMS_SAMPLE_RATE = 16_000
MMS_DEFAULT_DICT: dict[str, int] = {
    "-": 0,
    "a": 1,
    "i": 2,
    "e": 3,
    "n": 4,
    "o": 5,
    "u": 6,
    "t": 7,
    "s": 8,
    "r": 9,
    "m": 10,
    "k": 11,
    "l": 12,
    "d": 13,
    "g": 14,
    "h": 15,
    "y": 16,
    "b": 17,
    "p": 18,
    "w": 19,
    "c": 20,
    "v": 21,
    "j": 22,
    "z": 23,
    "f": 24,
    "'": 25,
    "q": 26,
    "x": 27,
    "*": 28,
}

VI_DIGIT_MAP = {
    "0": "khong",
    "1": "mot",
    "2": "hai",
    "3": "ba",
    "4": "bon",
    "5": "nam",
    "6": "sau",
    "7": "bay",
    "8": "tam",
    "9": "chin",
}

EN_DIGIT_MAP = {
    "0": "zero",
    "1": "one",
    "2": "two",
    "3": "three",
    "4": "four",
    "5": "five",
    "6": "six",
    "7": "seven",
    "8": "eight",
    "9": "nine",
}

LATIN_ALIGNABLE_LANGS = {"", "vi", "en", "fr", "es", "de", "it", "pt", "id", "ms", "tl"}


@dataclass(frozen=True)
class CtcThresholds:
    """Ngưỡng phân loại chất lượng căn lời (có thể hiệu chỉnh trên tập dev rồi khóa trước khi đo test)."""

    syllable_min_score: float = float(os.getenv("CTC_SYLLABLE_MIN_SCORE", "0.35"))
    line_high_conf: float = float(os.getenv("CTC_LINE_HIGH_CONF", "0.50"))
    line_min_conf: float = float(os.getenv("CTC_LINE_MIN_CONF", "0.20"))
    vocal_min_rms: float = float(os.getenv("CTC_VOCAL_MIN_RMS", "0.008"))
    max_syllable_span_sec: float = float(os.getenv("CTC_MAX_SYLLABLE_SPAN_SEC", "4.5"))
    min_clear_ratio: float = float(os.getenv("CTC_MIN_CLEAR_RATIO", "0.50"))


@dataclass
class NormalizedLine:
    line_id: int
    original_text: str
    syllables: list[str]


@dataclass
class SyllableMetric:
    syllable_idx: int
    token: str
    start_sec: float
    end_sec: float
    dur_sec: float
    score: float
    rms: float
    is_clear: bool


_mms_model: Any = None
_mms_device: str | None = None
_mms_dict: dict[str, int] | None = None


def supports_ctc_language(language: str | None) -> bool:
    lang = (language or "").strip().lower()
    return lang in LATIN_ALIGNABLE_LANGS


def format_lrc_time(seconds: float) -> str:
    sec = max(0.0, float(seconds))
    total_centis = int(round(sec * 100))
    mins = total_centis // 6000
    secs = (total_centis % 6000) // 100
    centis = total_centis % 100
    return f"[{mins:02d}:{secs:02d}.{centis:02d}]"


def _strip_vietnamese_diacritics(text: str) -> str:
    replaced = text.replace("đ", "d").replace("Đ", "d")
    decomposed = unicodedata.normalize("NFD", replaced)
    return "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")


def prepare_text_for_ctc(line: str) -> str:
    """Bỏ bè trong ngoặc (...) trừ khi cả câu nằm trong ngoặc; mở rộng chữ lặp kiểu 'm-m-mà'."""
    stripped = re.sub(r"\([^)]*\)", " ", line).strip()
    if not re.search(r"[0-9A-Za-zÀ-ỹ]", stripped):
        stripped = re.sub(r"[()]", " ", line).strip()
    stripped = re.sub(r"\b([A-Za-zÀ-ỹ])-\1-(?=[A-Za-zÀ-ỹ])", "", stripped, flags=re.IGNORECASE)
    stripped = re.sub(r"\s+", " ", stripped).strip()
    return stripped or line


def normalize_line_to_syllables(
    line: str,
    language: str = "vi",
    dictionary: dict[str, int] | None = None,
) -> list[str]:
    """Tách 1 dòng lời chuẩn thành chuỗi âm tiết thuần bảng ký tự MMS_FA (giữ thứ tự 1-1)."""
    vocab = dictionary or MMS_DEFAULT_DICT
    allowed = {k for k in vocab.keys() if k not in ("-", "*")}
    digit_map = EN_DIGIT_MAP if (language or "").strip().lower() == "en" else VI_DIGIT_MAP

    prepared = prepare_text_for_ctc(line)
    folded = _strip_vietnamese_diacritics(prepared).lower()
    # Tách chữ số thành âm tiết đọc được
    folded = re.sub(r"\d", lambda m: f" {digit_map[m.group(0)]} ", folded)
    # Gạch nối giữa từ (vd. 'ba-ba') tách thành âm tiết riêng; giữ dấu nháy đơn trong từ tiếng Anh (don't)
    folded = re.sub(r"[-_/\\.,!?;:\"“”‘’…()\[\]{}]+", " ", folded)

    syllables: list[str] = []
    for raw_tok in folded.split():
        cleaned = "".join(ch for ch in raw_tok if ch in allowed).strip("'")
        if cleaned:
            syllables.append(cleaned)
    return syllables


def unload_ctc_model() -> None:
    global _mms_model, _mms_device
    if _mms_model is not None:
        del _mms_model
        _mms_model = None
        _mms_device = None
        gc.collect()
        try:
            import torch

            if torch.cuda.is_available():
                torch.cuda.empty_cache()
        except Exception:
            pass


def load_mms_fa(device: str) -> tuple[Any, dict[str, int], str]:
    """Nạp model torchaudio MMS_FA (with_star=True) vào GPU/CPU và cache trên tiến trình con."""
    global _mms_model, _mms_device, _mms_dict
    import torch
    import torchaudio

    bundle = torchaudio.pipelines.MMS_FA
    dictionary = bundle.get_dict(star="*")

    if _mms_model is not None and _mms_device == device:
        return _mms_model, dictionary, device

    unload_ctc_model()
    target_device = device
    try:
        model = bundle.get_model(with_star=True).to(target_device)
        model.eval()
    except Exception as exc:
        if target_device == "cuda":
            print(f"[ctc-aligner] CUDA MMS_FA load failed ({exc}), falling back to CPU...", flush=True)
            target_device = "cpu"
            model = bundle.get_model(with_star=True).to("cpu")
            model.eval()
        else:
            raise

    _mms_model = model
    _mms_device = target_device
    _mms_dict = dictionary
    return model, dictionary, target_device


def load_mono_16k_audio(audio_path: str, timeout: float = 30.0) -> np.ndarray:
    """Đọc audio mono 16kHz float32 cho MMS_FA (dùng soundfile nếu đã đúng 16kHz, ngược lại decode qua FFmpeg)."""
    try:
        import soundfile as sf

        info = sf.info(audio_path)
        if info.samplerate == MMS_SAMPLE_RATE:
            data, _ = sf.read(audio_path, dtype="float32", always_2d=True)
            mono = data.mean(axis=1)
            return np.ascontiguousarray(mono, dtype=np.float32)
    except Exception:
        pass

    fd, wav_16k = tempfile.mkstemp(suffix=".wav")
    os.close(fd)
    try:
        proc = subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-protocol_whitelist",
                "file,pipe",
                "-i",
                audio_path,
                "-ac",
                "1",
                "-ar",
                str(MMS_SAMPLE_RATE),
                "-c:a",
                "pcm_f32le",
                wav_16k,
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            timeout=max(5.0, timeout),
        )
        if proc.returncode != 0 or not os.path.exists(wav_16k):
            err = proc.stderr.decode("utf-8", errors="ignore").strip()
            raise RuntimeError(f"FFmpeg 16kHz decode failed: {err}")
        import soundfile as sf

        data, _ = sf.read(wav_16k, dtype="float32", always_2d=False)
        return np.ascontiguousarray(data, dtype=np.float32)
    finally:
        if os.path.exists(wav_16k):
            try:
                os.remove(wav_16k)
            except OSError:
                pass


def compute_frame_rms(waveform_np: np.ndarray, num_frames: int) -> np.ndarray:
    """Tính RMS năng lượng stem vocal tương ứng chính xác từng frame của emission CTC."""
    if num_frames <= 0 or waveform_np.size == 0:
        return np.zeros(max(1, num_frames), dtype=np.float32)
    samples_per_frame = waveform_np.size / float(num_frames)
    rms = np.zeros(num_frames, dtype=np.float32)
    n = waveform_np.size
    for idx in range(num_frames):
        s = int(idx * samples_per_frame)
        e = min(n, max(s + 1, int((idx + 1) * samples_per_frame)))
        seg = waveform_np[s:e]
        if seg.size > 0:
            rms[idx] = float(np.sqrt(np.mean(seg * seg)))
    # Chuẩn hóa nhẹ theo phân vị 95% của bài để bền vững giữa bản thu nhỏ tiếng và lớn tiếng
    p95 = float(np.percentile(rms, 95)) if rms.size else 0.0
    if p95 > 1e-5:
        rms = np.clip(rms / p95, 0.0, 1.5)
    return rms


def compute_chunked_emissions(
    model: Any,
    waveform_np: np.ndarray,
    device: str,
    window_sec: float = 30.0,
    context_sec: float = 5.0,
) -> tuple[Any, float]:
    """
    Tính log-prob emission theo cửa sổ trượt có ngữ cảnh (30s + 5s biên trái/phải)
    → giới hạn chặt VRAM/RAM cho bài hát dài và giữ ổn định tự chú ý ở biên đoạn.
    """
    import torch

    total_samples = int(waveform_np.size)
    if total_samples < 400:
        raise ValueError("File âm thanh quá ngắn để căn CTC")

    window_samples = int(window_sec * MMS_SAMPLE_RATE)
    context_samples = int(context_sec * MMS_SAMPLE_RATE)

    if total_samples <= window_samples + context_samples:
        wav_t = torch.from_numpy(waveform_np).unsqueeze(0).to(device)
        with torch.inference_mode():
            em, _ = model(wav_t)
        emission = em[0].cpu()
        sec_per_frame = (total_samples / float(MMS_SAMPLE_RATE)) / max(1, int(emission.shape[0]))
        return emission, sec_per_frame

    chunks: list[Any] = []
    pos = 0
    while pos < total_samples:
        core_end = min(total_samples, pos + window_samples)
        ctx_start = max(0, pos - context_samples)
        ctx_end = min(total_samples, core_end + context_samples)

        seg = waveform_np[ctx_start:ctx_end]
        wav_t = torch.from_numpy(seg).unsqueeze(0).to(device)
        with torch.inference_mode():
            em, _ = model(wav_t)
        em_cpu = em[0].cpu()  # (frames, vocab)
        seg_frames = int(em_cpu.shape[0])
        seg_len = max(1, ctx_end - ctx_start)

        left_f = int(round(((pos - ctx_start) / float(seg_len)) * seg_frames))
        right_f = int(round(((core_end - ctx_start) / float(seg_len)) * seg_frames))
        right_f = max(left_f + 1, min(seg_frames, right_f))
        chunks.append(em_cpu[left_f:right_f])
        pos = core_end

    emission = torch.cat(chunks, dim=0)
    sec_per_frame = (total_samples / float(MMS_SAMPLE_RATE)) / max(1, int(emission.shape[0]))
    return emission, sec_per_frame


def align_lines_from_emissions(
    emission: Any,
    frame_rms: np.ndarray,
    sec_per_frame: float,
    cleaned_lines: list[str],
    language: str = "vi",
    thresholds: CtcThresholds | None = None,
    dictionary: dict[str, int] | None = None,
    blank_id: int = 0,
) -> dict[str, Any]:
    """
    Thực thi CTC Forced Alignment từ tensor log-prob `emission` (T, V) và năng lượng vocal `frame_rms` (T,).
    Hàm thuần dữ liệu — dùng chung cho cả worker thật và bộ unit test/benchmark.
    """
    import torch
    import torchaudio.functional as F

    cfg = thresholds or CtcThresholds()
    vocab = dictionary or MMS_DEFAULT_DICT
    has_star = "*" in vocab

    norm_lines: list[NormalizedLine] = [
        NormalizedLine(
            line_id=idx,
            original_text=text,
            syllables=normalize_line_to_syllables(text, language=language, dictionary=vocab),
        )
        for idx, text in enumerate(cleaned_lines)
    ]

    num_frames = int(emission.shape[0])
    total_lines = len(norm_lines)

    # Xây chuỗi đơn vị có gắn (line_id, syllable_idx) + star token giữa các câu để hấp thụ nhạc dạo/ngắt nghỉ
    def build_units(inter_line_star: bool) -> list[tuple[int | None, int | None, str]]:
        units: list[tuple[int | None, int | None, str]] = []
        if has_star:
            units.append((None, None, "*"))
        for nl in norm_lines:
            if not nl.syllables:
                continue
            for s_idx, syl in enumerate(nl.syllables):
                units.append((nl.line_id, s_idx, syl))
            if has_star and inter_line_star:
                units.append((None, None, "*"))
        if has_star and not inter_line_star:
            units.append((None, None, "*"))
        return units

    units = build_units(inter_line_star=True)
    token_groups = [[vocab[ch] for ch in tok] for _, _, tok in units]
    flat_tokens = [tid for grp in token_groups for tid in grp]

    # Nếu âm thanh rất ngắn so với số ký tự, giảm bớt star token xen giữa
    if len(flat_tokens) >= num_frames:
        units = build_units(inter_line_star=False)
        token_groups = [[vocab[ch] for ch in tok] for _, _, tok in units]
        flat_tokens = [tid for grp in token_groups for tid in grp]

    line_syllables: dict[int, list[SyllableMetric]] = {i: [] for i in range(total_lines)}

    if flat_tokens and len(flat_tokens) < num_frames:
        targets = torch.tensor([flat_tokens], dtype=torch.int32, device=emission.device)
        aligned_tokens, scores = F.forced_align(emission.unsqueeze(0), targets, blank=blank_id)
        probs = scores[0].exp()
        spans = F.merge_tokens(aligned_tokens[0], probs, blank=blank_id)

        cursor = 0
        for (line_id, syl_idx, tok), grp in zip(units, token_groups):
            grp_len = len(grp)
            tok_spans = spans[cursor : cursor + grp_len]
            cursor += grp_len
            if line_id is None or syl_idx is None or not tok_spans:
                continue

            f_start = int(tok_spans[0].start)
            f_end = max(f_start + 1, int(tok_spans[-1].end))
            start_sec = max(0.0, f_start * sec_per_frame)
            end_sec = max(start_sec, f_end * sec_per_frame)
            dur_sec = max(0.0, end_sec - start_sec)

            weight_sum = 0.0
            score_sum = 0.0
            for sp in tok_spans:
                w = float(max(1, int(sp.end) - int(sp.start)))
                score_sum += float(sp.score) * w
                weight_sum += w
            syl_score = score_sum / max(1.0, weight_sum)

            rms_slice = frame_rms[f_start : min(len(frame_rms), f_end)]
            syl_rms = float(np.sqrt(np.mean(rms_slice * rms_slice))) if rms_slice.size else 0.0

            is_clear = (
                syl_score >= cfg.syllable_min_score
                and syl_rms >= cfg.vocal_min_rms
                and dur_sec <= cfg.max_syllable_span_sec
            )
            line_syllables[line_id].append(
                SyllableMetric(
                    syllable_idx=syl_idx,
                    token=tok,
                    start_sec=start_sec,
                    end_sec=end_sec,
                    dur_sec=dur_sec,
                    score=syl_score,
                    rms=syl_rms,
                    is_clear=is_clear,
                )
            )

    line_reports: list[dict[str, Any]] = []
    prev_valid_start: float | None = None

    for nl in norm_lines:
        syls = line_syllables.get(nl.line_id, [])
        syl_count = len(nl.syllables)

        if syl_count == 0:
            line_reports.append(
                {
                    "lineId": nl.line_id,
                    "text": nl.original_text,
                    "startSec": None,
                    "confidence": 0.0,
                    "status": "missing",
                    "reason": "no_alignable_syllables",
                    "firstClearSyllable": None,
                    "syllableCount": 0,
                    "clearSyllableCount": 0,
                }
            )
            continue

        if not syls:
            line_reports.append(
                {
                    "lineId": nl.line_id,
                    "text": nl.original_text,
                    "startSec": None,
                    "confidence": 0.0,
                    "status": "missing",
                    "reason": "audio_too_short_or_unaligned",
                    "firstClearSyllable": None,
                    "syllableCount": syl_count,
                    "clearSyllableCount": 0,
                }
            )
            continue

        clear_indices = [idx for idx, s in enumerate(syls) if s.is_clear]
        clear_count = len(clear_indices)
        clear_ratio = clear_count / float(max(1, len(syls)))
        line_conf = float(np.mean([s.score for s in syls]))
        first_clear_idx = clear_indices[0] if clear_indices else None

        # Không có âm tiết nào đủ tín hiệu giọng hát rõ → missing (tuyệt đối KHÔNG bịa mốc)
        if first_clear_idx is None or (line_conf < cfg.line_min_conf and clear_ratio < 0.25):
            line_reports.append(
                {
                    "lineId": nl.line_id,
                    "text": nl.original_text,
                    "startSec": None,
                    "confidence": round(line_conf, 3),
                    "status": "missing",
                    "reason": "no_clear_vocal_signal",
                    "firstClearSyllable": None,
                    "syllableCount": len(syls),
                    "clearSyllableCount": clear_count,
                }
            )
            continue

        # Lấy mốc từ âm tiết ĐẦU TIÊN có tín hiệu đủ rõ
        chosen = syls[first_clear_idx]
        start_sec = round(chosen.start_sec, 3)

        reasons: list[str] = []
        if first_clear_idx > 0:
            reasons.append("leading_syllable_weak")
        if line_conf < cfg.line_high_conf:
            reasons.append("low_confidence")
        if clear_ratio < cfg.min_clear_ratio:
            reasons.append("partial_vocal_signal")
        if syls[0].dur_sec > cfg.max_syllable_span_sec:
            reasons.append("stretched_syllable")
        if prev_valid_start is not None and start_sec < prev_valid_start + 0.05:
            reasons.append("non_monotonic_overlap")

        prev_valid_start = start_sec if prev_valid_start is None else max(prev_valid_start, start_sec)

        status = "ambiguous" if reasons else "aligned"
        line_reports.append(
            {
                "lineId": nl.line_id,
                "text": nl.original_text,
                "startSec": start_sec,
                "confidence": round(line_conf, 3),
                "status": status,
                "reason": reasons[0] if reasons else None,
                "firstClearSyllable": first_clear_idx,
                "syllableCount": len(syls),
                "clearSyllableCount": clear_count,
            }
        )

    aligned_count = sum(1 for r in line_reports if r["status"] == "aligned")
    ambiguous_count = sum(1 for r in line_reports if r["status"] == "ambiguous")
    missing_count = sum(1 for r in line_reports if r["status"] == "missing")
    review_indices = [int(r["lineId"]) for r in line_reports if r["status"] in ("ambiguous", "missing")]
    missing_indices = [int(r["lineId"]) for r in line_reports if r["status"] == "missing"]
    needs_review_count = len(review_indices)

    lrc_lines: list[str] = []
    for r in line_reports:
        if r["startSec"] is not None:
            lrc_lines.append(f"{format_lrc_time(float(r['startSec']))} {r['text']}")
        else:
            # Dòng thiếu mốc: giữ nguyên dòng văn bản không có timestamp giả để LRC Studio đánh dấu [Thiếu mốc]
            lrc_lines.append(str(r["text"]))

    avg_conf = round(float(np.mean([r["confidence"] for r in line_reports])) if line_reports else 0.0, 3)

    return {
        "lrcLyrics": "\n".join(lrc_lines),
        "lines": line_reports,
        "alignedLines": aligned_count,
        "ambiguousLines": ambiguous_count,
        "missingLines": missing_count,
        "needsReviewCount": needs_review_count,
        "needsReviewRate": round((needs_review_count / max(1, total_lines)) * 100.0, 1),
        "matchedLines": aligned_count,
        "totalLines": total_lines,
        "matchRate": round((aligned_count / max(1, total_lines)) * 100.0, 1),
        "avgConfidence": avg_conf,
        "lowConfidenceIndices": review_indices,
        "reviewIndices": review_indices,
        "missingIndices": missing_indices,
    }


def align_lines_ctc(
    audio_path: str,
    cleaned_lines: list[str],
    language: str = "vi",
    device: str = "cpu",
    thresholds: CtcThresholds | None = None,
    deadline: float | None = None,
) -> dict[str, Any]:
    """Pipeline hoàn chỉnh: đọc vocal stem 16kHz → tính emission theo cửa sổ → căn CTC từng âm tiết."""
    import time

    timeout = max(5.0, (deadline - time.monotonic()) if deadline is not None else 30.0)
    waveform_np = load_mono_16k_audio(audio_path, timeout=min(30.0, timeout))
    model, dictionary, used_device = load_mms_fa(device)
    emission, sec_per_frame = compute_chunked_emissions(model, waveform_np, used_device)
    frame_rms = compute_frame_rms(waveform_np, int(emission.shape[0]))
    res = align_lines_from_emissions(
        emission=emission,
        frame_rms=frame_rms,
        sec_per_frame=sec_per_frame,
        cleaned_lines=cleaned_lines,
        language=language,
        thresholds=thresholds,
        dictionary=dictionary,
        blank_id=dictionary.get("-", 0),
    )
    res["device"] = used_device
    res["aligner"] = "ctc-mms-fa"
    return res
