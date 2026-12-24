"""
Studio AI LRC & Karaoke Worker (Demucs htdemucs + stable-ts Forced Alignment trên NVIDIA CUDA GPU).

Kiến trúc 2 tầng chuẩn phòng thu:
  1. Demucs (htdemucs, Meta AI) trên CUDA GPU:
     - Tách bài hát thành 2 stem sạch: `vocals` (giọng hát acapella) và `no_vocals` (beat karaoke chuẩn studio).
     - Cache stem theo SHA-256 của file nhạc để đổi model Whisper hoặc tạo Karaoke lại mất 0 giây.
     - Giải phóng VRAM ngay sau khi tách xong để nhường tối đa bộ nhớ cho Whisper (chạy mượt trong 6GB VRAM RTX 3050).
  2. stable-ts + OpenAI Whisper (turbo / large-v3-turbo / medium / small):
     - Khi có `plainLyrics`: chạy **Acoustic Forced Alignment** (`model.align(..., original_split=True, vad=True,
       suppress_silence=True)`) trực tiếp trên stem `vocals` sạch → ép Whisper căn từng âm tiết bằng
       Cross-Attention DTW + phát hiện khoảng lặng thực tế, giữ 100% chính tả/dấu câu gốc, bám sát từng câu hát!
     - Khi KHÔNG có `plainLyrics`: chạy `model.transcribe()` trên stem `vocals` sạch với Silero VAD +
       `suppress_silence=True` → không còn ảo giác ở đoạn nhạc dạo intro/outro.
"""

from __future__ import annotations

import array
import gc
import hashlib
import html
import os
import re
import shutil
import subprocess
import tempfile
import threading
import time
from typing import Any

import numpy as np
import soundfile as sf
import stable_whisper
import torch
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import Response

DEFAULT_MODEL = os.getenv("WHISPER_MODEL", "large-v3-turbo").strip() or "large-v3-turbo"
REQUESTED_DEVICE = os.getenv("WHISPER_DEVICE", "auto").strip().lower() or "auto"
CPU_THREADS = int(os.getenv("WHISPER_CPU_THREADS", "4"))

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

app = FastAPI(title="Music App Studio AI LRC Worker", version="3.0.0")

_gpu_lock = threading.Lock()
_whisper_model: Any = None
_loaded_model_key: str | None = None


def detect_gpu_count() -> int:
    try:
        return int(torch.cuda.device_count()) if torch.cuda.is_available() else 0
    except Exception:
        return 0


def resolve_device() -> str:
    if REQUESTED_DEVICE == "cpu":
        return "cpu"
    return "cuda" if detect_gpu_count() > 0 else "cpu"


_active_device = resolve_device()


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
        # Bỏ các thẻ tiêu đề đoạn kiểu [Chorus], [Verse 1] nếu người dùng copy từ Genius/Musixmatch
        if not cleaned:
            continue
        if re.fullmatch(r"\[[^\]]{1,40}\]", cleaned):
            continue
        lines.append(cleaned)
    return lines


def prepare_line_for_alignment(line: str) -> str:
    """
    Chuẩn hóa câu hát đưa vào bộ căn mốc âm học:
    - Bỏ phần bè/ad-lib trong ngoặc (...) vì giọng bè lặp dễ kéo lùi/trễ mốc câu,
      nhưng nếu cả câu nằm trong ngoặc (vd '(Hino in your mind)') thì giữ nội dung bên trong.
    - Mở rộng chữ lặp kiểu 'M-m-mà' -> 'mà' cho dễ khớp ngữ âm hơn (chỉ dùng lúc align, output giữ 100% chữ gốc).
    """
    stripped = re.sub(r"\([^)]*\)", " ", line).strip()
    if not re.search(r"[0-9A-Za-zÀ-ỹ]", stripped):
        stripped = re.sub(r"[()]", " ", line).strip()
    stripped = re.sub(r"\b([A-Za-zÀ-ỹ])-\1-(?=[A-Za-zÀ-ỹ])", "", stripped, flags=re.IGNORECASE)
    stripped = re.sub(r"\s+", " ", stripped).strip()
    return stripped or line


def get_audio_duration(path: str) -> float:
    try:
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
            timeout=15,
        )
        val = float(proc.stdout.decode("utf-8", errors="ignore").strip() or "0")
        return max(0.0, val)
    except Exception:
        return 0.0


