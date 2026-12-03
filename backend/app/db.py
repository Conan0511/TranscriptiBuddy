import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.engines.base import TranscriptionResult


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


class Database:
    """Lightweight SQLite store for transcription jobs and editable timestamped segments."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=30.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("PRAGMA journal_mode = WAL")
        return conn

    def _init_schema(self) -> None:
        with self._lock, self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS jobs (
                    id TEXT PRIMARY KEY,
                    filename TEXT NOT NULL,
                    media_path TEXT NOT NULL,
                    media_kind TEXT NOT NULL,
                    media_mime TEXT NOT NULL,
                    language TEXT NOT NULL,
                    status TEXT NOT NULL,
                    progress REAL NOT NULL DEFAULT 0.0,
                    model TEXT,
                    detected_language TEXT,
                    language_probability REAL,
                    duration_seconds REAL,
                    processing_seconds REAL,
                    error TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS segments (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
                    seq_index INTEGER NOT NULL,
                    start_time REAL NOT NULL,
                    end_time REAL NOT NULL,
                    text TEXT NOT NULL,
                    original_text TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_segments_job_seq
                    ON segments(job_id, seq_index);
                """
            )

    def create_job(
        self,
        filename: str,
        media_path: str,
        media_kind: str,
        media_mime: str,
        language: str,
        job_id: str | None = None,
    ) -> dict[str, Any]:
        jid = job_id or uuid.uuid4().hex
        now = _utc_now()
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO jobs (
                    id, filename, media_path, media_kind, media_mime, language,
                    status, progress, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, 'queued', 0.0, ?, ?)
                """,
                (jid, filename, media_path, media_kind, media_mime, language, now, now),
            )
        job = self.get_job(jid)
        assert job is not None
        return job

    def list_jobs(self, limit: int = 100) -> list[dict[str, Any]]:
        with self._lock, self._connect() as conn:
            rows = conn.execute(
                """
                SELECT j.*,
                       (SELECT COUNT(*) FROM segments s WHERE s.job_id = j.id) AS segment_count
                FROM jobs j
                ORDER BY j.created_at DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        return [self._row_to_job(r) for r in rows]

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
            if row is None:
                return None
            seg_rows = conn.execute(
                """
                SELECT id, seq_index, start_time, end_time, text, original_text
                FROM segments
                WHERE job_id = ?
                ORDER BY seq_index ASC
                """,
                (job_id,),
            ).fetchall()

        job = self._row_to_job(row)
        job["segments"] = [
            {
                "id": int(s["id"]),
                "seq_index": int(s["seq_index"]),
                "start": float(s["start_time"]),
                "end": float(s["end_time"]),
                "text": str(s["text"]),
                "original_text": str(s["original_text"]),
                "edited": str(s["text"]) != str(s["original_text"]),
            }
            for s in seg_rows
        ]
        job["segment_count"] = len(job["segments"])
        return job

    def get_job_media(self, job_id: str) -> tuple[Path, str, str] | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT media_path, media_mime, filename FROM jobs WHERE id = ?",
                (job_id,),
            ).fetchone()
        if row is None:
            return None
        return Path(row["media_path"]), str(row["media_mime"]), str(row["filename"])

    def mark_processing(self, job_id: str, duration_seconds: float | None = None) -> None:
        now = _utc_now()
        with self._lock, self._connect() as conn:
            if duration_seconds is not None:
                conn.execute(
                    """
                    UPDATE jobs
                    SET status = 'processing', progress = 1.0,
                        duration_seconds = ?, error = NULL, updated_at = ?
                    WHERE id = ?
                    """,
                    (round(duration_seconds, 2), now, job_id),
                )
            else:
                conn.execute(
                    """
                    UPDATE jobs
                    SET status = 'processing', progress = 1.0, error = NULL, updated_at = ?
                    WHERE id = ?
                    """,
                    (now, job_id),
                )

    def update_progress(self, job_id: str, progress: float) -> None:
        clamped = round(max(0.0, min(99.5, float(progress))), 1)
        now = _utc_now()
        with self._lock, self._connect() as conn:
            conn.execute(
                "UPDATE jobs SET progress = ?, updated_at = ? WHERE id = ? AND status = 'processing'",
                (clamped, now, job_id),
            )

    def complete_job(self, job_id: str, result: TranscriptionResult) -> None:
        now = _utc_now()
        with self._lock, self._connect() as conn:
            conn.execute("DELETE FROM segments WHERE job_id = ?", (job_id,))
            conn.executemany(
                """
                INSERT INTO segments (job_id, seq_index, start_time, end_time, text, original_text)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                [
                    (job_id, idx, seg.start, seg.end, seg.text, seg.text)
                    for idx, seg in enumerate(result.segments)
                ],
            )
            conn.execute(
                """
                UPDATE jobs
                SET status = 'completed',
                    progress = 100.0,
                    model = ?,
                    detected_language = ?,
                    language_probability = ?,
                    duration_seconds = ?,
                    processing_seconds = ?,
                    error = NULL,
                    updated_at = ?
                WHERE id = ?
                """,
                (
                    result.model,
                    result.language,
                    round(result.language_probability, 4),
                    round(result.duration_seconds, 2),
                    round(result.processing_seconds, 2),
                    now,
                    job_id,
                ),
            )

    def fail_job(self, job_id: str, error_message: str) -> None:
        now = _utc_now()
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                UPDATE jobs
                SET status = 'failed', error = ?, updated_at = ?
                WHERE id = ?
                """,
                (error_message[:1000], now, job_id),
            )

    def update_segment_text(
        self, job_id: str, segment_id: int, new_text: str
    ) -> dict[str, Any] | None:
        cleaned = new_text.strip()
        now = _utc_now()
        with self._lock, self._connect() as conn:
            cur = conn.execute(
                "UPDATE segments SET text = ? WHERE id = ? AND job_id = ?",
                (cleaned, segment_id, job_id),
            )
            if cur.rowcount == 0:
                return None
            conn.execute("UPDATE jobs SET updated_at = ? WHERE id = ?", (now, job_id))
            row = conn.execute(
                """
                SELECT id, seq_index, start_time, end_time, text, original_text
                FROM segments WHERE id = ? AND job_id = ?
                """,
                (segment_id, job_id),
            ).fetchone()
        if row is None:
            return None
        return {
            "id": int(row["id"]),
            "seq_index": int(row["seq_index"]),
            "start": float(row["start_time"]),
            "end": float(row["end_time"]),
            "text": str(row["text"]),
            "original_text": str(row["original_text"]),
            "edited": str(row["text"]) != str(row["original_text"]),
        }

    def delete_job(self, job_id: str) -> Path | None:
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT media_path FROM jobs WHERE id = ?", (job_id,)
            ).fetchone()
            if row is None:
                return None
            media_path = Path(row["media_path"])
            conn.execute("DELETE FROM jobs WHERE id = ?", (job_id,))
        return media_path

    def requeue_interrupted_jobs(self) -> list[str]:
        """Reset any jobs left in 'processing' after a restart and return all queued IDs."""
        now = _utc_now()
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                UPDATE jobs
                SET status = 'queued', progress = 0.0, updated_at = ?
                WHERE status = 'processing'
                """,
                (now,),
            )
            rows = conn.execute(
                "SELECT id FROM jobs WHERE status = 'queued' ORDER BY created_at ASC"
            ).fetchall()
        return [str(r["id"]) for r in rows]

    def _row_to_job(self, row: sqlite3.Row) -> dict[str, Any]:
        dur = row["duration_seconds"]
        proc = row["processing_seconds"]
        rtf = round(proc / dur, 3) if (dur and proc and dur > 0) else None
        out: dict[str, Any] = {
            "id": str(row["id"]),
            "filename": str(row["filename"]),
            "media_kind": str(row["media_kind"]),
            "media_mime": str(row["media_mime"]),
            "language": str(row["language"]),
            "status": str(row["status"]),
            "progress": float(row["progress"]),
            "model": row["model"],
            "detected_language": row["detected_language"],
            "language_probability": row["language_probability"],
            "duration_seconds": dur,
            "processing_seconds": proc,
            "realtime_factor": rtf,
            "error": row["error"],
            "created_at": str(row["created_at"]),
            "updated_at": str(row["updated_at"]),
        }
        if "segment_count" in row.keys():
            out["segment_count"] = int(row["segment_count"])
        return out
