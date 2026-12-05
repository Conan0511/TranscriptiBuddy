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
type ActiveView = "studio" | "library" | "capture";
type LibraryCategory = "all" | "multi" | "en" | "fil" | "ceb" | "video";

export function shortLangTag(job: JobSummary): string {
  const raw = job.detected_language || job.language;
  if (raw === "ceb/en/fil" || raw === "multilingual") return "Multi";
  if (raw.startsWith("ceb")) return "Ceb";
  if (raw === "tl") return "Fil";
  if (raw === "en") return "En";
  if (raw === "auto") return "Mix";
  return raw.slice(0, 5);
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
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 2.5L14.3 9.7L21.5 12L14.3 14.3L12 21.5L9.7 14.3L2.5 12L9.7 9.7L12 2.5Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
        fill="rgba(167, 139, 250, 0.25)"
      />
      <circle cx="12" cy="12" r="1.8" fill="currentColor" />
    </svg>
  );
}

function StudioBackdrop() {
  return (
    <div className="studio-backdrop" aria-hidden="true">
      <div className="backdrop-orb backdrop-orb-main" />
      <div className="backdrop-orb backdrop-orb-right" />
      <div className="backdrop-orb backdrop-orb-left" />
      <div className="backdrop-grid" />
      <svg
        className="backdrop-traces"
        viewBox="0 0 1440 760"
        fill="none"
        preserveAspectRatio="xMidYMin slice"
      >
        <defs>
          <linearGradient id="tbTraceL" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0" />
            <stop offset="48%" stopColor="currentColor" stopOpacity="0.45" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="tbTraceR" x1="100%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0" />
            <stop offset="52%" stopColor="currentColor" stopOpacity="0.42" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Left stepped architectural light traces */}
        <path
          d="M-20 128 H144 V192 H240 V256 H336"
          stroke="url(#tbTraceL)"
          strokeWidth="1"
        />
        <path
          d="M48 0 V96 H192 V160 H288"
          stroke="url(#tbTraceL)"
          strokeWidth="1"
          opacity="0.65"
        />
        <circle cx="144" cy="128" r="2.2" fill="currentColor" opacity="0.7" />
        <circle cx="240" cy="192" r="2.2" fill="currentColor" opacity="0.55" />
        <circle cx="192" cy="96" r="1.8" fill="currentColor" opacity="0.5" />

        {/* Right stepped architectural light traces */}
        <path
          d="M1460 112 H1296 V176 H1200 V240 H1104"
          stroke="url(#tbTraceR)"
          strokeWidth="1"
        />
        <path
          d="M1392 0 V80 H1248 V144 H1152"
          stroke="url(#tbTraceR)"
          strokeWidth="1"
          opacity="0.7"
        />
        <circle cx="1296" cy="112" r="2.2" fill="currentColor" opacity="0.72" />
        <circle cx="1200" cy="176" r="2.2" fill="currentColor" opacity="0.55" />
        <circle cx="1248" cy="80" r="1.8" fill="currentColor" opacity="0.55" />

        {/* Subtle horizon orbital arcs behind header */}
        <ellipse
          cx="720"
          cy="-40"
          rx="540"
          ry="210"
          stroke="currentColor"
          strokeWidth="1"
          strokeDasharray="3 8"
          opacity="0.16"
        />
        <ellipse
          cx="720"
          cy="-40"
          rx="360"
          ry="135"
          stroke="currentColor"
          strokeWidth="1"
          opacity="0.12"
        />
      </svg>
      <div className="backdrop-grain" />
    </div>
  );
}

