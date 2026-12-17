"use client";
import { useEffect, useMemo, useState } from "react";
import { Pause, Play, Repeat, ZoomIn, ZoomOut, Scissors, RotateCcw, Loader2 } from "lucide-react";
import type { JobOptions } from "@/lib/options";
import { peaksFor, type FileRef, type Peaks, type ServerPreview } from "@/lib/preview";
import { Waveform } from "../preview/Waveform";
import { useObjectUrl } from "../preview/FilePreview";
import { Notice } from "../ui";
import { EditorModal } from "./EditorModal";
import { RangeTimeline, TimeField, TimeRuler, fmtTime } from "./RangeTimeline";
import { useMediaPlayer } from "./useMediaPlayer";

export type AudioEdits = Pick<JobOptions, "trimStart" | "trimEnd" | "fadeIn" | "fadeOut" | "volume" | "normalize">;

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

function AudioEditorBody({ peaks, src, initial, onApply, onClose }: { peaks: Peaks; src: string; initial: AudioEdits; onApply: (e: AudioEdits) => void; onClose: () => void }) {
  const D = peaks.duration;
  const [start, setStart] = useState(initial.trimStart ?? 0);
  const [end, setEnd] = useState(Math.min(D, initial.trimEnd ?? D));
  const [fadeIn, setFadeIn] = useState(initial.fadeIn ?? 0);
  const [fadeOut, setFadeOut] = useState(initial.fadeOut ?? 0);
  const [volume, setVolume] = useState(initial.volume ?? 0);
  const [normalize, setNormalize] = useState(!!initial.normalize);
  const [loop, setLoop] = useState(false);
  const [view, setView] = useState<{ from: number; to: number }>({ from: 0, to: D });
  const player = useMediaPlayer({ start, end, gainDb: volume, fadeIn, fadeOut, loop });
  const len = end - start;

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
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [player]);

  const changed = start > 0.01 || end < D - 0.01 || fadeIn > 0 || fadeOut > 0 || volume !== 0 || normalize;
  const summary = useMemo(() => `${fmtTime(start)} – ${fmtTime(end)} (${fmtTime(len)})`, [start, end, len]);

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
          <button type="button" className="tool-btn" aria-pressed={loop} onClick={() => setLoop(!loop)} title="Wiederholen">
            <Repeat className="h-4 w-4" aria-hidden /> Schleife
          </button>
          <button type="button" className="tool-btn" onClick={() => zoom(0.5)} title="Vergrössern">
            <ZoomIn className="h-4 w-4" aria-hidden />
          </button>
          <button type="button" className="tool-btn" onClick={() => zoom(2)} title="Verkleinern">
            <ZoomOut className="h-4 w-4" aria-hidden />
          </button>
          <button type="button" className="tool-btn" onClick={() => setView({ from: Math.max(0, start - len * 0.05), to: Math.min(D, end + len * 0.05) })} title="Auf Auswahl zoomen">
            <Scissors className="h-4 w-4" aria-hidden /> Auswahl
          </button>
          <button type="button" className="tool-btn" onClick={() => setView({ from: 0, to: D })}>
            Alles
          </button>
        </div>

        <div>
          <RangeTimeline duration={D} start={start} end={end} view={view} playhead={player.time} height={140} onSeek={(t) => player.seek(t)} onChange={(s, e) => {
            setStart(s);
            setEnd(e);
          }}>
            <div className="flex h-full items-center px-0">
              <Waveform peaks={peaks} from={view.from} to={view.to} selStart={start} selEnd={end} height={130} fadeIn={fadeIn} fadeOut={fadeOut} gain={Math.pow(10, volume / 20)} />
            </div>
          </RangeTimeline>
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

        <div className="grid gap-4 md:grid-cols-[auto_1fr]">
          <div className="flex flex-wrap items-end gap-3">
            <TimeField id="ae-start" label="Anfang" value={start} max={end - 0.1} onChange={setStart} />
            <TimeField id="ae-end" label="Ende" value={end} max={D} onChange={(v) => setEnd(Math.max(v, start + 0.1))} />
            <div className="flex flex-col gap-1 text-xs font-medium text-muted">
              Länge
              <span className="flex h-9 items-center font-mono text-sm text-fg tabular-nums">{fmtTime(len)}</span>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Slider id="ae-fi" label="Einblenden" value={fadeIn} min={0} max={Math.min(10, len / 2)} step={0.1} unit="s" onChange={setFadeIn} />
            <Slider id="ae-fo" label="Ausblenden" value={fadeOut} min={0} max={Math.min(10, len / 2)} step={0.1} unit="s" onChange={setFadeOut} />
            <Slider id="ae-vol" label="Lautstärke" value={volume} min={-20} max={20} step={0.5} unit="dB" signed onChange={setVolume} />
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-[var(--accent-bright)]" checked={normalize} onChange={(e) => setNormalize(e.target.checked)} />
          Lautheit normalisieren (EBU R128, −16 LUFS) – gleicht leise und laute Aufnahmen an
        </label>
        <p className="text-xs text-subtle">
          Tipp: Griffe ziehen oder anklicken und mit den Pfeiltasten verschieben (Umschalt = 1 s). <span className="kbd">Leertaste</span> spielt die Auswahl ab.
        </p>
      </div>
      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface-2/80 px-4 py-3 backdrop-blur sm:px-5">
        <span className="mr-auto text-xs text-muted">{summary}</span>
        <button
          type="button"
          className="tool-btn"
          onClick={() => {
            setStart(0);
            setEnd(D);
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
            onApply(
              changed
                ? {
                    trimStart: start > 0.01 ? round(start) : undefined,
                    trimEnd: end < D - 0.01 ? round(end) : undefined,
                    fadeIn: fadeIn > 0 ? round(fadeIn) : undefined,
                    fadeOut: fadeOut > 0 ? round(fadeOut) : undefined,
                    volume: volume !== 0 ? volume : undefined,
                    normalize: normalize || undefined,
                  }
                : {},
            );
          }}
        >
          <span>Übernehmen</span>
        </button>
      </div>
    </>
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
