"""
Studio AI LRC & Karaoke Worker (Demucs htdemucs + stable-ts Forced Alignment trên CUDA GPU / CPU).

Kiến trúc bảo vệ tài nguyên & ổn định dịch vụ:
  1. Admission Control ở tầng ASGI (TRƯỚC khi parse multipart / đọc file vào RAM):
     - Chặn sớm request vượt `LRC_MAX_AUDIO_MB` (413) bằng kiểm tra Content-Length + đếm byte đang stream.
     - Giới hạn hàng đợi `LRC_MAX_PENDING_JOBS` (GPU) và `LRC_MAX_WAVEFORM_JOBS` (CPU) → trả 429 ngay,
       không giữ buffer file của các request đang chờ.
  2. Stream upload ra file tạm theo từng chunk 1MB kết hợp tính SHA-256 → không nạp toàn bộ audio vào RAM.
  3. Kiểm tra thời lượng audio (`LRC_MAX_AUDIO_DURATION_SEC`) trước khi vào hàng đợi GPU.
  4. Chạy suy luận Demucs / Whisper trong tiến trình con bền bỉ (`multiprocessing` spawn):
     - Giữ model ấm giữa các job bình thường (không phải nạp lại mỗi request).
     - Áp dụng thời hạn cho từng job (`X-Job-Timeout-Ms` hoặc mặc định) và theo dõi ngắt kết nối HTTP:
       nếu quá hạn hoặc API hủy/timeout, tiến trình con bị terminate/kill ngay để giải phóng GPU & RAM.
"""

from __future__ import annotations

import array
import asyncio
import gc
import hashlib
import html
import json
import multiprocessing as mp
import os
import queue
import re
import shutil
import subprocess
import tempfile
import time
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, Response

from ctc_aligner import (
    CtcThresholds,
    align_lines_ctc,
    format_lrc_time as ctc_format_lrc_time,
    supports_ctc_language,
    unload_ctc_model,
)

DEFAULT_MODEL = os.getenv("WHISPER_MODEL", "large-v3-turbo").strip() or "large-v3-turbo"
DEFAULT_ALIGNER = os.getenv("LRC_ALIGNER", "ctc").strip().lower() or "ctc"
ALLOWED_ALIGNERS = ("ctc", "whisper")
REQUESTED_DEVICE = os.getenv("WHISPER_DEVICE", "auto").strip().lower() or "auto"
CPU_THREADS = int(os.getenv("WHISPER_CPU_THREADS", "4"))

MAX_AUDIO_MB = max(1, int(os.getenv("LRC_MAX_AUDIO_MB", "50")))
MAX_AUDIO_BYTES = MAX_AUDIO_MB * 1024 * 1024
MULTIPART_OVERHEAD_BYTES = 2 * 1024 * 1024
MAX_AUDIO_DURATION_SEC = max(10.0, float(os.getenv("LRC_MAX_AUDIO_DURATION_SEC", "900")))
MAX_PENDING_GPU_JOBS = max(1, int(os.getenv("LRC_MAX_PENDING_JOBS", "2")))
MAX_PENDING_WAVEFORM_JOBS = max(1, int(os.getenv("LRC_MAX_WAVEFORM_JOBS", "4")))
JOB_TIMEOUT_TRANSCRIBE_SEC = max(10.0, float(os.getenv("LRC_TRANSCRIBE_TIMEOUT_SEC", "450")))
JOB_TIMEOUT_KARAOKE_SEC = max(10.0, float(os.getenv("LRC_KARAOKE_TIMEOUT_SEC", "110")))
JOB_TIMEOUT_WAVEFORM_SEC = max(5.0, float(os.getenv("LRC_WAVEFORM_TIMEOUT_SEC", "25")))
UPLOAD_CHUNK_BYTES = 1024 * 1024

ALLOWED_MODELS = ("tiny", "base", "small", "medium", "large-v3-turbo", "turbo")
MODEL_NAME_MAP = {
    "large-v3-turbo": "turbo",
    "turbo": "turbo",
    "tiny": "tiny",
    "base": "base",
    "small": "small",
    "medium": "medium",
}

ALLOWED_AUDIO_SUFFIXES = {".mp3", ".wav", ".flac", ".ogg", ".m4a", ".aac", ".webm", ".opus"}
STEM_CACHE_DIR = os.path.join(os.getenv("XDG_CACHE_HOME", "/root/.cache"), "stems")
MAX_CACHED_STEMS = 6

VIETNAMESE_CHARS_RE = re.compile(
    r"[ăâđêôơưàáạảãằắặẳẵầấậẩẫèéẹẻẽềếệểễìíịỉĩòóọỏõồốộổỗờớợởỡùúụủũừứựửữỳýỵỷỹ]",
    re.IGNORECASE,
)

# Runtime state trong tiến trình con GPU (và dùng chung khi gọi helper thuần)
_whisper_model: Any = None
_loaded_model_key: str | None = None
_active_device: str | None = None


def detect_gpu_count() -> int:
    try:
        import torch

        return int(torch.cuda.device_count()) if torch.cuda.is_available() else 0
    except Exception:
        return 0


def resolve_device() -> str:
    if REQUESTED_DEVICE == "cpu":
        return "cpu"
    return "cuda" if detect_gpu_count() > 0 else "cpu"


def safe_audio_suffix(filename: str | None) -> str:
    ext = os.path.splitext(filename or "audio.mp3")[1].lower()
    return ext if ext in ALLOWED_AUDIO_SUFFIXES else ".bin"


def format_lrc_time(seconds: float) -> str:
    sec = max(0.0, float(seconds))
    total_centis = int(round(sec * 100))
    mins = total_centis // 6000
    secs = (total_centis % 6000) // 100
    centis = total_centis % 100
    return f"[{mins:02d}:{secs:02d}.{centis:02d}]"


