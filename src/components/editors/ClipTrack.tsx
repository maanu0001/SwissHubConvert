"use client";
import { useRef, useState } from "react";
import { MIN_CLIP, clipEnd, clipLen, r3, settle, type TClip } from "./timeline";
import { TimeRuler, fmtTime } from "./RangeTimeline";

/**
 * One track with freely placed clips (like Audacity): drag a clip to move it (it snaps to the
 * edges of other clips and to the cursor; dropped onto another clip it is inserted and the rest
 * moves right), drag its edges to shorten or lengthen it, click to place the cursor.
 */
export function ClipTrack({
  clips, view, duration, selected, cursor, playhead, colorOf, labelOf, height = 120, onSelect, onCursor, onChange, onCommit, children,
}: {
  clips: TClip[];
  view: { from: number; to: number };
  /** Length of a source (limits lengthening a clip). */
  duration: (src: string) => number;
  selected: string | null;
  cursor: number | null;
  playhead: number | null;
  colorOf: (c: TClip) => string;
  labelOf: (c: TClip) => string;
  height?: number;
  onSelect: (key: string | null) => void;
  onCursor: (t: number) => void;
  /** Live change during a gesture. */
  onChange: (clips: TClip[]) => void;
  /** End of a gesture: the final arrangement (recorded for undo). */
  onCommit: (clips: TClip[], before: TClip[]) => void;
  /** Draws the content of a clip for the source range [from, to] (visible part only). */
  children: (c: TClip, from: number, to: number, widthPx: number) => React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ key: string; mode: "move" | "start" | "end" } | null>(null);
  const span = Math.max(0.001, view.to - view.from);
  const pct = (t: number) => ((t - view.from) / span) * 100;
  const timeAt = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    return view.from + ((clientX - r.left) / r.width) * span;
  };
  const secPerPx = () => span / (box.current?.getBoundingClientRect().width || 1);

  const begin = (c: TClip, mode: "move" | "start" | "end", e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const before = clips;
    const others = clips.filter((x) => x.key !== c.key);
    const x0 = e.clientX;
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    onSelect(c.key);
    let moved = false;
    let last = clips;
    const snapPx = 8;
    const prevEnd = others.filter((x) => clipEnd(x) <= c.at + 1e-6).reduce((m, x) => Math.max(m, clipEnd(x)), 0);
    const nextAt = others.filter((x) => x.at >= clipEnd(c) - 1e-6).reduce((m, x) => Math.min(m, x.at), Infinity);
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 4) return;
      if (!moved) setDrag({ key: c.key, mode });
      moved = true;
      const dt = (ev.clientX - x0) * secPerPx();
      const snap = secPerPx() * snapPx;
      let n: TClip;
      if (mode === "move") {
        let at = Math.max(0, c.at + dt);
        const len = clipLen(c);
        const edges = [0, ...others.flatMap((x) => [x.at, clipEnd(x)]), ...(cursor !== null ? [cursor] : [])];
        let best = snap;
        for (const ed of edges) {
          if (Math.abs(ed - at) < best) {
            best = Math.abs(ed - at);
            at = ed;
          } else if (Math.abs(ed - (at + len)) < best) {
            best = Math.abs(ed - (at + len));
            at = ed - len;
          }
        }
        n = { ...c, at: r3(Math.max(0, at)) };
      } else if (mode === "start") {
        // the left edge moves, the right edge stays where it is
        const minStart = Math.max(0, c.start - (c.at - prevEnd));
        const s = Math.min(c.end - MIN_CLIP, Math.max(minStart, c.start + dt));
        n = { ...c, start: r3(s), at: r3(c.at + (s - c.start)) };
      } else {
        const maxEnd = Math.min(duration(c.src), Number.isFinite(nextAt) ? c.end + (nextAt - clipEnd(c)) : Infinity);
        n = { ...c, end: r3(Math.max(c.start + MIN_CLIP, Math.min(maxEnd, c.end + dt))) };
      }
      last = clips.map((x) => (x.key === c.key ? n : x));
      onChange(last);
    };
    const up = (ev: PointerEvent) => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
      setDrag(null);
      if (!moved) {
        if (mode === "move") onCursor(Math.max(0, timeAt(ev.clientX)));
        return;
      }
      onCommit(mode === "move" ? settle(last, c.key) : last, before);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  };

  const head = playhead ?? cursor;
  return (
    <div>
      <div
        ref={box}
        className="relative select-none overflow-hidden rounded-lg border border-line bg-void"
        style={{ height }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          onSelect(null);
          onCursor(Math.max(0, timeAt(e.clientX)));
        }}
      >
        {/* centre line, like an empty track */}
        <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-line" aria-hidden />
        {clips.map((c) => {
          const a = c.at;
          const b = clipEnd(c);
          if (b <= view.from || a >= view.to) return null;
          const va = Math.max(a, view.from);
          const vb = Math.min(b, view.to);
          const sel = c.key === selected;
          const dragging = drag?.key === c.key;
          const color = colorOf(c);
          const widthPx = ((vb - va) / span) * (box.current?.clientWidth ?? 800);
          return (
            <div
              key={c.key}
              className={`group absolute inset-y-0 flex cursor-grab touch-none flex-col overflow-hidden rounded-md border-2 active:cursor-grabbing ${sel ? "z-10 border-accent-bright shadow-[0_0_0_1px_var(--accent-bright),0_8px_24px_-12px_var(--accent-bright)]" : "border-line-strong"} ${dragging && drag?.mode === "move" ? "z-20 opacity-85" : ""}`}
              style={{ left: `${pct(va)}%`, width: `${pct(vb) - pct(va)}%`, background: "var(--surface-2)" }}
              onPointerDown={(e) => begin(c, "move", e)}
              aria-label={`${labelOf(c)}: ${fmtTime(c.at)} bis ${fmtTime(b)}`}
              role="group"
            >
              <div className="flex h-5 shrink-0 items-center gap-1.5 px-1.5 text-[11px] font-semibold text-white" style={{ background: color }}>
                <span className="truncate">{labelOf(c)}</span>
                {widthPx > 120 && <span className="ml-auto shrink-0 font-mono font-normal opacity-80">{fmtTime(clipLen(c))}</span>}
              </div>
              <div className="pointer-events-none relative min-h-0 flex-1">{children(c, c.start + (va - a), c.start + (vb - a), widthPx)}</div>
              {a >= view.from && (
                <div
                  className="absolute inset-y-0 left-0 z-10 w-3 cursor-ew-resize touch-none"
                  onPointerDown={(e) => begin(c, "start", e)}
                  title="Ziehen, um den Anfang zu kürzen oder zu verlängern"
                >
                  <span className={`absolute inset-y-5 left-0 w-1 rounded-r bg-accent-bright transition-opacity ${sel ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`} />
                </div>
              )}
              {b <= view.to && (
                <div
                  className="absolute inset-y-0 right-0 z-10 w-3 cursor-ew-resize touch-none"
                  onPointerDown={(e) => begin(c, "end", e)}
                  title="Ziehen, um das Ende zu kürzen oder zu verlängern"
                >
                  <span className={`absolute inset-y-5 right-0 w-1 rounded-l bg-accent-bright transition-opacity ${sel ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`} />
                </div>
              )}
            </div>
          );
        })}
        {cursor !== null && playhead === null && cursor >= view.from && cursor <= view.to && (
          <div className="pointer-events-none absolute inset-y-0 z-30 w-px bg-fg/80" style={{ left: `${pct(cursor)}%` }} />
        )}
        {head !== null && playhead !== null && head >= view.from && head <= view.to && (
          <div className="pointer-events-none absolute inset-y-0 z-30 w-0.5 bg-fg shadow-[0_0_6px_rgb(255_255_255/0.6)]" style={{ left: `${pct(head)}%` }} />
        )}
      </div>
      <TimeRuler from={view.from} to={view.to} />
    </div>
  );
}
