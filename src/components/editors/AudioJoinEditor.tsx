"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { Copy, GripVertical, Loader2, Pause, Play, Redo2, Scissors, Square, Trash2, Undo2, Wand2 } from "lucide-react";
import { AUDIO_FORMATS, FORMATS, type FormatId } from "@/lib/capabilities";
import { createJob } from "@/lib/client";
import type { JobOptions } from "@/lib/options";
import type { FileRef, Peaks } from "@/lib/preview";
import { Waveform } from "../preview/Waveform";
import { Button, Notice, inputClass } from "../ui";
import type { JobRef } from "../useJobs";
import { markerProps, moveToIndex, staticStrategy, useInsertDrag, type DropSide } from "../useInsertDrag";
import { RangeTimeline, fmtTime } from "./RangeTimeline";
import { Slider, round, useAudioSource } from "./AudioEditor";

export interface ClipSource {
  key: string;
  name: string;
  file: File;
  ref: FileRef;
}

/** A part of a source file in the arrangement. A source can be cut into several parts. */
interface Seg {
  key: string;
  file: string;
  start: number;
  end: number;
}

interface Loaded {
  peaks?: Peaks;
  src?: string;
  error?: string;
}

const COLORS = ["#c81219", "#3c7fd0", "#2f9e5f", "#d08a1a", "#8b5cf6", "#0ea5a4", "#e0559b", "#94a3b8"];
const MIN_PART = 0.1;

let segSeq = 0;
const segKey = () => `s${++segSeq}`;

/** Loads waveform + playable URL of one source once, however many parts it is cut into. */
function SourceLoader({ clip, onLoaded }: { clip: ClipSource; onLoaded: (key: string, l: Loaded) => void }) {
  const { peaks, src, error } = useAudioSource(clip.file, clip.ref);
  useEffect(() => {
    if (error) onLoaded(clip.key, { error });
    else if (peaks && src) onLoaded(clip.key, { peaks, src });
  }, [peaks, src, error, clip.key, onLoaded]);
  return null;
}

/**
 * Audio editor: the arrangement is a list of parts. Each part shows the waveform of its source
 * with trim handles; a part can be cut at the cursor into two parts, duplicated, removed and
 * moved by drag-and-drop (an insertion line shows where it lands). Crossfade, fades, volume and
 * normalisation apply to the whole result. Playback previews the arrangement part by part.
 */