def clean_plain_lyrics(raw: str) -> list[str]:
    """Giải mã HTML entities (TinyMCE &iacute;, &eacute;...), loại thẻ HTML và tách thành từng dòng sạch."""
    if not raw:
        return []
    text = re.sub(r"</(p|div|li|h[1-6])>", "\n", raw, flags=re.IGNORECASE)
    text = re.sub(r"<br\s*/?>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", "", text)
    text = html.unescape(html.unescape(text))
    text = text.replace("\u00a0", " ").replace("\u200b", "")
    lines: list[str] = []
    for ln in text.splitlines():
        cleaned = re.sub(r"\s+", " ", ln).strip()
        if not cleaned:
            continue
        if re.fullmatch(r"\[[^\]]{1,40}\]", cleaned):
            continue
        lines.append(cleaned)
    return lines


def prepare_line_for_alignment(line: str) -> str:
    """Chuẩn hóa câu hát đưa vào bộ căn mốc âm học."""
    stripped = re.sub(r"\([^)]*\)", " ", line).strip()
    if not re.search(r"[0-9A-Za-zÀ-ỹ]", stripped):
        stripped = re.sub(r"[()]", " ", line).strip()
    stripped = re.sub(r"\b([A-Za-zÀ-ỹ])-\1-(?=[A-Za-zÀ-ỹ])", "", stripped, flags=re.IGNORECASE)
    stripped = re.sub(r"\s+", " ", stripped).strip()
    return stripped or line


def get_audio_duration(path: str, timeout: float = 15.0) -> float:
    try:
        import soundfile as sf

        info = sf.info(path)
        if info.duration > 0:
            return float(info.duration)
    except Exception:
        pass
    try:
        proc = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-protocol_whitelist",
                "file,pipe",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                path,
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=max(2.0, timeout),
        )
        val = float(proc.stdout.decode("utf-8", errors="ignore").strip() or "0")
        return max(0.0, val)
    except Exception:
        return 0.0


def decode_to_stereo_wav(src_path: str, sample_rate: int = 44100, timeout: float = 60.0) -> str:
    """Giải mã mọi định dạng audio (.mp3/.m4a/.ogg/.flac/.wav) sang WAV chuẩn bằng FFmpeg an toàn."""
    dst_fd, dst_path = tempfile.mkstemp(suffix=".wav")
    os.close(dst_fd)
    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        "-i",
        src_path,
        "-ac",
        "2",
        "-ar",
        str(sample_rate),
        "-c:a",
        "pcm_s16le",
        dst_path,
    ]
    proc = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=max(5.0, timeout))
    if proc.returncode != 0 or not os.path.exists(dst_path) or os.path.getsize(dst_path) < 1024:
        try:
            os.remove(dst_path)
        except OSError:
            pass
        err = proc.stderr.decode("utf-8", errors="ignore").strip()
        raise RuntimeError(f"FFmpeg decode failed: {err}")
    return dst_path


def cleanup_stem_cache() -> None:
    """Giữ tối đa MAX_CACHED_STEMS thư mục stem gần nhất để không phình ổ đĩa."""
    if not os.path.isdir(STEM_CACHE_DIR):
        return
    entries = []
    for name in os.listdir(STEM_CACHE_DIR):
        full = os.path.join(STEM_CACHE_DIR, name)
        if os.path.isdir(full):
            entries.append((os.path.getmtime(full), full))
    entries.sort(reverse=True)
    for _, old_dir in entries[MAX_CACHED_STEMS:]:
        shutil.rmtree(old_dir, ignore_errors=True)


def unload_whisper() -> None:
    """Giải phóng Whisper (và CTC model nếu cần) khỏi VRAM trước khi chạy Demucs để đảm bảo dư VRAM."""
    global _whisper_model, _loaded_model_key
    if _whisper_model is not None:
        del _whisper_model
        _whisper_model = None
        _loaded_model_key = None
        gc.collect()
        try:
            import torch

            if torch.cuda.is_available():
                torch.cuda.empty_cache()
        except Exception:
            pass
    unload_ctc_model()


def separate_stems_demucs(digest: str, src_path: str, deadline: float) -> tuple[str, str]:
    """
    Tách giọng hát sạch (`vocals_16k.wav`) và nhạc nền (`no_vocals.wav`) bằng Meta AI Demucs (`htdemucs`).
    Dùng `digest` SHA-256 đã tính khi stream file → không giữ raw audio bytes trong RAM.
    """
    cache_dir = os.path.join(STEM_CACHE_DIR, digest)
    vocals_16k = os.path.join(cache_dir, "vocals_16k.wav")
    no_vocals_wav = os.path.join(cache_dir, "no_vocals.wav")

    if os.path.exists(vocals_16k) and os.path.exists(no_vocals_wav):
        os.utime(cache_dir, None)
        print(f"[demucs] Cache hit for {digest}", flush=True)
        return vocals_16k, no_vocals_wav

    unload_whisper()

    import numpy as np
    import soundfile as sf
    import torch
    from demucs.apply import apply_model
    from demucs.pretrained import get_model as get_demucs_model

    remaining = max(5.0, deadline - time.monotonic())
    device = resolve_device()
    wav_44k = decode_to_stereo_wav(src_path, sample_rate=44100, timeout=min(60.0, remaining))
    t0 = time.time()
    model = None
    try:
        data, sr = sf.read(wav_44k, dtype="float32", always_2d=True)
        wav_tensor = torch.from_numpy(data.T).unsqueeze(0)

        model = get_demucs_model("htdemucs")
        model.to(device)
        model.eval()

        ref = wav_tensor.mean(0)
        mean = ref.mean()
        std = ref.std() + 1e-8
        norm_in = ((wav_tensor - mean) / std).to(device)

        with torch.no_grad():
            sources = apply_model(model, norm_in, shifts=1, split=True, overlap=0.25, progress=False, device=device)
        sources = sources * std + mean
        sources_cpu = sources[0].cpu()

        source_names = list(model.sources)
        vocal_idx = source_names.index("vocals")
        vocals_stereo = sources_cpu[vocal_idx].numpy()

        inst_stereo = np.zeros_like(vocals_stereo)
        for idx, _ in enumerate(source_names):
            if idx != vocal_idx:
                inst_stereo += sources_cpu[idx].numpy()

        os.makedirs(cache_dir, exist_ok=True)
        tmp_vocals_44k = os.path.join(cache_dir, "vocals_44k.tmp.wav")
        sf.write(tmp_vocals_44k, np.clip(vocals_stereo.T, -1.0, 1.0), sr, subtype="PCM_16")
        sf.write(no_vocals_wav, np.clip(inst_stereo.T, -1.0, 1.0), sr, subtype="PCM_16")

        remaining_ff = max(5.0, min(45.0, deadline - time.monotonic()))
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
                tmp_vocals_44k,
                "-ac",
                "1",
                "-ar",
                "16000",
                "-af",
                "highpass=f=70,dynaudnorm=f=150:g=11",
                vocals_16k,
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=remaining_ff,
        )
        if proc.returncode != 0 or not os.path.exists(vocals_16k):
            shutil.move(tmp_vocals_44k, vocals_16k)
        else:
            try:
                os.remove(tmp_vocals_44k)
            except OSError:
                pass

        cleanup_stem_cache()
        print(f"[demucs] Separated htdemucs on {device} in {time.time() - t0:.2f}s (hash={digest})", flush=True)
        return vocals_16k, no_vocals_wav
    finally:
        if model is not None:
            del model
        if os.path.exists(wav_44k):
            try:
                os.remove(wav_44k)
            except OSError:
                pass
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()


