import { MouseEvent, useEffect, useRef, useState } from "react";
import { formatTime, TranscriptSegment } from "../api";

interface Props {
  src: string;
  duration: number;
  currentTime: number;
  segments: TranscriptSegment[];
  onSeek: (seconds: number) => void;
}

const NUM_BARS = 140;

export default function WaveformTimeline({
  src,
  duration,
  currentTime,
  segments,
  onSeek,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [peaks, setPeaks] = useState<number[] | null>(null);
  const [decoding, setDecoding] = useState(true);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverX, setHoverX] = useState<number>(0);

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
          const ch1 = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : null;
          const blockSize = Math.max(1, Math.floor(ch0.length / NUM_BARS));
          const rawPeaks: number[] = [];
          let maxAmp = 0.001;

          for (let i = 0; i < NUM_BARS; i++) {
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
            // Blend RMS & peak for natural podcast waveform contour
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
        // Fallback subtle contour if browser cannot decode exotic container codec
        if (!cancelled) {
          setPeaks(
            Array.from({ length: NUM_BARS }, (_, i) => {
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

  // Draw waveform bars, active segment tint, time ruler, hover cursor, and amber playhead
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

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

    const rulerH = 20;
    const waveH = h - rulerH;
    const midY = waveH / 2;
    const totalDur = Math.max(0.1, duration);
    const playPct = Math.max(0, Math.min(1, currentTime / totalDur));
    const playX = playPct * w;

    // 1. Subtle center axis line
    ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(w, midY);
    ctx.stroke();

    // 2. Highlight active transcript segment region on timeline
    for (const seg of segments) {
      const sx = (seg.start / totalDur) * w;
      const ex = (seg.end / totalDur) * w;
      const segW = Math.max(2, ex - sx);
      const isCurrent =
        currentTime >= seg.start && currentTime <= seg.end + 0.15;

      if (isCurrent) {
        ctx.fillStyle = "rgba(245, 158, 11, 0.11)";
        ctx.fillRect(sx, 0, segW, waveH);
      }

      // Segment boundary tick on top of ruler
      ctx.fillStyle = isCurrent
        ? "rgba(245, 158, 11, 0.75)"
        : "rgba(148, 163, 184, 0.25)";
      ctx.fillRect(sx, waveH - 3, 1.5, 3);
    }

    // 3. Waveform amplitude bars
    const bars =
      peaks ??
      Array.from({ length: NUM_BARS }, () => 0.12);
    const gap = 2;
    const barW = Math.max(1.5, (w - gap * (bars.length - 1)) / bars.length);

    for (let i = 0; i < bars.length; i++) {
      const x = i * (barW + gap);
      const amp = bars[i];
      const barH = Math.max(3, amp * (waveH - 14));
      const y = midY - barH / 2;

      const played = x + barW * 0.5 <= playX;
      if (played) {
        ctx.fillStyle = "#F59E0B";
      } else if (hoverTime !== null && x <= hoverX) {
        ctx.fillStyle = "#5B6478";
      } else {
        ctx.fillStyle = decoding ? "#2B303D" : "#3A4152";
      }

      ctx.beginPath();
      ctx.roundRect(x, y, barW, barH, 1.5);
      ctx.fill();
    }

    // 4. Bottom ruler strip + time ticks
    ctx.strokeStyle = "rgba(255, 255, 255, 0.06)";
    ctx.beginPath();
    ctx.moveTo(0, waveH);
    ctx.lineTo(w, waveH);
    ctx.stroke();

    const tickCount = Math.min(8, Math.max(3, Math.floor(w / 110)));
    ctx.fillStyle = "#7D8596";
    ctx.font = '500 10px "JetBrains Mono", monospace';
    ctx.textBaseline = "middle";
    for (let i = 0; i <= tickCount; i++) {
      const ratio = i / tickCount;
      const tx = ratio * w;
      const label = formatTime(ratio * totalDur);
      ctx.fillStyle = "rgba(255,255,255,0.12)";
      ctx.fillRect(tx, waveH, 1, 4);
      ctx.fillStyle = "#7D8596";
      ctx.textAlign = i === 0 ? "left" : i === tickCount ? "right" : "center";
      const padX = i === 0 ? 4 : i === tickCount ? -4 : 0;
      ctx.fillText(label, tx + padX, waveH + rulerH / 2 + 1);
    }

    // 5. Hover hairline
    if (hoverTime !== null) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hoverX, 0);
      ctx.lineTo(hoverX, waveH);
      ctx.stroke();
    }

    // 6. Playhead needle + top cap
    ctx.strokeStyle = "#FBBF24";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(playX, 0);
    ctx.lineTo(playX, waveH);
    ctx.stroke();

    ctx.fillStyle = "#FBBF24";
    ctx.beginPath();
    ctx.arc(playX, 4, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }, [peaks, decoding, duration, currentTime, segments, hoverTime, hoverX]);

  function pointerToTime(e: MouseEvent<HTMLDivElement>): { t: number; x: number } {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return { t: 0, x: 0 };
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const t = (x / rect.width) * Math.max(0.1, duration);
    return { t, x };
  }

  return (
    <div
      ref={containerRef}
      className="waveform-stage"
      role="slider"
      aria-label="Audio waveform timeline"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(currentTime)}
      tabIndex={0}
      onClick={(e) => {
        const { t } = pointerToTime(e);
        onSeek(t);
      }}
      onMouseMove={(e) => {
        const { t, x } = pointerToTime(e);
        setHoverTime(t);
        setHoverX(x);
      }}
      onMouseLeave={() => setHoverTime(null)}
    >
      <canvas ref={canvasRef} className="waveform-timeline-canvas" />
      {decoding && <span className="waveform-status-pill mono">DECODING WAVEFORM</span>}
      {hoverTime !== null && (
        <span
          className="waveform-tooltip mono"
          style={{ left: `${Math.max(26, Math.min(hoverX, (containerRef.current?.clientWidth ?? 300) - 26))}px` }}
        >
          {formatTime(hoverTime)}
        </span>
      )}
    </div>
  );
}
