import gc
import os
import threading
import time
from pathlib import Path

from faster_whisper import WhisperModel

from app.engines.base import ProgressCallback, Segment, TranscriptionResult
from app.media import load_wav_float32


class BuzzCebuanoEngine:
    """High-accuracy Cebuano & Multilingual (Cebuano + English + Filipino) engine
    powered by BuzzASR/cebuano (MIT, EMNLP 2026 — fine-tuned from whisper-large-v3)
    converted to CTranslate2 INT8 and run via faster-whisper on CPU.

    Enables per-window multilingual=True with condition_on_previous_text=False
    so voice messages that switch between Cebuano, English, and Filipino retain
    full whisper-large-v3 accuracy across every window without locking into one
    language.
    """

    def __init__(
        self,
        model_dir: Path | None = None,
        cpu_threads: int | None = None,
    ) -> None:
        self.model_dir = model_dir or Path(
            os.getenv("BUZZASR_CEBUANO_DIR", "data/models/buzzasr-cebuano-ct2")
        )
        self.cpu_threads = cpu_threads or int(
            os.getenv("WHISPER_CPU_THREADS", str(os.cpu_count() or 4))
        )
        self._model: WhisperModel | None = None
        self._lock = threading.Lock()

    @property
    def is_available(self) -> bool:
        return (self.model_dir / "model.bin").is_file()

    @property
    def model_label(self) -> str:
        return "BuzzASR/cebuano (whisper-large-v3, int8, multilingual)"

    def unload(self) -> None:
        with self._lock:
            if self._model is not None:
                self._model = None
                gc.collect()

    def _get_model(self) -> WhisperModel:
        if not self.is_available:
            raise RuntimeError(
                f"BuzzASR/cebuano CTranslate2 model not found at {self.model_dir}. "
                "Run 'bash backend/scripts/convert_buzzasr_cebuano.sh' to install it, "
                "or select 'Cebuano / Bisaya (Fast)'."
            )
        if self._model is None:
            with self._lock:
                if self._model is None:
                    self._model = WhisperModel(
                        str(self.model_dir),
                        device="cpu",
                        compute_type="int8",
                        cpu_threads=self.cpu_threads,
                    )
        return self._model

    def transcribe(
        self,
        wav_path: Path,
        language: str | None = "multilingual",
        on_progress: ProgressCallback | None = None,
    ) -> TranscriptionResult:
        model = self._get_model()
        audio = load_wav_float32(wav_path)
        duration = len(audio) / 16000.0
        t0 = time.perf_counter()

        segments_iter, info = model.transcribe(
            audio,
            language=None,
            task="transcribe",
            beam_size=1,
            temperature=0.0,
            repetition_penalty=1.1,
            no_repeat_ngram_size=0,
            vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 500},
            without_timestamps=False,
            multilingual=True,
            condition_on_previous_text=False,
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
        label = "ceb/en/fil" if language == "multilingual" else "ceb"
        return TranscriptionResult(
            language=label,
            language_probability=1.0,
            duration_seconds=total_dur,
            processing_seconds=elapsed,
            model=self.model_label,
            segments=segments,
        )