def load_whisper(requested_name: str | None = None) -> tuple[Any, str]:
    """Nạp model stable-ts (OpenAI Whisper PyTorch) lên CUDA GPU (tự fallback CPU nếu lỗi)."""
    global _whisper_model, _loaded_model_key, _active_device
    import stable_whisper
    import torch

    if CPU_THREADS > 0:
        try:
            torch.set_num_threads(CPU_THREADS)
        except Exception:
            pass

    display_name = (requested_name or "").strip() or DEFAULT_MODEL
    if display_name not in ALLOWED_MODELS:
        display_name = DEFAULT_MODEL
    whisper_name = MODEL_NAME_MAP[display_name]

    if _whisper_model is not None and _loaded_model_key == whisper_name:
        return _whisper_model, display_name

    unload_whisper()
    dev = resolve_device()
    t0 = time.time()
    try:
        _whisper_model = stable_whisper.load_model(whisper_name, device=dev)
        _active_device = dev
    except Exception as exc:
        if dev == "cuda":
            print(f"[lrc-worker] CUDA Whisper load failed ({exc}), falling back to CPU...", flush=True)
            _whisper_model = stable_whisper.load_model(whisper_name, device="cpu")
            _active_device = "cpu"
        else:
            raise
    _loaded_model_key = whisper_name
    print(
        f"[lrc-worker] Loaded stable-ts model={whisper_name} ({display_name}) device={_active_device} in {time.time() - t0:.2f}s",
        flush=True,
    )
    return _whisper_model, display_name


def _norm_for_seg_match(text: str) -> str:
    return re.sub(r"[^\w\s]", "", text.lower()).strip()


def align_lines_acoustic(
    model: Any,
    audio_path: str,
    cleaned_lines: list[str],
    language: str,
) -> dict[str, Any]:
    """
    Acoustic Forced Alignment dự phòng bằng `stable-ts` `model.align()` (cho ngôn ngữ ngoài hệ Latin
    hoặc khi admin chủ động chọn Whisper DTW).
    Không chia timestamp theo số từ, không tự cộng giây cho dòng thiếu.
    """
    import numpy as np

    cfg = CtcThresholds()
    align_lines = [prepare_line_for_alignment(ln) for ln in cleaned_lines]
    align_text = "\n".join(align_lines)

    result = model.align(
        audio_path,
        align_text,
        language=language,
        original_split=True,
        vad=True,
        vad_threshold=0.32,
        suppress_silence=True,
        suppress_word_ts=True,
        min_word_dur=0.10,
        fast_mode=False,
        verbose=False,
    )

    n = len(cleaned_lines)
    segments = list(result.segments) if result and result.segments else []

    # Ánh xạ bảo toàn thứ tự 1-1 theo lineId (tuyệt đối không cắt word theo số từ hay bịa mốc)
    matched_seg: list[Any | None] = [None] * n
    if len(segments) == n:
        matched_seg = segments
    elif segments:
        seg_cursor = 0
        for idx, aln in enumerate(align_lines):
            target = _norm_for_seg_match(aln)
            for j in range(seg_cursor, len(segments)):
                cand = _norm_for_seg_match(getattr(segments[j], "text", "") or "")
                if target and (cand == target or target in cand or cand in target):
                    matched_seg[idx] = segments[j]
                    seg_cursor = j + 1
                    break

    line_reports: list[dict[str, Any]] = []
    prev_valid_start: float | None = None

    for idx, orig_text in enumerate(cleaned_lines):
        seg = matched_seg[idx]
        if seg is None:
            line_reports.append(
                {
                    "lineId": idx,
                    "text": orig_text,
                    "startSec": None,
                    "confidence": 0.0,
                    "status": "missing",
                    "reason": "segment_unmatched",
                    "firstClearSyllable": None,
                }
            )
            continue

        words = list(seg.words) if getattr(seg, "words", None) else []
        if not words:
            line_reports.append(
                {
                    "lineId": idx,
                    "text": orig_text,
                    "startSec": None,
                    "confidence": 0.0,
                    "status": "missing",
                    "reason": "no_word_timestamps",
                    "firstClearSyllable": None,
                }
            )
            continue

        probs = [float(getattr(w, "probability", 0.0) or 0.0) for w in words]
        avg_prob = float(np.mean(probs))
        clear_indices = [w_i for w_i, p in enumerate(probs) if p >= cfg.syllable_min_score]
        first_clear_idx = clear_indices[0] if clear_indices else None
        clear_ratio = len(clear_indices) / float(max(1, len(words)))

        if first_clear_idx is None or (avg_prob < cfg.line_min_conf and clear_ratio < 0.25):
            line_reports.append(
                {
                    "lineId": idx,
                    "text": orig_text,
                    "startSec": None,
                    "confidence": round(avg_prob, 3),
                    "status": "missing",
                    "reason": "no_clear_vocal_signal",
                    "firstClearSyllable": None,
                    "syllableCount": len(words),
                    "clearSyllableCount": len(clear_indices),
                }
            )
            continue

        start_sec = round(max(0.0, float(words[first_clear_idx].start)), 3)
        reasons: list[str] = []
        if first_clear_idx > 0:
            reasons.append("leading_syllable_weak")
        if avg_prob < cfg.line_high_conf:
            reasons.append("low_confidence")
        if clear_ratio < cfg.min_clear_ratio:
            reasons.append("partial_vocal_signal")
        if prev_valid_start is not None and start_sec < prev_valid_start + 0.05:
            reasons.append("non_monotonic_overlap")

        prev_valid_start = start_sec if prev_valid_start is None else max(prev_valid_start, start_sec)
        status = "ambiguous" if reasons else "aligned"
        line_reports.append(
            {
                "lineId": idx,
                "text": orig_text,
                "startSec": start_sec,
                "confidence": round(avg_prob, 3),
                "status": status,
                "reason": reasons[0] if reasons else None,
                "firstClearSyllable": first_clear_idx,
                "syllableCount": len(words),
                "clearSyllableCount": len(clear_indices),
            }
        )

    aligned_count = sum(1 for r in line_reports if r["status"] == "aligned")
    ambiguous_count = sum(1 for r in line_reports if r["status"] == "ambiguous")
    missing_count = sum(1 for r in line_reports if r["status"] == "missing")
    review_indices = [int(r["lineId"]) for r in line_reports if r["status"] in ("ambiguous", "missing")]
    missing_indices = [int(r["lineId"]) for r in line_reports if r["status"] == "missing"]
    needs_review_count = len(review_indices)
    lrc_lines = [
        f"{ctc_format_lrc_time(float(r['startSec']))} {r['text']}" if r["startSec"] is not None else str(r["text"])
        for r in line_reports
    ]
    avg_conf = round(float(np.mean([r["confidence"] for r in line_reports])) if line_reports else 0.0, 3)

    return {
        "lrcLyrics": "\n".join(lrc_lines),
        "lines": line_reports,
        "alignedLines": aligned_count,
        "ambiguousLines": ambiguous_count,
        "missingLines": missing_count,
        "needsReviewCount": needs_review_count,
        "needsReviewRate": round((needs_review_count / max(1, n)) * 100.0, 1),
        "matchedLines": aligned_count,
        "totalLines": n,
        "matchRate": round((aligned_count / max(1, n)) * 100.0, 1),
        "avgConfidence": avg_conf,
        "lowConfidenceIndices": review_indices,
        "reviewIndices": review_indices,
        "missingIndices": missing_indices,
        "aligner": "stable-ts-dtw",
    }


