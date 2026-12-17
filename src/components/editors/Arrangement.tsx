"use client";
import { useEffect, useRef, useState } from "react";
import { Copy, Redo2, Scissors, StretchHorizontal, Trash2, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import { clipAt, closeGaps, duplicate, hasGaps, r3, settle, splitAt, timelineLength, type TClip } from "./timeline";
import { fmtTime } from "./RangeTimeline";

/** Arrangement state with undo/redo, selection, cursor, zoom and the editing commands. */
export function useArrangement(initial: () => TClip[], sourceLength: number) {
  const [clips, setClips] = useState<TClip[]>(initial);
  const [past, setPast] = useState<TClip[][]>([]);
  const [future, setFuture] = useState<TClip[][]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [msg, setMsg] = useState("");
  const total = timelineLength(clips);
  // the visible area reaches a bit beyond the end, so clips can be moved further out
  const extent = Math.max(total, sourceLength, 1) * 1.15;
  const [view, setView] = useState({ from: 0, to: extent });
  const fullView = useRef(true);
  useEffect(() => {
    if (fullView.current) setView({ from: 0, to: extent });
  }, [extent]);

  const commit = (next: TClip[], before: TClip[] = clips) => {
    setPast((p) => [...p.slice(-79), before]);
    setFuture([]);
    setClips(next);
  };
  const undo = () => {
    const prev = past.at(-1);
    if (!prev) return;
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [clips, ...f]);
    setClips(prev);
  };
  const redo = () => {
    const next = future[0];
    if (!next) return;
    setFuture((f) => f.slice(1));
    setPast((p) => [...p, clips]);
    setClips(next);
  };

  const sel = clips.find((c) => c.key === selected) ?? null;
  const canSplit = (t: number | null) => t !== null && splitAt(clips, t).right !== undefined;
  const split = (t: number | null) => {
    if (t === null) return;
    const r = splitAt(clips, t);
    if (!r.right) return;
    commit(r.clips);
    setSelected(r.right);
    setMsg(`Bei ${fmtTime(t)} geschnitten.`);
  };
  const dup = () => {
    if (!sel) return;
    const r = duplicate(clips, sel.key);
    commit(r.clips);
    if (r.copy) setSelected(r.copy);
    setMsg("Teil dupliziert.");
  };
  const remove = () => {
    if (!sel || clips.length < 2) return;
    commit(clips.filter((c) => c.key !== sel.key));
    setSelected(null);
    setMsg("Teil gelöscht. Die Lücke bleibt still – «Lücken schliessen» rückt alles zusammen.");
  };
  const tighten = () => {
    commit(closeGaps(clips));
    setMsg("Lücken geschlossen.");
  };
  const nudge = (d: number) => {
    if (!sel) return;
    commit(settle(clips.map((c) => (c.key === sel.key ? { ...c, at: r3(Math.max(0, c.at + d)) } : c)), sel.key));
  };
  const zoom = (f: number, around: number) => {
    const span = Math.min(extent, Math.max(0.5, (view.to - view.from) * f));
    const from = Math.max(0, Math.min(extent - span, around - span / 2));
    fullView.current = span >= extent - 1e-6;
    setView({ from, to: from + span });
  };
  const showAll = () => {
    fullView.current = true;
    setView({ from: 0, to: extent });
  };
  const scroll = (from: number) => setView((v) => ({ from, to: from + (v.to - v.from) }));
  const reset = (next: TClip[]) => {
    commit(next);
    setSelected(null);
    setCursor(null);
  };

  return {
    clips, setClips, commit, undo, redo, canUndo: past.length > 0, canRedo: future.length > 0,
    selected, setSelected, sel, cursor, setCursor, total, extent, view, zoom, showAll, scroll,
    split, canSplit, dup, remove, tighten, gaps: hasGaps(clips), nudge, reset, msg, setMsg,
    clipAt: (t: number) => clipAt(clips, t),
  };
}

export type Arrangement = ReturnType<typeof useArrangement>;

/**
 * Keyboard shortcuts of the editor: Space play, S cut, D duplicate, Del delete, arrows move the
 * selected part, Ctrl+Z / Ctrl+Y undo/redo.
 */
