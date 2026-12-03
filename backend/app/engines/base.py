from dataclasses import dataclass, asdict
from pathlib import Path
from typing import Callable, Protocol

ProgressCallback = Callable[[float], None]


@dataclass(frozen=True)
class Segment:
    start: float
    end: float
    text: str

    def to_dict(self) -> dict:
        return asdict(self)


@dataclass(frozen=True)
class TranscriptionResult:
    language: str
    language_probability: float
    duration_seconds: float
    processing_seconds: float
    model: str
    segments: list[Segment]

    def to_dict(self) -> dict:
        realtime_factor = (
            round(self.processing_seconds / self.duration_seconds, 3)
            if self.duration_seconds > 0
            else 0.0
        )
        return {
            "language": self.language,
            "language_probability": round(self.language_probability, 4),
            "duration_seconds": round(self.duration_seconds, 2),
            "processing_seconds": round(self.processing_seconds, 2),
            "realtime_factor": realtime_factor,
            "model": self.model,
            "segments": [s.to_dict() for s in self.segments],
        }


class Transcriber(Protocol):
    def transcribe(
        self,
        wav_path: Path,
        language: str | None = None,
        on_progress: ProgressCallback | None = None,
    ) -> TranscriptionResult: ...