# ===================== Tiến trình con GPU bền bỉ (có thể terminate/kill khi quá hạn) =====================


def _execute_transcribe_job(job: dict[str, Any]) -> dict[str, Any]:
    tmp_path: str = job["tmp_path"]
    digest: str = job["digest"]
    cleaned_lines: list[str] = job["cleaned_lines"]
    use_align: bool = len(cleaned_lines) > 0
    lang: str | None = job["lang"]
    model_name: str = job["model"]
    requested_aligner: str = (job.get("aligner") or DEFAULT_ALIGNER).strip().lower()
    use_vocal_sep: bool = job["use_vocal_sep"]
    duration: float = float(job["duration"])
    deadline: float = time.monotonic() + float(job["timeout_sec"])

    audio_for_align = tmp_path
    if use_vocal_sep:
        try:
            vocals_16k, _ = separate_stems_demucs(digest, tmp_path, deadline)
            audio_for_align = vocals_16k
            if duration <= 0:
                duration = get_audio_duration(vocals_16k)
        except Exception as exc:
            print(f"[demucs] Separation failed ({exc}), falling back to raw audio", flush=True)

    if time.monotonic() >= deadline:
        raise TimeoutError("Tác vụ AI đã vượt quá thời hạn xử lý")

    if use_align:
        effective_lang = lang or "vi"
        use_ctc = requested_aligner != "whisper" and supports_ctc_language(effective_lang)
        if use_ctc:
            # Giải phóng Whisper trước khi chạy CTC để tiết kiệm VRAM
            if _whisper_model is not None:
                unload_whisper()
            t_aln = time.time()
            ctc_res = align_lines_ctc(
                audio_path=audio_for_align,
                cleaned_lines=cleaned_lines,
                language=effective_lang,
                device=resolve_device(),
                deadline=deadline,
            )
            used_dev = ctc_res.pop("device", resolve_device())
            print(
                f"[lrc-worker] CTC forced align done in {time.time() - t_aln:.2f}s | "
                f"aligned={ctc_res['alignedLines']}/{ctc_res['totalLines']} | "
                f"ambiguous={ctc_res['ambiguousLines']} | missing={ctc_res['missingLines']} | device={used_dev}",
                flush=True,
            )
            return {
                **ctc_res,
                "plainLyrics": "\n".join(cleaned_lines),
                "language": effective_lang,
                "duration": round(duration),
                "mode": "align",
                "model": "mms-fa-ctc",
                "segments": ctc_res["totalLines"],
                "_worker_meta": {"model": "mms-fa-ctc", "device": used_dev},
            }

        unload_ctc_model()
        whisper_model, used_model = load_whisper(model_name)
        t_aln = time.time()
        aln_res = align_lines_acoustic(
            whisper_model,
            audio_for_align,
            cleaned_lines,
            effective_lang,
        )
        print(
            f"[lrc-worker] Whisper DTW align done in {time.time() - t_aln:.2f}s | "
            f"aligned={aln_res['alignedLines']}/{aln_res['totalLines']} | "
            f"ambiguous={aln_res['ambiguousLines']} | missing={aln_res['missingLines']} | model={used_model}",
            flush=True,
        )
        return {
            **aln_res,
            "plainLyrics": "\n".join(cleaned_lines),
            "language": effective_lang,
            "duration": round(duration),
            "mode": "align",
            "model": used_model,
            "segments": aln_res["totalLines"],
            "_worker_meta": {"model": _loaded_model_key, "device": _active_device},
        }

    # Chế độ tự chép lời (không có lời chuẩn để đối chiếu) → KHÔNG trả matchRate=100 giả
    unload_ctc_model()
    whisper_model, used_model = load_whisper(model_name)
    t_tr = time.time()
    result = whisper_model.transcribe(
        audio_for_align,
        language=lang,
        vad=True,
        vad_threshold=0.35,
        suppress_silence=True,
        suppress_word_ts=True,
        regroup=True,
        condition_on_previous_text=False,
        no_speech_threshold=0.75,
        compression_ratio_threshold=2.4,
        beam_size=5,
        verbose=False,
    )
    import numpy as np

    cfg = CtcThresholds()
    detected_lang = str(getattr(result, "language", lang or "vi") or "vi")
    lrc_lines: list[str] = []
    plain_lines: list[str] = []
    line_reports: list[dict[str, Any]] = []
    low_conf_indices: list[int] = []

    for seg in result.segments or []:
        text = (seg.text or "").strip()
        if not text:
            continue
        words = list(seg.words) if getattr(seg, "words", None) else []
        t_start = round(max(0.0, float(words[0].start) if words else float(seg.start)), 3)
        seg_conf = round(
            float(np.mean([float(getattr(w, "probability", 0.0) or 0.0) for w in words])) if words else 0.0,
            3,
        )
        line_id = len(line_reports)
        is_low = seg_conf < cfg.line_high_conf
        if is_low:
            low_conf_indices.append(line_id)
        lrc_lines.append(f"{format_lrc_time(t_start)} {text}")
        plain_lines.append(text)
        line_reports.append(
            {
                "lineId": line_id,
                "text": text,
                "startSec": t_start,
                "confidence": seg_conf,
                "status": "transcribed",
                "reason": "unverified_asr_low_conf" if is_low else "unverified_asr",
            }
        )

    total_seg = len(lrc_lines)
    avg_conf = round(float(np.mean([r["confidence"] for r in line_reports])) if line_reports else 0.0, 3)
    print(
        f"[lrc-worker] Transcribe done in {time.time() - t_tr:.2f}s | segments={total_seg} | model={used_model}",
        flush=True,
    )
    return {
        "lrcLyrics": "\n".join(lrc_lines),
        "plainLyrics": "\n".join(plain_lines),
        "language": detected_lang,
        "duration": round(duration),
        "mode": "transcribe",
        "model": used_model,
        "aligner": "whisper-transcribe",
        "segments": total_seg,
        "totalLines": total_seg,
        "alignedLines": 0,
        "ambiguousLines": total_seg,
        "missingLines": 0,
        "matchedLines": 0,
        "matchRate": None,
        "needsReviewCount": total_seg,
        "needsReviewRate": 100.0 if total_seg > 0 else 0.0,
        "avgConfidence": avg_conf,
        "lowConfidenceIndices": low_conf_indices,
        "reviewIndices": list(range(total_seg)),
        "missingIndices": [],
        "lines": line_reports,
        "_worker_meta": {"model": _loaded_model_key, "device": _active_device},
    }