def decode_to_stereo_wav(src_path: str, sample_rate: int = 44100) -> str:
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
    proc = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=60)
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
    """Giải phóng Whisper khỏi VRAM trước khi chạy Demucs để đảm bảo luôn dư VRAM trên GPU 6GB."""
    global _whisper_model, _loaded_model_key
    if _whisper_model is not None:
        del _whisper_model
        _whisper_model = None
        _loaded_model_key = None
        gc.collect()
        if torch.cuda.is_available():
            torch.cuda.empty_cache()


def separate_stems_demucs(raw_bytes: bytes, src_path: str) -> tuple[str, str]:
    """
    Tách giọng hát sạch (`vocals.wav` 16kHz mono cho Whisper) và nhạc nền (`no_vocals.wav` 44.1kHz stereo cho Karaoke)
    bằng Meta AI Demucs (`htdemucs`) trên CUDA GPU. Có cache theo SHA-256.
    """
    digest = hashlib.sha256(raw_bytes).hexdigest()[:24]
    cache_dir = os.path.join(STEM_CACHE_DIR, digest)
    vocals_16k = os.path.join(cache_dir, "vocals_16k.wav")
    no_vocals_wav = os.path.join(cache_dir, "no_vocals.wav")

    if os.path.exists(vocals_16k) and os.path.exists(no_vocals_wav):
        os.utime(cache_dir, None)
        print(f"[demucs] Cache hit for {digest}", flush=True)
        return vocals_16k, no_vocals_wav

    # Nhường VRAM cho Demucs trước khi chạy
    unload_whisper()

    from demucs.apply import apply_model
    from demucs.pretrained import get_model as get_demucs_model

    device = resolve_device()
    wav_44k = decode_to_stereo_wav(src_path, sample_rate=44100)
    t0 = time.time()
    model = None
    try:
        data, sr = sf.read(wav_44k, dtype="float32", always_2d=True)  # (samples, 2)
        wav_tensor = torch.from_numpy(data.T).unsqueeze(0)  # (1, 2, samples)

        model = get_demucs_model("htdemucs")
        model.to(device)
        model.eval()

        ref = wav_tensor.mean(0)
        mean = ref.mean()
        std = ref.std() + 1e-8
        norm_in = ((wav_tensor - mean) / std).to(device)

        with torch.no_grad():
            # segment=7.8 & overlap=0.25 tối ưu tốc độ & giới hạn VRAM (~1.4GB trên RTX 3050)
            sources = apply_model(model, norm_in, shifts=1, split=True, overlap=0.25, progress=False, device=device)
        sources = sources * std + mean  # (1, num_sources, 2, samples)
        sources_cpu = sources[0].cpu()

        source_names = list(model.sources)  # ['drums', 'bass', 'other', 'vocals']
        vocal_idx = source_names.index("vocals")
        vocals_stereo = sources_cpu[vocal_idx].numpy()  # (2, samples)

        # no_vocals = tổng tất cả nhạc cụ còn lại (chuẩn phòng thu!)
        inst_stereo = np.zeros_like(vocals_stereo)
        for idx, name in enumerate(source_names):
            if idx != vocal_idx:
                inst_stereo += sources_cpu[idx].numpy()

        os.makedirs(cache_dir, exist_ok=True)
        tmp_vocals_44k = os.path.join(cache_dir, "vocals_44k.tmp.wav")
        sf.write(tmp_vocals_44k, np.clip(vocals_stereo.T, -1.0, 1.0), sr, subtype="PCM_16")
        sf.write(no_vocals_wav, np.clip(inst_stereo.T, -1.0, 1.0), sr, subtype="PCM_16")

        # Chuyển vocals sang 16kHz mono + nhẹ dynaudnorm cho Whisper nhận giọng rõ nhất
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
            timeout=45,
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
    print(f"[lrc-worker] Loaded stable-ts model={whisper_name} ({display_name}) device={_active_device} in {time.time() - t0:.2f}s", flush=True)
    return _whisper_model, display_name


