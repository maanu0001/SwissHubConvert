"use client";
import { useEffect, useRef, useState } from "react";
import { Pause, Play, Repeat, RotateCcw, Loader2 } from "lucide-react";
import type { JobOptions } from "@/lib/options";
import { peaksFor, type FileRef, type Peaks, type ServerPreview } from "@/lib/preview";
import { Waveform } from "../preview/Waveform";
import { useObjectUrl } from "../preview/FilePreview";
import { Notice } from "../ui";
import { EditorModal } from "./EditorModal";
import { TimeField, fmtTime } from "./RangeTimeline";
import { ClipTrack } from "./ClipTrack";
import { ArrangeHelp, ArrangeToolbar, ViewScroller, useArrangeKeys, useArrangement } from "./Arrangement";
import { useTimelinePlayer } from "./useTimelinePlayer";
import { MIN_CLIP, clipKey, clipLen, clipsOption, fromOption, settle, type TClip } from "./timeline";

export const PART_COLORS = ["#c81219", "#3c7fd0", "#2f9e5f", "#d08a1a", "#8b5cf6", "#0ea5a4", "#e0559b", "#64748b"];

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

const SRC = "0";

/**
 * Single-file audio editor with a clip track like Audacity: cut at the cursor, then move the
 * parts freely on the timeline, duplicate or delete them. Gaps stay silent.
 */
function AudioEditorBody({ peaks, src, initial, onApply, onClose }: { peaks: Peaks; src: string; initial: AudioEdits; onApply: (e: AudioEdits) => void; onClose: () => void }) {
  const D = peaks.duration;
  const a = useArrangement(
    () =>
      initial.clips?.length
        ? fromOption(initial.clips, () => SRC, () => D)
        : [{ key: clipKey(), src: SRC, start: initial.trimStart ?? 0, end: Math.min(D, initial.trimEnd ?? D), at: 0 }],
    D,
  );
  const [fadeIn, setFadeIn] = useState(initial.fadeIn ?? 0);
  const [fadeOut, setFadeOut] = useState(initial.fadeOut ?? 0);
  const [volume, setVolume] = useState(initial.volume ?? 0);
  const [normalize, setNormalize] = useState(!!initial.normalize);
  const [loop, setLoop] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const player = useTimelinePlayer({ clips: a.clips, total: a.total, media: () => audio.current, gainDb: volume, fadeIn, fadeOut, loop });
  const cutTime = player.playing ? player.time : a.cursor;
  useArrangeKeys(a, cutTime, player.toggle);

  const single = a.clips.length === 1 && a.clips[0].at < 0.01;
  const only = a.clips[0];
  const changed = !single || only.start > 0.01 || only.end < D - 0.01 || fadeIn > 0 || fadeOut > 0 || volume !== 0 || normalize;
  const numbered = [...a.clips].sort((x, y) => x.start - y.start || x.at - y.at);
  const labelOf = (c: TClip) => (a.clips.length > 1 ? `Teil ${numbered.indexOf(c) + 1}` : "Audio");
  const colorOf = (c: TClip) => PART_COLORS[numbered.indexOf(c) % PART_COLORS.length];
  const sel = a.sel;

  return (
    <>
      <div className="space-y-4 p-4 sm:p-5">
        <audio ref={audio} src={src} preload="auto" crossOrigin="anonymous" />
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => player.toggle()} className="btn-primary flex h-11 w-11 items-center justify-center rounded-full" aria-label={player.playing ? "Pause" : "Abspielen"}>
            {player.playing ? <Pause className="h-5 w-5" aria-hidden /> : <Play className="ml-0.5 h-5 w-5" aria-hidden />}
          </button>
          <span className="font-mono text-sm tabular-nums text-muted">
            <span className="text-fg">{fmtTime(player.playing ? player.time : a.cursor ?? player.time)}</span> / {fmtTime(a.total)}
          </span>
          <button type="button" className="tool-btn" aria-pressed={loop} onClick={() => setLoop(!loop)} title="Wiederholen">
            <Repeat className="h-4 w-4" aria-hidden /> <span className="hidden sm:inline">Schleife</span>
          </button>
        </div>
        <ArrangeToolbar a={a} cutTime={cutTime} around={cutTime ?? a.total / 2} />
        <div>
          <ClipTrack
            clips={a.clips}
            view={a.view}
            duration={() => D}
            selected={a.selected}
            cursor={a.cursor}
            playhead={player.playing ? player.time : null}
            colorOf={colorOf}
            labelOf={labelOf}
            height={150}
            onSelect={a.setSelected}
            onCursor={(t) => {
              a.setCursor(t);
              player.seek(t);
            }}
            onChange={a.setClips}
            onCommit={(next, before) => a.commit(next, before)}
          >
            {(c, from, to) => <Waveform peaks={peaks} from={from} to={to} height={122} gain={Math.pow(10, volume / 20)} />}
          </ClipTrack>
          <ViewScroller a={a} />
        </div>

        <div className="grid gap-4 md:grid-cols-[auto_1fr]">
          <div className="flex flex-wrap items-end gap-3">
            {sel ? (
              <>
                <TimeField id="ae-start" label={`${labelOf(sel)}: Anfang in der Datei`} value={sel.start} max={sel.end - MIN_CLIP} onChange={(v) => a.commit(settle(a.clips.map((c) => (c.key === sel.key ? { ...c, start: v } : c)), sel.key))} />
                <TimeField id="ae-end" label="Ende" value={sel.end} max={D} onChange={(v) => a.commit(settle(a.clips.map((c) => (c.key === sel.key ? { ...c, end: Math.max(v, c.start + MIN_CLIP) } : c)), sel.key))} />
                <div className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Länge
                  <span className="flex h-9 items-center font-mono text-sm text-fg tabular-nums">{fmtTime(clipLen(sel))}</span>
                </div>
              </>
            ) : (
              <p className="max-w-56 text-xs text-muted">Einen Teil anklicken, um ihn auszuwählen und genau zu bearbeiten.</p>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Slider id="ae-fi" label="Einblenden" value={fadeIn} min={0} max={Math.min(10, a.total / 2)} step={0.1} unit="s" onChange={setFadeIn} />
            <Slider id="ae-fo" label="Ausblenden" value={fadeOut} min={0} max={Math.min(10, a.total / 2)} step={0.1} unit="s" onChange={setFadeOut} />
            <Slider id="ae-vol" label="Lautstärke" value={volume} min={-20} max={20} step={0.5} unit="dB" signed onChange={setVolume} />
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-5 w-5 accent-[var(--accent-bright)]" checked={normalize} onChange={(e) => setNormalize(e.target.checked)} />
          Lautstärke angleichen – leise und laute Stellen klingen gleich laut
        </label>
        <ArrangeHelp />
        <div aria-live="polite" className="sr-only">
          {a.msg}
        </div>
      </div>
      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface-2/80 px-4 py-3 backdrop-blur sm:px-5">
        <span className="mr-auto text-xs text-muted">
          {a.clips.length > 1 ? `${a.clips.length} Teile · ` : ""}Länge {fmtTime(a.total)}
        </span>
        <button
          type="button"
          className="tool-btn"
          onClick={() => {
            player.pause();
            a.reset([{ key: clipKey(), src: SRC, start: 0, end: D, at: 0 }]);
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
                : single
                  ? { ...common, trimStart: only.start > 0.01 ? round(only.start) : undefined, trimEnd: only.end < D - 0.01 ? round(only.end) : undefined }
                  : { ...common, clips: clipsOption(a.clips, () => 0, () => D) },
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