def _execute_karaoke_job(job: dict[str, Any]) -> dict[str, Any]:
    tmp_path: str = job["tmp_path"]
    digest: str = job["digest"]
    out_path: str = job["out_path"]
    deadline: float = time.monotonic() + float(job["timeout_sec"])

    demucs_wav: str | None = None
    try:
        _, demucs_wav = separate_stems_demucs(digest, tmp_path, deadline)
    except Exception as exc:
        print(f"[karaoke] Demucs failed ({exc}), falling back to FFmpeg center-cancel", flush=True)

    remaining = max(5.0, deadline - time.monotonic())
    if demucs_wav and os.path.exists(demucs_wav):
        cmd = [
            "ffmpeg",
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            demucs_wav,
            "-af",
            "loudnorm=I=-14:TP=-1.5:LRA=11",
            "-c:a",
            "libmp3lame",
            "-b:a",
            "192k",
            out_path,
        ]
    else:
        filter_complex = (
            "[0:a]aformat=channel_layouts=stereo,asplit=2[bass_in][side_in];"
            "[bass_in]lowpass=f=150,volume=0.85[bass];"
            "[side_in]highpass=f=150,stereotools=mlev=0.04:slev=1.25[side];"
            "[bass][side]amix=inputs=2:duration=longest:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11[out]"
        )
        cmd = [
            "ffmpeg",
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            tmp_path,
            "-filter_complex",
            filter_complex,
            "-map",
            "[out]",
            "-c:a",
            "libmp3lame",
            "-b:a",
            "192k",
            out_path,
        ]

    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=remaining)
    if proc.returncode != 0 or not os.path.exists(out_path) or os.path.getsize(out_path) < 1024:
        err_msg = proc.stderr.decode("utf-8", errors="ignore").strip()
        raise RuntimeError(f"Tạo bản Karaoke thất bại: {err_msg or 'ffmpeg error'}")

    return {"ok": True, "_worker_meta": {"model": _loaded_model_key, "device": _active_device}}


def _gpu_child_loop(req_q: Any, res_q: Any) -> None:
    """Vòng lặp xử lý job tuần tự trong tiến trình con GPU."""
    while True:
        job = req_q.get()
        if job is None:
            break
        job_id = job.get("job_id")
        kind = job.get("kind")
        try:
            if kind == "transcribe":
                data = _execute_transcribe_job(job)
            elif kind == "karaoke":
                data = _execute_karaoke_job(job)
            else:
                raise ValueError(f"Unknown job kind: {kind}")
            res_q.put({"job_id": job_id, "ok": True, "data": data})
        except TimeoutError as exc:
            res_q.put({"job_id": job_id, "ok": False, "status": 504, "error": str(exc)})
        except Exception as exc:
            res_q.put({"job_id": job_id, "ok": False, "status": 500, "error": str(exc)})


