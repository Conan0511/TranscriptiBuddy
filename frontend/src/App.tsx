import { useCallback, useEffect, useState } from "react";
import {
  deleteJob,
  fetchHealth,
  formatTime,
  getJob,
  JobDetail,
  JobSummary,
  listJobs,
  TranscriptSegment,
} from "./api";
import TranscriptEditor from "./components/TranscriptEditor";
import UploadAndRecord from "./components/UploadAndRecord";

export default function App() {
  const [buzzAvailable, setBuzzAvailable] = useState(true);
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [selectedJob, setSelectedJob] = useState<JobDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshJobs = useCallback(async () => {
    try {
      const list = await listJobs();
      setJobs(list);
      setSelectedJobId((prev) => prev ?? (list[0]?.id ?? null));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load jobs");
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

  // Poll only while at least one job is queued or processing.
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

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div>
          <h1>TranscriptiBuddy</h1>
          <p className="subtitle">
            Local, private transcription for English, Filipino &amp; Cebuano
          </p>
        </div>
      </header>

      {error && <div className="error global-error">{error}</div>}

      <div className="workspace">
        <aside className="sidebar card">
          <h2 className="section-title">Recordings ({jobs.length})</h2>
          {jobs.length === 0 ? (
            <p className="empty">No recordings yet. Upload or record one to start.</p>
          ) : (
            <ul className="job-list">
              {jobs.map((job) => (
                <li
                  key={job.id}
                  className={`job-item ${selectedJobId === job.id ? "selected" : ""}`}
                >
                  <button
                    type="button"
                    className="job-select-btn"
                    onClick={() => setSelectedJobId(job.id)}
                  >
                    <div className="job-item-name" title={job.filename}>
                      {job.filename}
                    </div>
                    <div className="job-item-meta">
                      <span className={`pill ${job.status}`}>
                        {job.status === "processing"
                          ? `${Math.round(job.progress)}%`
                          : job.status}
                      </span>
                      {job.duration_seconds !== null && (
                        <span>{formatTime(job.duration_seconds)}</span>
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    className="delete-btn"
                    title="Delete recording"
                    aria-label={`Delete ${job.filename}`}
                    onClick={() => handleDelete(job.id)}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>

        <main className="main-pane">
          <UploadAndRecord
            buzzAvailable={buzzAvailable}
            onJobCreated={handleJobCreated}
          />

          {selectedJob && (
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
