# TranscriptiBuddy

Local, private audio & video transcription web app built in small working stages.

## Current Status: Stage 2 (English, Filipino & Cebuano Engines + Language Picker)
- Upload any audio or video file (`ffmpeg` normalizes it to 16 kHz mono WAV).
- **Auto / English / Filipino (Tagalog)**: Transcribes locally on CPU with [`SYSTRAN/faster-whisper`](https://github.com/SYSTRAN/faster-whisper) (`v1.2.1`, `small` INT8 + Silero VAD).
- **Cebuano / Bisaya (`ceb`)**: Transcribes locally on CPU with Meta's `omniASR_CTC_1B_v2` (from [`facebookresearch/omnilingual-asr`](https://github.com/facebookresearch/omnilingual-asr), Apache-2.0) via its INT8 ONNX export ([`OpenVoiceOS/omnilingual-asr-ctc-1b-onnx`](https://huggingface.co/OpenVoiceOS/omnilingual-asr-ctc-1b-onnx), 1.0 GB), chunked into timestamped segments via Silero VAD and decoded with a **Cebuano + English lexicon-guided CTC prefix beam search** (~65k unigrams, ~64k Cebuano bigrams).
- Displays language, speed stats, and timestamped segments.

Upcoming stages:
- **Stage 3**: SQLite persistence, single-worker background job queue with live progress, and in-browser recording.
- **Stage 4**: Timestamp-synced media player, inline segment editing, and transcript download.

## Prerequisites
- Python 3.10+ (tested on Python 3.14.4)
- Node.js 20+ (tested on Node v22.22.1)
- `ffmpeg` and `ffprobe` on `PATH`

## Install

```bash
# Backend (pinned dependencies)
python3 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt

# Frontend (pinned dependencies)
cd frontend && npm ci && npm run build && cd ..
```

## Run

### Single-server mode (serves built UI + API)
```bash
PYTHONPATH=backend backend/.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8001
```
Open `http://127.0.0.1:8001`.

### Development mode (hot-reloading frontend + backend)
Terminal 1 (backend):
```bash
PYTHONPATH=backend backend/.venv/bin/uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```
Terminal 2 (frontend):
```bash
cd frontend && npm run dev
```
Open `http://localhost:5173`.

Optional environment variables:
- `WHISPER_MODEL` (default: `small`; alternatives: `base`, `medium`)
- `WHISPER_COMPUTE_TYPE` (default: `int8`)
- `WHISPER_CPU_THREADS` (default: CPU thread count)
- `OMNILINGUAL_REPO` (default: `OpenVoiceOS/omnilingual-asr-ctc-1b-onnx`; faster alternative: `OpenVoiceOS/omnilingual-asr-ctc-300m-onnx`)
- `OMNILINGUAL_QUANT` (default: `int8`; alternative: `fp32`)

## Test Stage 2

```bash
# 1. Check health & engines
curl -s http://127.0.0.1:8001/api/health

# 2. Transcribe Cebuano / Bisaya audio or video
curl -s -X POST http://127.0.0.1:8001/api/transcribe \
  -F "language=ceb" \
  -F "file=@/path/to/cebuano_sample.mp3"

# 3. Transcribe English or Filipino / Tagalog
curl -s -X POST http://127.0.0.1:8001/api/transcribe \
  -F "language=tl" \
  -F "file=@/path/to/tagalog_sample.mp3"
```

## Third-Party Dependencies & Licenses
- [`SYSTRAN/faster-whisper`](https://github.com/SYSTRAN/faster-whisper) (`v1.2.1`) — MIT License
- Official Whisper CTranslate2 model weights (`Systran/faster-whisper-*`) — MIT License
- Silero VAD (bundled with `faster-whisper`) — MIT License
- Meta Platforms, Inc. — [`facebookresearch/omnilingual-asr`](https://github.com/facebookresearch/omnilingual-asr) (`omniASR_CTC_1B_v2`), ONNX conversion redistributed via [`OpenVoiceOS/omnilingual-asr-ctc-1b-onnx`](https://huggingface.co/OpenVoiceOS/omnilingual-asr-ctc-1b-onnx) — Apache-2.0 License
- Cebuano + English Lexicon Sources: [`jfernandez/cebuano-filipino-sentences`](https://huggingface.co/datasets/jfernandez/cebuano-filipino-sentences) (`CC0-1.0` Public Domain) and [`hermitdave/FrequencyWords`](https://github.com/hermitdave/FrequencyWords) `en_50k.txt` (MIT License)
- No upstream repository source code is copied into this repository; all runtime engines are installed as pinned dependencies.
