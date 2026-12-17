"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useState } from "react";
import { Pause, Play, Repeat, RotateCcw, Loader2, VolumeX, Volume2 } from "lucide-react";
import type { JobOptions } from "@/lib/options";
import { serverPreview, videoFrames, type FileRef } from "@/lib/preview";
import { useObjectUrl } from "../preview/FilePreview";
import { Notice } from "../ui";
import { EditorModal } from "./EditorModal";
import { RangeTimeline, TimeField, TimeRuler, fmtTime } from "./RangeTimeline";
import { useMediaPlayer } from "./useMediaPlayer";
import { round } from "./AudioEditor";

export type VideoEdits = Pick<JobOptions, "trimStart" | "trimEnd" | "mute">;

interface Source {
  playable: boolean;
  duration: number;
  frames: string[];
  width?: number;
  height?: number;
}

export function VideoEditor({ file, fileRef, initial, onApply, onClose, allowMute = true }: { file: File; fileRef: FileRef; initial: VideoEdits; onApply: (e: VideoEdits) => void; onClose: () => void; allowMute?: boolean }) {
  const url = useObjectUrl(file);
  const [src, setSrc] = useState<Source | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    let live = true;
    videoFrames(url, 14)
      .then((r) => live && setSrc({ playable: true, duration: r.duration, frames: r.frames, width: r.width, height: r.height }))
      .catch(async () => {
        try {
          const sp = await serverPreview(fileRef);
          const n = Number(sp.info.thumbs ?? 0);
          if (live) setSrc({ playable: false, duration: Number(sp.info.duration ?? 0), frames: Array.from({ length: n }, (_, i) => sp.page(i + 1)), width: Number(sp.info.width), height: Number(sp.info.height) });
        } catch (e) {
          if (live) setError((e as Error).message);
        }
      });
    return () => {
      live = false;
    };
  }, [url, fileRef]);

  return (
    <EditorModal title="Video zuschneiden" subtitle={file.name} onClose={onClose}>
      {error ? (
        <div className="p-5">
          <Notice tone="error">{error}</Notice>
        </div>
      ) : !src || !url ? (
        <div className="flex h-72 flex-col items-center justify-center gap-2 text-sm text-muted">
          <Loader2 className="h-6 w-6 animate-spin text-accent-fg" aria-hidden />
          Filmstreifen wird erstellt …
        </div>
      ) : (
        <VideoBody url={url} src={src} initial={initial} onApply={onApply} onClose={onClose} allowMute={allowMute} />
      )}
    </EditorModal>
  );
}

