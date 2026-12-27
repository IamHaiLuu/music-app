# syntax=docker/dockerfile:1.7
# ============================================================
# Studio AI LRC & Karaoke Worker (GPU CUDA + CPU fallback)
#   - Demucs (htdemucs): tách giọng hát sạch (vocals) + beat không lời (no_vocals)
#   - stable-ts + OpenAI Whisper (turbo / medium / small):
#       * Acoustic Forced Alignment (Cross-Attention DTW + Silero VAD + Silence Suppression)
#       * Không còn ảo giác nhạc dạo, bám chính xác từng nhịp câu hát tiếng Việt
# Tất cả model được cache bền vững trong volume /root/.cache
# ============================================================
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    TORCH_HOME=/root/.cache/torch \
    HF_HOME=/root/.cache/huggingface \
    XDG_CACHE_HOME=/root/.cache \
    WHISPER_MODEL=large-v3-turbo \
    WHISPER_DEVICE=auto \
    WHISPER_CPU_THREADS=4

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg curl libsndfile1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ARG PYTORCH_INDEX_URL=https://download.pytorch.org/whl/cpu

# Cài PyTorch + Torchaudio (mặc định CPU gọn nhẹ cho CI & máy thường; docker-compose.gpu.yml truyền cu124)
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install --no-cache-dir \
    torch==2.5.1 torchaudio==2.5.1 \
    --index-url ${PYTORCH_INDEX_URL}

COPY lrc-worker/requirements.txt ./
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install --no-cache-dir -r requirements.txt

COPY lrc-worker/app.py lrc-worker/ctc_aligner.py ./
COPY lrc-worker/eval ./eval

EXPOSE 8000
HEALTHCHECK --interval=20s --timeout=5s --start-period=25s --retries=5 \
    CMD curl -fs http://127.0.0.1:8000/health >/dev/null || exit 1

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
