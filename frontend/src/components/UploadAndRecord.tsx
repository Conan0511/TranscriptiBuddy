import { FormEvent, useEffect, useRef, useState } from "react";
import { createJob, formatTime, JobDetail, LanguageCode } from "../api";

type InputMode = "upload" | "record-audio" | "record-video";

interface Props {
  buzzAvailable: boolean;
  onJobCreated: (job: JobDetail) => void;
}

const LANGUAGE_OPTIONS: { value: LanguageCode; label: string }[] = [
  { value: "multilingual", label: "Multilingual — Cebuano + English + Filipino (High Accuracy)" },
  { value: "en", label: "English (High Accuracy — large-v3-turbo)" },
  { value: "tl", label: "Filipino / Tagalog (High Accuracy — large-v3-turbo)" },
  { value: "auto", label: "Mixed English + Filipino (High Accuracy — large-v3-turbo)" },
  { value: "ceb_accurate", label: "Cebuano / Bisaya (High Accuracy — BuzzASR)" },
  { value: "ceb_fast", label: "Cebuano / Bisaya (Fast — OmniASR 1B)" },
];

export default function UploadAndRecord({ buzzAvailable, onJobCreated }: Props) {
  const [mode, setMode] = useState<InputMode>("upload");
  const [language, setLanguage] = useState<LanguageCode>(
    buzzAvailable ? "multilingual" : "auto"
  );
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setLanguage(buzzAvailable ? "multilingual" : "auto");
  }, [buzzAvailable]);

  useEffect(() => {
    return () => {
      stopStreams();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function stopStreams() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (liveVideoRef.current) {
      liveVideoRef.current.srcObject = null;
    }
  }

  function clearSelected() {
    setSelectedFile(null);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function handleModeSwitch(next: InputMode) {
    if (isRecording) return;
    setError(null);
    clearSelected();
    setMode(next);
  }

  async function startRecording() {
    setError(null);
    clearSelected();
    const withVideo = mode === "record-video";

    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Browser recording is unavailable in this context.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: withVideo,
      });
      streamRef.current = stream;

      if (withVideo && liveVideoRef.current) {
        liveVideoRef.current.srcObject = stream;
        liveVideoRef.current.muted = true;
        await liveVideoRef.current.play().catch(() => {});
      }

      const preferredMime = withVideo
        ? MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")
          ? "video/webm;codecs=vp8,opus"
          : "video/webm"
        : MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
          ? "audio/webm;codecs=opus"
          : "audio/webm";

      const recorder = new MediaRecorder(
        stream,
        MediaRecorder.isTypeSupported(preferredMime)
          ? { mimeType: preferredMime }
          : undefined
      );
      chunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const mime = recorder.mimeType || (withVideo ? "video/webm" : "audio/webm");
        const blob = new Blob(chunksRef.current, { type: mime });
        const stamp = new Date()
          .toISOString()
          .replace(/[:.]/g, "-")
          .slice(0, 19);
        const ext = mime.includes("mp4") ? "mp4" : "webm";
        const file = new File(
          [blob],
          `${withVideo ? "video" : "audio"}-recording-${stamp}.${ext}`,
          { type: mime }
        );
        setSelectedFile(file);
        setPreviewUrl(URL.createObjectURL(blob));
        stopStreams();
        setIsRecording(false);
      };

      recorderRef.current = recorder;
      recorder.start(500);
      setRecordSeconds(0);
      setIsRecording(true);
      timerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch (err) {
      stopStreams();
      setError(
        err instanceof Error
          ? `Could not access microphone/camera: ${err.message}`
          : "Could not access microphone/camera."
      );
    }
  }

  function stopRecording() {
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.stop();
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!selectedFile || submitting) return;

    setSubmitting(true);
    setError(null);
    try {
      const job = await createJob(selectedFile, language);
      clearSelected();
      onJobCreated(job);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="card">
      <div className="mode-tabs" role="tablist">
        <button
          type="button"
          className={`tab ${mode === "upload" ? "active" : ""}`}
          disabled={isRecording || submitting}
          onClick={() => handleModeSwitch("upload")}
        >
          Upload File
        </button>
        <button
          type="button"
          className={`tab ${mode === "record-audio" ? "active" : ""}`}
          disabled={isRecording || submitting}
          onClick={() => handleModeSwitch("record-audio")}
        >
          Record Audio
        </button>
        <button
          type="button"
          className={`tab ${mode === "record-video" ? "active" : ""}`}
          disabled={isRecording || submitting}
          onClick={() => handleModeSwitch("record-video")}
        >
          Record Video
        </button>
      </div>

      <form onSubmit={handleSubmit} className="upload-panel">
        {mode === "upload" ? (
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*,video/*"
            disabled={submitting}
            onChange={(e) => {
              setError(null);
              setSelectedFile(e.target.files?.[0] ?? null);
            }}
          />
        ) : (
          <div className="recorder-box">
            {mode === "record-video" && (
              <video
                ref={liveVideoRef}
                className={`live-preview ${isRecording ? "" : "hidden"}`}
                playsInline
                muted
              />
            )}

            <div className="recorder-controls">
              {!isRecording ? (
                <button
                  type="button"
                  className="btn-record"
                  disabled={submitting}
                  onClick={startRecording}
                >
                  {selectedFile
                    ? "Re-record"
                    : mode === "record-video"
                      ? "Start Video Recording"
                      : "Start Audio Recording"}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-stop"
                  onClick={stopRecording}
                >
                  Stop Recording ({formatTime(recordSeconds)})
                </button>
              )}

              {selectedFile && !isRecording && (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={clearSelected}
                >
                  Discard
                </button>
              )}
            </div>

            {previewUrl && !isRecording && (
              <div className="recorded-preview">
                {mode === "record-video" ? (
                  <video src={previewUrl} controls className="media-player" />
                ) : (
                  <audio src={previewUrl} controls className="media-player" />
                )}
              </div>
            )}
          </div>
        )}

        <div className="submit-row">
          <select
            aria-label="Language"
            value={language}
            disabled={submitting}
            onChange={(e) => setLanguage(e.target.value as LanguageCode)}
          >
            {LANGUAGE_OPTIONS.map((opt) => {
              const needsBuzz =
                opt.value === "multilingual" || opt.value === "ceb_accurate";
              return (
                <option
                  key={opt.value}
                  value={opt.value}
                  disabled={needsBuzz && !buzzAvailable}
                >
                  {opt.label}
                  {needsBuzz && !buzzAvailable ? " (not installed)" : ""}
                </option>
              );
            })}
          </select>

          <button
            type="submit"
            disabled={!selectedFile || submitting || isRecording}
          >
            {submitting ? "Queueing..." : "Transcribe"}
          </button>
        </div>

        {error && <div className="error">{error}</div>}
      </form>
    </section>
  );
}