class ManagedGpuWorker:
    """Quản lý tiến trình con GPU: giữ model ấm khi bình thường và kill ngay khi timeout/hủy."""

    def __init__(self) -> None:
        self._ctx = mp.get_context("spawn")
        self._proc: Any = None
        self._req_q: Any = None
        self._res_q: Any = None
        self._lock: asyncio.Lock | None = None
        self._job_seq = 0
        self.active = False
        self.loaded_model: str | None = None
        self.active_device: str = resolve_device()

    def _get_lock(self) -> asyncio.Lock:
        if self._lock is None:
            self._lock = asyncio.Lock()
        return self._lock

    def _ensure_started(self) -> None:
        if self._proc is not None and self._proc.is_alive():
            return
        self.stop(force=True)
        self._req_q = self._ctx.Queue(maxsize=1)
        self._res_q = self._ctx.Queue(maxsize=1)
        self._proc = self._ctx.Process(target=_gpu_child_loop, args=(self._req_q, self._res_q), daemon=True)
        self._proc.start()

    def stop(self, force: bool = False) -> None:
        proc = self._proc
        self._proc = None
        if proc is not None:
            try:
                if not force and proc.is_alive() and self._req_q is not None:
                    self._req_q.put_nowait(None)
                    proc.join(timeout=2.0)
            except Exception:
                pass
            if proc.is_alive():
                try:
                    proc.terminate()
                    proc.join(timeout=2.0)
                except Exception:
                    pass
            if proc.is_alive():
                try:
                    proc.kill()
                    proc.join(timeout=2.0)
                except Exception:
                    pass
        for q in (self._req_q, self._res_q):
            if q is not None:
                try:
                    q.close()
                except Exception:
                    pass
        self._req_q = None
        self._res_q = None
        self.loaded_model = None

    async def run_job(self, job: dict[str, Any], deadline: float, request: Request) -> dict[str, Any]:
        lock = self._get_lock()
        # Chờ đến lượt khóa GPU nhưng tôn trọng deadline và kiểm tra client disconnect
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise HTTPException(status_code=504, detail="Yêu cầu chờ hàng đợi AI quá thời hạn cho phép")
            if await request.is_disconnected():
                raise HTTPException(status_code=499, detail="Yêu cầu đã bị hủy trước khi xử lý")
            try:
                await asyncio.wait_for(lock.acquire(), timeout=min(0.25, remaining))
                break
            except asyncio.TimeoutError:
                continue

        self.active = True
        try:
            remaining = deadline - time.monotonic()
            if remaining <= 1.0:
                raise HTTPException(status_code=504, detail="Tác vụ xử lý AI vượt quá thời hạn cho phép")
            if await request.is_disconnected():
                raise HTTPException(status_code=499, detail="Yêu cầu đã bị hủy")

            self._ensure_started()
            self._job_seq += 1
            job_id = self._job_seq
            payload = {**job, "job_id": job_id, "timeout_sec": remaining}
            self._req_q.put(payload)

            while True:
                if await request.is_disconnected():
                    print(f"[lrc-worker] Client disconnected during job #{job_id}, terminating worker subprocess", flush=True)
                    self.stop(force=True)
                    raise HTTPException(status_code=499, detail="Yêu cầu đã bị phía gọi hủy")

                if time.monotonic() >= deadline:
                    print(f"[lrc-worker] Job #{job_id} exceeded deadline, terminating worker subprocess", flush=True)
                    self.stop(force=True)
                    raise HTTPException(status_code=504, detail="Tác vụ xử lý AI vượt quá thời hạn cho phép và đã bị hủy")

                if self._proc is None or not self._proc.is_alive():
                    try:
                        msg = self._res_q.get_nowait()
                    except Exception:
                        self.stop(force=True)
                        raise HTTPException(status_code=500, detail="Tiến trình xử lý AI dừng đột ngột (có thể thiếu VRAM/RAM)")
                else:
                    try:
                        msg = self._res_q.get_nowait()
                    except queue.Empty:
                        await asyncio.sleep(0.15)
                        continue

                if msg.get("job_id") != job_id:
                    continue
                if not msg.get("ok"):
                    status = int(msg.get("status", 500))
                    raise HTTPException(status_code=status, detail=f"Lỗi xử lý AI Whisper/Demucs: {msg.get('error')}")
                data = msg["data"]
                meta = data.pop("_worker_meta", None) if isinstance(data, dict) else None
                if isinstance(meta, dict):
                    if meta.get("model"):
                        self.loaded_model = meta["model"]
                    if meta.get("device"):
                        self.active_device = meta["device"]
                return data
        finally:
            self.active = False
            lock.release()


_gpu_worker = ManagedGpuWorker()


# ===================== Admission Control Middleware (giới hạn hàng đợi & dung lượng TRƯỚC khi đọc file) =====================


class AdmissionControlState:
    def __init__(self) -> None:
        self.pending_gpu = 0
        self.pending_waveform = 0


_admission_state = AdmissionControlState()


async def _send_json_error(send: Any, status: int, detail: str, headers: list[tuple[bytes, bytes]] | None = None) -> None:
    body = json.dumps({"detail": detail}, ensure_ascii=False).encode("utf-8")
    hdrs: list[tuple[bytes, bytes]] = [
        (b"content-type", b"application/json; charset=utf-8"),
        (b"content-length", str(len(body)).encode("ascii")),
    ]
    if headers:
        hdrs.extend(headers)
    await send({"type": "http.response.start", "status": status, "headers": hdrs})
    await send({"type": "http.response.body", "body": body})


class _PayloadTooLargeError(Exception):
    pass


