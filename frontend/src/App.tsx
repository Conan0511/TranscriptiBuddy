import { useCallback, useEffect, useState } from "react";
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
import UploadAndRecord from "./components/UploadAndRecord";

function shortLangTag(job: JobSummary): string {
  const raw = job.detected_language || job.language;
  if (raw === "ceb/en/fil" || raw === "multilingual") return "MULTI";
  if (raw.startsWith("ceb")) return "CEB";
  if (raw === "tl") return "FIL";
  if (raw === "en") return "EN";
  return raw.toUpperCase().slice(0, 5);
}

export default function App() {
  const [buzzAvailable, setBuzzAvailable] = useState(true);
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [selectedJob, setSelectedJob] = useState<JobDetail | null>(null);
  const [showCapture, setShowCapture] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
      .then((h) => setBuzzAvailable(Boolean(h.engines.cebuano_accurate.available)))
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

  function handleJobCreated(job: JobDetail) {
    setJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)]);
    setSelectedJobId(job.id);
    setSelectedJob(job);
    setShowCapture(false);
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

  async function handleDelete(jobId: string) {
    try {
      await deleteJob(jobId);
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

  const showingCapture = showCapture || !selectedJob;

  return (
    <div className="app-frame">
      {/* Top Studio Bar */}
      <header className="studio-topbar">
        <div className="brand-group">
          <div className="brand-wave" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
          </div>
          <span className="brand-title">TranscriptiBuddy</span>
          <span className="brand-tag mono">AUDIO STUDIO</span>
        </div>

        <div className="topbar-right">
          <div className="telemetry-pill mono">
            <span className="led completed" />
            LOCAL CPU · OFFLINE
          </div>
          <button
            type="button"
            className="btn-amber btn-sm"
            onClick={() => setShowCapture(true)}
          >
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            New Session
          </button>
        </div>
      </header>

      {/* Main Split Workstation */}
      <div className="studio-body">
        <aside className="sessions-rail">
          <div className="rail-header mono">
            <span>SESSIONS</span>
            <span className="rail-count">{jobs.length}</span>
          </div>

          <div className="rail-scroll">
            {jobs.length === 0 ? (
              <div className="rail-empty">
                No audio or video sessions yet. Click <strong>New Session</strong> to upload or record.
              </div>
            ) : (
              <ul className="session-list">
                {jobs.map((job) => {
                  const isSelected = !showingCapture && selectedJobId === job.id;
                  return (
                    <li
                      key={job.id}
                      className={`session-row ${isSelected ? "selected" : ""}`}
                    >
                      <button
                        type="button"
                        className="session-select"
                        onClick={() => {
                          setSelectedJobId(job.id);
                          setShowCapture(false);
                        }}
                      >
                        <div className="session-row-top">
                          <span className="media-type-icon" aria-hidden="true">
                            {job.media_kind === "video" ? (
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <polygon points="23 7 16 12 23 17 23 7" />
                                <rect x="1" y="5" width="15" height="14" rx="2" />
                              </svg>
                            ) : (
                              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <path d="M2 10v3" />
                                <path d="M6 6v11" />
                                <path d="M10 3v18" />
                                <path d="M14 8v7" />
                                <path d="M18 5v13" />
                                <path d="M22 10v3" />
                              </svg>
                            )}
                          </span>
                          <span className="session-row-name" title={job.filename}>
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
                          <span className="row-lang-tag">{shortLangTag(job)}</span>
                        </div>
                      </button>

                      <button
                        type="button"
                        className="session-del-btn"
                        title="Delete session"
                        aria-label={`Delete ${job.filename}`}
                        onClick={() => handleDelete(job.id)}
                      >
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <line x1="18" y1="6" x2="6" y2="18" />
                          <line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>

        <main className="studio-stage">
          {error && (
            <div className="stage-alert">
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
              buzzAvailable={buzzAvailable}
              onJobCreated={handleJobCreated}
              onCancel={selectedJob ? () => setShowCapture(false) : undefined}
            />
          ) : (
            <TranscriptEditor
              job={selectedJob}
              onSegmentUpdated={handleSegmentUpdated}
            />
          )}
        </main>
      </div>
    </div>
  );
}