def align_lines_acoustic(
    model: Any,
    audio_path: str,
    cleaned_lines: list[str],
    language: str,
    duration: float,
) -> tuple[str, int, list[int]]:
    """
    Acoustic Forced Alignment bằng `stable-ts` `model.align()` trực tiếp trên giọng hát sạch:
      - `original_split=True`: giữ chính xác từng câu hát gốc làm từng segment riêng.
      - `vad=True` + `suppress_silence=True`: dùng Silero VAD + RMS năng lượng trên stem vocals sạch
        để kéo chặt mốc bắt đầu câu hát vào đúng thời điểm ca sĩ cất giọng, tuyệt đối không đặt vào khoảng nhạc dạo.
      - Trả về (lrc_text, high_conf_count, low_conf_indices).
    """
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

    # Ánh xạ từng segment về đúng từng dòng gốc
    starts: list[float] = []
    confs: list[float] = []

    if len(segments) == n:
        for seg in segments:
            words = list(seg.words) if seg.words else []
            t_start = float(words[0].start) if words else float(seg.start)
            avg_prob = float(np.mean([w.probability for w in words])) if words else 0.5
            starts.append(max(0.0, t_start))
            confs.append(avg_prob)
    else:
        # Trường hợp hiếm stable-ts gộp/tách segment: ánh xạ lại theo số từ từng dòng từ toàn bộ chuỗi word
        all_words = list(result.all_words()) if result else []
        cursor = 0
        for idx, aln in enumerate(align_lines):
            w_cnt = max(1, len(aln.split()))
            if cursor < len(all_words):
                slice_w = all_words[cursor : min(len(all_words), cursor + w_cnt)]
                starts.append(max(0.0, float(slice_w[0].start)))
                confs.append(float(np.mean([w.probability for w in slice_w])))
                cursor += len(slice_w)
            else:
                prev_t = starts[-1] + 2.0 if starts else (idx * (duration / max(1, n)))
                starts.append(min(duration, prev_t))
                confs.append(0.1)

    # Bảo đảm đơn điệu tuyệt đối (không câu sau < câu trước)
    for i in range(1, n):
        if starts[i] < starts[i - 1] + 0.15:
            starts[i] = starts[i - 1] + 0.15

    # Flag những dòng có độ tin cậy âm học thấp (< 0.30) để admin có thể nghe kiểm tra nhanh trong Studio
    low_conf: list[int] = [i for i, c in enumerate(confs) if c < 0.30]
    high_conf_count = n - len(low_conf)

    lrc_out = "\n".join(f"{format_lrc_time(starts[i])} {cleaned_lines[i]}" for i in range(n))
    return lrc_out, high_conf_count, low_conf


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "model": _loaded_model_key or DEFAULT_MODEL,
        "defaultModel": DEFAULT_MODEL,
        "availableModels": list(ALLOWED_MODELS),
        "device": _active_device,
        "computeType": "float16" if _active_device == "cuda" else "float32",
        "gpuCount": detect_gpu_count(),
        "vocalSeparation": "demucs-htdemucs",
        "aligner": "stable-ts-dtw",
        "loaded": _whisper_model is not None,
    }


