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

function shortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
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
      setError(err instanceof Error ? err.message : "Could not load recordings");
    }
  }, []);

  const refreshSelected = useCallback(async (id: string) => {
    try {
      const detail = await getJob(id);
      setSelectedJob(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load transcript");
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
    <div className="studio-shell">
      <aside className="rail">
        <div className="rail-top">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <span className="brand-name">TranscriptiBuddy</span>
          </div>

          <button
            type="button"
            className="btn-primary btn-new"
            onClick={() => setShowCapture(true)}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
            New Recording
          </button>
        </div>

        <div className="rail-section-label">
          <span>Library</span>
          <span className="mono">{jobs.length}</span>
        </div>

        <div className="rail-list-wrap">
          {jobs.length === 0 ? (
            <p className="rail-empty">
              Your transcripts will appear here. Everything stays stored locally on this machine.
            </p>
          ) : (
            <ul className="rail-list">
              {jobs.map((job) => {
                const isSelected = !showingCapture && selectedJobId === job.id;
                return (
                  <li
                    key={job.id}
                    className={`rail-item ${isSelected ? "selected" : ""}`}
                  >
                    <button
                      type="button"
                      className="rail-item-btn"
                      onClick={() => {
                        setSelectedJobId(job.id);
                        setShowCapture(false);
                      }}
                    >
                      <div className="rail-item-title" title={job.filename}>
                        {formatRecordingTitle(job.filename)}
                      </div>
                      <div className="rail-item-meta">
                        <span className={`status-dot ${job.status}`} />
                        <span>
                          {job.status === "processing"
                            ? `${Math.round(job.progress)}%`
                            : job.status === "queued"
                              ? "Queued"
                              : job.duration_seconds !== null
                                ? formatTime(job.duration_seconds)
                                : job.status}
                        </span>
                        <span className="kicker-sep">·</span>
                        <span>{shortDate(job.created_at)}</span>
                      </div>
                    </button>
                    <button
                      type="button"
                      className="rail-delete-btn"
                      title="Delete recording"
                      aria-label={`Delete ${job.filename}`}
                      onClick={() => handleDelete(job.id)}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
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

        <div className="rail-footer">
          <span className="offline-dot" />
          <span>Offline · Local CPU</span>
        </div>
      </aside>

      <main className="canvas">
        {error && (
          <div className="canvas-alert">
            <span>{error}</span>
            <button type="button" className="btn-subtle btn-sm" onClick={() => setError(null)}>
              Dismiss
            </button>
          </div>
        )}

        {showingCapture ? (
          <div className="capture-scroll">
            <UploadAndRecord
              buzzAvailable={buzzAvailable}
              onJobCreated={handleJobCreated}
              onCancel={selectedJob ? () => setShowCapture(false) : undefined}
            />
          </div>
        ) : (
          <TranscriptEditor
            job={selectedJob}
            onSegmentUpdated={handleSegmentUpdated}
          />
        )}
      </main>
    </div>
  );
}
