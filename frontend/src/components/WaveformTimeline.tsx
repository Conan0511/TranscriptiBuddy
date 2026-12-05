import {
  KeyboardEvent,
  PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { formatTime, TranscriptSegment } from "../api";
import type { ThemeMode } from "../App";

interface Props {
  src: string;
  duration: number;
  currentTime: number;
  segments: TranscriptSegment[];
  theme: ThemeMode;
  onSeek: (seconds: number, autoPlay?: boolean) => void;
}

const PEAK_SAMPLES = 160;

function readCssVar(name: string, fallback: string): string {
  const val = getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
  return val || fallback;
}

export default function WaveformTimeline({
  src,
  duration,
  currentTime,
  segments,
  theme,
  onSeek,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [decoding, setDecoding] = useState(true);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverX, setHoverX] = useState<number>(0);
  const [isDragging, setIsDragging] = useState(false);
  const [containerSize, setContainerSize] = useState({ w: 0, h: 0 });

  // Track container dimensions so canvas stays razor-sharp across all viewports
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateSize = () => {
      setContainerSize({ w: el.clientWidth, h: el.clientHeight });
    };
    updateSize();

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(updateSize);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", updateSize);
    return () => window.removeEventListener("resize", updateSize);
  }, []);

  // Decode actual audio PCM samples in browser for an authentic waveform
  useEffect(() => {
    let cancelled = false;
    setPeaks(null);
    setDecoding(true);

    const controller = new AbortController();

    async function decode() {
      try {
        const res = await fetch(src, { signal: controller.signal });
        if (!res.ok) throw new Error("Media fetch failed");
        const buf = await res.arrayBuffer();
        if (cancelled) return;

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        const ctx = new AudioCtx();
        try {
          const decoded = await ctx.decodeAudioData(buf.slice(0));
          if (cancelled) return;

          const ch0 = decoded.getChannelData(0);
          const ch1 =
            decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : null;
          const blockSize = Math.max(1, Math.floor(ch0.length / PEAK_SAMPLES));
          const rawPeaks: number[] = [];
          let maxAmp = 0.001;

          for (let i = 0; i < PEAK_SAMPLES; i++) {
            const start = i * blockSize;
            const end = Math.min(ch0.length, start + blockSize);
            let sumSq = 0;
            let peak = 0;
            const step = Math.max(1, Math.floor((end - start) / 256));
            let count = 0;
            for (let j = start; j < end; j += step) {
              const s = ch1 ? (ch0[j] + ch1[j]) * 0.5 : ch0[j];
              const a = Math.abs(s);
              if (a > peak) peak = a;
              sumSq += s * s;
              count++;
            }
            const rms = Math.sqrt(sumSq / Math.max(1, count));
            const val = peak * 0.55 + rms * 0.45;
            rawPeaks.push(val);
            if (val > maxAmp) maxAmp = val;
          }

          const normalized = rawPeaks.map((v) =>
            Math.max(0.06, Math.min(1, v / maxAmp))
          );
          if (!cancelled) setPeaks(normalized);
        } finally {
          ctx.close().catch(() => {});
        }
      } catch {
        if (!cancelled) {
          setPeaks(
            Array.from({ length: PEAK_SAMPLES }, (_, i) => {
              const wave =
                0.22 +
                0.18 * Math.sin(i * 0.27) +
                0.12 * Math.cos(i * 0.63);
              return Math.max(0.08, Math.min(0.65, wave));
            })
          );
        }
      } finally {
        if (!cancelled) setDecoding(false);
      }
    }

    decode();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [src]);

  // Draw waveform bars, active segment tint, time ruler, hover cursor, and playhead
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const w = containerSize.w || canvas.clientWidth;
    const h = containerSize.h || canvas.clientHeight;
    if (w === 0 || h === 0) return;

    const targetW = Math.floor(w * dpr);
    const targetH = Math.floor(h * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const playedStart = readCssVar("--wave-played-start", "#6d28d9");
    const playedMid = readCssVar("--wave-played-mid", "#8b5cf6");
    const playedEnd = readCssVar("--wave-played-end", "#e9d5ff");
    const hoverColor = readCssVar("--wave-hover", "#6c5a99");
    const idleColor = readCssVar("--wave-idle", "#362957");
    const decodingColor = readCssVar("--wave-decoding", "#221938");
    const axisColor = readCssVar("--wave-axis", "rgba(167,139,250,0.15)");
    const gridColor = readCssVar("--wave-grid", "rgba(139,92,246,0.08)");
    const rulerTextColor = readCssVar("--wave-ruler-text", "#7e759c");
    const cursorColor = readCssVar("--wave-cursor", "rgba(233,213,255,0.42)");
    const playheadColor = readCssVar("--wave-playhead", "#f3e8ff");
    const playheadGlow = readCssVar(
      "--wave-playhead-glow",
      "rgba(139, 92, 246, 0.55)"
    );

    const rulerH = 22;
    const waveH = h - rulerH;
    const midY = waveH / 2;
    const totalDur = Math.max(0.1, duration);
    const playPct = Math.max(0, Math.min(1, currentTime / totalDur));
    const playX = playPct * w;

    const playedGrad = ctx.createLinearGradient(0, 6, 0, waveH - 6);
    playedGrad.addColorStop(0, playedEnd);
    playedGrad.addColorStop(0.5, playedMid);
    playedGrad.addColorStop(1, playedStart);

    // 0. Architectural square backdrop grid inside waveform
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    for (let gx = 32; gx < w; gx += 32) {
      ctx.beginPath();
      ctx.moveTo(gx + 0.5, 0);
      ctx.lineTo(gx + 0.5, waveH);
      ctx.stroke();
    }
    for (let gy = 24; gy < waveH; gy += 24) {
      ctx.beginPath();
      ctx.moveTo(0, gy + 0.5);
      ctx.lineTo(w, gy + 0.5);
      ctx.stroke();
    }

    // 1. Center axis line
    ctx.strokeStyle = axisColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(w, midY);
    ctx.stroke();

    // 2. Active segment tint & boundary ticks
    for (const seg of segments) {
      const sx = (seg.start / totalDur) * w;
      const ex = (seg.end / totalDur) * w;
      const segW = Math.max(2, ex - sx);
      const isCurrent =
        currentTime >= seg.start && currentTime <= seg.end + 0.15;

      if (isCurrent) {
        ctx.fillStyle =
          theme === "light"
            ? "rgba(124, 58, 237, 0.08)"
            : "rgba(139, 92, 246, 0.14)";
        ctx.fillRect(sx, 0, segW, waveH);
      }

      ctx.fillStyle = isCurrent
        ? playedMid
        : theme === "light"
          ? "rgba(109, 40, 217, 0.25)"
          : "rgba(167, 139, 250, 0.28)";
      ctx.fillRect(sx, waveH - 3, 1.5, 3);
    }

    // 3. Downsample bars nicely for narrow viewports so bars stay crisp
    const targetBars = Math.max(48, Math.min(PEAK_SAMPLES, Math.floor(w / 5.5)));
    const source = peaks ?? Array.from({ length: PEAK_SAMPLES }, () => 0.12);
    const bars: number[] = [];
    for (let i = 0; i < targetBars; i++) {
      const startIdx = Math.floor((i / targetBars) * source.length);
      const endIdx = Math.max(
        startIdx + 1,
        Math.floor(((i + 1) / targetBars) * source.length)
      );
      let maxVal = 0;
      for (let j = startIdx; j < endIdx; j++) {
        if (source[j] > maxVal) maxVal = source[j];
      }
      bars.push(maxVal);
    }

    const gap = w < 460 ? 1.5 : 2.2;
    const barW = Math.max(1.6, (w - gap * (bars.length - 1)) / bars.length);

    for (let i = 0; i < bars.length; i++) {
      const x = i * (barW + gap);
      const amp = bars[i];
      const barH = Math.max(3, amp * (waveH - 16));
      const y = midY - barH / 2;

      const played = x + barW * 0.5 <= playX;
      if (played) {
        ctx.fillStyle = playedGrad;
      } else if (hoverTime !== null && x <= hoverX) {
        ctx.fillStyle = hoverColor;
      } else {
        ctx.fillStyle = decoding ? decodingColor : idleColor;
      }

      ctx.beginPath();
      ctx.roundRect(x, y, barW, barH, barW / 2);
      ctx.fill();
    }

    // 4. Bottom ruler strip + time ticks
    ctx.strokeStyle = axisColor;
    ctx.beginPath();
    ctx.moveTo(0, waveH);
    ctx.lineTo(w, waveH);
    ctx.stroke();

    const tickCount = Math.min(8, Math.max(2, Math.floor(w / 115)));
    ctx.font = '500 10px "IBM Plex Mono", monospace';
    ctx.textBaseline = "middle";
    for (let i = 0; i <= tickCount; i++) {
      const ratio = i / tickCount;
      const tx = ratio * w;
      const label = formatTime(ratio * totalDur);
      ctx.fillStyle = axisColor;
      ctx.fillRect(tx, waveH, 1, 4);
      ctx.fillStyle = rulerTextColor;
      ctx.textAlign = i === 0 ? "left" : i === tickCount ? "right" : "center";
      const padX = i === 0 ? 6 : i === tickCount ? -6 : 0;
      ctx.fillText(label, tx + padX, waveH + rulerH / 2 + 1);
    }

    // 5. Hover hairline
    if (hoverTime !== null) {
      ctx.strokeStyle = cursorColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hoverX, 0);
      ctx.lineTo(hoverX, waveH);
      ctx.stroke();
    }

    // 6. Playhead glow halo + needle + top cap
    const clampedPlayX = Math.max(2, Math.min(w - 2, playX));
    ctx.strokeStyle = playheadGlow;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(clampedPlayX, 0);
    ctx.lineTo(clampedPlayX, waveH);
    ctx.stroke();

    ctx.strokeStyle = playheadColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(clampedPlayX, 0);
    ctx.lineTo(clampedPlayX, waveH);
    ctx.stroke();

    ctx.fillStyle = playheadColor;
    ctx.beginPath();
    ctx.arc(clampedPlayX, 4.5, 3.8, 0, Math.PI * 2);
    ctx.fill();
  }, [
    peaks,
    decoding,
    duration,
    currentTime,
    segments,
    hoverTime,
    hoverX,
    containerSize,
    theme,
  ]);

  function clientXToTime(clientX: number): { t: number; x: number } {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return { t: 0, x: 0 };
    const x = Math.max(0, Math.min(rect.width, clientX - rect.left));
    const t = (x / rect.width) * Math.max(0.1, duration);
    return { t, x };
  }

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    const { t, x } = clientXToTime(e.clientX);
    setHoverTime(t);
    setHoverX(x);
    onSeek(t, false);
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    const { t, x } = clientXToTime(e.clientX);
    setHoverTime(t);
    setHoverX(x);
    if (isDragging) {
      onSeek(t, false);
    }
  }

  function handlePointerUp(e: PointerEvent<HTMLDivElement>) {
    if (!isDragging) return;
    setIsDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const { t } = clientXToTime(e.clientX);
    onSeek(t, true);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      onSeek(Math.max(0, currentTime - 5), false);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      onSeek(Math.min(duration, currentTime + 5), false);
    }
  }

  return (
    <div
      ref={containerRef}
      className={`waveform-stage ${isDragging ? "dragging" : ""}`}
      role="slider"
      aria-label="Audio waveform timeline"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(currentTime)}
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => setIsDragging(false)}
      onPointerLeave={() => {
        if (!isDragging) setHoverTime(null);
      }}
      onKeyDown={handleKeyDown}
    >
      <canvas ref={canvasRef} className="waveform-timeline-canvas" />
      {decoding && (
        <span className="waveform-status-pill mono">DECODING WAVEFORM</span>
      )}
      {hoverTime !== null && (
        <span
          className="waveform-tooltip mono"
          style={{
            left: `${Math.max(
              26,
              Math.min(hoverX, (containerSize.w || 300) - 26)
            )}px`,
          }}
        >
          {formatTime(hoverTime)}
        </span>
      )}
    </div>
  );
}
