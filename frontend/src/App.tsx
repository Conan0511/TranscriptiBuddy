import { FormEvent, useState } from "react";
import { transcribeFile, TranscriptionResponse } from "./api";

function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}

export default function App() {
  const [file, setFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<TranscriptionResponse | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!file) return;

    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const data = await transcribeFile(file);
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unexpected error");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="container">
      <header>
        <h1>TranscriptiBuddy</h1>
        <p className="subtitle">
          Local, private audio &amp; video transcription — Stage 1 (single-file upload)
        </p>
      </header>

      <section className="card">
        <form className="upload-form" onSubmit={handleSubmit}>
          <input
            type="file"
            accept="audio/*,video/*"
            disabled={loading}
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          <button type="submit" disabled={!file || loading}>
            {loading ? "Transcribing..." : "Transcribe"}
          </button>
        </form>

        {loading && (
          <p className="status">
            Running locally on CPU (first run also downloads the Whisper model)...
          </p>
        )}

        {error && <div className="error">{error}</div>}
      </section>

      {result && (
        <section className="card">
          <div className="meta">
            <span>
              File: <strong>{result.filename}</strong>
            </span>
            <span>
              Language:{" "}
              <strong>
                {result.language} ({Math.round(result.language_probability * 100)}%)
              </strong>
            </span>
            <span>
              Duration: <strong>{formatTime(result.duration_seconds)}</strong>
            </span>
            <span>
              Processed in: <strong>{result.processing_seconds}s</strong> (RTF{" "}
              {result.realtime_factor}x)
            </span>
            <span>
              Model: <strong>{result.model}</strong>
            </span>
          </div>

          {result.segments.length === 0 ? (
            <p className="empty">No speech detected in this recording.</p>
          ) : (
            <ol className="segments">
              {result.segments.map((seg, idx) => (
                <li key={`${seg.start}-${idx}`} className="segment">
                  <span className="timestamp">
                    {formatTime(seg.start)} – {formatTime(seg.end)}
                  </span>
                  <span className="text">{seg.text}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      )}
    </main>
  );
}
