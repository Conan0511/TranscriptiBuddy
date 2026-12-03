import { DragEvent, FormEvent, useEffect, useRef, useState } from "react";
import { createJob, formatTime, JobDetail, LanguageCode } from "../api";

type InputMode = "upload" | "record-audio" | "record-video";

interface Props {
  buzzAvailable: boolean;
  onJobCreated: (job: JobDetail) => void;
  onCancel?: () => void;
}

const LANGUAGE_OPTIONS: { value: LanguageCode; label: string; hint: string }[] = [
  {
    value: "multilingual",
    label: "Multilingual — Cebuano + English + Filipino",
    hint: "High accuracy · auto-switches across languages",
  },
  {
    value: "en",
    label: "English",
    hint: "High accuracy · large-v3-turbo",
  },
  {
    value: "tl",
    label: "Filipino / Tagalog",
    hint: "High accuracy · large-v3-turbo",
  },
  {
    value: "auto",
    label: "Mixed English + Filipino",
    hint: "High accuracy · Taglish code-switching",
  },
  {
    value: "ceb_accurate",
    label: "Cebuano / Bisaya (High Accuracy)",
    hint: "BuzzASR whisper-large-v3 INT8",
  },
  {
    value: "ceb_fast",
    label: "Cebuano / Bisaya (Fast Draft)",
    hint: "OmniASR 1B + Ceb/En lexicon",
  },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function UploadAndRecord({
  buzzAvailable,
  onJobCreated,
  onCancel,
}: Props) {
  const [mode, setMode] = useState<InputMode>("upload");
  const [language, setLanguage] = useState<LanguageCode>(
    buzzAvailable ? "multilingual" : "auto"
  );
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);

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

  function stopVisualizer() {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
  }

  function stopStreams() {
    stopVisualizer();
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

  function startVisualizer(stream: MediaStream) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const audioCtx = new AudioCtx();
    audioCtxRef.current = audioCtx;
    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.78;
    source.connect(analyser);

    const data = new Uint8Array(analyser.frequencyBinCount);
    const bars = 40;

    const draw = () => {
      rafRef.current = requestAnimationFrame(draw);
      analyser.getByteFrequencyData(data);

      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const gap = 4;
      const barW = Math.max(2, (w - gap * (bars - 1)) / bars);
      const midY = h / 2;

      for (let i = 0; i < bars; i++) {
        const val = data[i % data.length] / 255;
        const barH = Math.max(3, val * (h - 8));
        const x = i * (barW + gap);
        ctx.fillStyle = val > 0.12 ? "#C84B31" : "#D6D1C7";
        ctx.beginPath();
        ctx.roundRect(x, midY - barH / 2, barW, barH, 2);
        ctx.fill();
      }
    };
    draw();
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

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragActive(false);
    if (submitting) return;
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) {
      setError(null);
      setSelectedFile(dropped);
    }
  }

  async function startRecording() {
    setError(null);
    clearSelected();
    const withVideo = mode === "record-video";

    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Browser recording is unavailable in this browser context.");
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
        const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
        const ext = mime.includes("mp4") ? "mp4" : "webm";
        const file = new File(
          [blob],
          `${withVideo ? "video" : "voice"}-recording-${stamp}.${ext}`,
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
      requestAnimationFrame(() => startVisualizer(stream));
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

  const activeLangMeta = LANGUAGE_OPTIONS.find((o) => o.value === language);

  return (
    <div className="capture-shell">
      <div className="capture-header">
        <div>
          <span className="eyebrow">New Transcript</span>
          <h2 className="capture-title">Capture or upload audio &amp; video</h2>
          <p className="capture-lead">
            Processed completely offline on your machine. Supports interviews, lectures,
            and multilingual Cebuano, English, or Filipino recordings.
          </p>
        </div>
        {onCancel && (
          <button
            type="button"
            className="btn-subtle"
            disabled={isRecording || submitting}
            onClick={onCancel}
          >
            Back to transcript
          </button>
        )}
      </div>

      <div className="segmented-control" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "upload"}
          className={`segment-tab ${mode === "upload" ? "active" : ""}`}
          disabled={isRecording || submitting}
          onClick={() => handleModeSwitch("upload")}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="17 8 12 3 7 8" />
            <line x1="12" y1="3" x2="12" y2="15" />
          </svg>
          Upload File
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "record-audio"}
          className={`segment-tab ${mode === "record-audio" ? "active" : ""}`}
          disabled={isRecording || submitting}
          onClick={() => handleModeSwitch("record-audio")}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <rect x="9" y="2" width="6" height="12" rx="3" />
            <path d="M5 10a7 7 0 0 0 14 0" />
            <line x1="12" y1="19" x2="12" y2="22" />
          </svg>
          Record Voice
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "record-video"}
          className={`segment-tab ${mode === "record-video" ? "active" : ""}`}
          disabled={isRecording || submitting}
          onClick={() => handleModeSwitch("record-video")}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <polygon points="23 7 16 12 23 17 23 7" />
            <rect x="1" y="5" width="15" height="14" rx="2" />
          </svg>
          Record Video
        </button>
      </div>

      <form onSubmit={handleSubmit} className="capture-form">
        {mode === "upload" ? (
          <div
            className={`dropzone ${dragActive ? "drag-active" : ""} ${selectedFile ? "has-file" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            onClick={() => {
              if (!selectedFile && !submitting) fileInputRef.current?.click();
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*,video/*"
              className="sr-only"
              disabled={submitting}
              onChange={(e) => {
                setError(null);
                setSelectedFile(e.target.files?.[0] ?? null);
              }}
            />

            {!selectedFile ? (
              <div className="dropzone-empty">
                <div className="dropzone-icon">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
                    <path d="M12 3v12" />
                    <path d="m7 8 5-5 5 5" />
                    <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
                  </svg>
                </div>
                <p className="dropzone-prompt">
                  Drop an audio or video file here, or{" "}
                  <span className="dropzone-browse">browse your computer</span>
                </p>
                <p className="dropzone-formats">
                  MP3 · WAV · M4A · OGG · MP4 · WEBM · MOV
                </p>
              </div>
            ) : (
              <div className="file-chip" onClick={(e) => e.stopPropagation()}>
                <div className="file-chip-info">
                  <span className="file-chip-badge">READY</span>
                  <div>
                    <div className="file-chip-name">{selectedFile.name}</div>
                    <div className="file-chip-size">{formatBytes(selectedFile.size)}</div>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-subtle"
                  disabled={submitting}
                  onClick={clearSelected}
                >
                  Change file
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="studio-recorder">
            {mode === "record-video" && (
              <video
                ref={liveVideoRef}
                className={`live-video ${isRecording ? "" : "hidden"}`}
                playsInline
                muted
              />
            )}

            <div className="recorder-stage">
              {isRecording ? (
                <>
                  <div className="rec-indicator">
                    <span className="rec-dot" />
                    <span>RECORDING</span>
                    <span className="rec-timer">{formatTime(recordSeconds)}</span>
                  </div>
                  <canvas ref={canvasRef} className="waveform-canvas" />
                  <button
                    type="button"
                    className="btn-accent"
                    onClick={stopRecording}
                  >
                    Stop Recording
                  </button>
                </>
              ) : selectedFile && previewUrl ? (
                <div className="recorded-ready">
                  <div className="recorded-meta">
                    <span className="file-chip-badge">CAPTURED</span>
                    <span className="file-chip-name">{selectedFile.name}</span>
                    <span className="file-chip-size">{formatBytes(selectedFile.size)}</span>
                  </div>
                  {mode === "record-video" ? (
                    <video src={previewUrl} controls className="preview-media" />
                  ) : (
                    <audio src={previewUrl} controls className="preview-media" />
                  )}
                  <div className="recorded-actions">
                    <button type="button" className="btn-subtle" onClick={startRecording}>
                      Record again
                    </button>
                    <button type="button" className="btn-subtle" onClick={clearSelected}>
                      Discard
                    </button>
                  </div>
                </div>
              ) : (
                <div className="recorder-idle">
                  <button
                    type="button"
                    className="btn-record-circle"
                    disabled={submitting}
                    onClick={startRecording}
                  >
                    <span className="btn-record-core" />
                  </button>
                  <p className="dropzone-prompt">
                    {mode === "record-video"
                      ? "Click to start recording camera & microphone"
                      : "Click to start recording from your microphone"}
                  </p>
                  <p className="dropzone-formats">Saved locally · Never uploaded to the cloud</p>
                </div>
              )}
            </div>
          </div>
        )}

        <div className="capture-footer">
          <label htmlFor="language-select" className="field-label">
            Language &amp; Engine
          </label>
          <div className="language-action-row">
            <select
              id="language-select"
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
              className="btn-primary btn-submit"
              disabled={!selectedFile || submitting || isRecording}
            >
              {submitting ? "Adding to queue..." : "Transcribe"}
            </button>
          </div>
          {activeLangMeta && (
            <span className="field-hint">{activeLangMeta.hint}</span>
          )}
        </div>

        {error && <div className="alert-error">{error}</div>}
      </form>
    </div>
  );
}
