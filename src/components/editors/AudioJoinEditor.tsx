"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Pause, Play, Wand2 } from "lucide-react";
import { AUDIO_FORMATS, FORMATS, type FormatId } from "@/lib/capabilities";
import { createJob } from "@/lib/client";
import type { JobOptions } from "@/lib/options";
import type { FileRef, Peaks } from "@/lib/preview";
import { Waveform } from "../preview/Waveform";
import { Button, Notice, inputClass } from "../ui";
import type { JobRef } from "../useJobs";
import { fmtTime } from "./RangeTimeline";
import { PART_COLORS, Slider, round, useAudioSource } from "./AudioEditor";
import { ClipTrack } from "./ClipTrack";
import { ArrangeHelp, ArrangeToolbar, ViewScroller, useArrangeKeys, useArrangement } from "./Arrangement";
import { useTimelinePlayer } from "./useTimelinePlayer";
import { clipKey, clipLen, clipsOption, timelineLength, type TClip } from "./timeline";

export interface ClipSource {
  key: string;
  name: string;
  file: File;
  ref: FileRef;
}

interface Loaded {
  peaks?: Peaks;
  src?: string;
  error?: string;
}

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
 * Audio editor for several files, on one track like Audacity: every file arrives as a part at the
 * end of the track. Parts can be cut at the cursor, moved freely, duplicated and deleted; gaps
 * stay silent. Crossfade, fades, volume and normalisation apply to the whole result.
 */