export function useArrangeKeys(a: Arrangement, cutTime: number | null, toggle: () => void, scope?: React.RefObject<HTMLElement | null>) {
  // on a page (not in a dialog) the keys only apply after clicking into the editor
  const inside = useRef(!scope);
  useEffect(() => {
    if (!scope) return;
    const onDown = (e: PointerEvent) => {
      inside.current = !!scope.current?.contains(e.target as Node);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [scope]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!inside.current) return;
      if ((e.target as HTMLElement).closest("input,select,textarea,[role=slider]")) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (e.code === "Space") {
        e.preventDefault();
        toggle();
      } else if (mod && k === "z") {
        e.preventDefault();
        if (e.shiftKey) a.redo();
        else a.undo();
      } else if (mod && k === "y") {
        e.preventDefault();
        a.redo();
      } else if (mod) return;
      else if (k === "s") {
        e.preventDefault();
        a.split(cutTime);
      } else if (k === "d") {
        e.preventDefault();
        a.dup();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        a.remove();
      } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && a.sel) {
        e.preventDefault();
        a.nudge((e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 1 : 0.1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
}

/** Editing buttons above the track. */
export function ArrangeToolbar({ a, cutTime, around }: { a: Arrangement; cutTime: number | null; around: number }) {
  const canCut = a.canSplit(cutTime);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button type="button" className="btn-primary inline-flex h-10 items-center gap-1.5 rounded-lg px-3.5 text-sm font-semibold disabled:opacity-40" disabled={!canCut} onClick={() => a.split(cutTime)} title={canCut ? "Am Cursor schneiden (S)" : "Zuerst in einen Teil klicken, um den Cursor zu setzen"}>
        <Scissors className="h-4 w-4" aria-hidden /> Schneiden
      </button>
      <button type="button" className="tool-btn" disabled={!a.sel} onClick={a.dup} title="Gewählten Teil duplizieren (D)">
        <Copy className="h-4 w-4" aria-hidden /> <span className="hidden sm:inline">Duplizieren</span>
      </button>
      <button type="button" className="tool-btn hover:!text-err" disabled={!a.sel || a.clips.length < 2} onClick={a.remove} title="Gewählten Teil löschen (Entf)">
        <Trash2 className="h-4 w-4" aria-hidden /> <span className="hidden sm:inline">Löschen</span>
      </button>
      <button type="button" className="tool-btn" disabled={!a.gaps} onClick={a.tighten} title="Alle Teile ohne Lücken aneinanderreihen">
        <StretchHorizontal className="h-4 w-4" aria-hidden /> <span className="hidden sm:inline">Lücken schliessen</span>
      </button>
      <span className="mx-1 h-6 w-px bg-line" aria-hidden />
      <button type="button" className="tool-btn" disabled={!a.canUndo} onClick={a.undo} title="Rückgängig (Strg+Z)" aria-label="Rückgängig">
        <Undo2 className="h-4 w-4" aria-hidden />
      </button>
      <button type="button" className="tool-btn" disabled={!a.canRedo} onClick={a.redo} title="Wiederholen (Strg+Y)" aria-label="Wiederholen">
        <Redo2 className="h-4 w-4" aria-hidden />
      </button>
      <span className="ml-auto" />
      <button type="button" className="tool-btn" onClick={() => a.zoom(0.5, around)} title="Vergrössern" aria-label="Vergrössern">
        <ZoomIn className="h-4 w-4" aria-hidden />
      </button>
      <button type="button" className="tool-btn" onClick={() => a.zoom(2, around)} title="Verkleinern" aria-label="Verkleinern">
        <ZoomOut className="h-4 w-4" aria-hidden />
      </button>
      <button type="button" className="tool-btn" onClick={a.showAll}>
        Alles
      </button>
    </div>
  );
}

/** Scrollbar for a zoomed track. */
export function ViewScroller({ a }: { a: Arrangement }) {
  const span = a.view.to - a.view.from;
  if (span >= a.extent - 0.01) return null;
  return (
    <input
      type="range"
      aria-label="Ansicht verschieben"
      className="mt-2 w-full accent-[var(--accent-bright)]"
      min={0}
      max={Math.max(0, a.extent - span)}
      step={0.01}
      value={a.view.from}
      onChange={(e) => a.scroll(Number(e.target.value))}
    />
  );
}

export function ArrangeHelp({ video = false }: { video?: boolean }) {
  return (
    <p className="text-xs leading-relaxed text-subtle">
      So geht&apos;s: In die Spur klicken setzt den Cursor, <span className="kbd">S</span> schneidet dort. Teile mit der Maus frei verschieben, an den Rändern kürzen,
      <span className="kbd ml-1">D</span> dupliziert, <span className="kbd">Entf</span> löscht. Lücken bleiben {video ? "schwarz und still" : "still"}. <span className="kbd">Leertaste</span> spielt ab,{" "}
      <span className="kbd">Strg</span>+<span className="kbd">Z</span> macht rückgängig.
    </p>
  );
}
