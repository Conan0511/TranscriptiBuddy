import shutil
import tempfile
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.engines.whisper_engine import WhisperEngine
from app.media import MediaProcessingError, convert_to_wav_16k_mono

PROJECT_ROOT = Path(__file__).resolve().parents[2]
FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"

app = FastAPI(title="TranscriptiBuddy", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

engine = WhisperEngine(download_root=PROJECT_ROOT / "data" / "models" / "whisper")


@app.get("/api/health")
def health() -> dict:
    return {
        "status": "ok",
        "stage": 1,
        "engine": f"faster-whisper/{engine.model_size}",
        "compute_type": engine.compute_type,
        "cpu_threads": engine.cpu_threads,
    }


@app.post("/api/transcribe")
def transcribe_file(file: UploadFile = File(...)) -> dict:
    if not file.filename:
        raise HTTPException(status_code=400, detail="Missing file name.")

    suffix = Path(file.filename).suffix or ".bin"
    with tempfile.TemporaryDirectory(prefix="tbuddy_") as tmpdir:
        tmp_path = Path(tmpdir)
        raw_path = tmp_path / f"upload{suffix}"
        wav_path = tmp_path / "audio_16k.wav"

        with raw_path.open("wb") as out:
            shutil.copyfileobj(file.file, out)

        if raw_path.stat().st_size == 0:
            raise HTTPException(status_code=400, detail="Uploaded file is empty.")

        try:
            duration = convert_to_wav_16k_mono(raw_path, wav_path)
        except MediaProcessingError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        if duration <= 0.0:
            raise HTTPException(status_code=400, detail="Audio stream has zero duration.")

        result = engine.transcribe(wav_path)
        payload = result.to_dict()
        payload["filename"] = file.filename
        if payload["duration_seconds"] <= 0:
            payload["duration_seconds"] = round(duration, 2)
        return payload


if FRONTEND_DIST.is_dir():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="frontend")
