"use client";
import { useEffect, useMemo, useState } from "react";
import { DndContext, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { GripVertical, Pause, Play, Repeat, ZoomIn, ZoomOut, Scissors, RotateCcw, Loader2, X } from "lucide-react";
import { markerProps, moveToIndex, staticStrategy, useInsertDrag, type DropSide } from "../useInsertDrag";
import type { JobOptions } from "@/lib/options";
import { peaksFor, type FileRef, type Peaks, type ServerPreview } from "@/lib/preview";
import { Waveform } from "../preview/Waveform";
import { useObjectUrl } from "../preview/FilePreview";
import { Notice } from "../ui";
import { EditorModal } from "./EditorModal";
import { RangeTimeline, TimeField, TimeRuler, fmtTime } from "./RangeTimeline";
import { useMediaPlayer } from "./useMediaPlayer";

export type AudioEdits = Pick<JobOptions, "trimStart" | "trimEnd" | "fadeIn" | "fadeOut" | "volume" | "normalize" | "clips">;

/** Loads waveform peaks and a playable source (local file or worker proxy). */
export function useAudioSource(file: File, fileRef: FileRef) {
  const [peaks, setPeaks] = useState<Peaks | null>(null);
  const [server, setServer] = useState<ServerPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const local = useObjectUrl(file);
  useEffect(() => {
    let live = true;
    peaksFor(file, fileRef)
      .then((r) => {
        if (!live) return;
        setPeaks(r.peaks);
        setServer(r.server);
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [file, fileRef.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const src = server?.info.proxy ? server.audioUrl : local;
  return { peaks, src, error };
}

export function AudioEditor({ file, fileRef, initial, onApply, onClose }: { file: File; fileRef: FileRef; initial: AudioEdits; onApply: (e: AudioEdits) => void; onClose: () => void }) {
  const { peaks, src, error } = useAudioSource(file, fileRef);
  return (
    <EditorModal
      title="Audio bearbeiten"
      subtitle={file.name}
      onClose={onClose}
      footer={null}
    >
      {error ? (
        <div className="p-5">
          <Notice tone="error">{error}</Notice>
        </div>
      ) : !peaks || !src ? (
        <div className="flex h-64 flex-col items-center justify-center gap-2 text-sm text-muted">
          <Loader2 className="h-6 w-6 animate-spin text-accent-fg" aria-hidden />
          Wellenform wird berechnet …
        </div>
      ) : (
        <AudioEditorBody peaks={peaks} src={src} initial={initial} onApply={onApply} onClose={onClose} />
      )}
    </EditorModal>
  );
}

interface Part {
  key: string;
  start: number;
  end: number;
}
let partSeq = 0;
const partKey = () => `ap${++partSeq}`;
const PART_COLORS = ["#c81219", "#3c7fd0", "#2f9e5f", "#d08a1a", "#8b5cf6", "#0ea5a4", "#e0559b", "#94a3b8"];

/**
 * Single-file audio editor. The selection is one "part"; «Schneiden» splits the current part at
 * the cursor. Several parts can be reordered (drag-and-drop with insertion line), removed or
 * trimmed one by one; they are saved one after another into one file.
 */
function AudioEditorBody({ peaks, src, initial, onApply, onClose }: { peaks: Peaks; src: string; initial: AudioEdits; onApply: (e: AudioEdits) => void; onClose: () => void }) {
  const D = peaks.duration;
  const [parts, setParts] = useState<Part[]>(() =>
    initial.clips && initial.clips.length > 1
      ? initial.clips.map((c) => ({ key: partKey(), start: c.start ?? 0, end: Math.min(D, c.end ?? D) }))
      : [{ key: partKey(), start: initial.trimStart ?? 0, end: Math.min(D, initial.trimEnd ?? D) }],
  );
  const [active, setActive] = useState(parts[0].key);
  const cur = parts.find((p) => p.key === active) ?? parts[0];
  const start = cur.start;
  const end = cur.end;
  const setRange = (s: number, e: number) => setParts((ps) => ps.map((p) => (p.key === cur.key ? { ...p, start: s, end: e } : p)));
  const setStart = (v: number) => setRange(v, end);
  const setEnd = (v: number) => setRange(start, v);
  const [fadeIn, setFadeIn] = useState(initial.fadeIn ?? 0);
  const [fadeOut, setFadeOut] = useState(initial.fadeOut ?? 0);
  const [volume, setVolume] = useState(initial.volume ?? 0);
  const [normalize, setNormalize] = useState(!!initial.normalize);
  const [loop, setLoop] = useState(false);
  const [view, setView] = useState<{ from: number; to: number }>({ from: 0, to: D });
  const [cursor, setCursor] = useState<number | null>(null);
  const player = useMediaPlayer({ start, end, gainDb: volume, fadeIn, fadeOut, loop });
  const len = end - start;
  const total = parts.reduce((a, p) => a + p.end - p.start, 0);
  const colorOf = (k: string) => PART_COLORS[parts.findIndex((p) => p.key === k) % PART_COLORS.length];

  // the cut position: the playhead while playing, otherwise where you clicked
  const cutTime = player.playing && player.time !== null ? player.time : cursor ?? player.time;
  const canCut = cutTime !== null && cutTime > start + 0.1 && cutTime < end - 0.1;
  const cut = () => {
    if (!canCut || cutTime === null) return;
    const right = partKey();
    setParts((ps) => ps.flatMap((p) => (p.key === cur.key ? [{ ...p, end: cutTime }, { key: right, start: cutTime, end: p.end }] : [p])));
    setActive(right);
    player.pause();
  };
  const removePart = (k: string) => {
    if (parts.length < 2) return;
    const i = parts.findIndex((p) => p.key === k);
    const next = parts.filter((p) => p.key !== k);
    setParts(next);
    if (k === active) setActive(next[Math.max(0, i - 1)].key);
  };

  const zoom = (f: number) => {
    const c = player.time ?? (start + end) / 2;
    const span = Math.min(D, Math.max(1, (view.to - view.from) * f));
    const from = Math.max(0, Math.min(D - span, c - span / 2));
    setView({ from, to: from + span });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,select,textarea,[role=slider]")) return;
      if (e.code === "Space") {
        e.preventDefault();
        player.toggle();
      } else if (e.key.toLowerCase() === "s" && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        cut();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const dnd = useInsertDrag(parts.map((p) => p.key), "x");
  const onDragEnd = (e: DragEndEvent) => {
    const at = dnd.finish(e);
    if (at !== null) setParts((ps) => moveToIndex(ps, (p) => p.key, new Set([String(e.active.id)]), at));
  };

  const multi = parts.length > 1;
  const changed = multi || start > 0.01 || end < D - 0.01 || fadeIn > 0 || fadeOut > 0 || volume !== 0 || normalize;
  const summary = useMemo(() => (multi ? `${parts.length} Teile · ${fmtTime(total)}` : `${fmtTime(start)} – ${fmtTime(end)} (${fmtTime(len)})`), [multi, parts.length, total, start, end, len]);
  const partLabel = (p: Part) => `Teil ${[...parts].sort((a, b) => a.start - b.start).indexOf(p) + 1}`;

  return (
    <>
      <div className="space-y-5 p-4 sm:p-5">
        <audio ref={player.ref as React.RefObject<HTMLAudioElement>} src={src} preload="auto" crossOrigin="anonymous" />
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => player.toggle()} className="btn-primary flex h-11 w-11 items-center justify-center rounded-full" aria-label={player.playing ? "Pause" : "Auswahl abspielen"}>
            {player.playing ? <Pause className="h-5 w-5" aria-hidden /> : <Play className="ml-0.5 h-5 w-5" aria-hidden />}
          </button>
          <span className="mr-auto font-mono text-sm tabular-nums text-muted">
            <span className="text-fg">{fmtTime(player.time ?? start)}</span> / {fmtTime(D)}
          </span>
          <button type="button" className="btn-primary inline-flex h-10 items-center gap-1.5 rounded-lg px-3.5 text-sm font-semibold disabled:opacity-40" disabled={!canCut} onClick={cut} title={canCut ? "Am Cursor in zwei Teile schneiden (S)" : "Zuerst in die Welle klicken, um den Cursor zu setzen"}>
            <Scissors className="h-4 w-4" aria-hidden /> Schneiden
          </button>
          <button type="button" className="tool-btn" aria-pressed={loop} onClick={() => setLoop(!loop)} title="Wiederholen">
            <Repeat className="h-4 w-4" aria-hidden /> <span className="hidden sm:inline">Schleife</span>
          </button>
          <button type="button" className="tool-btn" onClick={() => zoom(0.5)} title="Vergrössern" aria-label="Vergrössern">
            <ZoomIn className="h-4 w-4" aria-hidden />
          </button>
          <button type="button" className="tool-btn" onClick={() => zoom(2)} title="Verkleinern" aria-label="Verkleinern">
            <ZoomOut className="h-4 w-4" aria-hidden />
          </button>
          <button type="button" className="tool-btn" onClick={() => setView({ from: 0, to: D })}>
            Alles
          </button>
        </div>

        <div>
          <RangeTimeline
            duration={D}
            start={start}
            end={end}
            view={view}
            playhead={player.playing ? player.time : cursor ?? player.time}
            height={140}
            label={multi ? partLabel(cur) : "Auswahl"}
            onSeek={(t) => {
              setCursor(t);
              player.seek(t);
            }}
            onChange={setRange}
          >
            <div className="flex h-full items-center px-0">
              <Waveform peaks={peaks} from={view.from} to={view.to} selStart={start} selEnd={end} height={130} fadeIn={multi ? 0 : fadeIn} fadeOut={multi ? 0 : fadeOut} gain={Math.pow(10, volume / 20)} />
            </div>
          </RangeTimeline>
          {/* where the parts lie in the file */}
          {multi && (
            <div className="relative mt-1 h-2.5 rounded-full bg-void" aria-hidden>
              {parts.map((p) => {
                const span = view.to - view.from;
                const l = Math.max(0, ((p.start - view.from) / span) * 100);
                const r = Math.min(100, ((p.end - view.from) / span) * 100);
                if (r <= 0 || l >= 100) return null;
                return <span key={p.key} className={`absolute inset-y-0 rounded-full transition-opacity ${p.key === cur.key ? "opacity-100" : "opacity-45"}`} style={{ left: `${l}%`, width: `${Math.max(0.5, r - l)}%`, background: colorOf(p.key) }} />;
              })}
            </div>
          )}
          <TimeRuler from={view.from} to={view.to} />
          {view.to - view.from < D - 0.01 && (
            <input
              type="range"
              aria-label="Ansicht verschieben"
              className="mt-2 w-full accent-[var(--accent-bright)]"
              min={0}
              max={Math.max(0, D - (view.to - view.from))}
              step={0.01}
              value={view.from}
              onChange={(e) => {
                const f = Number(e.target.value);
                setView({ from: f, to: f + (view.to - view.from) });
              }}
            />
          )}
        </div>

        {multi && (
          <div className="space-y-2">
            <p className="text-sm font-semibold">
              Reihenfolge <span className="font-normal text-muted">– Teil anklicken zum Bearbeiten, ziehen zum Verschieben</span>
            </p>
            <DndContext sensors={sensors} collisionDetection={closestCenter} {...dnd.handlers} onDragEnd={onDragEnd}>
              <SortableContext items={parts.map((p) => p.key)} strategy={staticStrategy}>
                <ol className="flex flex-wrap gap-3">
                  {parts.map((p, i) => (
                    <PartChip key={p.key} part={p} index={i} label={partLabel(p)} color={colorOf(p.key)} active={p.key === cur.key} marker={dnd.markerFor(p.key)} onSelect={() => setActive(p.key)} onRemove={() => removePart(p.key)} />
                  ))}
                </ol>
              </SortableContext>
            </DndContext>
          </div>
        )}

        <div className="grid gap-4 md:grid-cols-[auto_1fr]">
          <div className="flex flex-wrap items-end gap-3">
            <TimeField id="ae-start" label={multi ? `${partLabel(cur)}: Anfang` : "Anfang"} value={start} max={end - 0.1} onChange={setStart} />
            <TimeField id="ae-end" label="Ende" value={end} max={D} onChange={(v) => setEnd(Math.max(v, start + 0.1))} />
            <div className="flex flex-col gap-1 text-xs font-medium text-muted">
              Länge
              <span className="flex h-9 items-center font-mono text-sm text-fg tabular-nums">{fmtTime(len)}</span>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Slider id="ae-fi" label="Einblenden" value={fadeIn} min={0} max={Math.min(10, total / 2)} step={0.1} unit="s" onChange={setFadeIn} />
            <Slider id="ae-fo" label="Ausblenden" value={fadeOut} min={0} max={Math.min(10, total / 2)} step={0.1} unit="s" onChange={setFadeOut} />
            <Slider id="ae-vol" label="Lautstärke" value={volume} min={-20} max={20} step={0.5} unit="dB" signed onChange={setVolume} />
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5 accent-[var(--accent-bright)]" checked={normalize} onChange={(e) => setNormalize(e.target.checked)} />
          Lautstärke angleichen – leise und laute Stellen klingen gleich laut
        </label>
        <p className="text-xs text-subtle">
          So geht&apos;s: In die Welle klicken setzt den Cursor, <span className="kbd">S</span> oder «Schneiden» teilt dort. Die roten Griffe kürzen den gewählten Teil. <span className="kbd">Leertaste</span> spielt ab.
        </p>
      </div>
      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface-2/80 px-4 py-3 backdrop-blur sm:px-5">
        <span className="mr-auto text-xs text-muted">{summary}</span>
        <button
          type="button"
          className="tool-btn"
          onClick={() => {
            const k = partKey();
            setParts([{ key: k, start: 0, end: D }]);
            setActive(k);
            setFadeIn(0);
            setFadeOut(0);
            setVolume(0);
            setNormalize(false);
          }}
        >
          <RotateCcw className="h-4 w-4" aria-hidden /> Zurücksetzen
        </button>
        <button type="button" className="btn-secondary h-10 rounded-lg px-4 text-sm font-semibold" onClick={onClose}>
          Abbrechen
        </button>
        <button
          type="button"
          className="btn-primary h-10 rounded-lg px-4 text-sm font-semibold"
          onClick={() => {
            player.pause();
            const common = {
              fadeIn: fadeIn > 0 ? round(fadeIn) : undefined,
              fadeOut: fadeOut > 0 ? round(fadeOut) : undefined,
              volume: volume !== 0 ? volume : undefined,
              normalize: normalize || undefined,
            };
            onApply(
              !changed
                ? {}
                : multi
                  ? { ...common, clips: parts.map((p) => ({ input: 0, start: p.start > 0.01 ? round(p.start) : undefined, end: p.end < D - 0.01 ? round(p.end) : undefined })) }
                  : { ...common, trimStart: start > 0.01 ? round(start) : undefined, trimEnd: end < D - 0.01 ? round(end) : undefined },
            );
          }}
        >
          <span>Übernehmen</span>
        </button>
      </div>
    </>
  );
}

function PartChip({ part, index, label, color, active, marker, onSelect, onRemove }: { part: Part; index: number; label: string; color: string; active: boolean; marker: DropSide | null; onSelect: () => void; onRemove: () => void }) {
  const { attributes, listeners, setNodeRef, isDragging } = useSortable({ id: part.key });
  return (
    <li ref={setNodeRef} className={`relative flex items-center gap-1 rounded-xl border bg-surface-2 pr-1 transition-[opacity,border-color] ${active ? "border-accent-bright" : "border-line"} ${isDragging ? "opacity-40" : ""}`}>
      {marker && <span {...markerProps(marker, "x", 12)} />}
      <button type="button" className="flex cursor-grab touch-none items-center gap-2 rounded-l-xl py-2 pl-2.5 pr-1 text-left active:cursor-grabbing" onClick={onSelect} aria-label={`${label}, Position ${index + 1}${active ? ", ausgewählt" : ""}. Anklicken zum Bearbeiten, ziehen zum Verschieben.`} {...attributes} {...listeners}>
        <GripVertical className="h-4 w-4 text-subtle" aria-hidden />
        <span className="h-6 w-1.5 rounded-full" style={{ background: color }} aria-hidden />
        <span>
          <span className="block text-xs font-semibold">
            {index + 1}. {label}
          </span>
          <span className="block font-mono text-[11px] tabular-nums text-muted">
            {fmtTime(part.start)} – {fmtTime(part.end)}
          </span>
        </span>
      </button>
      <button type="button" className="rounded-lg p-1.5 text-muted hover:bg-surface-3 hover:text-err" onClick={onRemove} aria-label={`${label} entfernen`}>
        <X className="h-4 w-4" aria-hidden />
      </button>
    </li>
  );
}

export const round = (n: number) => Math.round(n * 1000) / 1000;

export function Slider({ id, label, value, min, max, step, unit, onChange, signed }: { id: string; label: string; value: number; min: number; max: number; step: number; unit: string; onChange: (v: number) => void; signed?: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="flex items-center justify-between text-xs font-medium text-muted">
        {label}
        <span className="font-mono text-fg tabular-nums">
          {signed && value > 0 ? "+" : ""}
          {value.toLocaleString("de-CH", { maximumFractionDigits: 1 })} {unit}
        </span>
      </label>
      <input id={id} type="range" min={min} max={Math.max(min, max)} step={step} value={Math.min(value, Math.max(min, max))} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-[var(--accent-bright)]" />
    </div>
  );
}
