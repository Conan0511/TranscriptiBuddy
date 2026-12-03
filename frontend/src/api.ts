export type LanguageCode = "auto" | "en" | "tl" | "ceb";

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
}

export interface TranscriptionResponse {
  filename: string;
  language: string;
  language_probability: number;
  duration_seconds: number;
  processing_seconds: number;
  realtime_factor: number;
  model: string;
  segments: TranscriptSegment[];
}

export async function transcribeFile(
  file: File,
  language: LanguageCode
): Promise<TranscriptionResponse> {
  const form = new FormData();
  form.append("file", file);
  form.append("language", language);

  const res = await fetch("/api/transcribe", {
    method: "POST",
    body: form,
  });

  if (!res.ok) {
    let detail = `Transcription failed (${res.status})`;
    try {
      const err = await res.json();
      if (err?.detail) detail = String(err.detail);
    } catch {
      // keep fallback message
    }
    throw new Error(detail);
  }

  return res.json();
}
