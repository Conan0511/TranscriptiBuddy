import { FormEvent, useState } from "react";
import { LanguageCode, transcribeFile, TranscriptionResponse } from "./api";

const LANGUAGE_OPTIONS: { value: LanguageCode; label: string }[] = [
  { value: "auto", label: "Auto (English / Filipino)" },
  { value: "en", label: "English" },
  { value: "tl", label: "Filipino / Tagalog" },
  { value: "ceb", label: "Cebuano / Bisaya" },
];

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
  const [language, setLanguage] = useState<LanguageCode>("ceb");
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
      const data = await transcribeFile(file, language);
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
          Local, private audio &amp; video transcription — Stage 2 (English, Filipino &amp;
          Cebuano)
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
          <select
            aria-label="Language"
            value={language}
            disabled={loading}
            onChange={(e) => setLanguage(e.target.value as LanguageCode)}
          >
            {LANGUAGE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          <button type="submit" disabled={!file || loading}>
            {loading ? "Transcribing..." : "Transcribe"}
          </button>
        </form>

        {loading && (
          <p className="status">
            {language === "ceb"
              ? "Running Cebuano model (omniASR-CTC-1B INT8 + Ceb/En lexicon) locally on CPU..."
              : "Running Whisper (small INT8) locally on CPU..."}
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