const LIBRARY_CATEGORIES: { id: LibraryCategory; label: string }[] = [
  { id: "all", label: "All" },
  { id: "multi", label: "Multilingual" },
  { id: "en", label: "English" },
  { id: "fil", label: "Filipino" },
  { id: "ceb", label: "Cebuano" },
  { id: "video", label: "Video" },
];

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [buzzAvailable, setBuzzAvailable] = useState(true);
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [selectedJob, setSelectedJob] = useState<JobDetail | null>(null);
  const [activeView, setActiveView] = useState<ActiveView>("studio");
  const [captureInitialMode, setCaptureInitialMode] =
    useState<CaptureInputMode>("upload");
  const [playingJobId, setPlayingJobId] = useState<string | null>(null);
  const [libraryQuery, setLibraryQuery] = useState("");
  const [libraryCategory, setLibraryCategory] =
    useState<LibraryCategory>("all");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", theme === "light" ? "#faf9fd" : "#080511");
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

  function openCapture(mode: CaptureInputMode = "upload") {
    setCaptureInitialMode(mode);
    setPlayingJobId(null);
    setActiveView("capture");
  }

  function openSession(jobId: string) {
    setSelectedJobId(jobId);
    setActiveView("studio");
    setConfirmDeleteId(null);
  }

  function handleJobCreated(job: JobDetail) {
    setJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)]);
    setSelectedJobId(job.id);
    setSelectedJob(job);
    setActiveView("studio");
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

  const totalLibraryDuration = useMemo(
    () => jobs.reduce((sum, j) => sum + (j.duration_seconds ?? 0), 0),
    [jobs]
  );

  const filteredLibrary = useMemo(() => {
    const q = libraryQuery.trim().toLowerCase();
    return jobs.filter((job) => {
      const tag = shortLangTag(job).toLowerCase();
      if (libraryCategory === "multi" && tag !== "multi" && tag !== "mix")
        return false;
      if (libraryCategory === "en" && tag !== "en") return false;
      if (libraryCategory === "fil" && tag !== "fil") return false;
      if (libraryCategory === "ceb" && tag !== "ceb") return false;
      if (libraryCategory === "video" && job.media_kind !== "video")
        return false;

      if (!q) return true;
      const title = formatRecordingTitle(job.filename).toLowerCase();
      return (
        title.includes(q) ||
        job.filename.toLowerCase().includes(q) ||
        tag.includes(q)
      );
    });
  }, [jobs, libraryQuery, libraryCategory]);

  const effectiveView: ActiveView =
    activeView === "studio" && !selectedJob ? "capture" : activeView;

  return (
    <div className="app-frame">
      <StudioBackdrop />

      {/* Sculptural Floating Glass Header */}
      <div className="top-nav-shell">
        <header className="top-nav">
          <div className="top-nav-inner">
            <div className="nav-left">
              <button
                type="button"
                className="brand-btn"
                onClick={() =>
                  setActiveView(selectedJob ? "studio" : "capture")
                }
              >
                <span className="brand-emblem">
                  <BrandStarIcon />
                </span>
                <span className="brand-title">TranscriptiBuddy</span>
                <span className="brand-pill mono">STUDIO</span>
              </button>
            </div>

            <nav className="nav-center" aria-label="Primary navigation">
              {selectedJob && (
                <button
                  type="button"
                  className={`nav-tab ${
                    effectiveView === "studio" ? "active" : ""
                  }`}
                  onClick={() => setActiveView("studio")}
                >
                  Studio
                </button>
              )}
              <button
                type="button"
                className={`nav-tab ${
                  effectiveView === "library" ? "active" : ""
                }`}
                onClick={() => setActiveView("library")}
              >
                Library
                <span className="nav-count mono">{jobs.length}</span>
                {hasActiveJobs && <span className="led processing" />}
              </button>
              <button
                type="button"
                className={`nav-tab ${
                  effectiveView === "capture" ? "active" : ""
                }`}
                onClick={() => openCapture("upload")}
              >
                Capture
              </button>
            </nav>

            <div className="nav-right">
              <div
                className="nav-status-pill"
                title="100% offline transcription on your local CPU"
              >
                <span className="led completed" />
                <span>Offline</span>
              </div>

              <button
                type="button"
                className="icon-btn"
                title={
                  theme === "dark"
                    ? "Switch to light mode"
                    : "Switch to dark mode"
                }
                aria-label={
                  theme === "dark"
                    ? "Switch to light mode"
                    : "Switch to dark mode"
                }
                onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
              >
                {theme === "dark" ? (
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                    <circle cx="12" cy="12" r="4" />
                    <line x1="12" y1="2" x2="12" y2="4" />
                    <line x1="12" y1="20" x2="12" y2="22" />
                    <line x1="4.93" y1="4.93" x2="6.34" y2="6.34" />
                    <line x1="17.66" y1="17.66" x2="19.07" y2="19.07" />
                    <line x1="2" y1="12" x2="4" y2="12" />
                    <line x1="20" y1="12" x2="22" y2="12" />
                    <line x1="6.34" y1="17.66" x2="4.93" y2="19.07" />
                    <line x1="19.07" y1="4.93" x2="17.66" y2="6.34" />
                  </svg>
                ) : (
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                    <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
                  </svg>
                )}
              </button>

              {effectiveView === "capture" && selectedJob ? (
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  aria-label="Back to studio"
                  onClick={() => setActiveView("studio")}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <polyline points="15 18 9 12 15 6" />
                  </svg>
                  <span className="nav-cta-text">Studio</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  aria-label="New recording"
                  disabled={effectiveView === "capture"}
                  onClick={() => openCapture("upload")}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
                    <line x1="12" y1="5" x2="12" y2="19" />
                    <line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                  <span className="nav-cta-text">New Recording</span>
                </button>
              )}
            </div>
          </div>
        </header>
      </div>

      <main className="studio-main">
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

        {effectiveView === "capture" && (
          <UploadAndRecord
            key={captureInitialMode}
            initialMode={captureInitialMode}
            buzzAvailable={buzzAvailable}
            onJobCreated={handleJobCreated}
            onCancel={selectedJob ? () => setActiveView("studio") : undefined}
          />
        )}

        {/* Studio View: Seamless Floating Rail + Main Stage on ONE Unified Canvas */}
        {effectiveView === "studio" && selectedJob && (
          <div className="studio-layout">
            <aside className="integrated-rail" aria-label="Recordings">
              <div className="rail-heading">
                <span>Recordings</span>
                <span className="mono">{jobs.length}</span>
              </div>

              <ul className="rail-list">
                {jobs.map((job) => {
                  const isSelected = job.id === selectedJob.id;
                  const isPlayingNow = isSelected && playingJobId === job.id;
                  const isConfirming = confirmDeleteId === job.id;
                  const isActiveWork =
                    job.status === "queued" || job.status === "processing";

                  return (
                    <li
                      key={job.id}
                      className={`rail-item ${isSelected ? "selected" : ""}`}
                    >
                      {isConfirming ? (
                        <div className="rail-confirm">
                          <span className="rail-confirm-label">Delete?</span>
                          <div className="rail-confirm-btns">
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
                              style={{ padding: "0.24rem 0.48rem", fontSize: "0.72rem" }}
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
                            className="rail-item-btn"
                            onClick={() => openSession(job.id)}
                          >
                            <div className="rail-item-title-row">
                              {isPlayingNow ? (
                                <span
                                  className="eq-bars"
                                  style={{ color: "var(--violet-bright)" }}
                                  aria-hidden="true"
                                >
                                  <span />
                                  <span />
                                  <span />
                                </span>
                              ) : (
                                <span className={`led ${job.status}`} />
                              )}
                              <span
                                className="rail-item-title"
                                title={job.filename}
                              >
                                {formatRecordingTitle(job.filename)}
                              </span>
                            </div>

                            <div className="rail-item-meta mono">
                              <span>
                                {job.status === "processing"
                                  ? `${Math.round(job.progress)}%`
                                  : job.status === "queued"
                                    ? "Queued"
                                    : job.duration_seconds !== null
                                      ? formatTime(job.duration_seconds)
                                      : job.status}
                              </span>
                              <span className="rail-item-lang">
                                {shortLangTag(job)}
                              </span>
                            </div>

                            {isActiveWork && (
                              <div className="mini-progress-bar">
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
                            className="rail-del-btn"
                            title="Delete recording"
                            aria-label={`Delete ${job.filename}`}
                            onClick={() => setConfirmDeleteId(job.id)}
                          >
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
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

              <div className="rail-footnote">
                <span className="led completed" />
                <span>Offline · Local CPU</span>
              </div>
            </aside>

            <TranscriptEditor
              job={selectedJob}
              theme={theme}
              onPlayingChange={(playing) =>
                setPlayingJobId(playing ? selectedJob.id : null)
              }
              onSegmentUpdated={handleSegmentUpdated}
            />
          </div>
        )}

        {/* Library View */}
        {effectiveView === "library" && (
          <div className="page-wrap">
            <div className="library-hub-head">
              <div>
                <h1 className="doc-title">Library</h1>
                <p className="library-subtitle">
                  {jobs.length}{" "}
                  {jobs.length === 1 ? "recording" : "recordings"} ·{" "}
                  {formatTime(totalLibraryDuration)} total audio saved locally
                </p>
              </div>

              <div className="cue-search-wrap">
                <svg
                  className="cue-search-icon"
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
                  type="text"
                  className="cue-search-input"
                  placeholder="Search recordings..."
                  value={libraryQuery}
                  onChange={(e) => setLibraryQuery(e.target.value)}
                />
                {libraryQuery && (
                  <button
                    type="button"
                    className="cue-search-clear"
                    aria-label="Clear search"
                    onClick={() => setLibraryQuery("")}
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                      <line x1="18" y1="6" x2="6" y2="18" />
                      <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                  </button>
                )}
              </div>
            </div>

            <div className="category-bar" role="group" aria-label="Filter by language or type">
              {LIBRARY_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className={`cat-pill ${
                    libraryCategory === cat.id ? "active" : ""
                  }`}
                  onClick={() => setLibraryCategory(cat.id)}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {jobs.length === 0 ? (
              <div className="empty-state">
                <p style={{ margin: "0 0 1rem" }}>
                  No recordings in your library yet.
                </p>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => openCapture("upload")}
                >
                  New Recording
                </button>
              </div>
            ) : filteredLibrary.length === 0 ? (
              <div className="empty-state">
                No recordings match your current filter.
              </div>
            ) : (
              <div className="library-grid">
                {filteredLibrary.map((job, idx) => (
                  <article
                    key={job.id}
                    className={`library-card ${idx === 0 ? "featured" : ""}`}
                  >
                    <button
                      type="button"
                      className="library-card-main"
                      onClick={() => openSession(job.id)}
                    >
                      <div className="library-card-top">
                        <span className="library-meta-chips">
                          <span className={`led ${job.status}`} />
                          <span>
                            {job.status === "processing"
                              ? `Transcribing ${Math.round(job.progress)}%`
                              : job.media_kind === "video"
                                ? "Video"
                                : "Audio"}
                          </span>
                        </span>
                        <span className="hub-tag">{shortLangTag(job)}</span>
                      </div>

                      <h2 className="library-card-title" title={job.filename}>
                        {formatRecordingTitle(job.filename)}
                      </h2>
                      <p className="library-card-sub mono">{job.filename}</p>

                      {(job.status === "queued" ||
                        job.status === "processing") && (
                        <div className="mini-progress-bar">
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

                    <div className="library-card-foot">
                      <div className="library-meta-chips mono">
                        {job.duration_seconds !== null && (
                          <span>{formatTime(job.duration_seconds)}</span>
                        )}
                        {job.segment_count !== undefined &&
                          job.status === "completed" && (
                            <>
                              <span className="meta-sep">·</span>
                              <span>
                                {job.segment_count}{" "}
                                {job.segment_count === 1 ? "cue" : "cues"}
                              </span>
                            </>
                          )}
                      </div>

                      <div className="library-row-actions">
                        {confirmDeleteId === job.id ? (
                          <>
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
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="btn-ghost btn-sm"
                              onClick={() => setConfirmDeleteId(job.id)}
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              className={
                                idx === 0
                                  ? "btn-primary btn-sm"
                                  : "btn-secondary btn-sm"
                              }
                              onClick={() => openSession(job.id)}
                            >
                              Open
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