export function AudioJoinEditor({ clips, onRemove, onJob, extraOptions }: { clips: ClipSource[]; onReorder?: (keys: string[]) => void; onRemove: (key: string) => void; onJob: (job: JobRef) => void; extraOptions: JobOptions }) {
  const [loaded, setLoaded] = useState<Record<string, Loaded>>({});
  const [segs, setSegsRaw] = useState<Seg[]>([]);
  const [past, setPast] = useState<Seg[][]>([]);
  const [future, setFuture] = useState<Seg[][]>([]);
  const [cursor, setCursor] = useState<{ seg: string; t: number } | null>(null);
  const [target, setTarget] = useState<FormatId>("mp3");
  const [crossfade, setCrossfade] = useState(0);
  const [fadeIn, setFadeIn] = useState(0);
  const [fadeOut, setFadeOut] = useState(0);
  const [volume, setVolume] = useState(0);
  const [normalize, setNormalize] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const setSegs = (fn: (s: Seg[]) => Seg[]) =>
    setSegsRaw((cur) => {
      const next = fn(cur);
      if (next !== cur) {
        setPast((p) => [...p.slice(-49), cur]);
        setFuture([]);
      }
      return next;
    });
  const undo = () => {
    const prev = past.at(-1);
    if (!prev) return;
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [segs, ...f]);
    setSegsRaw(prev);
  };
  const redo = () => {
    const next = future[0];
    if (!next) return;
    setFuture((f) => f.slice(1));
    setPast((p) => [...p, segs]);
    setSegsRaw(next);
  };

  // new sources get one part covering the whole file (in upload order); removed sources disappear
  const clipsRef = useRef(clips);
  clipsRef.current = clips;
  const onLoaded = useCallback((key: string, l: Loaded) => {
    setLoaded((x) => (x[key]?.peaks === l.peaks && x[key]?.error === l.error ? x : { ...x, [key]: l }));
    if (!l.peaks) return;
    const duration = l.peaks.duration;
    setSegsRaw((cur) => {
      if (cur.some((s) => s.file === key)) return cur;
      const order = clipsRef.current.map((c) => c.key);
      const mine = order.indexOf(key);
      let at = 0;
      cur.forEach((s, i) => {
        if (order.indexOf(s.file) < mine) at = i + 1;
      });
      return [...cur.slice(0, at), { key: segKey(), file: key, start: 0, end: duration }, ...cur.slice(at)];
    });
  }, []);
  useEffect(() => {
    const keys = new Set(clips.map((c) => c.key));
    setSegsRaw((cur) => (cur.every((s) => keys.has(s.file)) ? cur : cur.filter((s) => keys.has(s.file))));
  }, [clips]);

  const clipOf = useMemo(() => Object.fromEntries(clips.map((c) => [c.key, c])), [clips]);
  const colorOf = useMemo(() => Object.fromEntries(clips.map((c, i) => [c.key, COLORS[i % COLORS.length]])), [clips]);
  const durationOf = (file: string) => loaded[file]?.peaks?.duration ?? 0;

  // ---- sequential playback of the arrangement
  const audio = useRef<HTMLAudioElement>(null);
  const [playIdx, setPlayIdx] = useState<number | null>(null);
  const [playTime, setPlayTime] = useState<number | null>(null);
  const raf = useRef(0);
  const segsRef = useRef(segs);
  segsRef.current = segs;
  const stop = () => {
    audio.current?.pause();
    cancelAnimationFrame(raf.current);
    setPlayIdx(null);
    setPlayTime(null);
  };
  const playFrom = async (i: number, at?: number) => {
    const s = segsRef.current[i];
    const a = audio.current;
    const src = s && loaded[s.file]?.src;
    if (!s || !a || !src) return stop();
    if (a.src !== src) {
      a.src = src;
      await new Promise((r) => {
        a.onloadedmetadata = r;
        a.onerror = r;
      });
    }
    a.currentTime = at !== undefined && at > s.start && at < s.end ? at : s.start;
    setPlayIdx(i);
    try {
      await a.play();
    } catch {
      return stop();
    }
    const loop = () => {
      const cur = segsRef.current[i];
      const now = a.currentTime;
      setPlayTime(now);
      if (!cur || now >= cur.end - 0.02 || a.ended) {
        a.pause();
        playFrom(i + 1);
        return;
      }
      raf.current = requestAnimationFrame(loop);
    };
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(loop);
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  // ---- editing
  const cutAt = (key: string): number | null => {
    const i = segs.findIndex((s) => s.key === key);
    const s = segs[i];
    if (!s) return null;
    const t = playIdx === i && playTime !== null ? playTime : cursor?.seg === key ? cursor.t : null;
    return t !== null && t > s.start + MIN_PART && t < s.end - MIN_PART ? t : null;
  };
  const split = (key: string) => {
    const t = cutAt(key);
    if (t === null) return;
    const right = segKey();
    setSegs((cur) => cur.flatMap((s) => (s.key === key ? [{ ...s, end: t }, { key: right, file: s.file, start: t, end: s.end }] : [s])));
    setCursor({ seg: right, t });
    setMsg(`Bei ${fmtTime(t, true)} geschnitten – jetzt zwei Teile, die du einzeln verschieben kannst.`);
  };
  const duplicate = (key: string) => setSegs((cur) => cur.flatMap((s) => (s.key === key ? [s, { ...s, key: segKey() }] : [s])));
  const removeSeg = (key: string) => {
    stop();
    const s = segs.find((x) => x.key === key);
    if (!s) return;
    // last part of a file: remove the file itself
    if (segs.filter((x) => x.file === s.file).length === 1) {
      onRemove(s.file);
      return;
    }
    setSegs((cur) => cur.filter((x) => x.key !== key));
  };
  const trim = (key: string, start: number, end: number) => setSegsRaw((cur) => cur.map((s) => (s.key === key ? { ...s, start, end } : s)));
  // trimming is recorded for undo once per gesture
  const trimStart = useRef<Seg[] | null>(null);
  const beginTrim = () => {
    if (!trimStart.current) trimStart.current = segs;
  };
  const endTrim = () => {
    if (trimStart.current && trimStart.current !== segsRef.current) {
      const before = trimStart.current;
      setPast((p) => [...p.slice(-49), before]);
      setFuture([]);
    }
    trimStart.current = null;
  };

  const dnd = useInsertDrag(segs.map((s) => s.key), "y");
  const onDragEnd = (e: DragEndEvent) => {
    const at = dnd.finish(e);
    if (at === null) return;
    stop();
    setSegs((cur) => moveToIndex(cur, (s) => s.key, new Set([String(e.active.id)]), at));
    setMsg("Teil verschoben.");
  };
  const dragSeg = dnd.activeId ? segs.find((s) => s.key === dnd.activeId) : null;

  const pending = clips.filter((c) => !loaded[c.key]);
  const ready = clips.length > 0 && pending.length === 0;
  const lengths = segs.map((s) => s.end - s.start);
  const maxXf = segs.length > 1 ? Math.min(10, ...lengths.map((l) => l / 2)) : 0;
  const total = lengths.reduce((a, b) => a + b, 0) - Math.min(crossfade, maxXf) * Math.max(0, segs.length - 1);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if (mod && e.key.toLowerCase() === "y") {
      e.preventDefault();
      redo();
    } else if (!mod && e.key.toLowerCase() === "s" && cursor) {
      e.preventDefault();
      split(cursor.seg);
    }
  };

  const submit = async () => {
    setError(null);
    if (!ready || !segs.length) return;
    const used = clips.filter((c) => segs.some((s) => s.file === c.key));
    const idx = Object.fromEntries(used.map((c, i) => [c.key, i]));
    setBusy(true);
    try {
      const job = await createJob({
        tool: "audio_join",
        inputs: used.map((c) => c.ref),
        target,
        options: {
          ...extraOptions,
          clips: segs.map((s) => ({
            input: idx[s.file],
            start: s.start > 0.01 ? round(s.start) : undefined,
            end: s.end < durationOf(s.file) - 0.01 ? round(s.end) : undefined,
          })),
          crossfade: crossfade > 0 && segs.length > 1 ? round(Math.min(crossfade, maxXf)) : undefined,
          fadeIn: fadeIn > 0 ? round(fadeIn) : undefined,
          fadeOut: fadeOut > 0 ? round(fadeOut) : undefined,
          volume: volume || undefined,
          normalize: normalize || undefined,
        },
      });
      onJob(job);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card-tech space-y-4 p-3 outline-none sm:p-4" tabIndex={-1} onKeyDown={onKeyDown}>
      {clips.map((c) => (
        <SourceLoader key={c.key} clip={c} onLoaded={onLoaded} />
      ))}
      <audio ref={audio} preload="auto" className="hidden" />
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={!ready || !segs.length} onClick={() => (playIdx === null ? playFrom(0) : stop())} className="btn-primary flex h-12 w-12 items-center justify-center rounded-full disabled:opacity-50" aria-label={playIdx === null ? "Alles abspielen" : "Stopp"}>
          {playIdx === null ? <Play className="ml-0.5 h-5 w-5" aria-hidden /> : <Square className="h-4 w-4" aria-hidden />}
        </button>
        <div className="mr-auto">
          <p className="text-sm font-semibold">
            {segs.length === 1 ? "1 Teil" : `${segs.length} Teile`} · Gesamtlänge <span className="font-mono tabular-nums">{ready ? fmtTime(total) : "…"}</span>
          </p>
          <p className="text-xs text-subtle">Teile am Griff links verschieben · in die Welle klicken setzt den Cursor · «Schneiden» teilt dort.</p>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" className="tool-btn" disabled={!past.length} onClick={undo} title="Rückgängig (Strg+Z)" aria-label="Rückgängig">
            <Undo2 className="h-4 w-4" aria-hidden />
          </button>
          <button type="button" className="tool-btn" disabled={!future.length} onClick={redo} title="Wiederholen (Strg+Y)" aria-label="Wiederholen">
            <Redo2 className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <label className="flex items-center gap-2 text-sm font-medium">
          Speichern als
          <select className={`${inputClass} h-10 !w-auto`} value={target} onChange={(e) => setTarget(e.target.value as FormatId)}>
            {AUDIO_FORMATS.map((f) => (
              <option key={f} value={f}>
                {FORMATS[f].label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* arrangement overview */}
      {segs.length > 0 && (
        <div className="flex h-3 w-full overflow-hidden rounded-full bg-void" aria-hidden>
          {segs.map((s, i) => (
            <span key={s.key} className={`h-full transition-[flex-grow] duration-300 ${playIdx === i ? "brightness-125" : ""}`} style={{ flexGrow: Math.max(0.001, lengths[i]), background: colorOf[s.file], marginLeft: i ? 2 : 0 }} />
          ))}
        </div>
      )}

      {pending.length > 0 && (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Wellenform wird berechnet: {pending.map((c) => c.name).join(", ")}
        </p>
      )}
      {clips
        .filter((c) => loaded[c.key]?.error)
        .map((c) => (
          <Notice key={c.key} tone="error">
            {c.name}: {loaded[c.key].error}
          </Notice>
        ))}

      <DndContext sensors={sensors} collisionDetection={closestCenter} {...dnd.handlers} onDragEnd={onDragEnd}>
        <SortableContext items={segs.map((s) => s.key)} strategy={staticStrategy}>
          <ol className="space-y-2.5">
            {segs.map((s, i) => {
              const peaks = loaded[s.file]?.peaks;
              const clip = clipOf[s.file];
              if (!peaks || !clip) return null;
              // part numbers follow the position in the source, so moving a part keeps its name
              const parts = segs.filter((x) => x.file === s.file).sort((a, b) => a.start - b.start || a.end - b.end);
              return (
                <SegRow
                  key={s.key}
                  seg={s}
                  index={i}
                  name={clip.name}
                  part={parts.length > 1 ? parts.indexOf(s) + 1 : null}
                  color={colorOf[s.file]}
                  peaks={peaks}
                  playing={playIdx === i}
                  playhead={playIdx === i ? playTime : cursor?.seg === s.key ? cursor.t : null}
                  canCut={cutAt(s.key) !== null}
                  marker={dnd.markerFor(s.key)}
                  onTrim={(a, b) => {
                    beginTrim();
                    trim(s.key, a, b);
                  }}
                  onTrimEnd={endTrim}
                  onSeek={(t) => {
                    setCursor({ seg: s.key, t });
                    if (playIdx !== null) playFrom(i, t);
                  }}
                  onPlay={() => (playIdx === i ? stop() : playFrom(i, cursor?.seg === s.key ? cursor.t : undefined))}
                  onCut={() => split(s.key)}
                  onDuplicate={() => duplicate(s.key)}
                  onRemove={() => removeSeg(s.key)}
                />
              );
            })}
          </ol>
        </SortableContext>
        {typeof document !== "undefined" &&
          createPortal(
            <DragOverlay zIndex={60}>
              {dragSeg ? (
                <div className="flex h-full w-full cursor-grabbing items-center gap-3 rounded-xl border-2 border-accent-bright bg-surface-2 px-4 shadow-[var(--shadow-lift)]">
                  <span className="h-8 w-1.5 rounded-full" style={{ background: colorOf[dragSeg.file] }} />
                  <span className="truncate text-sm font-semibold">{clipOf[dragSeg.file]?.name}</span>
                  <span className="ml-auto font-mono text-xs text-muted">{fmtTime(dragSeg.end - dragSeg.start)}</span>
                </div>
              ) : null}
            </DragOverlay>,
            document.body,
          )}
      </DndContext>

      <div className="grid gap-4 rounded-xl border border-line bg-void/60 p-3 sm:grid-cols-2 lg:grid-cols-4">
        <Slider id="aj-xf" label="Überblenden" value={Math.min(crossfade, maxXf)} min={0} max={Math.max(0, Math.min(5, maxXf))} step={0.1} unit="s" onChange={setCrossfade} />
        <Slider id="aj-fi" label="Einblenden" value={fadeIn} min={0} max={10} step={0.1} unit="s" onChange={setFadeIn} />
        <Slider id="aj-fo" label="Ausblenden" value={fadeOut} min={0} max={10} step={0.1} unit="s" onChange={setFadeOut} />
        <Slider id="aj-vol" label="Lautstärke" value={volume} min={-20} max={20} step={0.5} unit="dB" signed onChange={setVolume} />
        <label className="flex items-center gap-2 text-sm sm:col-span-2 lg:col-span-4">
          <input type="checkbox" className="h-5 w-5 accent-[var(--accent-bright)]" checked={normalize} onChange={(e) => setNormalize(e.target.checked)} />
          <Wand2 className="h-4 w-4 text-accent-fg" aria-hidden /> Lautstärke angleichen – leise und laute Teile klingen gleich laut
        </label>
      </div>

      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <Button variant="primary" onClick={submit} disabled={busy || !ready || !segs.length}>
          <Play className="h-4 w-4" aria-hidden /> <span>{segs.length > 1 ? "Zusammenfügen & speichern" : "Audio speichern"}</span>
        </Button>
        <span className="text-xs text-subtle">
          Tastatur: <kbd className="kbd">S</kbd> am Cursor schneiden · <kbd className="kbd">Strg</kbd>+<kbd className="kbd">Z</kbd> rückgängig
        </span>
      </div>
      <div aria-live="polite" className="sr-only">
        {msg}
      </div>
    </div>
  );
}

function SegRow({ seg, index, name, part, color, peaks, playing, playhead, canCut, marker, onTrim, onTrimEnd, onSeek, onPlay, onCut, onDuplicate, onRemove }: {
  seg: Seg; index: number; name: string; part: number | null; color: string; peaks: Peaks; playing: boolean; playhead: number | null; canCut: boolean; marker: DropSide | null;
  onTrim: (s: number, e: number) => void; onTrimEnd: () => void; onSeek: (t: number) => void; onPlay: () => void; onCut: () => void; onDuplicate: () => void; onRemove: () => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useSortable({ id: seg.key });
  const label = `${name}${part ? `, Teil ${part}` : ""}`;
  return (
    <li ref={setNodeRef} className={`pop-in relative flex gap-2 rounded-xl border bg-surface-2 p-2 transition-opacity sm:gap-3 sm:p-3 ${isDragging ? "border-dashed border-accent-bright opacity-40" : "border-line"}`} onPointerUp={onTrimEnd}>
      {marker && <span {...markerProps(marker, "y", 10)} />}
      <span className="absolute inset-y-2 left-0 w-1 rounded-r-full" style={{ background: color }} aria-hidden />
      <button type="button" className="mt-1 flex h-10 w-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg text-muted hover:bg-surface-3 active:cursor-grabbing" aria-label={`${label} verschieben (Position ${index + 1})`} title="Ziehen zum Verschieben" {...attributes} {...listeners}>
        <GripVertical className="h-5 w-5" aria-hidden />
      </button>
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-mono text-xs font-semibold text-muted">{index + 1}</span>
          <span className="min-w-0 truncate text-sm font-semibold" title={name}>
            {name}
          </span>
          {part && <span className="shrink-0 rounded-full bg-surface-3 px-2 py-0.5 text-[11px] font-semibold text-muted">Teil {part}</span>}
          <span className="ml-auto shrink-0 font-mono text-xs tabular-nums text-muted">
            {fmtTime(seg.start)} – {fmtTime(seg.end)}
          </span>
        </div>
        <RangeTimeline duration={peaks.duration} start={seg.start} end={seg.end} height={64} playhead={playhead} label={label} onChange={onTrim} onSeek={onSeek}>
          <div className="flex h-full items-center">
            <Waveform peaks={peaks} selStart={seg.start} selEnd={seg.end} height={58} />
          </div>
        </RangeTimeline>
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" onClick={onPlay} className="tool-btn" aria-label={playing ? "Stopp" : `${label} abspielen`}>
            {playing ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />} <span>{playing ? "Stopp" : "Anhören"}</span>
          </button>
          <button type="button" onClick={onCut} disabled={!canCut} className="tool-btn" title={canCut ? "Am Cursor in zwei Teile schneiden (S)" : "Zuerst in die Welle klicken, um den Cursor zu setzen"}>
            <Scissors className="h-4 w-4" aria-hidden /> <span>Schneiden</span>
          </button>
          <button type="button" onClick={onDuplicate} className="tool-btn" title="Teil duplizieren">
            <Copy className="h-4 w-4" aria-hidden /> <span className="hidden sm:inline">Duplizieren</span>
          </button>
          <button type="button" onClick={onRemove} className="tool-btn ml-auto hover:!text-err" aria-label={`${label} entfernen`}>
            <Trash2 className="h-4 w-4" aria-hidden /> <span className="hidden sm:inline">Entfernen</span>
          </button>
        </div>
      </div>
    </li>
  );
}