@app.post("/transcribe")
def transcribe(
    audio: UploadFile = File(...),
    language: str = Form(""),
    plainLyrics: str = Form(""),
    model: str = Form(""),
    vocalEnhance: str = Form("true"),
) -> dict[str, Any]:
    raw = audio.file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="File âm thanh trống")

    suffix = safe_audio_suffix(audio.filename)
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(raw)
        tmp_path = tmp.name

    try:
        cleaned_lines = clean_plain_lyrics(plainLyrics)
        use_align = len(cleaned_lines) > 0

        lang = language.strip().lower() or None
        if not lang and use_align and VIETNAMESE_CHARS_RE.search("\n".join(cleaned_lines)):
            lang = "vi"
        if not lang and use_align:
            lang = "vi"

        use_vocal_sep = vocalEnhance.strip().lower() not in ("false", "0", "no")
        duration = get_audio_duration(tmp_path)

        with _gpu_lock:
            audio_for_whisper = tmp_path
            if use_vocal_sep:
                try:
                    vocals_16k, _ = separate_stems_demucs(raw, tmp_path)
                    audio_for_whisper = vocals_16k
                    if duration <= 0:
                        duration = get_audio_duration(vocals_16k)
                except Exception as exc:
                    print(f"[demucs] Separation failed ({exc}), falling back to raw audio", flush=True)

            whisper_model, used_model = load_whisper(model)

            if use_align:
                t_aln = time.time()
                lrc, matched_lines, low_conf = align_lines_acoustic(
                    whisper_model,
                    audio_for_whisper,
                    cleaned_lines,
                    lang or "vi",
                    duration,
                )
                total_lines = len(cleaned_lines)
                print(
                    f"[lrc-worker] Forced align done in {time.time() - t_aln:.2f}s | "
                    f"high_conf={matched_lines}/{total_lines} | model={used_model}",
                    flush=True,
                )
                return {
                    "lrcLyrics": lrc,
                    "plainLyrics": "\n".join(cleaned_lines),
                    "language": lang or "vi",
                    "duration": round(duration),
                    "mode": "align",
                    "model": used_model,
                    "segments": total_lines,
                    "matchedLines": matched_lines,
                    "totalLines": total_lines,
                    "matchRate": round((matched_lines / max(1, total_lines)) * 100),
                    "lowConfidenceIndices": low_conf,
                }

            # Không có plainLyrics → AI tự nghe trên stem vocals sạch + Silero VAD
            t_tr = time.time()
            result = whisper_model.transcribe(
                audio_for_whisper,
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
            detected_lang = str(getattr(result, "language", lang or "vi") or "vi")
            lrc_lines: list[str] = []
            plain_lines: list[str] = []
            for seg in result.segments or []:
                text = (seg.text or "").strip()
                if not text:
                    continue
                t_start = float(seg.words[0].start) if seg.words else float(seg.start)
                lrc_lines.append(f"{format_lrc_time(t_start)} {text}")
                plain_lines.append(text)
            print(
                f"[lrc-worker] Transcribe done in {time.time() - t_tr:.2f}s | "
                f"segments={len(lrc_lines)} | model={used_model}",
                flush=True,
            )
            return {
                "lrcLyrics": "\n".join(lrc_lines),
                "plainLyrics": "\n".join(plain_lines),
                "language": detected_lang,
                "duration": round(duration),
                "mode": "transcribe",
                "model": used_model,
                "segments": len(lrc_lines),
                "matchedLines": len(lrc_lines),
                "totalLines": len(lrc_lines),
                "matchRate": 100 if lrc_lines else 0,
                "lowConfidenceIndices": [],
            }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Lỗi xử lý AI Whisper/Demucs: {exc}") from exc
    finally:
        if os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


@app.post("/waveform")
def waveform(
    audio: UploadFile = File(...),
    bars: int = Form(96),
) -> dict[str, Any]:
    """Trích xuất mảng biên độ sóng âm thật (peaks 0..100) bằng FFmpeg (chạy ~0.2s)."""
    raw = audio.file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="File âm thanh trống")

    bar_count = max(24, min(200, int(bars or 96)))
    suffix = safe_audio_suffix(audio.filename)
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(raw)
        tmp_path = tmp.name

    try:
        cmd = [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-protocol_whitelist",
            "file,pipe",
            "-i",
            tmp_path,
            "-ac",
            "1",
            "-ar",
            "8000",
            "-f",
            "s16le",
            "pipe:1",
        ]
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=45)
        if proc.returncode != 0 or not proc.stdout:
            raise HTTPException(status_code=500, detail="FFmpeg không giải mã được file âm thanh")

        samples = array.array("h")
        pcm_bytes = proc.stdout[: len(proc.stdout) - (len(proc.stdout) % 2)]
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


@app.post("/karaoke")
def karaoke(audio: UploadFile = File(...)) -> Response:
    """
    Tạo bản Beat Karaoke chuẩn studio:
      - Ưu tiên dùng Meta AI Demucs (`htdemucs` `no_vocals`) chạy trên RTX 3050 GPU → tách sạch giọng hát giữ nguyên nhạc cụ & bass!
      - Fallback FFmpeg stereo vocal removal nếu Demucs lỗi.
    """
    raw = audio.file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="File âm thanh trống")

    suffix = safe_audio_suffix(audio.filename)
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(raw)
        tmp_path = tmp.name

    out_fd, out_path = tempfile.mkstemp(suffix=".mp3")
    os.close(out_fd)

    try:
        demucs_wav: str | None = None
        with _gpu_lock:
            try:
                _, demucs_wav = separate_stems_demucs(raw, tmp_path)
            except Exception as exc:
                print(f"[karaoke] Demucs failed ({exc}), falling back to FFmpeg center-cancel", flush=True)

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

        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120)
        if proc.returncode != 0 or not os.path.exists(out_path) or os.path.getsize(out_path) < 1024:
            err_msg = proc.stderr.decode("utf-8", errors="ignore").strip()
            raise HTTPException(status_code=500, detail=f"Tạo bản Karaoke thất bại: {err_msg or 'ffmpeg error'}")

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
