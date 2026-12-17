"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState } from "react";
import { Pause, Play, Repeat, RotateCcw, Loader2, VolumeX, Volume2 } from "lucide-react";
import type { JobOptions } from "@/lib/options";
import { serverPreview, videoFrames, type FileRef } from "@/lib/preview";
import { useObjectUrl } from "../preview/FilePreview";
import { Notice } from "../ui";
import { EditorModal } from "./EditorModal";
import { fmtTime } from "./RangeTimeline";
import { PART_COLORS, round } from "./AudioEditor";
import { ClipTrack } from "./ClipTrack";
import { ArrangeHelp, ArrangeToolbar, ViewScroller, useArrangeKeys, useArrangement } from "./Arrangement";
import { useTimelinePlayer } from "./useTimelinePlayer";
import { clipKey, clipsOption, fromOption, type TClip } from "./timeline";

export type VideoEdits = Pick<JobOptions, "trimStart" | "trimEnd" | "mute" | "clips">;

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
    <EditorModal title="Video bearbeiten" subtitle={file.name} onClose={onClose}>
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

const SRC = "0";

/**
 * Video editor with a clip track: cut at the cursor, move parts freely, duplicate or delete
 * them; gaps become black. Previews the arrangement in the player above.
 */
function VideoBody({ url, src, initial, onApply, onClose, allowMute }: { url: string; src: Source; initial: VideoEdits; onApply: (e: VideoEdits) => void; onClose: () => void; allowMute: boolean }) {
  const D = src.duration;
  const a = useArrangement(
    () =>
      initial.clips?.length
        ? fromOption(initial.clips, () => SRC, () => D)
        : [{ key: clipKey(), src: SRC, start: initial.trimStart ?? 0, end: Math.min(D, initial.trimEnd ?? D), at: 0 }],
    D,
  );
  const [mute, setMute] = useState(!!initial.mute);
  const [loop, setLoop] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const player = useTimelinePlayer({ clips: a.clips, total: a.total, media: () => video.current, gainDb: mute ? -60 : 0, loop });
  const cutTime = player.playing ? player.time : a.cursor;
  useArrangeKeys(a, cutTime, () => src.playable && player.toggle());
  const frameAt = (t: number) => src.frames[Math.min(src.frames.length - 1, Math.max(0, Math.floor((t / Math.max(D, 0.001)) * src.frames.length)))];
  const head = player.playing ? player.time : a.cursor ?? 0;
  const under = a.clipAt(head);
  const inGap = !under;

  const single = a.clips.length === 1 && a.clips[0].at < 0.01;
  const only = a.clips[0];
  const numbered = [...a.clips].sort((x, y) => x.start - y.start || x.at - y.at);
  const labelOf = (c: TClip) => (a.clips.length > 1 ? `Teil ${numbered.indexOf(c) + 1}` : "Video");
  const colorOf = (c: TClip) => PART_COLORS[numbered.indexOf(c) % PART_COLORS.length];

  return (
    <>
      <div className="space-y-4 p-4 sm:p-5">
        <div className="relative flex aspect-video max-h-[40dvh] w-full items-center justify-center overflow-hidden rounded-xl border border-line bg-black">
          {src.playable ? (
            <video ref={video} src={url} playsInline preload="auto" crossOrigin="anonymous" className={`h-full w-full object-contain ${inGap ? "invisible" : ""}`} onClick={() => player.toggle()} />
          ) : (
            <>
              {under && <img src={frameAt(under.start + (head - under.at))} alt="" className="h-full w-full object-contain" />}
              <span className="absolute left-3 top-3 rounded-full bg-black/70 px-2.5 py-1 text-[11px] text-white">Wiedergabe im Browser nicht möglich – Vorschau als Einzelbilder</span>
            </>
          )}
          {inGap && <span className="absolute text-xs text-white/50">Lücke – hier bleibt das Bild schwarz</span>}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {src.playable && (
            <button type="button" onClick={() => player.toggle()} className="btn-primary flex h-11 w-11 items-center justify-center rounded-full" aria-label={player.playing ? "Pause" : "Abspielen"}>
              {player.playing ? <Pause className="h-5 w-5" aria-hidden /> : <Play className="ml-0.5 h-5 w-5" aria-hidden />}
            </button>
          )}
          <span className="mr-auto font-mono text-sm tabular-nums text-muted">
            <span className="text-fg">{fmtTime(head)}</span> / {fmtTime(a.total)}
            {src.width ? <span className="ml-3 text-subtle">{src.width}×{src.height}</span> : null}
          </span>
          {src.playable && (
            <button type="button" className="tool-btn" aria-pressed={loop} onClick={() => setLoop(!loop)}>
              <Repeat className="h-4 w-4" aria-hidden /> <span className="hidden sm:inline">Schleife</span>
            </button>
          )}
          {allowMute && (
            <button type="button" className="tool-btn" aria-pressed={mute} onClick={() => setMute(!mute)}>
              {mute ? <VolumeX className="h-4 w-4" aria-hidden /> : <Volume2 className="h-4 w-4" aria-hidden />} <span className="hidden sm:inline">Ton entfernen</span>
            </button>
          )}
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
            height={96}
            onSelect={a.setSelected}
            onCursor={(t) => {
              a.setCursor(t);
              player.seek(t);
            }}
            onChange={a.setClips}
            onCommit={(next, before) => a.commit(next, before)}
          >
            {(c, from, to, w) => {
              const n = Math.max(1, Math.min(40, Math.round(w / 64)));
              return (
                <div className="flex h-full">
                  {Array.from({ length: n }, (_, i) => (
                    <img key={i} src={frameAt(from + ((i + 0.5) / n) * (to - from))} alt="" className="h-full min-w-0 flex-1 object-cover" draggable={false} />
                  ))}
                </div>
              );
            }}
          </ClipTrack>
          <ViewScroller a={a} />
        </div>
        <ArrangeHelp video />
        {single && (
          <p className="text-xs text-subtle">Nur gekürzt: ohne Neukodierung wird am nächsten Schlüsselbild geschnitten; für bildgenaue Schnitte in den Optionen «Neu kodieren» wählen. Mehrere Teile werden immer bildgenau neu kodiert.</p>
        )}
        <div aria-live="polite" className="sr-only">
          {a.msg}
        </div>
      </div>
      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface-2/80 px-4 py-3 backdrop-blur sm:px-5">
        <span className="mr-auto text-xs text-muted">
          {a.clips.length > 1 ? `${a.clips.length} Teile · ` : ""}Länge {fmtTime(a.total)} {mute && "· ohne Ton"}
        </span>
        <button type="button" className="tool-btn" onClick={() => { player.pause(); a.reset([{ key: clipKey(), src: SRC, start: 0, end: D, at: 0 }]); setMute(false); }}>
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
              single
                ? { trimStart: only.start > 0.01 ? round(only.start) : undefined, trimEnd: only.end < D - 0.01 ? round(only.end) : undefined, mute: mute || undefined }
                : { clips: clipsOption(a.clips, () => 0, () => D), mute: mute || undefined },
            );
          }}
        >
          <span>Übernehmen</span>
        </button>
      </div>
    </>
  );
}