function VideoBody({ url, src, initial, onApply, onClose, allowMute }: { url: string; src: Source; initial: VideoEdits; onApply: (e: VideoEdits) => void; onClose: () => void; allowMute: boolean }) {
  const D = src.duration;
  const [start, setStart] = useState(initial.trimStart ?? 0);
  const [end, setEnd] = useState(Math.min(D, initial.trimEnd ?? D));
  const [mute, setMute] = useState(!!initial.mute);
  const [loop, setLoop] = useState(false);
  const player = useMediaPlayer({ start, end, gainDb: mute ? -60 : 0, loop });
  const len = end - start;
  const frameAt = (t: number) => src.frames[Math.min(src.frames.length - 1, Math.max(0, Math.floor((t / Math.max(D, 0.001)) * src.frames.length)))];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,select,textarea,[role=slider]")) return;
      if (e.code === "Space" && src.playable) {
        e.preventDefault();
        player.toggle();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [player, src.playable]);

  return (
    <>
      <div className="space-y-5 p-4 sm:p-5">
        <div className="relative flex aspect-video max-h-[46dvh] w-full items-center justify-center overflow-hidden rounded-xl border border-line bg-black">
          {src.playable ? (
            <video ref={player.ref as React.RefObject<HTMLVideoElement>} src={url} playsInline preload="auto" className="h-full w-full object-contain" onClick={() => player.toggle()} />
          ) : (
            <>
              <img src={frameAt(player.time ?? start)} alt="" className="h-full w-full object-contain" />
              <span className="absolute left-3 top-3 rounded-full bg-black/70 px-2.5 py-1 text-[11px] text-white">Wiedergabe im Browser nicht möglich – Vorschau als Einzelbilder</span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {src.playable && (
            <button type="button" onClick={() => player.toggle()} className="btn-primary flex h-11 w-11 items-center justify-center rounded-full" aria-label={player.playing ? "Pause" : "Auswahl abspielen"}>
              {player.playing ? <Pause className="h-5 w-5" aria-hidden /> : <Play className="ml-0.5 h-5 w-5" aria-hidden />}
            </button>
          )}
          <span className="mr-auto font-mono text-sm tabular-nums text-muted">
            <span className="text-fg">{fmtTime(player.time ?? start)}</span> / {fmtTime(D)}
            {src.width ? <span className="ml-3 text-subtle">{src.width}×{src.height}</span> : null}
          </span>
          {src.playable && (
            <button type="button" className="tool-btn" aria-pressed={loop} onClick={() => setLoop(!loop)}>
              <Repeat className="h-4 w-4" aria-hidden /> Schleife
            </button>
          )}
          {allowMute && (
            <button type="button" className="tool-btn" aria-pressed={mute} onClick={() => setMute(!mute)}>
              {mute ? <VolumeX className="h-4 w-4" aria-hidden /> : <Volume2 className="h-4 w-4" aria-hidden />} Ton entfernen
            </button>
          )}
        </div>

        <div>
          <RangeTimeline duration={D} start={start} end={end} playhead={player.time} height={76} onSeek={(t) => player.seek(t)} onChange={(s, e) => {
            setStart(s);
            setEnd(e);
            if (!src.playable) player.seek(s);
          }}>
            <div className="flex h-full">
              {src.frames.map((f, i) => (
                <img key={i} src={f} alt="" className="h-full min-w-0 flex-1 object-cover" draggable={false} />
              ))}
            </div>
          </RangeTimeline>
          <TimeRuler from={0} to={D} />
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <TimeField id="ve-start" label="Anfang" value={start} max={end - 0.1} onChange={(v) => setStart(v)} />
          <TimeField id="ve-end" label="Ende" value={end} max={D} onChange={(v) => setEnd(Math.max(v, start + 0.1))} />
          <div className="flex flex-col gap-1 text-xs font-medium text-muted">
            Länge
            <span className="flex h-9 items-center font-mono text-sm text-fg tabular-nums">{fmtTime(len)}</span>
          </div>
          {src.playable && (
            <div className="ml-auto flex gap-2">
              <button type="button" className="tool-btn border border-line" onClick={() => player.time !== null && setStart(Math.min(player.time, end - 0.1))}>
                Anfang = Abspielposition
              </button>
              <button type="button" className="tool-btn border border-line" onClick={() => player.time !== null && setEnd(Math.max(player.time, start + 0.1))}>
                Ende = Abspielposition
              </button>
            </div>
          )}
        </div>
        <p className="text-xs text-subtle">
          Schnitte ohne Neukodierung beginnen am nächsten Schlüsselbild; für bildgenaue Schnitte in den Optionen «Neu kodieren» wählen.
        </p>
      </div>
      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface-2/80 px-4 py-3 backdrop-blur sm:px-5">
        <span className="mr-auto text-xs text-muted">
          {fmtTime(start)} – {fmtTime(end)} {mute && "· ohne Ton"}
        </span>
        <button type="button" className="tool-btn" onClick={() => { setStart(0); setEnd(D); setMute(false); }}>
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
            onApply({ trimStart: start > 0.01 ? round(start) : undefined, trimEnd: end < D - 0.01 ? round(end) : undefined, mute: mute || undefined });
          }}
        >
          <span>Übernehmen</span>
        </button>
      </div>
    </>
  );
}
