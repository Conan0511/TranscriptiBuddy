import logging
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from app.db import Database
from app.engines.base import ProgressCallback, TranscriptionResult
from app.engines.buzz_cebuano_engine import BuzzCebuanoEngine
from app.engines.cebuano_engine import CebuanoEngine
from app.engines.whisper_engine import WhisperEngine
from app.media import MediaProcessingError, convert_to_wav_16k_mono

logger = logging.getLogger(__name__)


class TranscriptionWorker:
    """Single-worker background queue backed by SQLite so CPU-bound transcription
    jobs run sequentially without starving the laptop or timing out HTTP requests.

    Keeps only one heavy model loaded in RAM at a time so switching between
    large-v3-turbo, BuzzASR/cebuano, and omniASR-1B never overflows laptop RAM.
    """

    def __init__(
        self,
        db: Database,
        whisper_engine: WhisperEngine,
        buzz_cebuano_engine: BuzzCebuanoEngine,
        omni_cebuano_engine: CebuanoEngine,
    ) -> None:
        self.db = db
        self.whisper_engine = whisper_engine
        self.buzz_cebuano_engine = buzz_cebuano_engine
        self.omni_cebuano_engine = omni_cebuano_engine
        self._active_engine_key: str | None = None
        self._executor = ThreadPoolExecutor(
            max_workers=1, thread_name_prefix="tbuddy-worker"
        )

    def start(self) -> None:
        pending_ids = self.db.requeue_interrupted_jobs()
        for jid in pending_ids:
            self.enqueue(jid)

    def shutdown(self) -> None:
        self._executor.shutdown(wait=False, cancel_futures=True)

    def enqueue(self, job_id: str) -> None:
        self._executor.submit(self._run_job, job_id)

    def _activate_engine(self, target_key: str) -> None:
        if self._active_engine_key == target_key:
            return
        if self._active_engine_key == "whisper":
            self.whisper_engine.unload()
        elif self._active_engine_key == "buzz":
            self.buzz_cebuano_engine.unload()
        elif self._active_engine_key == "omni":
            self.omni_cebuano_engine.unload()
        self._active_engine_key = target_key

    def run_engine(
        self,
        wav_path: Path,
        language: str,
        on_progress: ProgressCallback | None = None,
    ) -> TranscriptionResult:
        if language in ("multilingual", "ceb_accurate"):
            self._activate_engine("buzz")
            return self.buzz_cebuano_engine.transcribe(
                wav_path, language=language, on_progress=on_progress
            )
        if language in ("ceb_fast", "ceb"):
            self._activate_engine("omni")
            return self.omni_cebuano_engine.transcribe(
                wav_path, language="ceb", on_progress=on_progress
            )
        self._activate_engine("whisper")
        if language == "auto":
            return self.whisper_engine.transcribe(
                wav_path,
                language=None,
                on_progress=on_progress,
                multilingual=True,
            )
        return self.whisper_engine.transcribe(
            wav_path,
            language=language,
            on_progress=on_progress,
            multilingual=False,
        )

    def _run_job(self, job_id: str) -> None:
        job = self.db.get_job(job_id)
        if job is None:
            return
        media_info = self.db.get_job_media(job_id)
        if media_info is None:
            self.db.fail_job(job_id, "Media file record missing.")
            return

        media_path, _, _ = media_info
        if not media_path.is_file():
            self.db.fail_job(job_id, "Uploaded media file no longer exists on disk.")
            return

        self.db.mark_processing(job_id)

        try:
            with tempfile.TemporaryDirectory(prefix="tbuddy_work_") as tmpdir:
                wav_path = Path(tmpdir) / "audio_16k.wav"
                duration = convert_to_wav_16k_mono(media_path, wav_path)
                if duration <= 0.0:
                    raise MediaProcessingError("Audio stream has zero duration.")

                self.db.mark_processing(job_id, duration_seconds=duration)

                def _progress(pct: float) -> None:
                    self.db.update_progress(job_id, pct)

                result = self.run_engine(
                    wav_path, job["language"], on_progress=_progress
                )
                if result.duration_seconds <= 0:
                    result = TranscriptionResult(
                        language=result.language,
                        language_probability=result.language_probability,
                        duration_seconds=duration,
                        processing_seconds=result.processing_seconds,
                        model=result.model,
                        segments=result.segments,
                    )
                self.db.complete_job(job_id, result)
        except Exception as exc:
            logger.exception("Transcription job %s failed", job_id)
            self.db.fail_job(job_id, str(exc))
