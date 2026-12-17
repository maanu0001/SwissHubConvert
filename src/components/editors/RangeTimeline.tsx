"use client";
import { useRef } from "react";
import { formatSeconds } from "@/lib/client";

export function fmtTime(s: number, precise = true): string {
  if (!Number.isFinite(s)) return "–";
  const base = formatSeconds(Math.floor(s));
  return precise ? `${base}.${Math.floor((s % 1) * 10)}` : base;
}

/**
 * Timeline with a draggable selection [start, end] over any background (waveform, filmstrip).
 * Mouse/touch: drag the handles or the selection; click elsewhere to set the playhead.
 * Keyboard: the handles are sliders (arrow keys 0.1 s, Shift 1 s, Page keys 10 s).
 */
export function RangeTimeline({
  duration, start, end, onChange, view, playhead, onSeek, children, height = 96, minLength = 0.1, label = "Auswahl",
}: {
  duration: number; start: number; end: number; onChange: (start: number, end: number) => void; view?: { from: number; to: number };
  playhead?: number | null; onSeek?: (t: number) => void; children: React.ReactNode; height?: number; minLength?: number; label?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const from = view?.from ?? 0;
  const to = view?.to ?? duration;
  const span = Math.max(0.001, to - from);
  const pct = (t: number) => ((Math.min(to, Math.max(from, t)) - from) / span) * 100;
  const timeAt = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    return Math.min(duration, Math.max(0, from + ((clientX - r.left) / r.width) * span));
  };

  const drag = (mode: "start" | "end" | "move", e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const t0 = timeAt(e.clientX);
    const s0 = start;
    const e0 = end;
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      if (mode === "move" && Math.abs(ev.clientX - e.clientX) < 3) return;
      const t = timeAt(ev.clientX);
      if (mode === "start") onChange(Math.min(t, e0 - minLength), e0);
      else if (mode === "end") onChange(s0, Math.max(t, s0 + minLength));
      else {
        const d = Math.min(Math.max(t - t0, -s0), duration - e0);
        onChange(s0 + d, e0 + d);
      }
    };
    const up = (ev: PointerEvent) => {
      // a click without dragging inside the selection places the cursor there
      if (mode === "move" && onSeek && Math.abs(ev.clientX - e.clientX) < 3) onSeek(timeAt(ev.clientX));
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  };

  const key = (which: "start" | "end") => (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 1 : e.key.startsWith("Page") ? 10 : 0.1;
    let d = 0;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown" || e.key === "PageDown") d = -step;
    else if (e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "PageUp") d = step;
    else if (e.key === "Home") d = -duration;
    else if (e.key === "End") d = duration;
    else return;
    e.preventDefault();
    if (which === "start") onChange(Math.max(0, Math.min(start + d, end - minLength)), end);
    else onChange(start, Math.min(duration, Math.max(end + d, start + minLength)));
  };

  const ls = pct(start);
  const le = pct(end);
  return (
    <div
      ref={box}
      className="relative select-none overflow-hidden rounded-lg border border-line bg-void"
      style={{ height }}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const t = timeAt(e.clientX);
        if (onSeek) onSeek(t);
      }}
    >
      <div className="pointer-events-none absolute inset-0">{children}</div>
      {/* dimmed outside */}
      <div className="pointer-events-none absolute inset-y-0 left-0 bg-black/45" style={{ width: `${ls}%` }} />
      <div className="pointer-events-none absolute inset-y-0 right-0 bg-black/45" style={{ width: `${100 - le}%` }} />
      {/* selection */}
      <div
        className="absolute inset-y-0 cursor-grab border-y-2 border-accent-bright/90 active:cursor-grabbing"
        style={{ left: `${ls}%`, width: `${Math.max(0, le - ls)}%` }}
        onPointerDown={(e) => drag("move", e)}
        aria-hidden
      />
      {(["start", "end"] as const).map((w) => (
        <div
          key={w}
          role="slider"
          tabIndex={0}
          aria-label={`${label}: ${w === "start" ? "Anfang" : "Ende"}`}
          aria-valuemin={0}
          aria-valuemax={Math.round(duration * 10) / 10}
          aria-valuenow={Math.round((w === "start" ? start : end) * 10) / 10}
          aria-valuetext={fmtTime(w === "start" ? start : end)}
          onKeyDown={key(w)}
          onPointerDown={(e) => drag(w, e)}
          className="group absolute inset-y-0 z-10 flex w-4 -translate-x-1/2 cursor-ew-resize touch-none items-center justify-center focus-visible:outline-none"
          style={{ left: `${w === "start" ? ls : le}%` }}
        >
          <span className="h-full w-[3px] rounded-full bg-accent-bright shadow-[0_0_12px_var(--accent-bright)] transition-[width] group-hover:w-[5px] group-focus-visible:w-[5px]" />
          <span className="absolute top-1/2 h-7 w-3 -translate-y-1/2 rounded-sm border border-white/40 bg-accent-bright group-focus-visible:ring-2 group-focus-visible:ring-white" />
        </div>
      ))}
      {playhead !== null && playhead !== undefined && playhead >= from && playhead <= to && (
        <div className="pointer-events-none absolute inset-y-0 z-20 w-px bg-fg shadow-[0_0_6px_rgb(255_255_255/0.6)]" style={{ left: `${pct(playhead)}%` }} />
      )}
    </div>
  );
}

/** Time axis labels below a timeline. */
export function TimeRuler({ from, to }: { from: number; to: number }) {
  const span = to - from;
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  const step = steps.find((s) => span / s <= 8) ?? 3600;
  const ticks: number[] = [];
  for (let t = Math.ceil(from / step) * step; t <= to + 1e-6; t += step) ticks.push(t);
  return (
    <div className="relative mt-1 h-4 text-[10px] text-subtle" aria-hidden>
      {ticks.map((t) => (
        <span key={t} className="absolute -translate-x-1/2 font-mono tabular-nums" style={{ left: `${((t - from) / span) * 100}%` }}>
          {fmtTime(t, step < 1)}
        </span>
      ))}
    </div>
  );
}

/** "1:23.4" text field for times. */
export function TimeField({ id, label, value, onChange, max }: { id: string; label: string; value: number; onChange: (v: number) => void; max: number }) {
  return (
    <label htmlFor={id} className="flex flex-col gap-1 text-xs font-medium text-muted">
      {label}
      <input
        id={id}
        key={value.toFixed(1)}
        defaultValue={fmtTime(value)}
        inputMode="decimal"
        className="h-9 w-28 rounded-lg border border-line bg-void px-2.5 font-mono text-sm text-fg tabular-nums transition-colors hover:border-line-strong focus:border-accent-fg focus:outline-none"
        onBlur={(e) => {
          const t = parseClock(e.currentTarget.value);
          if (t !== null) onChange(Math.min(max, Math.max(0, t)));
          else e.currentTarget.value = fmtTime(value);
        }}
        onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
      />
    </label>
  );
}

export function parseClock(s: string): number | null {
  const t = s.trim().replace(",", ".");
  if (!t) return null;
  const parts = t.split(":");
  if (parts.length > 3) return null;
  let total = 0;
  for (const p of parts) {
    if (!/^\d+(\.\d+)?$/.test(p)) return null;
    total = total * 60 + Number(p);
  }
  return total;
}
