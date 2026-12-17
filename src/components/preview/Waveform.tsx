"use client";
import { useEffect, useRef } from "react";
import type { Peaks } from "@/lib/preview";

/**
 * Canvas waveform. Draws the peaks between `from` and `to` (seconds); the part inside
 * [selStart, selEnd] is drawn in the brand colour, the rest dimmed.
 */
export function Waveform({
  peaks, from = 0, to, selStart, selEnd, height = 96, className = "", playhead, fadeIn = 0, fadeOut = 0, gain = 1,
}: {
  peaks: Peaks; from?: number; to?: number; selStart?: number; selEnd?: number; height?: number; className?: string; playhead?: number | null; fadeIn?: number; fadeOut?: number; gain?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = c.clientWidth;
      const h = height;
      c.width = Math.max(1, Math.round(w * dpr));
      c.height = Math.round(h * dpr);
      const g = c.getContext("2d");
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      const end = to ?? peaks.duration;
      const span = Math.max(0.001, end - from);
      const styles = getComputedStyle(c);
      const on = styles.getPropertyValue("--wave-on").trim() || "#c81219";
      const off = styles.getPropertyValue("--wave-off").trim() || "#373c4b";
      const s0 = selStart ?? from;
      const s1 = selEnd ?? end;
      const mid = h / 2;
      const bar = 2;
      const gap = 1;
      for (let x = 0; x < w; x += bar + gap) {
        const t0 = from + (x / w) * span;
        const t1 = from + ((x + bar + gap) / w) * span;
        const i0 = Math.floor(t0 * peaks.perSecond);
        const i1 = Math.max(i0 + 1, Math.floor(t1 * peaks.perSecond));
        let m = 0;
        for (let i = i0; i < i1 && i < peaks.data.length; i++) if (peaks.data[i] > m) m = peaks.data[i];
        const t = (t0 + t1) / 2;
        const inside = t >= s0 && t <= s1;
        let amp = m;
        if (inside) {
          amp *= gain;
          if (fadeIn > 0 && t - s0 < fadeIn) amp *= (t - s0) / fadeIn;
          if (fadeOut > 0 && s1 - t < fadeOut) amp *= (s1 - t) / fadeOut;
        }
        const bh = Math.max(1, Math.min(1, amp) * (h - 4));
        g.fillStyle = inside ? on : off;
        g.globalAlpha = inside ? 1 : 0.55;
        g.beginPath();
        g.roundRect(x, mid - bh / 2, bar, bh, 1);
        g.fill();
      }
      g.globalAlpha = 1;
      if (playhead !== undefined && playhead !== null && playhead >= from && playhead <= end) {
        const x = ((playhead - from) / span) * w;
        g.fillStyle = styles.getPropertyValue("--wave-head").trim() || "#f5f6f8";
        g.fillRect(Math.round(x), 0, 1.5, h);
      }
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    return () => ro.disconnect();
  }, [peaks, from, to, selStart, selEnd, height, playhead, fadeIn, fadeOut, gain]);
  return <canvas ref={ref} className={`block w-full [--wave-head:var(--text)] [--wave-off:var(--border-strong)] [--wave-on:var(--accent-bright)] ${className}`} style={{ height }} aria-hidden />;
}
