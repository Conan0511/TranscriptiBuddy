from contextlib import asynccontextmanager
import shutil
import tempfile
import uuid
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from app.db import Database
from app.engines.buzz_cebuano_engine import BuzzCebuanoEngine
from app.engines.cebuano_engine import CebuanoEngine
from app.engines.whisper_engine import WhisperEngine
from app.media import MediaProcessingError, convert_to_wav_16k_mono, detect_media_kind
from app.worker import TranscriptionWorker

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = PROJECT_ROOT / "data"
MEDIA_DIR = DATA_DIR / "media"
FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"

SUPPORTED_LANGUAGES = {
    "multilingual": "Multilingual — Cebuano + English + Filipino (High Accuracy)",
    "en": "English (High Accuracy — large-v3-turbo)",
    "tl": "Filipino / Tagalog (High Accuracy — large-v3-turbo)",
    "auto": "Mixed English + Filipino (High Accuracy — large-v3-turbo)",
    "ceb_accurate": "Cebuano / Bisaya (High Accuracy — BuzzASR)",
    "ceb_fast": "Cebuano / Bisaya (Fast — OmniASR 1B)",
}

db = Database(DATA_DIR / "transcriptibuddy.db")
whisper_engine = WhisperEngine(download_root=DATA_DIR / "models" / "whisper")
buzz_cebuano_engine = BuzzCebuanoEngine(
    model_dir=DATA_DIR / "models" / "buzzasr-cebuano-ct2"
)
omni_cebuano_engine = CebuanoEngine(
    download_root=DATA_DIR / "models" / "omnilingual",
    lexicon_dir=DATA_DIR / "lexicon",
)
worker = TranscriptionWorker(
    db=db,
    whisper_engine=whisper_engine,
    buzz_cebuano_engine=buzz_cebuano_engine,
    omni_cebuano_engine=omni_cebuano_engine,
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    MEDIA_DIR.mkdir(parents=True, exist_ok=True)
    worker.start()
    yield
    worker.shutdown()


app = FastAPI(title="TranscriptiBuddy", version="1.0.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class SegmentUpdateRequest(BaseModel):
    text: str


def _normalize_language(language: str) -> str:
    key = language.strip().lower()
    if key == "ceb":
        return "ceb_accurate" if buzz_cebuano_engine.is_available else "ceb_fast"
    if key not in SUPPORTED_LANGUAGES:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported language '{language}'. Choose one of: {', '.join(SUPPORTED_LANGUAGES)}",
        )
    return key


def _format_timestamp(seconds: float) -> str:
    total = max(0, int(seconds))
    hrs = total // 3600
    mins = (total % 3600) // 60
    secs = total % 60
    return f"{hrs:02d}:{mins:02d}:{secs:02d}" if hrs > 0 else f"{mins:02d}:{secs:02d}"


@app.get("/api/health")
def health() -> dict:
    return {
        "status": "ok",
        "stage": 4,
        "engines": {
            "whisper": f"faster-whisper/{whisper_engine.model_size} ({whisper_engine.compute_type})",
            "cebuano_accurate": {
                "model": buzz_cebuano_engine.model_label,
                "available": buzz_cebuano_engine.is_available,
            },
            "cebuano_fast": omni_cebuano_engine.model_label,
        },
        "languages": SUPPORTED_LANGUAGES,
        "cpu_threads": whisper_engine.cpu_threads,
    }


@app.get("/api/jobs")
def list_jobs() -> dict:
    return {"jobs": db.list_jobs()}


@app.post("/api/jobs", status_code=202)
def create_job(
    file: UploadFile = File(...),
    language: str = Form("multilingual"),
) -> dict:
    if not file.filename:
        raise HTTPException(status_code=400, detail="Missing file name.")

    lang_key = _normalize_language(language)
    if lang_key in ("multilingual", "ceb_accurate") and not buzz_cebuano_engine.is_available:
        raise HTTPException(
            status_code=503,
            detail=(
                "High-Accuracy Cebuano / Multilingual model is not converted yet. "
                "Run 'bash backend/scripts/convert_buzzasr_cebuano.sh' or pick another mode."
            ),
        )

    job_id = uuid.uuid4().hex
    safe_name = Path(file.filename).name
    suffix = Path(safe_name).suffix or ".webm"
    job_dir = MEDIA_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    media_path = job_dir / f"source{suffix}"

    with media_path.open("wb") as out:
        shutil.copyfileobj(file.file, out)

    if media_path.stat().st_size == 0:
        shutil.rmtree(job_dir, ignore_errors=True)
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    media_kind, media_mime = detect_media_kind(safe_name, file.content_type)
    job = db.create_job(
        job_id=job_id,
        filename=safe_name,
        media_path=str(media_path),
        media_kind=media_kind,
        media_mime=media_mime,
        language=lang_key,
    )
    worker.enqueue(job_id)
    return job


@app.get("/api/jobs/{job_id}")
def get_job(job_id: str) -> dict:
    job = db.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found.")
    return job


@app.api_route("/api/jobs/{job_id}/media", methods=["GET", "HEAD"])
def get_job_media(job_id: str):
    info = db.get_job_media(job_id)
    if info is None:
        raise HTTPException(status_code=404, detail="Job not found.")
    media_path, media_mime, filename = info
    if not media_path.is_file():
        raise HTTPException(status_code=404, detail="Media file not found on disk.")
    return FileResponse(path=str(media_path), media_type=media_mime, filename=filename)


@app.patch("/api/jobs/{job_id}/segments/{segment_id}")
def update_segment(
    job_id: str, segment_id: int, body: SegmentUpdateRequest
) -> dict:
    updated = db.update_segment_text(job_id, segment_id, body.text)
    if updated is None:
        raise HTTPException(status_code=404, detail="Segment not found.")
    return updated


@app.get("/api/jobs/{job_id}/download")
def download_transcript(
    job_id: str,
    timestamps: bool = Query(True),
):
    job = db.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found.")
    if job["status"] != "completed":
        raise HTTPException(status_code=409, detail="Transcription is not completed yet.")

    segments = job["segments"]
    if timestamps:
        lines = [
            f"[{_format_timestamp(s['start'])} - {_format_timestamp(s['end'])}] {s['text']}"
            for s in segments
        ]
        body = "\n".join(lines) + ("\n" if lines else "")
    else:
        body = "\n\n".join(s["text"] for s in segments if s["text"]) + (
            "\n" if segments else ""
        )

    stem = Path(job["filename"]).stem or "transcript"
    suffix = "_timestamps.txt" if timestamps else ".txt"
    safe_dl = f"{stem}{suffix}".replace('"', "")
    return PlainTextResponse(
        content=body,
        headers={"Content-Disposition": f'attachment; filename="{safe_dl}"'},
    )


@app.delete("/api/jobs/{job_id}")
def delete_job(job_id: str) -> dict:
    media_path = db.delete_job(job_id)
    if media_path is None:
        raise HTTPException(status_code=404, detail="Job not found.")
    if media_path.parent.is_dir() and media_path.parent.parent == MEDIA_DIR:
        shutil.rmtree(media_path.parent, ignore_errors=True)
    return {"deleted": job_id}


@app.post("/api/transcribe")
def transcribe_file_sync(
    file: UploadFile = File(...),
    language: str = Form("auto"),
) -> dict:
    """Synchronous single-file endpoint retained for simple CLI / curl testing."""
    if not file.filename:
        raise HTTPException(status_code=400, detail="Missing file name.")

    lang_key = _normalize_language(language)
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

        result = worker.run_engine(wav_path, lang_key)
        payload = result.to_dict()
        payload["filename"] = file.filename
        if payload["duration_seconds"] <= 0:
            payload["duration_seconds"] = round(duration, 2)
        return payload


if FRONTEND_DIST.is_dir():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="frontend")
