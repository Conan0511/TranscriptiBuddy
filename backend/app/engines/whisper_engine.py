import gc
import os
import threading
import time
from pathlib import Path

import onnxruntime as ort
from faster_whisper import WhisperModel

from app.engines.base import ProgressCallback, Segment, TranscriptionResult
from app.media import load_wav_float32

# Proactively disable ONNX Runtime telemetry (see faster-whisper #1722).
ort.disable_telemetry_events()


class WhisperEngine:
    """High-accuracy wrapper around SYSTRAN/faster-whisper (MIT) using
    large-v3-turbo INT8 by default for English, Filipino/Tagalog, and Taglish.
    """

    def __init__(
        self,
        model_size: str | None = None,
        compute_type: str | None = None,
        cpu_threads: int | None = None,
        download_root: Path | None = None,
    ) -> None:
        self.model_size = model_size or os.getenv("WHISPER_MODEL", "large-v3-turbo")
        self.compute_type = compute_type or os.getenv("WHISPER_COMPUTE_TYPE", "int8")
        self.cpu_threads = cpu_threads or int(
            os.getenv("WHISPER_CPU_THREADS", str(os.cpu_count() or 4))
        )
        self.download_root = download_root or Path(
            os.getenv("MODEL_CACHE_DIR", "data/models/whisper")
        )
        self._model: WhisperModel | None = None
        self._lock = threading.Lock()

    def unload(self) -> None:
        with self._lock:
            if self._model is not None:
                self._model = None
                gc.collect()

    def _get_model(self) -> WhisperModel:
        if self._model is None:
            with self._lock:
                if self._model is None:
                    self.download_root.mkdir(parents=True, exist_ok=True)
                    self._model = WhisperModel(
                        self.model_size,
                        device="cpu",
                        compute_type=self.compute_type,
                        cpu_threads=self.cpu_threads,
                        download_root=str(self.download_root),
                    )
        return self._model

    def transcribe(
        self,
        wav_path: Path,
        language: str | None = None,
        on_progress: ProgressCallback | None = None,
        multilingual: bool = False,
    ) -> TranscriptionResult:
        model = self._get_model()
        audio = load_wav_float32(wav_path)
        duration = len(audio) / 16000.0
        t0 = time.perf_counter()

        # When multilingual=True (e.g. Taglish / mixed EN+FIL), disable
        # condition_on_previous_text to avoid faster-whisper #1476 language lock.
        use_multilingual = multilingual and language is None
        beam_size = 1 if use_multilingual else 2

        segments_iter, info = model.transcribe(
            audio,
            language=language,
            task="transcribe",
            beam_size=beam_size,
            temperature=0.0,
            repetition_penalty=1.1,
            vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 500},
            multilingual=use_multilingual,
            condition_on_previous_text=not use_multilingual,
        )

        total_dur = float(info.duration or duration or 0.0)
        segments: list[Segment] = []
        for seg in segments_iter:
            text = seg.text.strip()
            if text:
                segments.append(
                    Segment(
                        start=round(float(seg.start), 2),
                        end=round(float(seg.end), 2),
                        text=text,
                    )
                )
            if on_progress and total_dur > 0:
                on_progress(min(99.0, (float(seg.end) / total_dur) * 100.0))

        if on_progress:
            on_progress(100.0)

        elapsed = time.perf_counter() - t0
        detected = "multi" if use_multilingual else (info.language or (language or "unknown"))
        return TranscriptionResult(
            language=detected,
            language_probability=float(info.language_probability or 0.0),
            duration_seconds=total_dur,
            processing_seconds=elapsed,
            model=f"faster-whisper/{self.model_size} ({self.compute_type})",
            segments=segments,
        )
