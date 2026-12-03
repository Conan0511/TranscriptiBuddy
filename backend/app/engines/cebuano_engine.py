import gc
import os
import threading
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from faster_whisper.vad import VadOptions, get_speech_timestamps
from huggingface_hub import hf_hub_download

from app.engines.base import ProgressCallback, Segment, TranscriptionResult
from app.engines.lexicon import CebEnLexicon
from app.engines.lexicon_ctc import decode_ctc_with_lexicon
from app.media import load_wav_float32

ort.disable_telemetry_events()

SAMPLE_RATE = 16000
MAX_CHUNK_SECONDS = 28.0
MIN_CHUNK_SAMPLES = int(0.15 * SAMPLE_RATE)

# Lowercase Latin characters + basic word punctuation valid for Cebuano/Bislish CTC.
_ALLOWED_PUNCT = set(" '-")
_ALLOWED_ACCENTED = set("ñáéíóúàèìòù")


def _is_allowed_latin_token(tok: str) -> bool:
    if len(tok) != 1:
        return False
    if tok.isascii() and (tok.islower() or tok.isdigit() or tok in _ALLOWED_PUNCT):
        return True
    return tok in _ALLOWED_ACCENTED


class CebuanoEngine:
    """CPU-friendly Cebuano / Bislish (ceb_Latn + en) ASR using Meta's
    omniASR_CTC_1B_v2 ONNX export (Apache-2.0, redistributed via
    OpenVoiceOS/omnilingual-asr-ctc-1b-onnx) with Silero VAD timestamp chunking
    and Cebuano+English lexicon-guided CTC prefix beam search.
    """

    def __init__(
        self,
        repo_id: str | None = None,
        quantization: str | None = None,
        cpu_threads: int | None = None,
        download_root: Path | None = None,
        lexicon_dir: Path | None = None,
    ) -> None:
        self.repo_id = repo_id or os.getenv(
            "OMNILINGUAL_REPO", "OpenVoiceOS/omnilingual-asr-ctc-1b-onnx"
        )
        self.quantization = quantization or os.getenv("OMNILINGUAL_QUANT", "int8")
        self.cpu_threads = cpu_threads or int(
            os.getenv("WHISPER_CPU_THREADS", str(os.cpu_count() or 4))
        )
        self.download_root = download_root or Path(
            os.getenv("MODEL_CACHE_DIR", "data/models/omnilingual")
        )
        self.lexicon_dir = lexicon_dir or Path("data/lexicon")
        self._session: ort.InferenceSession | None = None
        self._input_name: str = "x"
        self._tokens: list[str] = []
        self._blank_id: int = 0
        self._allowed_mask: np.ndarray | None = None
        self._lexicon: CebEnLexicon | None = None
        self._lock = threading.Lock()

    @property
    def model_label(self) -> str:
        scale = "1B" if "1b" in self.repo_id.lower() else "300M"
        return f"omniASR-CTC-{scale}-v2 ({self.quantization}, ONNX + Ceb/En lexicon)"

    def unload(self) -> None:
        with self._lock:
            if self._session is not None:
                self._session = None
                gc.collect()

    def _ensure_loaded(
        self,
    ) -> tuple[ort.InferenceSession, str, list[str], np.ndarray, CebEnLexicon]:
        if self._session is None:
            with self._lock:
                if self._session is None:
                    self.download_root.mkdir(parents=True, exist_ok=True)
                    model_filename = (
                        "model.int8.onnx"
                        if self.quantization == "int8"
                        else "model.onnx"
                    )
                    model_path = hf_hub_download(
                        repo_id=self.repo_id,
                        filename=model_filename,
                        cache_dir=str(self.download_root),
                    )
                    tokens_path = hf_hub_download(
                        repo_id=self.repo_id,
                        filename="tokens.txt",
                        cache_dir=str(self.download_root),
                    )
                    hf_hub_download(
                        repo_id=self.repo_id,
                        filename="LICENSE",
                        cache_dir=str(self.download_root),
                    )

                    self._tokens, self._allowed_mask = self._load_tokens(Path(tokens_path))
                    self._lexicon = CebEnLexicon.load_or_build(self.lexicon_dir)

                    sess_opts = ort.SessionOptions()
                    sess_opts.intra_op_num_threads = self.cpu_threads
                    sess_opts.inter_op_num_threads = 1
                    sess_opts.graph_optimization_level = (
                        ort.GraphOptimizationLevel.ORT_ENABLE_ALL
                    )
                    self._session = ort.InferenceSession(
                        model_path,
                        sess_options=sess_opts,
                        providers=["CPUExecutionProvider"],
                    )
                    self._input_name = self._session.get_inputs()[0].name

        assert (
            self._session is not None
            and self._allowed_mask is not None
            and self._lexicon is not None
        )
        return (
            self._session,
            self._input_name,
            self._tokens,
            self._allowed_mask,
            self._lexicon,
        )

    def _load_tokens(self, tokens_path: Path) -> tuple[list[str], np.ndarray]:
        entries: dict[int, str] = {}
        for line in tokens_path.read_text(encoding="utf-8").splitlines():
            if not line:
                continue
            tok, idx_str = line.rsplit(" ", 1)
            entries[int(idx_str)] = tok

        vocab_size = max(entries) + 1
        tokens = [""] * vocab_size
        allowed = np.zeros(vocab_size, dtype=bool)
        allowed[self._blank_id] = True

        for idx, tok in entries.items():
            tokens[idx] = tok
            if idx != self._blank_id and _is_allowed_latin_token(tok):
                allowed[idx] = True

        return tokens, allowed

    def _decode_chunk(
        self,
        chunk: np.ndarray,
        session: ort.InferenceSession,
        input_name: str,
        tokens: list[str],
        allowed_mask: np.ndarray,
        lexicon: CebEnLexicon,
    ) -> str:
        # Match Meta's apply_audio_normalization (zero mean, unit variance).
        mean = float(chunk.mean())
        var = float(chunk.var())
        norm = ((chunk - mean) / np.sqrt(var + 1e-5)).astype(np.float32)

        logits = session.run(None, {input_name: norm[np.newaxis, :]})[0][0]
        return decode_ctc_with_lexicon(
            logits=logits,
            tokens=tokens,
            allowed_mask=allowed_mask,
            lexicon=lexicon,
            blank_id=self._blank_id,
            beam_width=24,
            top_k=6,
            lm_weight=0.85,
        )

    def _split_long_span(self, start: int, end: int) -> list[tuple[int, int]]:
        max_samples = int(MAX_CHUNK_SECONDS * SAMPLE_RATE)
        spans: list[tuple[int, int]] = []
        cursor = start
        while cursor < end:
            nxt = min(cursor + max_samples, end)
            spans.append((cursor, nxt))
            cursor = nxt
        return spans

    def transcribe(
        self,
        wav_path: Path,
        language: str | None = "ceb",
        on_progress: ProgressCallback | None = None,
    ) -> TranscriptionResult:
        session, input_name, tokens, allowed_mask, lexicon = self._ensure_loaded()
        audio = load_wav_float32(wav_path)
        duration = len(audio) / SAMPLE_RATE
        t0 = time.perf_counter()

        vad_opts = VadOptions(
            threshold=0.45,
            min_speech_duration_ms=250,
            max_speech_duration_s=MAX_CHUNK_SECONDS,
            min_silence_duration_ms=500,
            speech_pad_ms=250,
        )
        speech_spans = get_speech_timestamps(
            audio, vad_options=vad_opts, sampling_rate=SAMPLE_RATE
        )

        chunks: list[tuple[int, int]] = []
        for span in speech_spans:
            for s_idx, e_idx in self._split_long_span(
                int(span["start"]), int(span["end"])
            ):
                if e_idx - s_idx >= MIN_CHUNK_SAMPLES:
                    chunks.append((s_idx, e_idx))

        segments: list[Segment] = []
        total_chunks = max(1, len(chunks))
        for idx, (s_idx, e_idx) in enumerate(chunks, 1):
            text = self._decode_chunk(
                audio[s_idx:e_idx],
                session,
                input_name,
                tokens,
                allowed_mask,
                lexicon,
            )
            if text:
                segments.append(
                    Segment(
                        start=round(s_idx / SAMPLE_RATE, 2),
                        end=round(e_idx / SAMPLE_RATE, 2),
                        text=text,
                    )
                )
            if on_progress:
                on_progress(min(99.0, (idx / total_chunks) * 100.0))

        if on_progress:
            on_progress(100.0)

        elapsed = time.perf_counter() - t0
        return TranscriptionResult(
            language="ceb",
            language_probability=1.0,
            duration_seconds=duration,
            processing_seconds=elapsed,
            model=self.model_label,
            segments=segments,
        )
