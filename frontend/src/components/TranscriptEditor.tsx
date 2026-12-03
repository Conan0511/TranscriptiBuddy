import { useEffect, useRef, useState } from "react";
import {
  downloadUrl,
  formatRecordingTitle,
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

const SPEED_OPTIONS = [1, 1.25, 1.5, 2];

export default function TranscriptEditor({ job, onSegmentUpdated }: Props) {
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(job.duration_seconds ?? 0);
  const [playbackRate, setPlaybackRate] = useState(1);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [draftText, setDraftText] = useState("");
  const [savingId, setSavingId] = useState<number | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setMediaDuration(job.duration_seconds ?? 0);
    setPlaybackRate(1);
    setEditingId(null);
    setDraftText("");
    setEditError(null);
  }, [job.id]);

  useEffect(() => {
    if (job.duration_seconds && !mediaDuration) {
      setMediaDuration(job.duration_seconds);
    }
  }, [job.duration_seconds, mediaDuration]);

  function togglePlay() {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  }

  function seekTo(seconds: number, autoPlay = true) {
    const el = mediaRef.current;
    if (!el) return;
    const clamped = Math.max(0, Math.min(seconds, el.duration || seconds));
    el.currentTime = clamped;
    setCurrentTime(clamped);
    if (autoPlay) el.play().catch(() => {});
  }

  function skipBy(delta: number) {
    const el = mediaRef.current;
    if (!el) return;
    seekTo(el.currentTime + delta, !el.paused);
  }

  function cycleSpeed() {
    const idx = SPEED_OPTIONS.indexOf(playbackRate);
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    setPlaybackRate(next);
    if (mediaRef.current) mediaRef.current.playbackRate = next;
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

  const totalDur = mediaDuration || job.duration_seconds || 0;
  const scrubberPct = totalDur > 0 ? Math.min(100, (currentTime / totalDur) * 100) : 0;

  return (
    <div className="document-shell">
      <div className="document-scroll">
        <article className="manuscript">
          <header className="manuscript-header">
            <div className="manuscript-title-row">
              <div className="manuscript-heading">
                <div className="manuscript-kicker">
                  <span className={`status-dot ${job.status}`} />
                  <span className="kicker-status">{job.status}</span>
                  {job.detected_language && (
                    <>
                      <span className="kicker-sep">·</span>
                      <span>{job.detected_language.toUpperCase()}</span>
                    </>
                  )}
                  {totalDur > 0 && (
                    <>
                      <span className="kicker-sep">·</span>
                      <span className="mono">{formatTime(totalDur)}</span>
                    </>
                  )}
                </div>
                <h2 className="manuscript-title" title={job.filename}>
                  {formatRecordingTitle(job.filename)}
                </h2>
                {job.model && (
                  <p className="manuscript-submeta">
                    {job.model}
                    {job.processing_seconds !== null &&
                      ` · transcribed in ${job.processing_seconds}s`}
                  </p>
                )}
              </div>

              {job.status === "completed" && (
                <div className="export-bar">
                  <a
                    className="btn-subtle"
                    href={downloadUrl(job.id, true)}
                    download
                  >
                    Download .txt
                  </a>
                  <a
                    className="btn-subtle"
                    href={downloadUrl(job.id, false)}
                    download
                  >
                    Plain text
                  </a>
                </div>
              )}
            </div>
          </header>

          {/* Video canvas when source is video; audio element is hidden and driven by the Studio Transport Dock */}
          {job.media_kind === "video" ? (
            <div className="video-stage">
              <video
                key={job.id}
                ref={(el) => {
                  mediaRef.current = el;
                }}
                className="studio-video"
                src={mediaUrl(job.id)}
                playsInline
                onClick={togglePlay}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={() => setIsPlaying(false)}
                onLoadedMetadata={(e) => {
                  if (Number.isFinite(e.currentTarget.duration)) {
                    setMediaDuration(e.currentTarget.duration);
                  }
                }}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              />
            </div>
          ) : (
            <audio
              key={job.id}
              ref={(el) => {
                mediaRef.current = el;
              }}
              src={mediaUrl(job.id)}
              preload="metadata"
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onEnded={() => setIsPlaying(false)}
              onLoadedMetadata={(e) => {
                if (Number.isFinite(e.currentTarget.duration)) {
                  setMediaDuration(e.currentTarget.duration);
                }
              }}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            />
          )}

          {(job.status === "queued" || job.status === "processing") && (
            <div className="processing-banner">
              <div className="processing-top">
                <span className="processing-label">
                  {job.status === "queued"
                    ? "Queued — waiting for local worker"
                    : "Transcribing locally on CPU"}
                </span>
                <span className="mono processing-pct">
                  {Math.round(job.progress)}%
                </span>
              </div>
              <div className="progress-rail">
                <div
                  className="progress-bar"
                  style={{ width: `${Math.max(4, Math.min(100, job.progress))}%` }}
                />
              </div>
              <p className="processing-note">
                You can leave this tab open or queue another recording — progress is saved to SQLite.
              </p>
            </div>
          )}

          {job.status === "failed" && (
            <div className="alert-error">
              Transcription failed: {job.error || "Unknown error"}
            </div>
          )}

          {editError && <div className="alert-error">{editError}</div>}

          {job.status === "completed" && (
            <section className="manuscript-body">
              <div className="manuscript-toolbar">
                <span>
                  {job.segments.length}{" "}
                  {job.segments.length === 1 ? "segment" : "segments"}
                </span>
                <span>Click a timecode to jump · Click any text to edit</span>
              </div>

              {job.segments.length === 0 ? (
                <p className="empty-note">No speech was detected in this recording.</p>
              ) : (
                <ol className="transcript-flow">
                  {job.segments.map((seg) => {
                    const isActive =
                      isPlaying &&
                      currentTime >= seg.start &&
                      currentTime <= seg.end + 0.15;
                    const isEditing = editingId === seg.id;

                    return (
                      <li
                        key={seg.id}
                        className={`cue-row ${isActive ? "is-active" : ""} ${isEditing ? "is-editing" : ""}`}
                      >
                        <button
                          type="button"
                          className="cue-time"
                          title={`Play from ${formatTime(seg.start)}`}
                          onClick={() => seekTo(seg.start, true)}
                        >
                          {formatTime(seg.start)}
                        </button>

                        {isEditing ? (
                          <div className="cue-editor">
                            <textarea
                              rows={Math.max(2, Math.ceil(draftText.length / 68))}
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
                            <div className="cue-editor-actions">
                              <button
                                type="button"
                                className="btn-primary btn-sm"
                                disabled={savingId === seg.id}
                                onClick={() => saveEdit(seg)}
                              >
                                {savingId === seg.id ? "Saving..." : "Save edit"}
                              </button>
                              <button
                                type="button"
                                className="btn-subtle btn-sm"
                                disabled={savingId === seg.id}
                                onClick={() => setEditingId(null)}
                              >
                                Cancel
                              </button>
                              <span className="shortcut-hint">Ctrl+Enter to save</span>
                            </div>
                          </div>
                        ) : (
                          <div
                            className="cue-text"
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
                            {seg.edited && <span className="edited-tag">edited</span>}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          )}
        </article>
      </div>

      {/* Sticky Studio Transport Dock */}
      <footer className="transport-dock">
        <div className="transport-inner">
          <div className="transport-controls">
            <button
              type="button"
              className="transport-icon-btn"
              title="Back 5 seconds"
              onClick={() => skipBy(-5)}
            >
              -5s
            </button>
            <button
              type="button"
              className="transport-play-btn"
              aria-label={isPlaying ? "Pause" : "Play"}
              onClick={togglePlay}
            >
              {isPlaying ? (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                  <rect x="6" y="4" width="4" height="16" rx="1" />
                  <rect x="14" y="4" width="4" height="16" rx="1" />
                </svg>
              ) : (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                  <polygon points="6,4 20,12 6,20" />
                </svg>
              )}
            </button>
            <button
              type="button"
              className="transport-icon-btn"
              title="Forward 5 seconds"
              onClick={() => skipBy(5)}
            >
              +5s
            </button>
          </div>

          <span className="transport-time mono">{formatTime(currentTime)}</span>

          <div className="scrubber-wrap">
            <div className="scrubber-track">
              <div
                className="scrubber-fill"
                style={{ width: `${scrubberPct}%` }}
              />
            </div>
            <input
              type="range"
              aria-label="Seek playback"
              className="scrubber-input"
              min={0}
              max={totalDur || 1}
              step={0.1}
              value={Math.min(currentTime, totalDur || 1)}
              onChange={(e) => seekTo(Number(e.target.value), isPlaying)}
            />
          </div>

          <span className="transport-time mono">{formatTime(totalDur)}</span>

          <button
            type="button"
            className="speed-btn mono"
            title="Playback speed"
            onClick={cycleSpeed}
          >
            {playbackRate}x
          </button>
        </div>
      </footer>
    </div>
  );
}
