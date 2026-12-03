# TranscriptiBuddy

Local, private audio & video transcription web app built in small working stages.

## Current Status: Stage 1 (Minimal Single-File Upload & Transcription)
- Upload any audio or video file (`ffmpeg` normalizes it to 16 kHz mono WAV).
- Transcribes locally on CPU with [`SYSTRAN/faster-whisper`](https://github.com/SYSTRAN/faster-whisper) (`v1.2.1`, INT8 + Silero VAD).
- Displays detected language, speed stats, and timestamped segments.

Upcoming stages:
- **Stage 2**: Cebuano engine (`omniASR_CTC_300M_v2` INT8 ONNX + Silero VAD) & language picker (Auto / English / Filipino / Cebuano).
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

### Single-server mode (serves built UI + API on port 8000)
```bash
PYTHONPATH=backend backend/.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
```
Open `http://127.0.0.1:8000`.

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

## Test Stage 1

```bash
# 1. Check health endpoint
curl -s http://127.0.0.1:8000/api/health

# 2. Transcribe a sample audio/video file
curl -s -X POST http://127.0.0.1:8000/api/transcribe \
  -F "file=@/path/to/sample.wav"
```

## Third-Party Dependencies & Licenses
- [`SYSTRAN/faster-whisper`](https://github.com/SYSTRAN/faster-whisper) (`v1.2.1`) — MIT License
- Official Whisper CTranslate2 model weights (`Systran/faster-whisper-*`) — MIT License
- Silero VAD (bundled with `faster-whisper`) — MIT License
- No upstream repository source code is copied into this repository; all engines are installed as pinned dependencies.