export function AudioJoinEditor({ clips: sources, onJob, extraOptions }: { clips: ClipSource[]; onReorder?: (keys: string[]) => void; onRemove: (key: string) => void; onJob: (job: JobRef) => void; extraOptions: JobOptions }) {
  const [loaded, setLoaded] = useState<Record<string, Loaded>>({});
  const a = useArrangement(() => [], 0);
  const [target, setTarget] = useState<FormatId>("mp3");
  const [crossfade, setCrossfade] = useState(0);
  const [fadeIn, setFadeIn] = useState(0);
  const [fadeOut, setFadeOut] = useState(0);
  const [volume, setVolume] = useState(0);
  const [normalize, setNormalize] = useState(false);
  const [loop, setLoop] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // every newly loaded file is placed once at the end of the track
  const placed = useRef(new Set<string>());
  const setClips = a.setClips;
  const onLoaded = useCallback(
    (key: string, l: Loaded) => {
      setLoaded((x) => (x[key]?.peaks === l.peaks && x[key]?.error === l.error ? x : { ...x, [key]: l }));
      if (!l.peaks || placed.current.has(key)) return;
      placed.current.add(key);
      const d = l.peaks.duration;
      setClips((cur) => [...cur, { key: clipKey(), src: key, start: 0, end: d, at: timelineLength(cur) }]);
    },
    [setClips],
  );
  useEffect(() => {
    const keys = new Set(sources.map((c) => c.key));
    setClips((cur) => (cur.every((c) => keys.has(c.src)) ? cur : cur.filter((c) => keys.has(c.src))));
    for (const k of [...placed.current]) if (!keys.has(k)) placed.current.delete(k);
  }, [sources, setClips]);

  const nameOf = useMemo(() => Object.fromEntries(sources.map((c) => [c.key, c.name])), [sources]);
  const colorOfSrc = useMemo(() => Object.fromEntries(sources.map((c, i) => [c.key, PART_COLORS[i % PART_COLORS.length]])), [sources]);
  const durationOf = (src: string) => loaded[src]?.peaks?.duration ?? 0;
  const media = useRef(new Map<string, HTMLAudioElement>());

  const maxXf = a.clips.length > 1 && !a.gaps ? Math.min(10, ...a.clips.map((c) => clipLen(c) / 2)) : 0;
  const xf = Math.min(crossfade, maxXf);
  const total = a.total - xf * Math.max(0, a.clips.length - 1);
  const player = useTimelinePlayer({ clips: a.clips, total: a.total, media: (src) => media.current.get(src), gainDb: volume, fadeIn, fadeOut, loop });
  const cutTime = player.playing ? player.time : a.cursor;
  const box = useRef<HTMLDivElement>(null);
  useArrangeKeys(a, cutTime, player.toggle, box);

  const labelOf = (c: TClip) => {
    const same = a.clips.filter((x) => x.src === c.src).sort((x, y) => x.start - y.start || x.at - y.at);
    return `${nameOf[c.src] ?? ""}${same.length > 1 ? ` · Teil ${same.indexOf(c) + 1}` : ""}`;
  };

  const pending = sources.filter((c) => !loaded[c.key]);
  const ready = sources.length > 0 && pending.length === 0;

  const submit = async () => {
    setError(null);
    if (!ready || !a.clips.length) return;
    const used = sources.filter((c) => a.clips.some((s) => s.src === c.key));
    const idx = Object.fromEntries(used.map((c, i) => [c.key, i]));
    setBusy(true);
    try {
      const job = await createJob({
        tool: "audio_join",
        inputs: used.map((c) => c.ref),
        target,
        options: {
          ...extraOptions,
          clips: clipsOption(a.clips, (s) => idx[s], durationOf),
          crossfade: xf > 0 ? round(xf) : undefined,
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
    <div ref={box} className="card-tech space-y-4 p-3 sm:p-4">
      {sources.map((c) => (
        <SourceLoader key={c.key} clip={c} onLoaded={onLoaded} />
      ))}
      {sources.map((c) =>
        loaded[c.key]?.src ? (
          <audio
            key={c.key}
            ref={(el) => {
              if (el) media.current.set(c.key, el);
              else media.current.delete(c.key);
            }}
            src={loaded[c.key].src}
            preload="auto"
            crossOrigin="anonymous"
            className="hidden"
          />
        ) : null,
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={!ready || !a.clips.length} onClick={() => player.toggle()} className="btn-primary flex h-12 w-12 items-center justify-center rounded-full disabled:opacity-50" aria-label={player.playing ? "Pause" : "Abspielen"}>
          {player.playing ? <Pause className="h-5 w-5" aria-hidden /> : <Play className="ml-0.5 h-5 w-5" aria-hidden />}
        </button>
        <div className="mr-auto">
          <p className="text-sm font-semibold">
            {a.clips.length === 1 ? "1 Teil" : `${a.clips.length} Teile`} · Gesamtlänge <span className="font-mono tabular-nums">{ready ? fmtTime(total) : "…"}</span>
          </p>
          <p className="font-mono text-xs tabular-nums text-subtle">Position {fmtTime(player.playing ? player.time : a.cursor ?? 0)}</p>
        </div>
        <button type="button" className="tool-btn" aria-pressed={loop} onClick={() => setLoop(!loop)}>
          Schleife
        </button>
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

      {pending.length > 0 && (
        <p className="flex items-center gap-2 text-sm text-muted">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Wellenform wird berechnet: {pending.map((c) => c.name).join(", ")}
        </p>
      )}
      {sources
        .filter((c) => loaded[c.key]?.error)
        .map((c) => (
          <Notice key={c.key} tone="error">
            {c.name}: {loaded[c.key].error}
          </Notice>
        ))}

      {a.clips.length > 0 && (
        <>
          <ArrangeToolbar a={a} cutTime={cutTime} around={cutTime ?? a.total / 2} />
          <div>
            <ClipTrack
              clips={a.clips}
              view={a.view}
              duration={durationOf}
              selected={a.selected}
              cursor={a.cursor}
              playhead={player.playing ? player.time : null}
              colorOf={(c) => colorOfSrc[c.src] ?? PART_COLORS[0]}
              labelOf={labelOf}
              height={140}
              onSelect={a.setSelected}
              onCursor={(t) => {
                a.setCursor(t);
                player.seek(t);
              }}
              onChange={a.setClips}
              onCommit={(next, before) => a.commit(next, before)}
            >
              {(c, from, to) => {
                const peaks = loaded[c.src]?.peaks;
                return peaks ? <Waveform peaks={peaks} from={from} to={to} height={112} /> : null;
              }}
            </ClipTrack>
            <ViewScroller a={a} />
          </div>
          <ArrangeHelp />
        </>
      )}

      <div className="grid gap-4 rounded-xl border border-line bg-void/60 p-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <Slider id="aj-xf" label="Überblenden" value={xf} min={0} max={Math.max(0, Math.min(5, maxXf))} step={0.1} unit="s" onChange={setCrossfade} />
          {a.gaps && a.clips.length > 1 && <p className="mt-1 text-[11px] text-subtle">Nur ohne Lücken möglich.</p>}
        </div>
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
        <Button variant="primary" onClick={submit} disabled={busy || !ready || !a.clips.length}>
          <Play className="h-4 w-4" aria-hidden /> <span>{a.clips.length > 1 ? "Zusammenfügen & speichern" : "Audio speichern"}</span>
        </Button>
      </div>
      <div aria-live="polite" className="sr-only">
        {a.msg}
      </div>
    </div>
  );
}
