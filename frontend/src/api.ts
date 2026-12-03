export type LanguageCode =
  | "multilingual"
  | "en"
  | "tl"
  | "auto"
  | "ceb_accurate"
  | "ceb_fast";

export type JobStatus = "queued" | "processing" | "completed" | "failed";

export interface TranscriptSegment {
  id: number;
  seq_index: number;
  start: number;
  end: number;
  text: string;
  original_text: string;
  edited: boolean;
}

export interface JobSummary {
  id: string;
  filename: string;
  media_kind: "audio" | "video";
  media_mime: string;
  language: LanguageCode;
  status: JobStatus;
  progress: number;
  model: string | null;
  detected_language: string | null;
  language_probability: number | null;
  duration_seconds: number | null;
  processing_seconds: number | null;
  realtime_factor: number | null;
  error: string | null;
  created_at: string;
  updated_at: string;
  segment_count?: number;
}

export interface JobDetail extends JobSummary {
  segments: TranscriptSegment[];
}

export interface HealthInfo {
  status: string;
  stage: number;
  engines: {
    whisper: string;
    cebuano_accurate: { model: string; available: boolean };
    cebuano_fast: string;
  };
  languages: Record<string, string>;
  cpu_threads: number;
}

async function parseError(res: Response, fallback: string): Promise<Error> {
  try {
    const err = await res.json();
    if (err?.detail) return new Error(String(err.detail));
  } catch {
    // ignore JSON parse failure
  }
  return new Error(`${fallback} (${res.status})`);
}

export async function fetchHealth(): Promise<HealthInfo> {
  const res = await fetch("/api/health");
  if (!res.ok) throw await parseError(res, "Health check failed");
  return res.json();
}

export async function listJobs(): Promise<JobSummary[]> {
  const res = await fetch("/api/jobs");
  if (!res.ok) throw await parseError(res, "Could not load jobs");
  const data = await res.json();
  return data.jobs ?? [];
}

export async function createJob(
  file: File,
  language: LanguageCode
): Promise<JobDetail> {
  const form = new FormData();
  form.append("file", file);
  form.append("language", language);

  const res = await fetch("/api/jobs", { method: "POST", body: form });
  if (!res.ok) throw await parseError(res, "Failed to start transcription");
  return res.json();
}

export async function getJob(jobId: string): Promise<JobDetail> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`);
  if (!res.ok) throw await parseError(res, "Could not load transcript");
  return res.json();
}

export async function updateSegment(
  jobId: string,
  segmentId: number,
  text: string
): Promise<TranscriptSegment> {
  const res = await fetch(
    `/api/jobs/${encodeURIComponent(jobId)}/segments/${segmentId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    }
  );
  if (!res.ok) throw await parseError(res, "Could not save edit");
  return res.json();
}

export async function deleteJob(jobId: string): Promise<void> {
  const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw await parseError(res, "Could not delete job");
}

export function mediaUrl(jobId: string): string {
  return `/api/jobs/${encodeURIComponent(jobId)}/media`;
}

export function downloadUrl(jobId: string, timestamps: boolean): string {
  return `/api/jobs/${encodeURIComponent(jobId)}/download?timestamps=${timestamps ? "true" : "false"}`;
}

export function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function formatRecordingTitle(filename: string): string {
  const stem = filename.replace(/\.[^/.]+$/, "");
  const match = stem.match(
    /^(audio|voice|video)-recording-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})$/i
  );
  if (match) {
    const [, kind, y, mo, d, h, mi] = match;
    const dt = new Date(
      Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi))
    );
    const label = kind.toLowerCase() === "video" ? "Video Note" : "Voice Note";
    const formatted = dt.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
    return `${label} · ${formatted}`;
  }
  return stem.replace(/[_-]+/g, " ");
}
