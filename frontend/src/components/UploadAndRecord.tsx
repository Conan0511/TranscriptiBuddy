import { DragEvent, FormEvent, useEffect, useRef, useState } from "react";
import { createJob, formatTime, JobDetail, LanguageCode } from "../api";

export type CaptureInputMode = "upload" | "record-audio" | "record-video";

interface Props {
  initialMode?: CaptureInputMode;
  buzzAvailable: boolean;
  onJobCreated: (job: JobDetail) => void;
  onCancel?: () => void;
}

interface LanguageOption {
  value: LanguageCode;
  code: string;
  label: string;
  tag: string;
  desc: string;
  engine: string;
  needsBuzz?: boolean;
}

const LANGUAGE_OPTIONS: LanguageOption[] = [
  {
    value: "multilingual",
    code: "MULTI",
    label: "Multilingual",
    tag: "Recommended",
    desc: "Cebuano, English & Filipino with automatic code-switching",
    engine: "BuzzASR whisper-large-v3 INT8",
    needsBuzz: true,
  },
  {
    value: "en",
    code: "EN",
    label: "English",
    tag: "High Accuracy",
    desc: "Clean English interviews, lectures, and voice notes",
    engine: "faster-whisper large-v3-turbo INT8",
  },
  {
    value: "tl",
    code: "FIL",
    label: "Filipino / Tagalog",
    tag: "High Accuracy",
    desc: "Natural Filipino and Tagalog speech recognition",
    engine: "faster-whisper large-v3-turbo INT8",
  },
  {
    value: "auto",
    code: "MIX",
    label: "Mixed EN + Filipino",
    tag: "Taglish",
    desc: "Per-window code-switching between English and Tagalog",
    engine: "faster-whisper large-v3-turbo INT8",
  },
  {
    value: "ceb_accurate",
    code: "CEB",
    label: "Cebuano / Bisaya",
    tag: "High Accuracy",
    desc: "Fine-tuned Whisper Large model for Cebuano speech",
    engine: "BuzzASR whisper-large-v3 INT8",
    needsBuzz: true,
  },
  {
    value: "ceb_fast",
    code: "FAST",
    label: "Cebuano / Bisaya",
    tag: "Fast Draft",
    desc: "Quick ONNX CTC pass with Cebuano + English lexicon",
    engine: "omniASR-CTC-1B INT8",
  },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileExtBadge(name: string): string {
  const m = name.match(/\.([^.]+)$/);
  return m ? m[1].toUpperCase().slice(0, 5) : "MEDIA";
}

function isVideoFile(file: File): boolean {
  if (file.type.startsWith("video/")) return true;
  return /\.(mp4|webm|mov|mkv|avi|m4v)$/i.test(file.name);
}

export default function UploadAndRecord({
  initialMode = "upload",
  buzzAvailable,
  onJobCreated,
  onCancel,
}: Props) {
  const [mode, setMode] = useState<CaptureInputMode>(initialMode);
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
  const previewUrlRef = useRef<string | null>(null);

  useEffect(() => {
    setLanguage(buzzAvailable ? "multilingual" : "auto");
  }, [buzzAvailable]);

  useEffect(() => {
    previewUrlRef.current = previewUrl;
  }, [previewUrl]);

  useEffect(() => {
    return () => {
      stopStreams();
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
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

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    const audioCtx = new AudioCtx();
    audioCtxRef.current = audioCtx;
    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.76;
    source.connect(analyser);

    const data = new Uint8Array(analyser.frequencyBinCount);
    const bars = 44;

    const draw = () => {
      rafRef.current = requestAnimationFrame(draw);
      analyser.getByteFrequencyData(data);

      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w === 0 || h === 0) return;
      if (
        canvas.width !== Math.floor(w * dpr) ||
        canvas.height !== Math.floor(h * dpr)
      ) {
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
        const barH = Math.max(4, val * (h - 10));
        const x = i * (barW + gap);
        if (val > 0.78) {
          ctx.fillStyle = "#FB7185";
        } else if (val > 0.35) {
          ctx.fillStyle = "#C4B5FD";
        } else if (val > 0.08) {
          ctx.fillStyle = "#8B5CF6";
        } else {
          ctx.fillStyle = "#2F244D";
        }
        ctx.beginPath();
        ctx.roundRect(x, midY - barH / 2, barW, barH, 1.5);
        ctx.fill();
      }
    };
    draw();
  }

  function stageFile(file: File | null) {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setSelectedFile(file);
    if (file) {
      setPreviewUrl(URL.createObjectURL(file));
    }
  }

  function clearSelected() {
    stageFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function handleModeSwitch(next: CaptureInputMode) {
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
      stageFile(dropped);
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
        const mime =
          recorder.mimeType || (withVideo ? "video/webm" : "audio/webm");
        const blob = new Blob(chunksRef.current, { type: mime });
        const stamp = new Date()
          .toISOString()
          .replace(/[:.]/g, "-")
          .slice(0, 19);
        const ext = mime.includes("mp4") ? "mp4" : "webm";
        const file = new File(
          [blob],
          `${withVideo ? "video" : "voice"}-recording-${stamp}.${ext}`,
          { type: mime }
        );
        stageFile(file);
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
    <div className="intake-container">
      <div className="intake-shell">
        <div className="section-rule">
          <span>New Transcription · Capture Source</span>
          <span className="section-index">[01/02]</span>
        </div>

        <div className="intake-head">
          <div>
            <h1 className="intake-title">
              <span>Import or record</span>{" "}
              <span className="doc-title-muted">audio &amp; video</span>
            </h1>
            <p className="intake-desc">
              Transcribe interviews, lectures, and voice notes completely offline
              with synced waveform playback and inline editing.
            </p>
          </div>
          {onCancel && (
            <button
              type="button"
              className="btn-ghost btn-sm"
              disabled={isRecording || submitting}
              onClick={onCancel}
            >
              Cancel
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="intake-form">
          <div className="mode-switch" role="tablist" aria-label="Capture source">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "upload"}
              className={`mode-btn ${mode === "upload" ? "active" : ""}`}
              disabled={isRecording || submitting}
              onClick={() => handleModeSwitch("upload")}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="17 8 12 3 7 8" />
                <line x1="12" y1="3" x2="12" y2="15" />
              </svg>
              /Upload File
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "record-audio"}
              className={`mode-btn ${mode === "record-audio" ? "active" : ""}`}
              disabled={isRecording || submitting}
              onClick={() => handleModeSwitch("record-audio")}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="9" y="2" width="6" height="12" rx="3" />
                <path d="M5 10a7 7 0 0 0 14 0" />
                <line x1="12" y1="19" x2="12" y2="22" />
              </svg>
              /Record Mic
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "record-video"}
              className={`mode-btn ${mode === "record-video" ? "active" : ""}`}
              disabled={isRecording || submitting}
              onClick={() => handleModeSwitch("record-video")}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polygon points="23 7 16 12 23 17 23 7" />
                <rect x="1" y="5" width="15" height="14" rx="2" />
              </svg>
              /Record Video
            </button>
          </div>

          {mode === "upload" ? (
            <div
              className={`studio-dropzone ${dragActive ? "drag-active" : ""} ${
                selectedFile ? "has-file" : ""
              }`}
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
                  stageFile(e.target.files?.[0] ?? null);
                }}
              />

              {!selectedFile ? (
                <div className="dropzone-body">
                  <div className="star-node-emblem" aria-hidden="true">
                    <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
                      <path
                        d="M12 2.5L14.3 9.7L21.5 12L14.3 14.3L12 21.5L9.7 14.3L2.5 12L9.7 9.7L12 2.5Z"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinejoin="round"
                        fill="rgba(167, 139, 250, 0.2)"
                      />
                    </svg>
                  </div>
                  <p className="dropzone-cta">
                    Drop an audio or video file here, or{" "}
                    <span className="link-violet">browse files</span>
                  </p>
                  <p className="dropzone-sub mono">
                    MP3 · WAV · M4A · OGG · MP4 · WEBM · MOV · LONG FILES SUPPORTED
                  </p>
                </div>
              ) : (
                <div
                  className="staged-wrap"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="staged-file">
                    <div className="staged-left">
                      <span className="format-badge mono">
                        {fileExtBadge(selectedFile.name)}
                      </span>
                      <div className="staged-meta">
                        <div className="staged-name">{selectedFile.name}</div>
                        <div className="staged-size mono">
                          {formatBytes(selectedFile.size)} · Ready to transcribe
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      disabled={submitting}
                      onClick={clearSelected}
                    >
                      Replace
                    </button>
                  </div>

                  {previewUrl &&
                    (isVideoFile(selectedFile) ? (
                      <video
                        src={previewUrl}
                        controls
                        className="review-media"
                      />
                    ) : (
                      <audio
                        src={previewUrl}
                        controls
                        className="review-media"
                      />
                    ))}
                </div>
              )}
            </div>
          ) : (
            <div className="recorder-console">
              {mode === "record-video" && (
                <video
                  ref={liveVideoRef}
                  className={`live-cam ${isRecording ? "" : "hidden"}`}
                  playsInline
                  muted
                />
              )}

              {isRecording ? (
                <div className="recorder-active">
                  <div className="rec-hud mono">
                    <span className="rec-pill">
                      <span className="rec-led" />
                      REC
                    </span>
                    <span className="rec-clock">
                      {formatTime(recordSeconds)}
                    </span>
                  </div>
                  <canvas ref={canvasRef} className="vu-canvas" />
                  <button
                    type="button"
                    className="btn-stop-rec"
                    onClick={stopRecording}
                  >
                    <span className="stop-square" />
                    Stop Recording
                  </button>
                </div>
              ) : selectedFile && previewUrl ? (
                <div className="captured-review">
                  <div className="staged-left">
                    <span className="format-badge mono">CAPTURED</span>
                    <div className="staged-meta">
                      <div className="staged-name">{selectedFile.name}</div>
                      <div className="staged-size mono">
                        {formatBytes(selectedFile.size)}
                      </div>
                    </div>
                  </div>
                  {mode === "record-video" ? (
                    <video src={previewUrl} controls className="review-media" />
                  ) : (
                    <audio src={previewUrl} controls className="review-media" />
                  )}
                  <div className="review-actions">
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={startRecording}
                    >
                      Record Again
                    </button>
                    <button
                      type="button"
                      className="btn-ghost btn-sm"
                      onClick={clearSelected}
                    >
                      Discard
                    </button>
                  </div>
                </div>
              ) : (
                <div className="recorder-standby">
                  <button
                    type="button"
                    className="rec-trigger"
                    disabled={submitting}
                    onClick={startRecording}
                    aria-label="Start recording"
                  >
                    <span className="rec-trigger-dot" />
                  </button>
                  <p className="dropzone-cta">
                    {mode === "record-video"
                      ? "Click to start camera & microphone capture"
                      : "Click to start microphone capture"}
                  </p>
                  <p className="dropzone-sub mono">
                    16 KHZ SPEECH PIPELINE · 100% PRIVATE ON THIS MACHINE
                  </p>
                </div>
              )}
            </div>
          )}

          <div className="engine-deck">
            <div className="section-rule">
              <span>
                Language &amp; Engine
                {activeLangMeta ? ` · ${activeLangMeta.engine}` : ""}
              </span>
              <span className="section-index">[02/02]</span>
            </div>

            <div
              className="engine-grid"
              role="radiogroup"
              aria-label="Language and transcription engine"
            >
              {LANGUAGE_OPTIONS.map((opt) => {
                const unavailable = Boolean(opt.needsBuzz && !buzzAvailable);
                const isSelected = language === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    disabled={submitting || unavailable}
                    className={`engine-option ${isSelected ? "selected" : ""}`}
                    onClick={() => setLanguage(opt.value)}
                  >
                    <div className="engine-option-top">
                      <span className="engine-code-grad mono">{opt.code}</span>
                      <span className="engine-option-tag mono">
                        {unavailable ? "Not installed" : opt.tag}
                      </span>
                    </div>
                    <span className="engine-option-name">{opt.label}</span>
                    <span className="engine-option-sub">{opt.desc}</span>
                  </button>
                );
              })}
            </div>

            <div className="intake-submit-bar">
              <span className="intake-engine-summary mono">
                {selectedFile
                  ? `READY: ${selectedFile.name}`
                  : "SELECT OR RECORD A MEDIA FILE TO START"}
              </span>

              <button
                type="submit"
                className="btn-primary btn-transcribe"
                disabled={!selectedFile || submitting || isRecording}
              >
                {submitting ? (
                  "Queueing..."
                ) : (
                  <>
                    Start Transcription
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                      <line x1="5" y1="12" x2="19" y2="12" />
                      <polyline points="12 5 19 12 12 19" />
                    </svg>
                  </>
                )}
              </button>
            </div>
          </div>

          {error && (
            <div className="alert-error" role="alert">
              {error}
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
