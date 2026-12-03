# TranscriptiBuddy

Local, private audio & video transcription web app for **English**, **Filipino / Tagalog**, and **Cebuano / Bisaya**, built to run completely offline on a CPU-only laptop.

## Features
- **Upload or Record**: Upload any audio/video file or record audio/video directly in the browser (`MediaRecorder`).
- **Multi-Engine High-Accuracy Language Support**:
  - **Multilingual (Cebuano + English + Filipino) & Cebuano High Accuracy**: [`BuzzASR/cebuano`](https://huggingface.co/BuzzASR/cebuano) (MIT, EMNLP 2026 — `whisper-large-v3` fine-tuned for Cebuano, converted to CTranslate2 INT8) with per-window `multilingual=True` code-switching and Silero VAD timestamps.
  - **English, Filipino / Tagalog & Mixed EN+FIL (High Accuracy)**: [`SYSTRAN/faster-whisper`](https://github.com/SYSTRAN/faster-whisper) (`v1.2.1`) running `large-v3-turbo` (`mobiuslabsgmbh/faster-whisper-large-v3-turbo`, MIT, INT8) with Silero VAD and per-window `multilingual=True` for mixed EN+FIL.
  - **Cebuano / Bisaya (Fast)**: Meta's `omniASR_CTC_1B_v2` (Apache-2.0, via [`OpenVoiceOS/omnilingual-asr-ctc-1b-onnx`](https://huggingface.co/OpenVoiceOS/omnilingual-asr-ctc-1b-onnx)) with Silero VAD chunking and a 65k-word Cebuano + English lexicon CTC beam search.
  - **Automatic RAM Management**: Only one heavy model stays resident in memory at a time when switching engines.
- **Background Job Queue & Persistence**: Single-worker SQLite-backed queue with live `%` progress tracking so 5–60 minute files never time out.
- **Synced Player, Inline Editing & Download**: Click any timestamp to jump playback, click any segment to edit and save to SQLite, and download as plain `.txt` (with or without timestamps).

## Prerequisites
- Python 3.10+ (tested on Python 3.14.4)
- Node.js 20+ (tested on Node v22.22.1)
- `ffmpeg` and `ffprobe` on `PATH`

## Install

```bash
# 1. Backend (pinned dependencies)
python3 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt

# 2. Frontend (pinned dependencies)
cd frontend && npm ci && npm run build && cd ..

# 3. One-time high-accuracy Cebuano model setup (converts BuzzASR/cebuano to CTranslate2 INT8)
bash backend/scripts/convert_buzzasr_cebuano.sh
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
- `WHISPER_MODEL` (default: `large-v3-turbo`; faster alternatives: `small`, `base`, `medium`)
- `WHISPER_COMPUTE_TYPE` (default: `int8`)
- `WHISPER_CPU_THREADS` (default: CPU thread count)
- `BUZZASR_CEBUANO_DIR` (default: `data/models/buzzasr-cebuano-ct2`)
- `OMNILINGUAL_REPO` (default: `OpenVoiceOS/omnilingual-asr-ctc-1b-onnx`; faster alternative: `OpenVoiceOS/omnilingual-asr-ctc-300m-onnx`)
- `OMNILINGUAL_QUANT` (default: `int8`; alternative: `fp32`)

## Test via API

```bash
# 1. Health & engines
curl -s http://127.0.0.1:8001/api/health

# 2. Enqueue a transcription job (ceb_accurate, ceb_fast, auto, en, tl)
curl -s -X POST http://127.0.0.1:8001/api/jobs \
  -F "language=ceb_accurate" \
  -F "file=@/path/to/sample.mp3"

# 3. Poll status & segments
curl -s http://127.0.0.1:8001/api/jobs/<JOB_ID>

# 4. Download transcript (.txt with timestamps)
curl -s "http://127.0.0.1:8001/api/jobs/<JOB_ID>/download?timestamps=true"
```

## Third-Party Dependencies & Licenses
- [`SYSTRAN/faster-whisper`](https://github.com/SYSTRAN/faster-whisper) (`v1.2.1`) — MIT License
- Official Whisper CTranslate2 model weights (`Systran/faster-whisper-*`) — MIT License
- Silero VAD (bundled with `faster-whisper`) — MIT License
- [`BuzzASR/cebuano`](https://huggingface.co/BuzzASR/cebuano) (EMNLP 2026, fine-tuned from `openai/whisper-large-v3`) — MIT License
- Meta Platforms, Inc. — [`facebookresearch/omnilingual-asr`](https://github.com/facebookresearch/omnilingual-asr) (`omniASR_CTC_1B_v2`), ONNX conversion redistributed via [`OpenVoiceOS/omnilingual-asr-ctc-1b-onnx`](https://huggingface.co/OpenVoiceOS/omnilingual-asr-ctc-1b-onnx) — Apache-2.0 License
- Cebuano + English Lexicon Sources: [`jfernandez/cebuano-filipino-sentences`](https://huggingface.co/datasets/jfernandez/cebuano-filipino-sentences) (`CC0-1.0` Public Domain) and [`hermitdave/FrequencyWords`](https://github.com/hermitdave/FrequencyWords) `en_50k.txt` (MIT License)
- No upstream repository source code is copied into this repository; all runtime engines are installed as pinned dependencies.
