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
import WaveformTimeline from "./WaveformTimeline";

interface Props {
  job: JobDetail;
  onSegmentUpdated: (segment: TranscriptSegment) => void;
}

const SPEED_OPTIONS = [1, 1.25, 1.5, 2];

function formatTimePrecise(seconds: number): string {
  const s = Math.max(0, seconds);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, "0")}:${rem.toFixed(1).padStart(4, "0")}`;
}

export default function TranscriptEditor({ job, onSegmentUpdated }: Props) {
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(job.duration_seconds ?? 0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [muted, setMuted] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [draftText, setDraftText] = useState("");
  const [savingId, setSavingId] = useState<number | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setMediaDuration(job.duration_seconds ?? 0);
    setPlaybackRate(1);
    setMuted(false);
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

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    if (mediaRef.current) mediaRef.current.muted = next;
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
  const src = mediaUrl(job.id);

  return (
    <div className="workbench-shell">
      {/* Top Session Bar */}
      <header className="session-bar">
        <div className="session-identity">
          <div className="session-title-line">
            <h1 className="session-title" title={job.filename}>
              {formatRecordingTitle(job.filename)}
            </h1>
            <span className={`state-badge ${job.status}`}>
              <span className={`led ${job.status}`} />
              {job.status}
            </span>
          </div>
          <div className="session-specs mono">
            <span className="spec-chip">{job.media_kind.toUpperCase()}</span>
            {job.detected_language && (
              <span className="spec-chip accent">
                {job.detected_language.toUpperCase()}
              </span>
            )}
            {job.model && <span className="spec-text">{job.model}</span>}
            {job.processing_seconds !== null && (
              <span className="spec-text">· {job.processing_seconds}s</span>
            )}
          </div>
        </div>

        {job.status === "completed" && (
          <div className="export-group">
            <a
              className="btn-secondary"
              href={downloadUrl(job.id, true)}
              download
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              Export .txt (Timestamps)
            </a>
            <a
              className="btn-ghost"
              href={downloadUrl(job.id, false)}
              download
            >
              Plain .txt
            </a>
          </div>
        )}
      </header>

      {/* Main Audio/Video Studio Deck — Waveform + Hardware Transport */}
      <section className="audio-deck">
        {job.media_kind === "video" ? (
          <div className="video-monitor">
            <video
              key={job.id}
              ref={(el) => {
                mediaRef.current = el;
              }}
              className="studio-video"
              src={src}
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
            src={src}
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

        <WaveformTimeline
          src={src}
          duration={totalDur}
          currentTime={currentTime}
          segments={job.segments}
          onSeek={(t) => seekTo(t, true)}
        />

        <div className="deck-transport">
          <div className="transport-left">
            <button
              type="button"
              className="deck-btn-sm mono"
              title="Back 5 seconds"
              onClick={() => skipBy(-5)}
            >
              -5s
            </button>
            <button
              type="button"
              className={`deck-play-btn ${isPlaying ? "playing" : ""}`}
              aria-label={isPlaying ? "Pause" : "Play"}
              onClick={togglePlay}
            >
              {isPlaying ? (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                  <rect x="6" y="4" width="4.5" height="16" rx="1" />
                  <rect x="13.5" y="4" width="4.5" height="16" rx="1" />
                </svg>
              ) : (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                  <polygon points="6,4 20,12 6,20" />
                </svg>
              )}
            </button>
            <button
              type="button"
              className="deck-btn-sm mono"
              title="Forward 5 seconds"
              onClick={() => skipBy(5)}
            >
              +5s
            </button>
          </div>

          <div className="lcd-readout mono">
            <span className="lcd-current">{formatTimePrecise(currentTime)}</span>
            <span className="lcd-sep">/</span>
            <span className="lcd-total">{formatTimePrecise(totalDur)}</span>
          </div>

          <div className="transport-right">
            <button
              type="button"
              className="deck-btn-sm mono"
              title="Cycle playback speed"
              onClick={cycleSpeed}
            >
              {playbackRate}x
            </button>
            <button
              type="button"
              className={`deck-btn-sm ${muted ? "muted" : ""}`}
              title={muted ? "Unmute" : "Mute"}
              aria-label={muted ? "Unmute" : "Mute"}
              onClick={toggleMute}
            >
              {muted ? (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <line x1="23" y1="9" x2="17" y2="15" />
                  <line x1="17" y1="9" x2="23" y2="15" />
                </svg>
              ) : (
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                </svg>
              )}
            </button>
          </div>
        </div>
      </section>

      {/* Scrollable Transcript Workbench */}
      <div className="transcript-scroll">
        {(job.status === "queued" || job.status === "processing") && (
          <div className="status-panel">
            <div className="status-panel-head">
              <div className="status-panel-title">
                <span className="led processing" />
                <span>
                  {job.status === "queued"
                    ? "Queued — waiting for local transcription worker"
                    : "Transcribing audio locally on CPU..."}
                </span>
              </div>
              <span className="mono status-pct">{Math.round(job.progress)}%</span>
            </div>
            <div className="meter-track">
              <div
                className="meter-fill"
                style={{ width: `${Math.max(4, Math.min(100, job.progress))}%` }}
              />
            </div>
            <p className="status-panel-note">
              Progress is saved automatically to SQLite. You can queue another recording while this runs.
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
          <div className="transcript-panel">
            <div className="transcript-bar">
              <span className="mono">
                TRANSCRIPT · {job.segments.length}{" "}
                {job.segments.length === 1 ? "CUE" : "CUES"}
              </span>
              <span className="transcript-tip">
                Click any timecode or waveform point to jump · Click text to edit inline
              </span>
            </div>

            {job.segments.length === 0 ? (
              <div className="empty-state">
                No speech detected in this recording.
              </div>
            ) : (
              <ol className="cue-list">
                {job.segments.map((seg) => {
                  const isActive =
                    isPlaying &&
                    currentTime >= seg.start &&
                    currentTime <= seg.end + 0.15;
                  const isEditing = editingId === seg.id;

                  return (
                    <li
                      key={seg.id}
                      className={`cue-card ${isActive ? "active" : ""} ${isEditing ? "editing" : ""}`}
                    >
                      <button
                        type="button"
                        className="cue-stamp mono"
                        title={`Play from ${formatTime(seg.start)}`}
                        onClick={() => seekTo(seg.start, true)}
                      >
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" className="cue-play-icon">
                          <polygon points="6,4 20,12 6,20" />
                        </svg>
                        <span>
                          {formatTime(seg.start)} – {formatTime(seg.end)}
                        </span>
                      </button>

                      {isEditing ? (
                        <div className="cue-edit-area">
                          <textarea
                            rows={Math.max(2, Math.ceil(draftText.length / 72))}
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
                          <div className="cue-edit-footer">
                            <button
                              type="button"
                              className="btn-amber btn-sm"
                              disabled={savingId === seg.id}
                              onClick={() => saveEdit(seg)}
                            >
                              {savingId === seg.id ? "Saving..." : "Save"}
                            </button>
                            <button
                              type="button"
                              className="btn-ghost btn-sm"
                              disabled={savingId === seg.id}
                              onClick={() => setEditingId(null)}
                            >
                              Cancel
                            </button>
                            <span className="mono shortcut-note">Ctrl+Enter to save · Esc to cancel</span>
                          </div>
                        </div>
                      ) : (
                        <div
                          className="cue-content"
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
                          <p className="cue-text">{seg.text}</p>
                          <div className="cue-hover-meta">
                            {seg.edited && <span className="edited-pill mono">EDITED</span>}
                            <span className="edit-prompt">Edit</span>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
