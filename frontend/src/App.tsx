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
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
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

const LIBRARY_CATEGORIES: { id: LibraryCategory; label: string }[] = [
  { id: "all", label: "All sessions" },
  { id: "multi", label: "Multilingual" },
  { id: "en", label: "English" },
  { id: "fil", label: "Filipino" },
  { id: "ceb", label: "Cebuano" },
  { id: "video", label: "Video" },
];

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [buzzAvailable, setBuzzAvailable] = useState(true);
  const [cpuThreads, setCpuThreads] = useState<number | null>(null);
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [selectedJob, setSelectedJob] = useState<JobDetail | null>(null);
  const [activeView, setActiveView] = useState<ActiveView>("studio");
  const [captureInitialMode, setCaptureInitialMode] =
    useState<CaptureInputMode>("upload");
  const [libraryQuery, setLibraryQuery] = useState("");
  const [libraryCategory, setLibraryCategory] =
    useState<LibraryCategory>("all");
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

  function openCapture(mode: CaptureInputMode = "upload") {
    setCaptureInitialMode(mode);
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
      const tag = shortLangTag(job);
      if (libraryCategory === "multi" && tag !== "MULTI" && tag !== "MIX")
        return false;
      if (libraryCategory === "en" && tag !== "EN") return false;
      if (libraryCategory === "fil" && tag !== "FIL") return false;
      if (libraryCategory === "ceb" && tag !== "CEB") return false;
      if (libraryCategory === "video" && job.media_kind !== "video")
        return false;

      if (!q) return true;
      const title = formatRecordingTitle(job.filename).toLowerCase();
      return (
        title.includes(q) ||
        job.filename.toLowerCase().includes(q) ||
        tag.toLowerCase().includes(q)
      );
    });
  }, [jobs, libraryQuery, libraryCategory]);

  const effectiveView: ActiveView =
    activeView === "studio" && !selectedJob ? "capture" : activeView;

  const featuredJob = filteredLibrary[0] ?? null;
  const stackedJobs = filteredLibrary.slice(1, 4);
  const extraJobs = filteredLibrary.slice(4);

  return (
    <div className="app-frame">
      {/* Razor-Thin Frosted Twinkle Top Navbar — Zero Sidebar Clutter */}
      <header className="twinkle-nav">
        <div className="twinkle-nav-inner">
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
            </button>
          </div>

          <nav className="nav-center" aria-label="Primary navigation">
            {selectedJob && (
              <button
                type="button"
                className={`nav-link ${
                  effectiveView === "studio" ? "active" : ""
                }`}
                onClick={() => setActiveView("studio")}
              >
                /Studio
              </button>
            )}
            <button
              type="button"
              className={`nav-link ${
                effectiveView === "library" ? "active" : ""
              }`}
              onClick={() => setActiveView("library")}
            >
              /Library
              <span className="nav-link-badge mono">
                [{String(jobs.length).padStart(2, "0")}]
              </span>
              {hasActiveJobs && <span className="led processing" />}
            </button>
            <button
              type="button"
              className={`nav-link ${
                effectiveView === "capture" ? "active" : ""
              }`}
              onClick={() => openCapture("upload")}
            >
              /Capture
            </button>
          </nav>

          <div className="nav-right">
            <div
              className="offline-dot-pill"
              title="100% private offline transcription running on local CPU"
            >
              <span className="led completed" />
              <span>
                Offline{cpuThreads !== null ? ` · ${cpuThreads}T` : ""}
              </span>
            </div>

            <button
              type="button"
              className="icon-square-btn"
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
                aria-label="New transcription"
                disabled={effectiveView === "capture"}
                onClick={() => openCapture("upload")}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
                <span className="nav-cta-text">New Session</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Full-Bleed Workspace */}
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

        {effectiveView === "studio" && selectedJob && (
          <TranscriptEditor
            job={selectedJob}
            jobs={jobs}
            theme={theme}
            onSelectJob={openSession}
            onOpenLibrary={() => setActiveView("library")}
            onSegmentUpdated={handleSegmentUpdated}
          />
        )}

        {effectiveView === "library" && (
          <div className="page-wrap">
            <section className="section-block" aria-label="Recordings library">
              <div className="section-rule">
                <span>Recordings Archive</span>
                <span className="section-index">
                  [{String(jobs.length).padStart(2, "0")} SESSIONS ·{" "}
                  {formatTime(totalLibraryDuration)} AUDIO]
                </span>
              </div>

              <div className="library-hub-head">
                <h1 className="doc-title">
                  <span>Your Transcription</span>{" "}
                  <span className="doc-title-muted">Library</span>
                </h1>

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
                      aria-label="Clear library search"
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

              {/* Category Filter Bar (Twinkle Blog Hub Style) */}
              <div className="category-bar" role="group" aria-label="Filter by category">
                <span className="category-label">Browse by type:</span>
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
                    + New Transcription
                  </button>
                </div>
              ) : filteredLibrary.length === 0 ? (
                <div className="empty-state">
                  No recordings match your current filter.
                </div>
              ) : (
                <>
                  {/* Asymmetric Featured Hero + Stacked List */}
                  <div
                    className={`library-hero-grid ${
                      stackedJobs.length === 0 ? "single-col" : ""
                    }`}
                  >
                    {featuredJob && (
                      <article className="featured-session-card">
                        <svg
                          className="featured-orbital-art"
                          viewBox="0 0 200 200"
                          fill="none"
                          aria-hidden="true"
                        >
                          <circle
                            cx="100"
                            cy="100"
                            r="84"
                            stroke="currentColor"
                            strokeWidth="1.2"
                            strokeDasharray="4 6"
                          />
                          <path
                            d="M100 18L116 84L182 100L116 116L100 182L84 116L18 100L84 84L100 18Z"
                            stroke="currentColor"
                            strokeWidth="2.5"
                            fill="rgba(221, 214, 254, 0.1)"
                          />
                        </svg>

                        <div className="featured-top-meta">
                          <span className="featured-kicker">
                            <span className={`led ${featuredJob.status}`} />
                            {featuredJob.id === selectedJobId
                              ? "Active Session"
                              : "Latest Session"}
                          </span>
                          <span className="hub-tag accent">
                            {shortLangTag(featuredJob)}
                          </span>
                        </div>

                        <div className="featured-main">
                          <h2
                            className="featured-title"
                            title={featuredJob.filename}
                          >
                            {formatRecordingTitle(featuredJob.filename)}
                          </h2>
                          <p className="featured-sub mono">
                            {featuredJob.filename}
                          </p>
                          {(featuredJob.status === "queued" ||
                            featuredJob.status === "processing") && (
                            <div className="mini-progress-bar">
                              <span
                                style={{
                                  width: `${Math.max(
                                    6,
                                    Math.min(100, featuredJob.progress)
                                  )}%`,
                                }}
                              />
                            </div>
                          )}
                        </div>

                        <div className="featured-foot">
                          <div className="featured-chips">
                            <span className="hub-tag">
                              {featuredJob.media_kind}
                            </span>
                            {featuredJob.duration_seconds !== null && (
                              <span className="hub-tag">
                                {formatTime(featuredJob.duration_seconds)}
                              </span>
                            )}
                            {featuredJob.segment_count !== undefined &&
                              featuredJob.status === "completed" && (
                                <span className="hub-tag">
                                  {featuredJob.segment_count}{" "}
                                  {featuredJob.segment_count === 1
                                    ? "cue"
                                    : "cues"}
                                </span>
                              )}
                          </div>

                          <div className="library-row-actions">
                            {confirmDeleteId === featuredJob.id ? (
                              <>
                                <button
                                  type="button"
                                  className="btn-danger-sm"
                                  onClick={() =>
                                    handleConfirmDelete(featuredJob.id)
                                  }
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
                                  title="Delete session"
                                  onClick={() =>
                                    setConfirmDeleteId(featuredJob.id)
                                  }
                                >
                                  Delete
                                </button>
                                <button
                                  type="button"
                                  className="btn-primary btn-sm"
                                  onClick={() => openSession(featuredJob.id)}
                                >
                                  Open in Studio
                                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                                    <line x1="5" y1="12" x2="19" y2="12" />
                                    <polyline points="12 5 19 12 12 19" />
                                  </svg>
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      </article>
                    )}

                    {stackedJobs.length > 0 && (
                      <div className="library-stack">
                        {stackedJobs.map((job) => (
                          <article key={job.id} className="library-row-card">
                            <button
                              type="button"
                              className="library-row-main"
                              onClick={() => openSession(job.id)}
                            >
                              <h3
                                className="library-row-title"
                                title={job.filename}
                              >
                                {formatRecordingTitle(job.filename)}
                              </h3>
                              <div className="library-row-meta mono">
                                <span className={`led ${job.status}`} />
                                <span>
                                  {job.status === "processing"
                                    ? `${Math.round(job.progress)}%`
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
                                <span className="hub-tag accent">
                                  {shortLangTag(job)}
                                </span>
                              </div>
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
                                <button
                                  type="button"
                                  className="icon-square-btn"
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
                              )}
                            </div>
                          </article>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Additional Sessions in 3-Column Shared-Border Grid */}
                  {extraJobs.length > 0 && (
                    <div className="library-extra-grid">
                      {extraJobs.map((job) => (
                        <article key={job.id} className="library-grid-tile">
                          <button
                            type="button"
                            className="library-row-main"
                            onClick={() => openSession(job.id)}
                          >
                            <h3
                              className="library-row-title"
                              title={job.filename}
                            >
                              {formatRecordingTitle(job.filename)}
                            </h3>
                            <div className="library-row-meta mono">
                              <span className={`led ${job.status}`} />
                              <span>
                                {job.duration_seconds !== null
                                  ? formatTime(job.duration_seconds)
                                  : job.status.toUpperCase()}
                              </span>
                              <span className="hub-tag accent">
                                {shortLangTag(job)}
                              </span>
                            </div>
                          </button>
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
                                  className="btn-secondary btn-sm"
                                  onClick={() => openSession(job.id)}
                                >
                                  Open
                                </button>
                                <button
                                  type="button"
                                  className="btn-ghost btn-sm"
                                  onClick={() => setConfirmDeleteId(job.id)}
                                >
                                  Delete
                                </button>
                              </>
                            )}
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
