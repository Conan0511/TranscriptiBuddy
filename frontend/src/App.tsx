import { useCallback, useEffect, useMemo, useState } from "react";
import {
  deleteJob,
  fetchHealth,
  formatRecordingTitle,
  formatTime,
  getJob,
  JobDetail,
  JobSummary,
  listJobs,
  TranscriptSegment,
} from "./api";
import TranscriptEditor from "./components/TranscriptEditor";
import UploadAndRecord, { CaptureInputMode } from "./components/UploadAndRecord";

export type ThemeMode = "dark" | "light";

function shortLangTag(job: JobSummary): string {
  const raw = job.detected_language || job.language;
  if (raw === "ceb/en/fil" || raw === "multilingual") return "MULTI";
  if (raw.startsWith("ceb")) return "CEB";
  if (raw === "tl") return "FIL";
  if (raw === "en") return "EN";
  if (raw === "auto") return "MIX";
  return raw.toUpperCase().slice(0, 5);
}

function getInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem("tbuddy-theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // ignore storage access issues
  }
  return "dark";
}

function BrandStarIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 2.5L14.3 9.7L21.5 12L14.3 14.3L12 21.5L9.7 14.3L2.5 12L9.7 9.7L12 2.5Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
        fill="rgba(167, 139, 250, 0.22)"
      />
      <circle cx="12" cy="12" r="1.8" fill="currentColor" />
    </svg>
  );
}

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [buzzAvailable, setBuzzAvailable] = useState(true);
  const [cpuThreads, setCpuThreads] = useState<number | null>(null);
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [selectedJob, setSelectedJob] = useState<JobDetail | null>(null);
  const [showCapture, setShowCapture] = useState(false);
  const [captureInitialMode, setCaptureInitialMode] =
    useState<CaptureInputMode>("upload");
  const [playingJobId, setPlayingJobId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sessionQuery, setSessionQuery] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", theme === "light" ? "#f8f7fc" : "#07040f");
    }
    try {
      window.localStorage.setItem("tbuddy-theme", theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const refreshJobs = useCallback(async () => {
    try {
      const list = await listJobs();
      setJobs(list);
      setSelectedJobId((prev) => {
        if (prev && list.some((j) => j.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load sessions");
    }
  }, []);

  const refreshSelected = useCallback(async (id: string) => {
    try {
      const detail = await getJob(id);
      setSelectedJob(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load session");
    }
  }, []);

  useEffect(() => {
    fetchHealth()
      .then((h) => {
        setBuzzAvailable(Boolean(h.engines.cebuano_accurate.available));
        if (typeof h.cpu_threads === "number") setCpuThreads(h.cpu_threads);
      })
      .catch(() => {});
    refreshJobs();
  }, [refreshJobs]);

  useEffect(() => {
    if (!selectedJobId) {
      setSelectedJob(null);
      return;
    }
    refreshSelected(selectedJobId);
  }, [selectedJobId, refreshSelected]);

  const hasActiveJobs = jobs.some(
    (j) => j.status === "queued" || j.status === "processing"
  );

  useEffect(() => {
    if (!hasActiveJobs) return;
    const id = window.setInterval(() => {
      refreshJobs();
      if (selectedJobId) refreshSelected(selectedJobId);
    }, 1500);
    return () => window.clearInterval(id);
  }, [hasActiveJobs, selectedJobId, refreshJobs, refreshSelected]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);

  function openCapture(mode: CaptureInputMode = "upload") {
    setCaptureInitialMode(mode);
    setShowCapture(true);
    setPlayingJobId(null);
    setDrawerOpen(false);
  }

  function handleJobCreated(job: JobDetail) {
    setJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)]);
    setSelectedJobId(job.id);
    setSelectedJob(job);
    setShowCapture(false);
    setDrawerOpen(false);
  }

  function handleSegmentUpdated(updated: TranscriptSegment) {
    setSelectedJob((prev) =>
      prev
        ? {
            ...prev,
            segments: prev.segments.map((s) =>
              s.id === updated.id ? updated : s
            ),
          }
        : prev
    );
  }

  async function handleConfirmDelete(jobId: string) {
    try {
      await deleteJob(jobId);
      setConfirmDeleteId(null);
      if (playingJobId === jobId) setPlayingJobId(null);
      setJobs((prev) => {
        const next = prev.filter((j) => j.id !== jobId);
        if (selectedJobId === jobId) {
          setSelectedJobId(next[0]?.id ?? null);
        }
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    }
  }

  const filteredJobs = useMemo(() => {
    const q = sessionQuery.trim().toLowerCase();
    if (!q) return jobs;
    return jobs.filter((job) => {
      const title = formatRecordingTitle(job.filename).toLowerCase();
      return (
        title.includes(q) ||
        job.filename.toLowerCase().includes(q) ||
        shortLangTag(job).toLowerCase().includes(q)
      );
    });
  }, [jobs, sessionQuery]);

  const totalLibraryDuration = useMemo(() => {
    return jobs.reduce((sum, j) => sum + (j.duration_seconds ?? 0), 0);
  }, [jobs]);

  const showingCapture = showCapture || !selectedJob;

  return (
    <div className="app-frame">
      {/* Compact Mobile Header */}
      <header className="mobile-topbar">
        <div className="mobile-topbar-left">
          <button
            type="button"
            className="mobile-menu-btn"
            aria-label="Open sessions library"
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen((v) => !v)}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
            {jobs.length > 0 && (
              <span className="mobile-count-dot mono">{jobs.length}</span>
            )}
          </button>

          <button
            type="button"
            className="brand-btn"
            onClick={() => {
              if (selectedJob) setShowCapture(false);
              setDrawerOpen(false);
            }}
          >
            <span className="brand-emblem">
              <BrandStarIcon />
            </span>
            <span className="brand-title">TranscriptiBuddy</span>
          </button>
        </div>

        {showingCapture && selectedJob ? (
          <button
            type="button"
            className="btn-secondary btn-sm"
            aria-label="Back to session"
            onClick={() => {
              setShowCapture(false);
              setDrawerOpen(false);
            }}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <polyline points="15 18 9 12 15 6" />
            </svg>
            Back
          </button>
        ) : (
          <button
            type="button"
            className="btn-primary btn-sm"
            aria-label="New transcription"
            disabled={showingCapture}
            onClick={() => openCapture("upload")}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            New
          </button>
        )}
      </header>

      {/* Main Split Architectural App Shell */}
      <div className="studio-body">
        {drawerOpen && (
          <div
            className="drawer-backdrop"
            aria-hidden="true"
            onClick={() => setDrawerOpen(false)}
          />
        )}

        <aside className={`sessions-rail ${drawerOpen ? "open" : ""}`}>
          <div className="rail-brand-bar">
            <button
              type="button"
              className="brand-btn"
              onClick={() => {
                if (selectedJob) setShowCapture(false);
                setDrawerOpen(false);
              }}
            >
              <span className="brand-emblem">
                <BrandStarIcon />
              </span>
              <div className="brand-text-col">
                <span className="brand-title">TranscriptiBuddy</span>
                <span className="brand-sub">/OFFLINE STUDIO</span>
              </div>
            </button>

            <button
              type="button"
              className="rail-close-btn"
              aria-label="Close sessions library"
              onClick={() => setDrawerOpen(false)}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>

          <div className="rail-cta-wrap">
            {showingCapture && selectedJob ? (
              <button
                type="button"
                className="btn-secondary rail-new-btn"
                onClick={() => {
                  setShowCapture(false);
                  setDrawerOpen(false);
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <polyline points="15 18 9 12 15 6" />
                </svg>
                Back to Session
              </button>
            ) : (
              <button
                type="button"
                className="btn-primary rail-new-btn"
                disabled={showingCapture}
                onClick={() => openCapture("upload")}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
                New Transcription
              </button>
            )}
          </div>

          {/* Shared-Border Studio Overview Strip */}
          <div className="rail-stats-grid" aria-label="Library overview">
            <div className="rail-stat-tile">
              <span className="rail-stat-val mono">
                {String(jobs.length).padStart(2, "0")}
              </span>
              <span className="rail-stat-lbl">
                {jobs.length === 1 ? "Recording" : "Recordings"}
              </span>
            </div>
            <div className="rail-stat-tile">
              <span className="rail-stat-val mono">
                {formatTime(totalLibraryDuration)}
              </span>
              <span className="rail-stat-lbl">Total Audio</span>
            </div>
          </div>

          <div className="rail-section-head">
            <span className="rail-title-group">Library</span>
            <span className="rail-index">
              [{String(jobs.length).padStart(2, "0")}]
            </span>
          </div>

          {jobs.length >= 3 && (
            <div className="rail-search-wrap">
              <div className="rail-search">
                <svg
                  className="rail-search-icon"
                  width="13"
                  height="13"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <input
                  type="search"
                  className="rail-search-input"
                  placeholder="Filter library..."
                  value={sessionQuery}
                  onChange={(e) => setSessionQuery(e.target.value)}
                />
              </div>
            </div>
          )}

          <div className="rail-scroll">
            {jobs.length === 0 ? (
              <div className="rail-empty">
                No recordings yet. Upload audio or video, or capture from your mic to begin.
              </div>
            ) : filteredJobs.length === 0 ? (
              <div className="rail-empty">
                No sessions matching &ldquo;{sessionQuery}&rdquo;.
              </div>
            ) : (
              <ul className="session-list">
                {filteredJobs.map((job) => {
                  const isSelected = !showingCapture && selectedJobId === job.id;
                  const isPlayingNow = isSelected && playingJobId === job.id;
                  const isConfirming = confirmDeleteId === job.id;
                  const isActiveWork =
                    job.status === "queued" || job.status === "processing";

                  return (
                    <li
                      key={job.id}
                      className={`session-row ${isSelected ? "selected" : ""}`}
                    >
                      {isConfirming ? (
                        <div className="session-confirm-bar">
                          <span className="session-confirm-text">
                            Delete session?
                          </span>
                          <div className="session-confirm-actions">
                            <button
                              type="button"
                              className="btn-danger-sm"
                              onClick={() => handleConfirmDelete(job.id)}
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              className="btn-ghost btn-sm"
                              style={{
                                padding: "0.24rem 0.5rem",
                                fontSize: "0.72rem",
                              }}
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="session-select"
                            onClick={() => {
                              setSelectedJobId(job.id);
                              setShowCapture(false);
                              setDrawerOpen(false);
                              setConfirmDeleteId(null);
                            }}
                          >
                            <div className="session-row-top">
                              <span
                                className="media-icon-badge"
                                aria-hidden="true"
                              >
                                {isPlayingNow ? (
                                  <span className="eq-bars">
                                    <span />
                                    <span />
                                    <span />
                                  </span>
                                ) : job.media_kind === "video" ? (
                                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                    <polygon points="23 7 16 12 23 17 23 7" />
                                    <rect x="1" y="5" width="15" height="14" rx="2" />
                                  </svg>
                                ) : (
                                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1">
                                    <path d="M2 10v3" />
                                    <path d="M6 6v11" />
                                    <path d="M10 3v18" />
                                    <path d="M14 8v7" />
                                    <path d="M18 5v13" />
                                    <path d="M22 10v3" />
                                  </svg>
                                )}
                              </span>
                              <span
                                className="session-row-name"
                                title={job.filename}
                              >
                                {formatRecordingTitle(job.filename)}
                              </span>
                            </div>

                            <div className="session-row-meta mono">
                              <span className={`led ${job.status}`} />
                              <span>
                                {job.status === "processing"
                                  ? `${Math.round(job.progress)}%`
                                  : job.status === "queued"
                                    ? "QUEUED"
                                    : job.duration_seconds !== null
                                      ? formatTime(job.duration_seconds)
                                      : job.status.toUpperCase()}
                              </span>
                              {job.segment_count !== undefined &&
                                job.status === "completed" && (
                                  <span>
                                    · {job.segment_count}{" "}
                                    {job.segment_count === 1 ? "cue" : "cues"}
                                  </span>
                                )}
                              <span className="row-lang-tag">
                                {shortLangTag(job)}
                              </span>
                            </div>

                            {isActiveWork && (
                              <div className="session-mini-progress">
                                <span
                                  style={{
                                    width: `${Math.max(
                                      6,
                                      Math.min(100, job.progress)
                                    )}%`,
                                  }}
                                />
                              </div>
                            )}
                          </button>

                          <button
                            type="button"
                            className="session-del-btn"
                            title="Delete session"
                            aria-label={`Delete ${job.filename}`}
                            onClick={() => setConfirmDeleteId(job.id)}
                          >
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <polyline points="3 6 5 6 21 6" />
                              <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                              <path d="M10 11v6" />
                              <path d="M14 11v6" />
                            </svg>
                          </button>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {/* Quick Capture Tile */}
            {!showingCapture && (
              <div className="rail-quick-card">
                <div className="rail-quick-head">
                  <span>Quick Capture</span>
                  <span>[+]</span>
                </div>
                <div className="rail-quick-sub">
                  Drop media or record directly with 100% private local models.
                </div>
                <div className="rail-quick-actions">
                  <button
                    type="button"
                    className="rail-quick-btn"
                    onClick={() => openCapture("upload")}
                  >
                    /Upload
                  </button>
                  <button
                    type="button"
                    className="rail-quick-btn"
                    onClick={() => openCapture("record-audio")}
                  >
                    /Mic
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="rail-footer">
            <div
              className="local-status-card"
              title="All transcription models run locally on this machine"
            >
              <div className="local-status-left">
                <span className="led completed" />
                <span>Local CPU · Offline</span>
              </div>
              {cpuThreads !== null && (
                <span className="local-status-meta mono">[{cpuThreads}T]</span>
              )}
            </div>

            <div className="theme-segmented" role="group" aria-label="Theme">
              <button
                type="button"
                className={`theme-seg-btn ${theme === "dark" ? "active" : ""}`}
                aria-pressed={theme === "dark"}
                onClick={() => setTheme("dark")}
              >
                Dark
              </button>
              <button
                type="button"
                className={`theme-seg-btn ${theme === "light" ? "active" : ""}`}
                aria-pressed={theme === "light"}
                onClick={() => setTheme("light")}
              >
                Light
              </button>
            </div>
          </div>
        </aside>

        <main className="studio-stage">
          {error && (
            <div className="stage-alert" role="alert">
              <span>{error}</span>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setError(null)}
              >
                Dismiss
              </button>
            </div>
          )}

          {showingCapture ? (
            <UploadAndRecord
              key={captureInitialMode}
              initialMode={captureInitialMode}
              buzzAvailable={buzzAvailable}
              onJobCreated={handleJobCreated}
              onCancel={selectedJob ? () => setShowCapture(false) : undefined}
            />
          ) : (
            <TranscriptEditor
              job={selectedJob}
              theme={theme}
              onPlayingChange={(playing) =>
                setPlayingJobId(playing ? selectedJob.id : null)
              }
              onSegmentUpdated={handleSegmentUpdated}
            />
          )}
        </main>
      </div>
    </div>
  );
}