class AdmissionControlMiddleware:
    """
    Middleware thuần ASGI:
      - Kiểm tra giới hạn hàng đợi & Content-Length TRƯỚC khi Starlette/FastAPI đọc body multipart.
      - Bọc `receive` để cắt sớm nếu body thực tế vượt `MAX_AUDIO_BYTES + MULTIPART_OVERHEAD_BYTES`
        (kể cả khi client gửi Transfer-Encoding: chunked không có Content-Length).
    """

    def __init__(self, app_inner: Any) -> None:
        self.app_inner = app_inner

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope.get("type") != "http" or scope.get("method") != "POST":
            await self.app_inner(scope, receive, send)
            return

        path = scope.get("path", "")
        is_gpu = path in ("/transcribe", "/karaoke")
        is_wave = path == "/waveform"
        if not is_gpu and not is_wave:
            await self.app_inner(scope, receive, send)
            return

        max_body = MAX_AUDIO_BYTES + MULTIPART_OVERHEAD_BYTES
        for raw_k, raw_v in scope.get("headers", []):
            if raw_k.lower() == b"content-length":
                try:
                    cl = int(raw_v.decode("ascii").strip())
                except ValueError:
                    cl = 0
                if cl > max_body:
                    await _send_json_error(
                        send,
                        413,
                        f"File âm thanh vượt quá giới hạn tối đa {MAX_AUDIO_MB}MB",
                    )
                    return
                break

        if is_gpu:
            if _admission_state.pending_gpu >= MAX_PENDING_GPU_JOBS:
                await _send_json_error(
                    send,
                    429,
                    f"Hàng đợi xử lý AI đang đầy (tối đa {MAX_PENDING_GPU_JOBS} yêu cầu), vui lòng thử lại sau ít giây",
                    headers=[(b"retry-after", b"5")],
                )
                return
            _admission_state.pending_gpu += 1
        else:
            if _admission_state.pending_waveform >= MAX_PENDING_WAVEFORM_JOBS:
                await _send_json_error(
                    send,
                    429,
                    f"Hàng đợi tạo waveform đang đầy (tối đa {MAX_PENDING_WAVEFORM_JOBS} yêu cầu), vui lòng thử lại sau ít giây",
                    headers=[(b"retry-after", b"2")],
                )
                return
            _admission_state.pending_waveform += 1

        received_bytes = 0
        response_started = False

        async def guarded_receive() -> dict[str, Any]:
            nonlocal received_bytes
            msg = await receive()
            if msg.get("type") == "http.request":
                chunk = msg.get("body", b"")
                received_bytes += len(chunk)
                if received_bytes > max_body:
                    raise _PayloadTooLargeError()
            return msg

        async def guarded_send(msg: dict[str, Any]) -> None:
            nonlocal response_started
            if msg.get("type") == "http.response.start":
                response_started = True
            await send(msg)

        try:
            await self.app_inner(scope, guarded_receive, guarded_send)
        except _PayloadTooLargeError:
            if not response_started:
                await _send_json_error(
                    send,
                    413,
                    f"File âm thanh vượt quá giới hạn tối đa {MAX_AUDIO_MB}MB",
                )
        finally:
            if is_gpu:
                _admission_state.pending_gpu = max(0, _admission_state.pending_gpu - 1)
            else:
                _admission_state.pending_waveform = max(0, _admission_state.pending_waveform - 1)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    try:
        yield
    finally:
        _gpu_worker.stop(force=False)


fastapi_app = FastAPI(title="Music App Studio AI LRC Worker", version="3.1.0", lifespan=lifespan)


@fastapi_app.exception_handler(_PayloadTooLargeError)
async def _handle_payload_too_large(_request: Request, _exc: _PayloadTooLargeError) -> JSONResponse:
    return JSONResponse(
        status_code=413,
        content={"detail": f"File âm thanh vượt quá giới hạn tối đa {MAX_AUDIO_MB}MB"},
    )


def resolve_job_timeout(request: Request, default_sec: float) -> float:
    raw = request.headers.get("x-job-timeout-ms")
    if not raw:
        return default_sec
    try:
        req_sec = float(raw) / 1000.0
    except ValueError:
        return default_sec
    if req_sec <= 0:
        return default_sec
    return max(5.0, min(default_sec, req_sec))


async def stream_upload_to_tempfile(upload: UploadFile, max_bytes: int = MAX_AUDIO_BYTES) -> tuple[str, str, int]:
    """Stream file upload ra đĩa theo chunk 1MB kết hợp băm SHA-256 → không giữ nguyên file trong RAM."""
    suffix = safe_audio_suffix(upload.filename)
    fd, tmp_path = tempfile.mkstemp(suffix=suffix)
    hasher = hashlib.sha256()
    total = 0
    try:
        with os.fdopen(fd, "wb") as f:
            while True:
                chunk = await upload.read(UPLOAD_CHUNK_BYTES)
                if not chunk:
                    break
                total += len(chunk)
                if total > max_bytes:
                    raise HTTPException(
                        status_code=413,
                        detail=f"File âm thanh vượt quá giới hạn tối đa {max_bytes // (1024 * 1024)}MB",
                    )
                hasher.update(chunk)
                f.write(chunk)
        if total == 0:
            raise HTTPException(status_code=400, detail="File âm thanh trống")
        return tmp_path, hasher.hexdigest()[:24], total
    except Exception:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass
        raise
    finally:
        await upload.close()


async def validate_audio_duration(tmp_path: str, deadline: float) -> float:
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise HTTPException(status_code=504, detail="Tác vụ vượt quá thời hạn cho phép")
    duration = await asyncio.to_thread(get_audio_duration, tmp_path, min(15.0, remaining))
    if duration > MAX_AUDIO_DURATION_SEC:
        raise HTTPException(
            status_code=400,
            detail=f"Thời lượng âm thanh ({int(round(duration))}s) vượt quá giới hạn tối đa {int(MAX_AUDIO_DURATION_SEC)}s",
        )
    return duration


@fastapi_app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "model": _gpu_worker.loaded_model or DEFAULT_MODEL,
        "defaultModel": DEFAULT_MODEL,
        "availableModels": list(ALLOWED_MODELS),
        "device": _gpu_worker.active_device,
        "computeType": "float16" if _gpu_worker.active_device == "cuda" else "float32",
        "gpuCount": detect_gpu_count(),
        "vocalSeparation": "demucs-htdemucs",
        "aligner": "ctc-mms-fa" if DEFAULT_ALIGNER != "whisper" else "stable-ts-dtw",
        "availableAligners": list(ALLOWED_ALIGNERS),
        "loaded": _gpu_worker.loaded_model is not None,
        "pendingJobs": _admission_state.pending_gpu,
        "activeJob": _gpu_worker.active,
        "limits": {
            "maxAudioBytes": MAX_AUDIO_BYTES,
            "maxAudioDurationSec": int(MAX_AUDIO_DURATION_SEC),
            "maxPendingJobs": MAX_PENDING_GPU_JOBS,
            "transcribeTimeoutSec": int(JOB_TIMEOUT_TRANSCRIBE_SEC),
            "karaokeTimeoutSec": int(JOB_TIMEOUT_KARAOKE_SEC),
            "waveformTimeoutSec": int(JOB_TIMEOUT_WAVEFORM_SEC),
        },
    }


