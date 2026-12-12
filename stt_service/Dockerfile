# syntax=docker/dockerfile:1

FROM python:3.11-slim

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
  && rm -rf /var/lib/apt/lists/*

RUN useradd --create-home --shell /bin/bash morii \
  && mkdir -p /app/models/huggingface \
  && chown -R morii:morii /app

COPY stt_service/requirements.txt ./stt_service/requirements.txt
RUN pip install --no-cache-dir -r stt_service/requirements.txt

COPY --chown=morii:morii stt_service ./stt_service

ENV STT_HOST=0.0.0.0 \
    STT_PORT=8765 \
    STT_DEVICE=cpu \
    STT_MODEL=small \
    STT_ALLOW_MODEL_DOWNLOAD=false \
    STT_UNLOAD_AFTER_USE=false \
    HF_HOME=/app/models/huggingface

USER morii

EXPOSE 8765

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=4 \
  CMD python -c "import os,urllib.request; urllib.request.urlopen('http://127.0.0.1:'+os.getenv('STT_PORT','8765')+'/health', timeout=3)"

CMD ["python", "stt_service/server.py"]
