import subprocess
import wave
from pathlib import Path

import numpy as np


class MediaProcessingError(RuntimeError):
    """Raised when FFmpeg cannot decode or normalize an uploaded media file."""


def load_wav_float32(wav_path: Path) -> np.ndarray:
    """Load a 16 kHz mono 16-bit PCM WAV into a normalized float32 numpy array."""
    with wave.open(str(wav_path), "rb") as wf:
        if wf.getnchannels() != 1 or wf.getframerate() != 16000 or wf.getsampwidth() != 2:
            raise MediaProcessingError("Expected 16 kHz mono 16-bit PCM WAV.")
        raw = wf.readframes(wf.getnframes())
    return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0


def convert_to_wav_16k_mono(input_path: Path, output_wav_path: Path) -> float:
    """Extract audio from any audio/video file to 16 kHz mono PCM WAV and return duration in seconds."""
    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(input_path),
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-c:a",
        "pcm_s16le",
        str(output_wav_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, check=False)
    if proc.returncode != 0:
        detail = proc.stderr.strip() or "Unsupported or corrupted audio/video file."
        raise MediaProcessingError(detail)

    probe_cmd = [
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        str(output_wav_path),
    ]
    probe = subprocess.run(probe_cmd, capture_output=True, text=True, check=False)
    try:
        return float(probe.stdout.strip())
    except ValueError as exc:
        raise MediaProcessingError("Could not determine audio duration.") from exc
