import { useEffect, useRef, useState } from "react";
import {
  downloadUrl,
  formatTime,
  JobDetail,
  mediaUrl,
  TranscriptSegment,
  updateSegment,
} from "../api";

interface Props {
  job: JobDetail;
  onSegmentUpdated: (segment: TranscriptSegment) => void;
}

export default function TranscriptEditor({ job, onSegmentUpdated }: Props) {
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draftText, setDraftText] = useState("");
  const [savingId, setSavingId] = useState<number | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  useEffect(() => {
    setCurrentTime(0);
    setEditingId(null);
    setDraftText("");
    setEditError(null);
  }, [job.id]);

  function seekTo(seconds: number) {
    const el = mediaRef.current;
    if (!el) return;
    el.currentTime = seconds;
    el.play().catch(() => {});
  }

  function startEdit(seg: TranscriptSegment) {
    setEditingId(seg.id);
    setDraftText(seg.text);
    setEditError(null);
  }

  async function saveEdit(seg: TranscriptSegment) {
    setSavingId(seg.id);
    setEditError(null);
    try {
      const updated = await updateSegment(job.id, seg.id, draftText);
      onSegmentUpdated(updated);
      setEditingId(null);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Failed to save edit");
    } finally {
      setSavingId(null);
    }
  }

  return (
    <section className="card editor-card">
      <div className="editor-header">
        <div>
          <h2 className="job-title">{job.filename}</h2>
          <div className="meta">
            <span>
              Status: <strong className={`status-text ${job.status}`}>{job.status}</strong>
            </span>
            {job.detected_language && (
              <span>
                Language: <strong>{job.detected_language}</strong>
              </span>
            )}
            {job.duration_seconds !== null && (
              <span>
                Duration: <strong>{formatTime(job.duration_seconds)}</strong>
              </span>
            )}
            {job.processing_seconds !== null && (
              <span>
                Processed in: <strong>{job.processing_seconds}s</strong>
                {job.realtime_factor !== null ? ` (${job.realtime_factor}x)` : ""}
              </span>
            )}
            {job.model && (
              <span>
                Model: <strong>{job.model}</strong>
              </span>
            )}
          </div>
        </div>

        {job.status === "completed" && (
          <div className="download-actions">
            <a
              className="btn-link"
              href={downloadUrl(job.id, true)}
              download
            >
              Download (.txt + timestamps)
            </a>
            <a
              className="btn-link secondary"
              href={downloadUrl(job.id, false)}
              download
            >
              Download (plain .txt)
            </a>
          </div>
        )}
      </div>

      <div className="player-wrap">
        {job.media_kind === "video" ? (
          <video
            key={job.id}
            ref={(el) => {
              mediaRef.current = el;
            }}
            className="media-player video-player"
            src={mediaUrl(job.id)}
            controls
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          />
        ) : (
          <audio
            key={job.id}
            ref={(el) => {
              mediaRef.current = el;
            }}
            className="media-player"
            src={mediaUrl(job.id)}
            controls
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          />
        )}
      </div>

      {(job.status === "queued" || job.status === "processing") && (
        <div className="progress-box">
          <div className="progress-label">
            <span>
              {job.status === "queued"
                ? "Queued — waiting for worker..."
                : "Transcribing locally on CPU..."}
            </span>
            <strong>{Math.round(job.progress)}%</strong>
          </div>
          <div className="progress-track">
            <div
              className="progress-fill"
              style={{ width: `${Math.max(3, Math.min(100, job.progress))}%` }}
            />
          </div>
        </div>
      )}

      {job.status === "failed" && (
        <div className="error">
          Transcription failed: {job.error || "Unknown error"}
        </div>
      )}

      {editError && <div className="error">{editError}</div>}

      {job.status === "completed" && (
        <>
          <p className="hint">
            Click a timestamp to jump playback. Click any line of text to edit and save.
          </p>

          {job.segments.length === 0 ? (
            <p className="empty">No speech detected in this recording.</p>
          ) : (
            <ol className="segments">
              {job.segments.map((seg) => {
                const isActive =
                  currentTime >= seg.start && currentTime <= seg.end + 0.15;
                const isEditing = editingId === seg.id;

                return (
                  <li
                    key={seg.id}
                    className={`segment ${isActive ? "active" : ""}`}
                  >
                    <button
                      type="button"
                      className="timestamp-btn"
                      title={`Jump to ${formatTime(seg.start)}`}
                      onClick={() => seekTo(seg.start)}
                    >
                      {formatTime(seg.start)} – {formatTime(seg.end)}
                    </button>

                    {isEditing ? (
                      <div className="edit-box">
                        <textarea
                          rows={2}
                          value={draftText}
                          disabled={savingId === seg.id}
                          onChange={(e) => setDraftText(e.target.value)}
                          onKeyDown={(e) => {
                            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                              e.preventDefault();
                              saveEdit(seg);
                            } else if (e.key === "Escape") {
                              setEditingId(null);
                            }
                          }}
                          autoFocus
                        />
                        <div className="edit-actions">
                          <button
                            type="button"
                            disabled={savingId === seg.id}
                            onClick={() => saveEdit(seg)}
                          >
                            {savingId === seg.id ? "Saving..." : "Save"}
                          </button>
                          <button
                            type="button"
                            className="btn-ghost"
                            disabled={savingId === seg.id}
                            onClick={() => setEditingId(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div
                        className="segment-text"
                        role="button"
                        tabIndex={0}
                        onClick={() => startEdit(seg)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            startEdit(seg);
                          }
                        }}
                      >
                        <span>{seg.text}</span>
                        {seg.edited && <span className="edited-badge">edited</span>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </>
      )}
    </section>
  );
}
