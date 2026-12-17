"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { DndContext, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Pause, Play, Trash2, Loader2, Square, Wand2 } from "lucide-react";
import { AUDIO_FORMATS, FORMATS, type FormatId } from "@/lib/capabilities";
import { createJob } from "@/lib/client";
import type { JobOptions } from "@/lib/options";
import type { FileRef } from "@/lib/preview";
import { Waveform } from "../preview/Waveform";
import { Button, Notice, inputClass } from "../ui";
import type { JobRef } from "../useJobs";
import { RangeTimeline, fmtTime } from "./RangeTimeline";
import { Slider, round, useAudioSource } from "./AudioEditor";

export interface ClipSource {
  key: string;
  name: string;
  file: File;
  ref: FileRef;
}

interface Trim {
  start: number;
  end: number;
  duration: number;
}

const COLORS = ["#c81219", "#3c7fd0", "#2f9e5f", "#d08a1a", "#8b5cf6", "#0ea5a4", "#e0559b", "#94a3b8"];

/**
 * Multitrack-style audio editor: clips in a sequence, each with its own waveform and trim
 * handles, reorderable by drag-and-drop; crossfade, fades, volume and normalisation for the
 * whole result. Playback previews the arrangement clip by clip.
 */
export function AudioJoinEditor({ clips, onReorder, onRemove, onJob, extraOptions }: { clips: ClipSource[]; onReorder: (keys: string[]) => void; onRemove: (key: string) => void; onJob: (job: JobRef) => void; extraOptions: JobOptions }) {
  const [trims, setTrims] = useState<Record<string, Trim>>({});
  const [target, setTarget] = useState<FormatId>("mp3");
  const [crossfade, setCrossfade] = useState(0);
  const [fadeIn, setFadeIn] = useState(0);
  const [fadeOut, setFadeOut] = useState(0);
  const [volume, setVolume] = useState(0);
  const [normalize, setNormalize] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [srcs, setSrcs] = useState<Record<string, string>>({});
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // ---- sequential playback of the arrangement
  const audio = useRef<HTMLAudioElement>(null);
  const [playIdx, setPlayIdx] = useState<number | null>(null);
  const [playTime, setPlayTime] = useState<number | null>(null);
  const raf = useRef(0);
  const stop = () => {
    audio.current?.pause();
    cancelAnimationFrame(raf.current);
    setPlayIdx(null);
    setPlayTime(null);
  };
  const playFrom = async (i: number) => {
    const c = clips[i];
    const t = c && trims[c.key];
    const a = audio.current;
    if (!c || !t || !a || !srcs[c.key]) return stop();
    if (a.src !== srcs[c.key]) {
      a.src = srcs[c.key];
      await new Promise((r) => {
        a.onloadedmetadata = r;
        a.onerror = r;
      });
    }
    a.currentTime = t.start;
    setPlayIdx(i);
    try {
      await a.play();
    } catch {
      return stop();
    }
    const loop = () => {
      const now = a.currentTime;
      setPlayTime(now);
      if (now >= t.end - 0.02 || a.ended) {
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

  const ready = clips.every((c) => trims[c.key]);
  const lengths = clips.map((c) => (trims[c.key] ? trims[c.key].end - trims[c.key].start : 0));
  const maxXf = clips.length > 1 && ready ? Math.min(10, ...lengths.map((l) => l / 2)) : 0;
  const total = lengths.reduce((a, b) => a + b, 0) - Math.min(crossfade, maxXf) * Math.max(0, clips.length - 1);
  const colorOf = useMemo(() => Object.fromEntries(clips.map((c, i) => [c.key, COLORS[i % COLORS.length]])), [clips]);

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const keys = clips.map((c) => c.key);
    onReorder(arrayMove(keys, keys.indexOf(String(e.active.id)), keys.indexOf(String(e.over.id))));
  };

  const submit = async () => {
    setError(null);
    if (!ready) return;
    setBusy(true);
    try {
      const job = await createJob({
        tool: "audio_join",
        inputs: clips.map((c) => c.ref),
        target,
        options: {
          ...extraOptions,
          clips: clips.map((c) => {
            const t = trims[c.key];
            return { start: t.start > 0.01 ? round(t.start) : undefined, end: t.end < t.duration - 0.01 ? round(t.end) : undefined };
          }),
          crossfade: crossfade > 0 && clips.length > 1 ? round(Math.min(crossfade, maxXf)) : undefined,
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
    <div className="card-tech space-y-4 p-3 sm:p-4">
      <audio ref={audio} preload="auto" className="hidden" />
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={!ready || !clips.length} onClick={() => (playIdx === null ? playFrom(0) : stop())} className="btn-primary flex h-11 w-11 items-center justify-center rounded-full disabled:opacity-50" aria-label={playIdx === null ? "Alles abspielen" : "Stopp"}>
          {playIdx === null ? <Play className="ml-0.5 h-5 w-5" aria-hidden /> : <Square className="h-4 w-4" aria-hidden />}
        </button>
        <div className="mr-auto">
          <p className="text-sm font-semibold">{clips.length === 1 ? "1 Clip" : `${clips.length} Clips`} · Gesamtlänge <span className="font-mono tabular-nums">{ready ? fmtTime(total) : "…"}</span></p>
          <p className="text-xs text-subtle">Reihenfolge per Drag-and-drop, Länge mit den roten Griffen.</p>
        </div>
        <label className="flex items-center gap-2 text-sm font-medium">
          Speichern als
          <select className={`${inputClass} h-9 w-auto`} value={target} onChange={(e) => setTarget(e.target.value as FormatId)}>
            {AUDIO_FORMATS.map((f) => (
              <option key={f} value={f}>
                {FORMATS[f].label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* arrangement overview */}
      {ready && clips.length > 0 && (
        <div className="flex h-3 w-full overflow-hidden rounded-full bg-void" aria-hidden>
          {clips.map((c, i) => (
            <span key={c.key} className={`h-full transition-[flex-grow] duration-300 ${playIdx === i ? "brightness-125" : ""}`} style={{ flexGrow: Math.max(0.001, lengths[i]), background: colorOf[c.key], marginLeft: i ? 2 : 0 }} />
          ))}
        </div>
      )}

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={clips.map((c) => c.key)} strategy={verticalListSortingStrategy}>
          <ol className="space-y-2.5">
            {clips.map((c, i) => (
              <ClipRow
                key={c.key}
                clip={c}
                index={i}
                color={colorOf[c.key]}
                trim={trims[c.key]}
                playing={playIdx === i}
                playTime={playIdx === i ? playTime : null}
                onLoaded={(duration, src) => {
                  setTrims((t) => (t[c.key] ? t : { ...t, [c.key]: { start: 0, end: duration, duration } }));
                  setSrcs((s) => ({ ...s, [c.key]: src }));
                }}
                onTrim={(start, end) => setTrims((t) => ({ ...t, [c.key]: { ...t[c.key], start, end } }))}
                onPlay={() => (playIdx === i ? stop() : playFrom(i))}
                onRemove={() => {
                  stop();
                  onRemove(c.key);
                }}
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>

      <div className="grid gap-4 rounded-xl border border-line bg-void/60 p-3 sm:grid-cols-2 lg:grid-cols-4">
        <Slider id="aj-xf" label="Überblenden" value={Math.min(crossfade, maxXf)} min={0} max={Math.max(0, Math.min(5, maxXf))} step={0.1} unit="s" onChange={setCrossfade} />
        <Slider id="aj-fi" label="Einblenden" value={fadeIn} min={0} max={10} step={0.1} unit="s" onChange={setFadeIn} />
        <Slider id="aj-fo" label="Ausblenden" value={fadeOut} min={0} max={10} step={0.1} unit="s" onChange={setFadeOut} />
        <Slider id="aj-vol" label="Lautstärke" value={volume} min={-20} max={20} step={0.5} unit="dB" signed onChange={setVolume} />
        <label className="flex items-center gap-2 text-sm sm:col-span-2 lg:col-span-4">
          <input type="checkbox" className="h-4 w-4 accent-[var(--accent-bright)]" checked={normalize} onChange={(e) => setNormalize(e.target.checked)} />
          <Wand2 className="h-4 w-4 text-accent-fg" aria-hidden /> Lautheit angleichen (EBU R128) – Clips unterschiedlicher Lautstärke klingen gleich laut
        </label>
      </div>

      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <Button variant="primary" onClick={submit} disabled={busy || !ready || !clips.length}>
          <Play className="h-4 w-4" aria-hidden /> <span>{clips.length > 1 ? "Zusammenfügen & speichern" : "Audio speichern"}</span>
        </Button>
        {!ready && clips.length > 0 && (
          <span className="flex items-center gap-2 text-sm text-muted">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Wellenformen werden berechnet …
          </span>
        )}
      </div>
    </div>
  );
}

function ClipRow({ clip, index, color, trim, playing, playTime, onLoaded, onTrim, onPlay, onRemove }: {
  clip: ClipSource; index: number; color: string; trim?: Trim; playing: boolean; playTime: number | null;
  onLoaded: (duration: number, src: string) => void; onTrim: (s: number, e: number) => void; onPlay: () => void; onRemove: () => void;
}) {
  const { peaks, src, error } = useAudioSource(clip.file, clip.ref);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: clip.key });
  const reported = useRef(false);
  useEffect(() => {
    if (peaks && src && !reported.current) {
      reported.current = true;
      onLoaded(peaks.duration, src);
    }
  }, [peaks, src, onLoaded]);
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={`pop-in relative flex gap-2 rounded-xl border bg-surface-2 p-2 sm:gap-3 sm:p-3 ${isDragging ? "z-10 border-accent-bright shadow-[var(--shadow-lift)]" : "border-line"}`}>
      <span className="absolute inset-y-2 left-0 w-1 rounded-r-full" style={{ background: color }} aria-hidden />
      <button type="button" className="mt-1 h-8 cursor-grab touch-none rounded p-1 text-muted hover:bg-surface-3 active:cursor-grabbing" aria-label={`${clip.name} verschieben (Position ${index + 1})`} {...attributes} {...listeners}>
        <GripVertical className="h-4 w-4" aria-hidden />
      </button>
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs font-semibold text-muted">{index + 1}</span>
          <span className="truncate text-sm font-semibold" title={clip.name}>{clip.name}</span>
          {trim && <span className="ml-auto shrink-0 font-mono text-xs tabular-nums text-muted">{fmtTime(trim.start)} – {fmtTime(trim.end)}</span>}
          <button type="button" disabled={!trim} onClick={onPlay} className="tool-btn shrink-0" aria-label={playing ? "Stopp" : `${clip.name} abspielen`}>
            {playing ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
          </button>
          <button type="button" onClick={onRemove} className="tool-btn shrink-0 hover:!text-err" aria-label={`${clip.name} entfernen`}>
            <Trash2 className="h-4 w-4" aria-hidden />
          </button>
        </div>
        {error ? (
          <Notice tone="error">{error}</Notice>
        ) : !peaks || !trim ? (
          <div className="flex h-16 items-center justify-center rounded-lg border border-line bg-void text-xs text-subtle">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden /> Wellenform …
          </div>
        ) : (
          <RangeTimeline duration={peaks.duration} start={trim.start} end={trim.end} height={64} playhead={playTime} label={clip.name} onChange={onTrim}>
            <div className="flex h-full items-center">
              <Waveform peaks={peaks} selStart={trim.start} selEnd={trim.end} height={58} />
            </div>
          </RangeTimeline>
        )}
      </div>
    </li>
  );
}
