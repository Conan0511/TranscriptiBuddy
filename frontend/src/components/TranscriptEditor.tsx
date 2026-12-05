import { ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
  downloadUrl,
  formatRecordingTitle,
  formatTime,
  JobDetail,
  JobSummary,
  mediaUrl,
  TranscriptSegment,
  updateSegment,
} from "../api";
import { shortLangTag, ThemeMode } from "../App";
import WaveformTimeline from "./WaveformTimeline";

interface Props {
  job: JobDetail;
  jobs: JobSummary[];
  theme: ThemeMode;
  onSelectJob: (jobId: string) => void;
  onOpenLibrary: () => void;
  onSegmentUpdated: (segment: TranscriptSegment) => void;
}

type TranscriptViewMode = "cues" | "document";

const SPEED_OPTIONS = [1, 1.25, 1.5, 2];

function formatTimePrecise(seconds: number): string {
  const s = Math.max(0, seconds);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, "0")}:${rem.toFixed(1).padStart(4, "0")}`;
}

function formatSrtTime(seconds: number): string {
  const msTotal = Math.max(0, Math.round(seconds * 1000));
  const hrs = Math.floor(msTotal / 3600000);
  const mins = Math.floor((msTotal % 3600000) / 60000);
  const secs = Math.floor((msTotal % 60000) / 1000);
  const ms = msTotal % 1000;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(
    secs
  ).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

function shortEngineLabel(model: string | null): string {
  if (!model) return "Local CPU";
  const lower = model.toLowerCase();
  if (lower.includes("buzzasr")) return "BuzzASR Large";
  if (lower.includes("omni")) return "OmniASR 1B";
  if (lower.includes("turbo")) return "Whisper Turbo";
  if (lower.includes("whisper")) return "Whisper";
  return model.split("(")[0].trim();
}

function languageHeroMeta(
  rawLang: string | null
): { hero: string; sub: string } {
  const raw = (rawLang || "").toLowerCase();
  if (raw === "ceb/en/fil" || raw === "multilingual") {
    return { hero: "MULTI", sub: "Cebuano · English · Filipino" };
  }
  if (raw === "tl" || raw === "fil") {
    return { hero: "FIL", sub: "Filipino / Tagalog" };
  }
  if (raw === "en") {
    return { hero: "EN", sub: "English High Accuracy" };
  }
  if (raw.startsWith("ceb")) {
    return { hero: "CEB", sub: "Cebuano / Bisaya" };
  }
  if (raw === "auto") {
    return { hero: "MIX", sub: "English + Filipino Taglish" };
  }
  return {
    hero: raw ? raw.toUpperCase().slice(0, 5) : "AUTO",
    sub: "Detected speech",
  };
}

function splitTitleParts(formatted: string): [string, string | null] {
  const dotIdx = formatted.indexOf("·");
  if (dotIdx !== -1) {
    return [
      formatted.slice(0, dotIdx).trim(),
      formatted.slice(dotIdx + 1).trim(),
    ];
  }
  const words = formatted.trim().split(/\s+/);
  if (words.length >= 3) {
    const mid = Math.ceil(words.length / 2);
    return [words.slice(0, mid).join(" "), words.slice(mid).join(" ")];
  }
  return [formatted, null];
}

function highlightMatch(text: string, query: string): ReactNode {
  const q = query.trim();
  if (!q) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  return parts.map((part, i) =>
    part.toLowerCase() === q.toLowerCase() ? (
      <mark key={i} className="cue-highlight">
        {part}
      </mark>
    ) : (
      part
    )
  );
}

export default function TranscriptEditor({
  job,
  jobs,
  theme,
  onSelectJob,
  onOpenLibrary,
  onSegmentUpdated,
}: Props) {
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const exportWrapRef = useRef<HTMLDivElement | null>(null);
  const switcherWrapRef = useRef<HTMLDivElement | null>(null);
  const activeCueRef = useRef<HTMLElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(job.duration_seconds ?? 0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);

  const [viewMode, setViewMode] = useState<TranscriptViewMode>("cues");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draftText, setDraftText] = useState("");
  const [savingId, setSavingId] = useState<number | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [copiedAll, setCopiedAll] = useState(false);
  const [copiedCueId, setCopiedCueId] = useState<number | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [autoFollow, setAutoFollow] = useState(true);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setMediaDuration(job.duration_seconds ?? 0);
    setPlaybackRate(1);
    setMuted(false);
    setVolume(1);
    setEditingId(null);
    setDraftText("");
    setEditError(null);
    setSearchQuery("");
    setExportOpen(false);
    setSwitcherOpen(false);
  }, [job.id]);

  useEffect(() => {
    if (!switcherOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        switcherWrapRef.current &&
        !switcherWrapRef.current.contains(e.target as Node)
      ) {
        setSwitcherOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [switcherOpen]);

  useEffect(() => {
    if (job.duration_seconds && !mediaDuration) {
      setMediaDuration(job.duration_seconds);
    }
  }, [job.duration_seconds, mediaDuration]);

  useEffect(() => {
    if (!exportOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        exportWrapRef.current &&
        !exportWrapRef.current.contains(e.target as Node)
      ) {
        setExportOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [exportOpen]);

  function togglePlay() {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  }

  function seekTo(seconds: number, autoPlay = true) {
    const el = mediaRef.current;
    if (!el) return;
    const maxDur =
      Number.isFinite(el.duration) && el.duration > 0 ? el.duration : seconds;
    const clamped = Math.max(0, Math.min(seconds, maxDur));
    el.currentTime = clamped;
    setCurrentTime(clamped);
    if (autoPlay) el.play().catch(() => {});
  }

  function skipBy(delta: number) {
    const el = mediaRef.current;
    if (!el) return;
    seekTo(el.currentTime + delta, !el.paused);
  }

  function cycleSpeed() {
    const idx = SPEED_OPTIONS.indexOf(playbackRate);
    const next = SPEED_OPTIONS[(idx + 1) % SPEED_OPTIONS.length];
    setPlaybackRate(next);
    if (mediaRef.current) mediaRef.current.playbackRate = next;
  }

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    if (mediaRef.current) mediaRef.current.muted = next;
  }

  function handleVolumeChange(nextVol: number) {
    setVolume(nextVol);
    const nextMuted = nextVol === 0;
    setMuted(nextMuted);
    if (mediaRef.current) {
      mediaRef.current.volume = nextVol;
      mediaRef.current.muted = nextMuted;
    }
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === "Space") {
        if (target?.tagName === "BUTTON" || target?.tagName === "A") return;
        e.preventDefault();
        togglePlay();
      } else if (
        e.key === "ArrowLeft" &&
        !e.altKey &&
        !e.metaKey &&
        !e.ctrlKey
      ) {
        if (target?.getAttribute("role") === "slider") return;
        e.preventDefault();
        skipBy(-5);
      } else if (
        e.key === "ArrowRight" &&
        !e.altKey &&
        !e.metaKey &&
        !e.ctrlKey
      ) {
        if (target?.getAttribute("role") === "slider") return;
        e.preventDefault();
        skipBy(5);
      } else if (
        (e.key === "m" || e.key === "M") &&
        !e.metaKey &&
        !e.ctrlKey
      ) {
        e.preventDefault();
        toggleMute();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const activeSegmentId = useMemo(() => {
    if (!isPlaying) return null;
    const found = job.segments.find(
      (seg) => currentTime >= seg.start && currentTime <= seg.end + 0.15
    );
    return found?.id ?? null;
  }, [isPlaying, currentTime, job.segments]);

  useEffect(() => {
    if (!autoFollow || !activeSegmentId || editingId !== null) return;
    activeCueRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
    });
  }, [activeSegmentId, autoFollow, editingId]);

  const filteredSegments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return job.segments;
    return job.segments.filter((seg) => seg.text.toLowerCase().includes(q));
  }, [job.segments, searchQuery]);

  const wordCount = useMemo(() => {
    return job.segments.reduce((acc, seg) => {
      const words = seg.text.trim().split(/\s+/).filter(Boolean).length;
      return acc + words;
    }, 0);
  }, [job.segments]);

  const editedCount = useMemo(
    () => job.segments.filter((s) => s.edited).length,
    [job.segments]
  );

  const totalDur = mediaDuration || job.duration_seconds || 0;
  const speakingWpm =
    totalDur >= 3 && wordCount > 0
      ? Math.round((wordCount / totalDur) * 60)
      : null;

  function startEdit(seg: TranscriptSegment) {
    setViewMode("cues");
    setEditingId(seg.id);
    setDraftText(seg.text);
    setEditError(null);
  }

  async function saveEdit(seg: TranscriptSegment, textOverride?: string) {
    const nextText = textOverride ?? draftText;
    setSavingId(seg.id);
    setEditError(null);
    try {
      const updated = await updateSegment(job.id, seg.id, nextText);
      onSegmentUpdated(updated);
      setEditingId(null);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : "Failed to save edit");
    } finally {
      setSavingId(null);
    }
  }

  async function handleCopyAll() {
    const plain = job.segments
      .map((s) => s.text.trim())
      .filter(Boolean)
      .join("\n\n");
    if (!plain) return;
    try {
      await navigator.clipboard.writeText(plain);
      setCopiedAll(true);
      window.setTimeout(() => setCopiedAll(false), 1800);
    } catch {
      setEditError("Could not copy to clipboard.");
    }
  }

  async function handleCopyCue(seg: TranscriptSegment) {
    try {
      await navigator.clipboard.writeText(seg.text.trim());
      setCopiedCueId(seg.id);
      window.setTimeout(() => setCopiedCueId(null), 1500);
    } catch {
      setEditError("Could not copy segment.");
    }
  }

  function handleDownloadSrt() {
    const srt = job.segments
      .map(
        (seg, idx) =>
          `${idx + 1}\n${formatSrtTime(seg.start)} --> ${formatSrtTime(
            seg.end
          )}\n${seg.text.trim()}`
      )
      .join("\n\n");
    const blob = new Blob([srt + (srt ? "\n" : "")], {
      type: "text/plain;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stem = job.filename.replace(/\.[^/.]+$/, "") || "transcript";
    a.href = url;
    a.download = `${stem}.srt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setExportOpen(false);
  }

  const formattedTitle = formatRecordingTitle(job.filename);
  const [titlePrimary, titleSecondary] = splitTitleParts(formattedTitle);
  const langHero = languageHeroMeta(job.detected_language || job.language);
  const engineLabel = shortEngineLabel(job.model);
  const src = mediaUrl(job.id);
  const currentIdx = jobs.findIndex((j) => j.id === job.id);

  return (
    <div className="page-wrap" key={job.id}>
      {/* [01/03] Session Overview & Architectural Bento Metrics */}
      <section className="section-block" aria-label="Session overview">
        <div className="section-rule">
          <div className="section-rule-left">
            <span>
              {job.media_kind === "video" ? "Video Session" : "Audio Session"}
              {editedCount > 0 ? ` · ${editedCount} Edited` : ""}
            </span>

            {jobs.length > 1 && (
              <div className="switcher-wrap" ref={switcherWrapRef}>
                <button
                  type="button"
                  className="switcher-trigger"
                  aria-haspopup="listbox"
                  aria-expanded={switcherOpen}
                  onClick={() => setSwitcherOpen((v) => !v)}
                >
                  <span>
                    Switch [{currentIdx >= 0 ? currentIdx + 1 : 1}/{jobs.length}]
                  </span>
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3">
                    <polyline points="6 9 12 15 18 9" />
                  </svg>
                </button>

                {switcherOpen && (
                  <div className="switcher-popover" role="listbox" aria-label="Switch recording">
                    <div className="switcher-pop-head">
                      <span>Recent Recordings</span>
                      <button
                        type="button"
                        className="switcher-pop-link"
                        onClick={() => {
                          setSwitcherOpen(false);
                          onOpenLibrary();
                        }}
                      >
                        View all →
                      </button>
                    </div>
                    <div className="switcher-list">
                      {jobs.map((item) => {
                        const isCurr = item.id === job.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            role="option"
                            aria-selected={isCurr}
                            className={`switcher-item ${isCurr ? "active" : ""}`}
                            onClick={() => {
                              setSwitcherOpen(false);
                              onSelectJob(item.id);
                            }}
                          >
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div className="switcher-item-title">
                                {formatRecordingTitle(item.filename)}
                              </div>
                              <div className="switcher-item-meta mono">
                                <span className={`led ${item.status}`} />
                                <span>
                                  {item.duration_seconds !== null
                                    ? formatTime(item.duration_seconds)
                                    : item.status.toUpperCase()}
                                </span>
                                <span>· {shortLangTag(item)}</span>
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
          <span className="section-index">[01/03]</span>
        </div>

          <header className="doc-header">
            <div className="doc-header-main">
              <div className="doc-title-row">
                <h1 className="doc-title" title={job.filename}>
                  <span>{titlePrimary}</span>
                  {titleSecondary && (
                    <span className="doc-title-muted"> · {titleSecondary}</span>
                  )}
                </h1>
                <span className={`state-badge ${job.status}`}>
                  <span className={`led ${job.status}`} />
                  {job.status}
                </span>
              </div>
            </div>

            {job.status === "completed" && (
              <div className="export-group">
                <button
                  type="button"
                  className={`btn-secondary ${copiedAll ? "active-state" : ""}`}
                  disabled={job.segments.length === 0}
                  onClick={handleCopyAll}
                >
                  {copiedAll ? (
                    <>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
                        <polyline points="20 6 9 17 4 12" />
                      </svg>
                      Copied
                    </>
                  ) : (
                    <>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <rect x="9" y="9" width="13" height="13" rx="2" />
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                      </svg>
                      Copy Text
                    </>
                  )}
                </button>

                <div className="export-menu-wrap" ref={exportWrapRef}>
                  <button
                    type="button"
                    className="btn-primary"
                    aria-haspopup="menu"
                    aria-expanded={exportOpen}
                    onClick={() => setExportOpen((v) => !v)}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                      <polyline points="7 10 12 15 17 10" />
                      <line x1="12" y1="15" x2="12" y2="3" />
                    </svg>
                    Export
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                      <polyline points="6 9 12 15 18 9" />
                    </svg>
                  </button>

                  {exportOpen && (
                    <div className="export-dropdown" role="menu">
                      <a
                        className="export-item"
                        role="menuitem"
                        href={downloadUrl(job.id, true)}
                        download
                        onClick={() => setExportOpen(false)}
                      >
                        <span>With Timestamps</span>
                        <span className="export-item-ext mono">.TXT</span>
                      </a>
                      <a
                        className="export-item"
                        role="menuitem"
                        href={downloadUrl(job.id, false)}
                        download
                        onClick={() => setExportOpen(false)}
                      >
                        <span>Plain Transcript</span>
                        <span className="export-item-ext mono">.TXT</span>
                      </a>
                      <button
                        type="button"
                        className="export-item"
                        role="menuitem"
                        onClick={handleDownloadSrt}
                      >
                        <span>Subtitles</span>
                        <span className="export-item-ext mono">.SRT</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </header>

          {/* Shared-Border Architectural Bento Grid with Gradient Numerals */}
          <div className="bento-metrics">
            <div className="metric-tile">
              <div className="metric-top">
                <span className="metric-label">Language</span>
                <span className="metric-icon" aria-hidden="true">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                    <circle cx="12" cy="12" r="10" />
                    <line x1="2" y1="12" x2="22" y2="12" />
                    <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
                  </svg>
                </span>
              </div>
              <span className="metric-hero-val">{langHero.hero}</span>
              <span className="metric-sub">{langHero.sub}</span>
            </div>

            <div className="metric-tile">
              <div className="metric-top">
                <span className="metric-label">Duration</span>
                <span className="metric-icon" aria-hidden="true">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                    <circle cx="12" cy="12" r="10" />
                    <polyline points="12 6 12 12 16 14" />
                  </svg>
                </span>
              </div>
              <span className="metric-hero-val mono">
                {totalDur > 0 ? formatTime(totalDur) : "--:--"}
              </span>
              <span className="metric-sub">
                {job.media_kind === "video" ? "Video track" : "Audio track"}
              </span>
            </div>

            <div className="metric-tile">
              <div className="metric-top">
                <span className="metric-label">Words</span>
                <span className="metric-icon" aria-hidden="true">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                    <line x1="16" y1="13" x2="8" y2="13" />
                    <line x1="16" y1="17" x2="8" y2="17" />
                  </svg>
                </span>
              </div>
              <span className="metric-hero-val mono">
                {job.status === "completed"
                  ? wordCount
                  : `${Math.round(job.progress)}%`}
              </span>
              <span className="metric-sub mono">
                {job.status === "completed"
                  ? `${speakingWpm ? `~${speakingWpm} WPM · ` : ""}${job.segments.length} ${
                      job.segments.length === 1 ? "cue" : "cues"
                    }`
                  : "Transcribing locally"}
              </span>
            </div>

            <div className="metric-tile" title={job.model ?? undefined}>
              <div className="metric-top">
                <span className="metric-label">Engine</span>
                <span className="metric-icon" aria-hidden="true">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                    <rect x="4" y="4" width="16" height="16" rx="2" />
                    <rect x="9" y="9" width="6" height="6" />
                    <line x1="9" y1="1" x2="9" y2="4" />
                    <line x1="15" y1="1" x2="15" y2="4" />
                    <line x1="9" y1="20" x2="9" y2="23" />
                    <line x1="15" y1="20" x2="15" y2="23" />
                  </svg>
                </span>
              </div>
              <span className="metric-hero-val mono">
                {job.processing_seconds !== null
                  ? `${job.processing_seconds.toFixed(1)}s`
                  : "CPU"}
              </span>
              <span className="metric-sub">{engineLabel}</span>
            </div>
          </div>
        </section>

        {/* [02/03] Waveform Timeline & Transport Deck */}
        <section className="section-block" aria-label="Media player">
          <div className="section-rule">
            <span>Waveform Timeline</span>
            <span className="section-index">[02/03]</span>
          </div>

          <div className="player-card">
            <div className="player-card-top">
              <div className={`player-badge ${isPlaying ? "playing" : ""}`}>
                {isPlaying ? (
                  <>
                    <span className="eq-bars" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </span>
                    <span>Now Playing</span>
                  </>
                ) : (
                  <>
                    <span className="led completed" />
                    <span>Interactive Scrubbing · Click or Drag</span>
                  </>
                )}
              </div>
              <span className="player-file-hint mono" title={job.filename}>
                {job.filename}
              </span>
            </div>

            <div className="player-body">
              {job.media_kind === "video" ? (
                <div className="video-monitor">
                  <video
                    key={job.id}
                    ref={(el) => {
                      mediaRef.current = el;
                    }}
                    className="studio-video"
                    src={src}
                    playsInline
                    onClick={togglePlay}
                    onPlay={() => setIsPlaying(true)}
                    onPause={() => setIsPlaying(false)}
                    onEnded={() => setIsPlaying(false)}
                    onLoadedMetadata={(e) => {
                      if (Number.isFinite(e.currentTarget.duration)) {
                        setMediaDuration(e.currentTarget.duration);
                      }
                    }}
                    onTimeUpdate={(e) =>
                      setCurrentTime(e.currentTarget.currentTime)
                    }
                  />
                </div>
              ) : (
                <audio
                  key={job.id}
                  ref={(el) => {
                    mediaRef.current = el;
                  }}
                  src={src}
                  preload="metadata"
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  onEnded={() => setIsPlaying(false)}
                  onLoadedMetadata={(e) => {
                    if (Number.isFinite(e.currentTarget.duration)) {
                      setMediaDuration(e.currentTarget.duration);
                    }
                  }}
                  onTimeUpdate={(e) =>
                    setCurrentTime(e.currentTarget.currentTime)
                  }
                />
              )}

              <WaveformTimeline
                src={src}
                duration={totalDur}
                currentTime={currentTime}
                segments={job.segments}
                theme={theme}
                onSeek={(t, play) => seekTo(t, play ?? true)}
              />

              <div className="deck-transport">
                <div className="transport-left">
                  <button
                    type="button"
                    className="deck-icon-btn mono"
                    aria-label="Rewind 5 seconds"
                    title="Back 5 seconds (Left arrow)"
                    onClick={() => skipBy(-5)}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1">
                      <polyline points="1 4 1 10 7 10" />
                      <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
                    </svg>
                    5s
                  </button>

                  <button
                    type="button"
                    className={`deck-play-btn ${isPlaying ? "playing" : ""}`}
                    aria-label={isPlaying ? "Pause" : "Play"}
                    title={isPlaying ? "Pause (Space)" : "Play (Space)"}
                    onClick={togglePlay}
                  >
                    {isPlaying ? (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                        <rect x="6" y="4" width="4.5" height="16" rx="1" />
                        <rect x="13.5" y="4" width="4.5" height="16" rx="1" />
                      </svg>
                    ) : (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                        <polygon points="7,4 20,12 7,20" />
                      </svg>
                    )}
                  </button>

                  <button
                    type="button"
                    className="deck-icon-btn mono"
                    aria-label="Forward 5 seconds"
                    title="Forward 5 seconds (Right arrow)"
                    onClick={() => skipBy(5)}
                  >
                    5s
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1">
                      <polyline points="23 4 23 10 17 10" />
                      <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
                    </svg>
                  </button>
                </div>

                <div className="timecode-pill mono">
                  <span className="lcd-current">
                    {formatTimePrecise(currentTime)}
                  </span>
                  <span className="lcd-sep">/</span>
                  <span className="lcd-total">
                    {formatTimePrecise(totalDur)}
                  </span>
                </div>

                <div className="transport-right">
                  <button
                    type="button"
                    className="deck-icon-btn mono"
                    title="Cycle playback speed"
                    onClick={cycleSpeed}
                  >
                    {playbackRate}×
                  </button>

                  <div className="volume-control">
                    <button
                      type="button"
                      className={`deck-icon-btn ${muted ? "muted" : ""}`}
                      title={muted ? "Unmute (M)" : "Mute (M)"}
                      aria-label={muted ? "Unmute" : "Mute"}
                      onClick={toggleMute}
                    >
                      {muted || volume === 0 ? (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                          <line x1="23" y1="9" x2="17" y2="15" />
                          <line x1="17" y1="9" x2="23" y2="15" />
                        </svg>
                      ) : (
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                          <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                          <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                        </svg>
                      )}
                    </button>
                    <input
                      type="range"
                      className="volume-slider"
                      aria-label="Volume"
                      min={0}
                      max={1}
                      step={0.05}
                      value={muted ? 0 : volume}
                      onChange={(e) =>
                        handleVolumeChange(Number(e.target.value))
                      }
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Queued / Processing Status */}
        {(job.status === "queued" || job.status === "processing") && (
          <div className="status-panel">
            <div className="status-panel-head">
              <div className="status-panel-title">
                <span className="led processing" />
                <span>
                  {job.status === "queued"
                    ? "Queued — waiting for local transcription worker"
                    : "Transcribing audio locally on CPU..."}
                </span>
              </div>
              <span className="mono status-pct">
                {Math.round(job.progress)}%
              </span>
            </div>
            <div className="meter-track">
              <div
                className="meter-fill"
                style={{
                  width: `${Math.max(4, Math.min(100, job.progress))}%`,
                }}
              />
            </div>
            <p className="status-panel-note">
              Progress is saved automatically to SQLite. You can queue another
              recording while this finishes.
            </p>
          </div>
        )}

        {job.status === "failed" && (
          <div className="alert-error" role="alert">
            Transcription failed: {job.error || "Unknown error"}
          </div>
        )}

        {editError && (
          <div className="alert-error" role="alert">
            {editError}
          </div>
        )}

        {/* [03/03] Transcript Workbench */}
        {job.status === "completed" && (
          <section className="section-block" aria-label="Transcript">
            <div className="section-rule">
              <span>Transcript Workbench</span>
              <span className="section-index">[03/03]</span>
            </div>

            <div className="transcript-toolbar">
              <div className="toolbar-left">
                <div
                  className="view-segmented"
                  role="tablist"
                  aria-label="Transcript view mode"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === "cues"}
                    className={`view-seg-btn ${
                      viewMode === "cues" ? "active" : ""
                    }`}
                    onClick={() => setViewMode("cues")}
                  >
                    /Cues
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={viewMode === "document"}
                    className={`view-seg-btn ${
                      viewMode === "document" ? "active" : ""
                    }`}
                    onClick={() => {
                      setEditingId(null);
                      setViewMode("document");
                    }}
                  >
                    /Document
                  </button>
                </div>

                {searchQuery.trim() && (
                  <span className="match-pill mono">
                    {filteredSegments.length}{" "}
                    {filteredSegments.length === 1 ? "match" : "matches"}
                  </span>
                )}
              </div>

              {job.segments.length > 0 && (
                <div className="transcript-tools">
                  {job.segments.length > 3 && (
                    <button
                      type="button"
                      className={`btn-ghost btn-sm ${
                        autoFollow ? "active-state" : ""
                      }`}
                      title="Auto-scroll to active segment while playing"
                      onClick={() => setAutoFollow((v) => !v)}
                    >
                      Follow playback
                    </button>
                  )}

                  <div className="cue-search-wrap">
                    <svg
                      className="cue-search-icon"
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <circle cx="11" cy="11" r="8" />
                      <line x1="21" y1="21" x2="16.65" y2="16.65" />
                    </svg>
                    <input
                      type="text"
                      className="cue-search-input"
                      placeholder="Search transcript..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        className="cue-search-clear"
                        aria-label="Clear search"
                        onClick={() => setSearchQuery("")}
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                          <line x1="18" y1="6" x2="6" y2="18" />
                          <line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {job.segments.length === 0 ? (
              <div className="empty-state">
                No speech detected in this recording.
              </div>
            ) : filteredSegments.length === 0 ? (
              <div className="empty-state">
                No transcript segments match &ldquo;{searchQuery}&rdquo;.
              </div>
            ) : viewMode === "document" ? (
              <div className="transcript-sheet">
                <div className="document-sheet">
                  {filteredSegments.map((seg) => {
                    const isActive = activeSegmentId === seg.id;
                    return (
                      <p
                        key={seg.id}
                        ref={
                          isActive
                            ? (el) => {
                                activeCueRef.current = el;
                              }
                            : undefined
                        }
                        className={`doc-paragraph ${isActive ? "active" : ""}`}
                        title="Click to play from here · Double-click to edit"
                        onClick={() => seekTo(seg.start, true)}
                        onDoubleClick={() => startEdit(seg)}
                      >
                        <span className="doc-inline-time mono">
                          {formatTime(seg.start)}
                        </span>
                        {highlightMatch(seg.text, searchQuery)}
                      </p>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="transcript-sheet">
                <ol className="cue-list">
                  {filteredSegments.map((seg) => {
                    const isActive = activeSegmentId === seg.id;
                    const isEditing = editingId === seg.id;

                    return (
                      <li
                        key={seg.id}
                        ref={
                          isActive
                            ? (el) => {
                                activeCueRef.current = el;
                              }
                            : undefined
                        }
                        className={`cue-card ${isActive ? "active" : ""} ${
                          isEditing ? "editing" : ""
                        }`}
                      >
                        <button
                          type="button"
                          className="cue-stamp mono"
                          title={`Play from ${formatTime(seg.start)}`}
                          onClick={() => seekTo(seg.start, true)}
                        >
                          <svg
                            width="9"
                            height="9"
                            viewBox="0 0 24 24"
                            fill="currentColor"
                            className="cue-play-icon"
                          >
                            <polygon points="6,4 20,12 6,20" />
                          </svg>
                          <span>
                            {formatTime(seg.start)} – {formatTime(seg.end)}
                          </span>
                        </button>

                        {isEditing ? (
                          <div className="cue-edit-area">
                            <textarea
                              rows={Math.max(
                                2,
                                Math.ceil(draftText.length / 76)
                              )}
                              value={draftText}
                              disabled={savingId === seg.id}
                              onChange={(e) => setDraftText(e.target.value)}
                              onKeyDown={(e) => {
                                if (
                                  (e.ctrlKey || e.metaKey) &&
                                  e.key === "Enter"
                                ) {
                                  e.preventDefault();
                                  saveEdit(seg);
                                } else if (e.key === "Escape") {
                                  setEditingId(null);
                                }
                              }}
                              autoFocus
                            />
                            <div className="cue-edit-footer">
                              <button
                                type="button"
                                className="btn-primary btn-sm"
                                disabled={savingId === seg.id}
                                onClick={() => saveEdit(seg)}
                              >
                                {savingId === seg.id ? "Saving..." : "Save"}
                              </button>
                              <button
                                type="button"
                                className="btn-ghost btn-sm"
                                disabled={savingId === seg.id}
                                onClick={() => setEditingId(null)}
                              >
                                Cancel
                              </button>
                              {seg.edited &&
                                seg.original_text &&
                                seg.original_text !== draftText && (
                                  <button
                                    type="button"
                                    className="btn-ghost btn-sm"
                                    disabled={savingId === seg.id}
                                    onClick={() =>
                                      saveEdit(seg, seg.original_text)
                                    }
                                  >
                                    Revert to original
                                  </button>
                                )}
                              <span className="mono shortcut-note">
                                Ctrl+Enter to save · Esc to cancel
                              </span>
                            </div>
                          </div>
                        ) : (
                          <div className="cue-content">
                            <p
                              className="cue-text"
                              role="button"
                              tabIndex={0}
                              title="Click to edit segment"
                              onClick={() => startEdit(seg)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  startEdit(seg);
                                }
                              }}
                            >
                              {highlightMatch(seg.text, searchQuery)}
                            </p>
                            <div className="cue-hover-meta">
                              {seg.edited && (
                                <span className="edited-pill mono">EDITED</span>
                              )}
                              <button
                                type="button"
                                className="cue-action-btn"
                                title="Copy segment"
                                onClick={() => handleCopyCue(seg)}
                              >
                                {copiedCueId === seg.id ? "Copied" : "Copy"}
                              </button>
                              <button
                                type="button"
                                className="cue-action-btn"
                                title="Edit segment"
                                onClick={() => startEdit(seg)}
                              >
                                Edit
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}

            {job.segments.length > 0 && (
              <div className="transcript-footer-hint">
                <span>
                  {viewMode === "document"
                    ? "Click any paragraph to play · Double-click to edit"
                    : "Click any timestamp or drag the waveform to scrub · Click text to edit inline"}
                </span>
                <span>
                  <span className="kbd">Space</span> Play/Pause &nbsp;
                  <span className="kbd">←</span>
                  <span className="kbd">→</span> ±5s &nbsp;
                  <span className="kbd">M</span> Mute
                </span>
              </div>
            )}
          </section>
        )}
    </div>
  );
}