@fastapi_app.post("/transcribe")
async def transcribe(
    request: Request,
    audio: UploadFile = File(...),
    language: str = Form(""),
    plainLyrics: str = Form(""),
    model: str = Form(""),
    aligner: str = Form(""),
    vocalEnhance: str = Form("true"),
) -> dict[str, Any]:
    timeout_sec = resolve_job_timeout(request, JOB_TIMEOUT_TRANSCRIBE_SEC)
    deadline = time.monotonic() + timeout_sec
    tmp_path, digest, _ = await stream_upload_to_tempfile(audio, MAX_AUDIO_BYTES)

    try:
        cleaned_lines = clean_plain_lyrics(plainLyrics)
        use_align = len(cleaned_lines) > 0

        lang = language.strip().lower() or None
        if not lang and use_align and VIETNAMESE_CHARS_RE.search("\n".join(cleaned_lines)):
            lang = "vi"
        if not lang and use_align:
            lang = "vi"

        use_vocal_sep = vocalEnhance.strip().lower() not in ("false", "0", "no")
        chosen_aligner = aligner.strip().lower() or DEFAULT_ALIGNER
        if chosen_aligner not in ALLOWED_ALIGNERS:
            chosen_aligner = DEFAULT_ALIGNER
        duration = await validate_audio_duration(tmp_path, deadline)

        return await _gpu_worker.run_job(
            {
                "kind": "transcribe",
                "tmp_path": tmp_path,
                "digest": digest,
                "cleaned_lines": cleaned_lines,
                "lang": lang,
                "model": model,
                "aligner": chosen_aligner,
                "use_vocal_sep": use_vocal_sep,
                "duration": duration,
            },
            deadline,
            request,
        )
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


@fastapi_app.post("/waveform")
async def waveform(
    request: Request,
    audio: UploadFile = File(...),
    bars: int = Form(96),
) -> dict[str, Any]:
    """Trích xuất mảng biên độ sóng âm thật (peaks 0..100) bằng FFmpeg với giới hạn thời lượng & deadline."""
    timeout_sec = resolve_job_timeout(request, JOB_TIMEOUT_WAVEFORM_SEC)
    deadline = time.monotonic() + timeout_sec
    tmp_path, _, _ = await stream_upload_to_tempfile(audio, MAX_AUDIO_BYTES)

    try:
        await validate_audio_duration(tmp_path, deadline)
        bar_count = max(24, min(200, int(bars or 96)))

        cmd = [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            tmp_path,
            "-t",
            str(int(MAX_AUDIO_DURATION_SEC)),
            "-ac",
            "1",
            "-ar",
            "8000",
            "-f",
            "s16le",
            "pipe:1",
        ]
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        comm_task = asyncio.create_task(proc.communicate())
        try:
            while not comm_task.done():
                if await request.is_disconnected():
                    proc.kill()
                    await comm_task
                    raise HTTPException(status_code=499, detail="Yêu cầu đã bị phía gọi hủy")
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    proc.kill()
                    await comm_task
                    raise HTTPException(status_code=504, detail="Trích xuất waveform vượt quá thời hạn cho phép")
                await asyncio.wait({comm_task}, timeout=min(0.25, remaining))
            stdout, _ = comm_task.result()
        finally:
            if not comm_task.done():
                proc.kill()
                comm_task.cancel()

        if proc.returncode != 0 or not stdout:
            raise HTTPException(status_code=500, detail="FFmpeg không giải mã được file âm thanh")

        samples = array.array("h")
        pcm_bytes = stdout[: len(stdout) - (len(stdout) % 2)]
        samples.frombytes(pcm_bytes)
        total = len(samples)
        if total == 0:
            return {"peaks": [15] * bar_count}

        chunk = max(1, total // bar_count)
        raw_peaks: list[float] = []
        for i in range(bar_count):
            start = i * chunk
            end = total if i == bar_count - 1 else min(total, start + chunk)
            if start >= total:
                raw_peaks.append(0.0)
                continue
            step = max(1, (end - start) // 400)
            sq_sum = 0.0
            cnt = 0
            for k in range(start, end, step):
                v = samples[k]
                sq_sum += v * v
                cnt += 1
            raw_peaks.append((sq_sum / max(1, cnt)) ** 0.5)

        max_val = max(raw_peaks) or 1.0
        peaks = [max(6, min(100, int(round((p / max_val) * 100)))) for p in raw_peaks]
        return {"peaks": peaks}
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


@fastapi_app.post("/karaoke")
async def karaoke(request: Request, audio: UploadFile = File(...)) -> Response:
    """Tạo bản Beat Karaoke chuẩn studio trong tiến trình con có kiểm soát bộ nhớ và deadline."""
    timeout_sec = resolve_job_timeout(request, JOB_TIMEOUT_KARAOKE_SEC)
    deadline = time.monotonic() + timeout_sec
    tmp_path, digest, _ = await stream_upload_to_tempfile(audio, MAX_AUDIO_BYTES)

    out_fd, out_path = tempfile.mkstemp(suffix=".mp3")
    os.close(out_fd)

    try:
        await validate_audio_duration(tmp_path, deadline)
        await _gpu_worker.run_job(
            {
                "kind": "karaoke",
                "tmp_path": tmp_path,
                "digest": digest,
                "out_path": out_path,
            },
            deadline,
            request,
        )

        with open(out_path, "rb") as f:
            mp3_bytes = f.read()
        return Response(content=mp3_bytes, media_type="audio/mpeg")
    finally:
        for p in (tmp_path, out_path):
            if os.path.exists(p):
                try:
                    os.remove(p)
                except OSError:
                    pass


# Bọc ứng dụng FastAPI bằng AdmissionControlMiddleware (ASGI) để chặn sớm trước khi đọc multipart
app = AdmissionControlMiddleware(fastapi_app)
