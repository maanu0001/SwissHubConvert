import fsp from "node:fs/promises";
import { FORMATS, type FormatId } from "@/lib/capabilities";
import { getSettings } from "@/lib/settings";
import { exec, ExecError, baseEnv } from "../exec";
import { BIN } from "../tools";
import { JobError, type JobContext, type ProcessResult, type InputFile } from "../context";
import { outName } from "../util";
import { zipFiles } from "../zip";

// ---------------------------------------------------------------------------
// Probe
// ---------------------------------------------------------------------------

export interface Stream {
  index: number;
  codec_type: "video" | "audio" | "subtitle" | "data" | "attachment";
  codec_name?: string;
  width?: number;
  height?: number;
  channels?: number;
  sample_rate?: string;
  sample_fmt?: string;
  bits_per_raw_sample?: string;
  r_frame_rate?: string;
  pix_fmt?: string;
  disposition?: { attached_pic?: number };
  tags?: Record<string, string>;
}

export interface Probe {
  streams: Stream[];
  format: { format_name?: string; duration?: string; bit_rate?: string; tags?: Record<string, string> };
  duration: number;
  video?: Stream;
  audio: Stream[];
  subtitles: Stream[];
  cover?: Stream;
}

export async function probe(ctx: JobContext, file: string): Promise<Probe> {
  let out: string;
  try {
    ({ stdout: out } = await exec(BIN.ffprobe, ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file], {
      captureStdout: true, signal: ctx.signal, timeoutMs: 120_000, env: baseEnv({ HOME: ctx.dir }),
    }));
  } catch (e) {
    if (e instanceof ExecError && e.kind === "canceled") throw e;
    throw new JobError("decode_failed", "Die Mediendatei ist beschädigt oder kann nicht gelesen werden.");
  }
  const j = JSON.parse(out) as { streams?: Stream[]; format?: Probe["format"] };
  const streams = j.streams ?? [];
  const video = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic);
  const cover = streams.find((s) => s.codec_type === "video" && s.disposition?.attached_pic && ["mjpeg", "png"].includes(s.codec_name ?? ""));
  const audio = streams.filter((s) => s.codec_type === "audio");
  const subtitles = streams.filter((s) => s.codec_type === "subtitle");
  return { streams, format: j.format ?? {}, duration: Number(j.format?.duration ?? 0) || 0, video, audio, subtitles, cover };
}

async function checkDuration(p: Probe, isVideo: boolean) {
  const s = await getSettings();
  const max = s.maxVideoMinutes * 60;
  if (isVideo && p.duration > max) {
    throw new JobError("too_long", `Das Video ist zu lang (maximal ${s.maxVideoMinutes} Minuten).`);
  }
  if (!isVideo && p.duration > max * 4) {
    throw new JobError("too_long", `Die Audiodatei ist zu lang (maximal ${s.maxVideoMinutes * 4} Minuten).`);
  }
}

// ---------------------------------------------------------------------------
// ffmpeg runner with real progress
// ---------------------------------------------------------------------------

export async function runFfmpeg(ctx: JobContext, args: string[], expectedSeconds: number, stage: string): Promise<void> {
  ctx.setStage(stage);
  ctx.setProgress(expectedSeconds > 0 ? 0 : null);
  const full = ["-hide_banner", "-nostdin", "-y", "-loglevel", "error", "-progress", "pipe:1", "-nostats", ...args];
  try {
    await exec(BIN.ffmpeg, full, {
      signal: ctx.signal,
      timeoutMs: ctx.timeoutMs,
      env: baseEnv({ HOME: ctx.dir }),
      onStdoutLine: (line) => {
        if (expectedSeconds <= 0) return;
        const m = /^out_time_(?:us|ms)=(\d+)/.exec(line);
        if (m) {
          const t = Number(m[1]) / 1_000_000;
          ctx.setProgress(Math.max(0, Math.min(0.999, t / expectedSeconds)));
        }
      },
    });
  } catch (e) {
    if (e instanceof ExecError && (e.kind === "canceled" || e.kind === "timeout")) throw e;
    throw new JobError("ffmpeg_failed", ffmpegMessage(e), e instanceof ExecError ? e.stderrTail.slice(-800) : String(e));
  }
  ctx.setProgress(1);
}

function ffmpegMessage(e: unknown): string {
  const tail = e instanceof ExecError ? e.stderrTail : "";
  if (/File size limit|SIGXFSZ/i.test(tail) || (e instanceof ExecError && /SIGXFSZ/.test(e.message))) return "Das Ergebnis würde die maximale Dateigrösse überschreiten.";
  if (/Invalid data found|could not find codec parameters|moov atom not found/i.test(tail)) return "Die Mediendatei ist beschädigt oder unvollständig.";
  if (/does not support|not supported|Could not find tag for codec/i.test(tail)) return "Die Codec-Kombination wird vom Zielformat nicht unterstützt.";
  if (/No space left/i.test(tail)) return "Auf dem Server ist kein Speicherplatz mehr frei.";
  return "Die Umwandlung mit FFmpeg ist fehlgeschlagen.";
}

function trimArgs(ctx: JobContext, duration: number): { pre: string[]; post: string[]; length: number } {
  const { trimStart, trimEnd } = ctx.options;
  const start = trimStart && trimStart > 0 ? Math.min(trimStart, duration || trimStart) : 0;
  const end = trimEnd && (duration ? trimEnd < duration : true) ? trimEnd : undefined;
  if (start >= (end ?? duration) && duration) throw new JobError("bad_trim", "Der gewählte Zeitbereich liegt ausserhalb der Datei.");
  const pre = start ? ["-ss", start.toFixed(3)] : [];
  const length = (end ?? duration) - start;
  const post = end !== undefined ? ["-t", (end - start).toFixed(3)] : [];
  return { pre, post, length: Math.max(length, 0) };
}

// ---------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------

const AUDIO_COPYABLE: Partial<Record<FormatId, string[]>> = {
  mp3: ["mp3"],
  aac: ["aac"],
  m4a: ["aac", "alac"],
  ogg: ["vorbis"],
  opus: ["opus"],
  flac: ["flac"],
  wav: ["pcm_s16le", "pcm_s24le", "pcm_f32le", "pcm_s32le"],
  aiff: ["pcm_s16be", "pcm_s24be"],
  wma: ["wmav2", "wmav1"],
};

const AUDIO_MUXER: Record<string, string> = { mp3: "mp3", wav: "wav", flac: "flac", aac: "adts", m4a: "ipod", ogg: "ogg", opus: "opus", aiff: "aiff", wma: "asf" };

function highBitDepth(a: Stream): boolean {
  const bits = Number(a.bits_per_raw_sample ?? 0);
  return bits > 16 || ["s32", "s32p", "flt", "fltp", "dbl", "dblp"].includes(a.sample_fmt ?? "") && ["flac", "pcm_s24le", "pcm_s32le", "pcm_s24be", "alac", "pcm_f32le"].includes(a.codec_name ?? "");
}

function audioEncoderArgs(ctx: JobContext, target: FormatId, a: Stream): string[] {
  const o = ctx.options;
  const hi = highBitDepth(a);
  switch (target) {
    case "mp3":
      return ["-c:a", "libmp3lame", ...(o.bitrate ? ["-b:a", `${o.bitrate}k`] : ["-q:a", "0"])];
    case "wav":
      return ["-c:a", hi ? "pcm_s24le" : "pcm_s16le"];
    case "aiff":
      return ["-c:a", hi ? "pcm_s24be" : "pcm_s16be"];
    case "flac":
      return ["-c:a", "flac", "-compression_level", "8", ...(hi ? ["-sample_fmt", "s32"] : ["-sample_fmt", "s16"])];
    case "aac":
      return ["-c:a", "aac", "-b:a", `${o.bitrate ?? 256}k`];
    case "m4a":
      return o.alac ? ["-c:a", "alac"] : ["-c:a", "aac", "-b:a", `${o.bitrate ?? 256}k`];
    case "ogg":
      return ["-c:a", "libvorbis", ...(o.bitrate ? ["-b:a", `${o.bitrate}k`] : ["-q:a", "8"])];
    case "opus":
      return ["-c:a", "libopus", "-b:a", `${o.bitrate ?? 192}k`, "-vbr", "on"];
    case "wma":
      return ["-c:a", "wmav2", "-b:a", `${Math.min(o.bitrate ?? 192, 320)}k`];
    default:
      throw new JobError("unsupported", "Nicht unterstütztes Audioformat.");
  }
}

/** Volume, loudness normalisation and fades (editor options). `length` is the output duration. */
function audioFilters(ctx: JobContext, length: number): string[] {
  const o = ctx.options;
  const f: string[] = [];
  if (o.volume) f.push(`volume=${o.volume.toFixed(2)}dB`);
  if (o.normalize) f.push("loudnorm=I=-16:TP=-1.5:LRA=11");
  if (o.fadeIn && o.fadeIn > 0) f.push(`afade=t=in:st=0:d=${Math.min(o.fadeIn, length || o.fadeIn).toFixed(3)}`);
  if (o.fadeOut && o.fadeOut > 0 && length > 0) {
    const d = Math.min(o.fadeOut, length);
    f.push(`afade=t=out:st=${Math.max(0, length - d).toFixed(3)}:d=${d.toFixed(3)}`);
  }
  return f;
}

/** A part of a source on the output timeline; `pre` is the input seek used to read it. */
interface Seg {
  src: number;
  start: number;
  end: number;
  len: number;
  pre: number;
}
type Piece = { kind: "clip"; seg: number } | { kind: "gap"; len: number };

/**
 * Lays out the clips of the cut editor: sorted by their position `at` (clips without one follow
 * the previous clip), empty space becomes a gap. Overlaps are resolved by playing one after the
 * other.
 */
function planClips(ctx: JobContext, probes: Probe[]): { segs: Seg[]; pieces: Piece[]; total: number } {
  const o = ctx.options;
  const list = o.clips?.length ? o.clips : ctx.inputs.map(() => ({}) as { start?: number; end?: number; input?: number; at?: number });
  const withAt = list.map((c, i) => ({ c, i }));
  if (list.some((c) => c.at !== undefined)) {
    let edge = 0;
    const pos = withAt.map(({ c, i }) => {
      const p = c.at ?? edge;
      edge = p + ((c.end ?? Infinity) - (c.start ?? 0));
      return { c, i, p };
    });
    pos.sort((a, b) => a.p - b.p || a.i - b.i);
    withAt.splice(0, withAt.length, ...pos.map(({ c, i }) => ({ c, i })));
  }
  const segs: Seg[] = [];
  const pieces: Piece[] = [];
  let edge = 0;
  for (const { c, i } of withAt) {
    const src = c.input ?? i;
    const input = ctx.inputs[src];
    if (!input) throw new JobError("bad_clips", "Ein Clip verweist auf eine Datei, die fehlt.");
    const dur = probes[src].duration;
    const start = Math.max(0, Math.min(c.start ?? 0, dur || (c.start ?? 0)));
    const end = c.end !== undefined && (!dur || c.end < dur) ? c.end : dur;
    if (!(end > start)) throw new JobError("bad_trim", `Der Zeitbereich von «${input.name}» ist leer oder liegt ausserhalb der Datei.`);
    const gap = c.at !== undefined ? c.at - edge : 0;
    if (gap > 0.005) {
      pieces.push({ kind: "gap", len: gap });
      edge += gap;
    }
    // input seek (-ss before -i) resets timestamps to 0, so trims work relative to `pre`
    const pre = Math.max(0, Math.floor(start) - 5);
    segs.push({ src, start, end, len: end - start, pre });
    pieces.push({ kind: "clip", seg: segs.length - 1 });
    edge += end - start;
  }
  if (!segs.length) throw new JobError("bad_clips", "Es wurde kein Teil ausgewählt.");
  return { segs, pieces, total: edge };
}

/**
 * Audio editor: joins one or more clips (audio or the sound of videos) in the given order, each
 * optionally trimmed, with optional crossfade, volume, normalisation and fades.
 */
export async function joinAudio(ctx: JobContext, target: FormatId): Promise<ProcessResult> {
  const o = ctx.options;
  const probes: Probe[] = [];
  for (const input of ctx.inputs) {
    ctx.setStage("Dateien werden analysiert");
    const p = await probe(ctx, input.path);
    if (!p.audio[0]) throw new JobError("no_audio", `«${input.name}» enthält keine Audiospur.`);
    probes.push(p);
  }
  const plan = planClips(ctx, probes);
  const segs = plan.segs;
  const gaps = plan.pieces.some((p) => p.kind === "gap");
  let xf = segs.length > 1 && o.crossfade && !gaps ? o.crossfade : 0;
  if (xf) xf = Math.min(xf, ...segs.map((s) => s.len / 2));
  const total = plan.total - xf * (segs.length - 1);
  const s = await getSettings();
  if (total > s.maxVideoMinutes * 4 * 60) throw new JobError("too_long", `Das Ergebnis wäre zu lang (maximal ${s.maxVideoMinutes * 4} Minuten).`);

  const first = probes[0].audio[0];
  const sr = o.sampleRate ?? (target === "opus" ? 48000 : Math.min(48000, Math.max(...probes.map((p) => Number(p.audio[0].sample_rate) || 44100))));
  const ch = o.channels ?? (probes.some((p) => (p.audio[0].channels ?? 2) > 1) ? 2 : 1);
  const layout = ch === 1 ? "mono" : "stereo";
  const parts: string[] = [];
  const labels: string[] = [];
  plan.pieces.forEach((pc, k) => {
    if (pc.kind === "gap") {
      // empty space on the timeline: silence
      parts.push(`anullsrc=r=${sr}:cl=${layout},atrim=duration=${pc.len.toFixed(3)},aformat=sample_fmts=fltp:channel_layouts=${layout}[g${k}]`);
      labels.push(`g${k}`);
      return;
    }
    const i = pc.seg;
    const g = segs[i];
    // every segment reads its own decoder instance of the source (-i per segment)
    parts.push(`[${i}:${probes[g.src].audio[0].index}]atrim=start=${(g.start - g.pre).toFixed(3)}:end=${(g.end - g.pre).toFixed(3)},asetpts=PTS-STARTPTS,aresample=${sr},aformat=sample_fmts=fltp:channel_layouts=${layout}[a${i}]`);
    labels.push(`a${i}`);
  });
  let last: string;
  if (labels.length === 1) last = labels[0];
  else if (xf > 0) {
    last = labels[0];
    for (let i = 1; i < labels.length; i++) {
      parts.push(`[${last}][${labels[i]}]acrossfade=d=${xf.toFixed(3)}:c1=tri:c2=tri[x${i}]`);
      last = `x${i}`;
    }
  } else {
    parts.push(`${labels.map((l) => `[${l}]`).join("")}concat=n=${labels.length}:v=0:a=1[cat]`);
    last = "cat";
  }
  const post = audioFilters(ctx, total);
  if (o.normalize) post.push(`aresample=${sr}`);
  parts.push(`[${last}]${post.length ? post.join(",") : "anull"}[out]`);

  const out = ctx.tmp(`result.${FORMATS[target].extensions[0]}`);
  const args: string[] = [];
  for (const g of segs) {
    const input = ctx.inputs[g.src];
    if (input.format === "ts" || input.format === "mpeg") args.push("-fflags", "+genpts");
    // seek close to the segment so long sources are not decoded from the start for every part
    if (g.pre > 0) args.push("-ss", String(g.pre));
    args.push("-i", input.path);
  }
  args.push("-filter_complex", parts.join(";"), "-map", "[out]", "-vn", "-sn", "-dn", "-map_metadata", "-1");
  args.push(...audioEncoderArgs(ctx, target, first), "-ar", String(sr), "-ac", String(ch));
  if (target === "mp3") args.push("-id3v2_version", "3", "-write_id3v1", "1");
  if (target === "m4a") args.push("-movflags", "+faststart");
  args.push("-f", AUDIO_MUXER[target], out);
  await runFfmpeg(ctx, args, total, segs.length > 1 ? "Clips werden zusammengefügt" : "Audio wird bearbeitet");
  const name = outName(ctx.inputs[0].name, target, segs.length > 1 ? "-zusammengefuegt" : "-bearbeitet");
  return { path: out, name, format: target, resultInfo: { duration: Math.round(total * 10) / 10, clips: segs.length } };
}

/** Audio conversion and extraction (source may be audio or video). */
export async function convertAudio(ctx: JobContext, target: FormatId, opts: { fromVideo?: boolean; forceReencode?: boolean } = {}): Promise<ProcessResult> {
  const input = ctx.inputs[0];
  const p = await probe(ctx, input.path);
  const a = p.audio[0];
  if (!a) throw new JobError("no_audio", "Die Datei enthält keine Audiospur.");
  await checkDuration(p, !!opts.fromVideo);
  const o = ctx.options;
  const tr = trimArgs(ctx, p.duration);
  const af = audioFilters(ctx, tr.length);
  const filtersRequested = !!(af.length || o.sampleRate || o.channels || o.bitrate || (target === "m4a" && o.alac && a.codec_name !== "alac"));
  const canCopy = !opts.forceReencode && !filtersRequested && (AUDIO_COPYABLE[target] ?? []).includes(a.codec_name ?? "");
  const out = ctx.tmp(`result.${FORMATS[target].extensions[0]}`);

  const args = [...tr.pre, ...(input.format === "ts" || input.format === "mpeg" ? ["-fflags", "+genpts"] : []), "-i", input.path, ...tr.post];
  args.push("-map", `0:${a.index}`);
  const coverOk = !!p.cover && ["mp3", "flac", "m4a"].includes(target) && !opts.fromVideo;
  if (coverOk) args.push("-map", `0:${p.cover!.index}`, "-c:v", "copy", "-disposition:v:0", "attached_pic");
  else args.push("-vn");
  args.push("-sn", "-dn", "-map_metadata", "0");
  if (canCopy) {
    args.push("-c:a", "copy");
  } else {
    args.push(...audioEncoderArgs(ctx, target, a));
    if (af.length) args.push("-af", af.join(","));
    if (o.sampleRate) args.push("-ar", String(o.sampleRate));
    else if (o.normalize) args.push("-ar", String(Math.min(48000, Number(a.sample_rate) || 44100)));
    else if (target === "opus") args.push("-ar", "48000");
    else if (target === "wma" && Number(a.sample_rate) > 48000) args.push("-ar", "48000");
    else if (target === "mp3" && Number(a.sample_rate) > 48000) args.push("-ar", "48000");
    if (o.channels) args.push("-ac", String(o.channels));
    else if ((a.channels ?? 2) > 2 && ["mp3", "wma"].includes(target)) args.push("-ac", "2");
  }
  if (target === "mp3") args.push("-id3v2_version", "3", "-write_id3v1", "1");
  if (target === "m4a") args.push("-movflags", "+faststart");
  args.push("-f", AUDIO_MUXER[target], out);

  if (FORMATS[input.format].lossless === false && FORMATS[target].lossless === true) {
    ctx.warn("Das Ziel ist verlustfrei, die Quelle aber verlustbehaftet: Die Qualität steigt dadurch nicht.");
  }
  if (target === "aac" && Object.keys(p.format.tags ?? {}).length) ctx.warn("AAC (ADTS) kann keine Metadaten speichern; Titel/Interpret gehen verloren.");
  if (p.cover && !coverOk && !opts.fromVideo) ctx.warn("Das Cover-Bild kann im Zielformat nicht gespeichert werden.");

  await runFfmpeg(ctx, args, tr.length, canCopy ? "Audiospur wird ohne Neukodierung übernommen" : `${FORMATS[target].label} wird kodiert`);
  const info: Record<string, unknown> = { reencoded: !canCopy, duration: tr.length };
  if (canCopy) info.note = "Ohne Neukodierung übernommen (kein Qualitätsverlust).";
  return { path: out, name: outName(input.name, target), format: target, resultInfo: info };
}

// ---------------------------------------------------------------------------
// Video
// ---------------------------------------------------------------------------

interface ContainerRule {
  video: string[];
  audio: string[];
  /** encoder args when video must be transcoded */
  vEnc: (ctx: JobContext) => string[];
  aEnc: string[];
  muxer: string;
  subs: "mov_text" | "webvtt" | "copy" | "none";
  faststart?: boolean;
  multiAudio: boolean;
}

const H264 = (ctx: JobContext) => ["-c:v", "libx264", "-preset", "medium", "-crf", String(ctx.options.quality ? crfFromQuality(ctx.options.quality, 18) : 18), "-pix_fmt", "yuv420p", "-profile:v", "high"];
function crfFromQuality(q: number, base: number) {
  // quality 100 → base-4, 50 → base+8
  return Math.round(Math.min(40, Math.max(10, base + (75 - q) / 6)));
}

const RULES: Record<string, ContainerRule> = {
  mp4: { video: ["h264", "hevc", "av1", "mpeg4"], audio: ["aac", "mp3", "ac3", "eac3", "alac", "opus"], vEnc: H264, aEnc: ["-c:a", "aac", "-b:a", "256k"], muxer: "mp4", subs: "mov_text", faststart: true, multiAudio: true },
  m4v: { video: ["h264", "hevc"], audio: ["aac", "ac3", "alac"], vEnc: H264, aEnc: ["-c:a", "aac", "-b:a", "256k"], muxer: "ipod", subs: "mov_text", faststart: true, multiAudio: true },
  mov: { video: ["h264", "hevc", "prores", "mjpeg", "mpeg4", "av1"], audio: ["aac", "mp3", "alac", "pcm_s16le", "pcm_s24le", "ac3"], vEnc: H264, aEnc: ["-c:a", "aac", "-b:a", "256k"], muxer: "mov", subs: "mov_text", faststart: true, multiAudio: true },
  mkv: { video: ["*"], audio: ["*"], vEnc: H264, aEnc: ["-c:a", "aac", "-b:a", "256k"], muxer: "matroska", subs: "copy", multiAudio: true },
  webm: {
    video: ["vp8", "vp9", "av1"], audio: ["opus", "vorbis"],
    vEnc: (ctx) => ["-c:v", "libvpx-vp9", "-crf", String(ctx.options.quality ? crfFromQuality(ctx.options.quality, 30) : 30), "-b:v", "0", "-row-mt", "1", "-deadline", "good", "-cpu-used", "3", "-pix_fmt", "yuv420p"],
    aEnc: ["-c:a", "libopus", "-b:a", "192k"], muxer: "webm", subs: "webvtt", multiAudio: true,
  },
  avi: { video: ["mpeg4", "msmpeg4v3", "mjpeg"], audio: ["mp3", "ac3", "pcm_s16le"], vEnc: () => ["-c:v", "mpeg4", "-vtag", "xvid", "-q:v", "2", "-pix_fmt", "yuv420p"], aEnc: ["-c:a", "libmp3lame", "-q:a", "2"], muxer: "avi", subs: "none", multiAudio: false },
  mpeg: { video: ["mpeg2video", "mpeg1video"], audio: ["mp2", "ac3"], vEnc: () => ["-c:v", "mpeg2video", "-q:v", "2", "-maxrate", "25M", "-bufsize", "9M", "-pix_fmt", "yuv420p"], aEnc: ["-c:a", "mp2", "-b:a", "256k"], muxer: "vob", subs: "none", multiAudio: false },
  ts: { video: ["h264", "hevc", "mpeg2video"], audio: ["aac", "mp3", "ac3", "eac3", "mp2"], vEnc: H264, aEnc: ["-c:a", "aac", "-b:a", "256k"], muxer: "mpegts", subs: "none", multiAudio: true },
};

const TEXT_SUBS = ["subrip", "ass", "ssa", "webvtt", "mov_text", "text"];
const MPEG2_RATES = [24000 / 1001, 24, 25, 30000 / 1001, 30, 50, 60000 / 1001, 60];

function frameRate(v: Stream): number {
  const [n, d] = (v.r_frame_rate ?? "0/1").split("/").map(Number);
  return d ? n / d : 0;
}

export async function convertVideo(ctx: JobContext, target: FormatId, compress?: { crfBest: number; crfBalanced: number; crfSmall: number; preset: "best" | "balanced" | "smallest" }): Promise<ProcessResult & { usedCopy: boolean }> {
  const input = ctx.inputs[0];
  const p = await probe(ctx, input.path);
  if (!p.video) throw new JobError("no_video", "Die Datei enthält keine Videospur.");
  await checkDuration(p, true);
  const rule = RULES[target];
  if (!rule) throw new JobError("unsupported", "Nicht unterstütztes Videoformat.");
  const o = ctx.options;
  const tr = trimArgs(ctx, p.duration);

  const scaleNeeded = !!o.videoHeight && (p.video.height ?? 0) > o.videoHeight;
  const vCodec = p.video.codec_name ?? "";
  let copyVideo = !o.reencode && !scaleNeeded && !compress && (rule.video.includes("*") || rule.video.includes(vCodec));
  const fps = frameRate(p.video);
  const needFpsFix = target === "mpeg" && !copyVideo && fps > 0 && !MPEG2_RATES.some((r) => Math.abs(r - fps) < 0.01);

  const build = (copyV: boolean): string[] => {
    const args = [...tr.pre, ...(["ts", "mpeg", "avi"].includes(input.format) ? ["-fflags", "+genpts"] : []), "-i", input.path, ...tr.post];
    args.push("-map", `0:${p.video!.index}`);
    const audios = o.mute ? [] : rule.multiAudio ? p.audio : p.audio.slice(0, 1);
    for (const a of audios) args.push("-map", `0:${a.index}`);
    // Subtitles
    let subArgs: string[] = [];
    if (p.subtitles.length && rule.subs !== "none") {
      if (rule.subs === "copy") {
        args.push("-map", "0:s?");
        subArgs = ["-c:s", "copy"];
      } else {
        const text = p.subtitles.filter((s) => TEXT_SUBS.includes(s.codec_name ?? ""));
        for (const s of text) args.push("-map", `0:${s.index}`);
        if (text.length) subArgs = ["-c:s", rule.subs];
        if (text.length < p.subtitles.length) ctx.warn("Bild-basierte Untertitel können im Zielformat nicht gespeichert werden und wurden entfernt.");
      }
    } else if (p.subtitles.length) {
      ctx.warn("Das Zielformat unterstützt keine Untertitelspuren; sie wurden entfernt.");
    }
    if (rule.muxer === "matroska") args.push("-map", "0:t?");
    args.push("-map_metadata", "0");
    if (["mp4", "mov", "matroska", "ipod", "webm"].includes(rule.muxer)) args.push("-map_chapters", "0");

    if (copyV) {
      args.push("-c:v", "copy");
      if (vCodec === "hevc" && ["mp4", "mov", "ipod"].includes(rule.muxer)) args.push("-tag:v", "hvc1");
    } else {
      let enc = rule.vEnc(ctx);
      if (compress) {
        const crf = compress.preset === "best" ? compress.crfBest : compress.preset === "balanced" ? compress.crfBalanced : compress.crfSmall;
        enc = target === "webm"
          ? ["-c:v", "libvpx-vp9", "-crf", String(crf + 12), "-b:v", "0", "-row-mt", "1", "-deadline", "good", "-cpu-used", "3", "-pix_fmt", "yuv420p"]
          : ["avi", "mpeg"].includes(target) ? rule.vEnc(ctx) : ["-c:v", "libx264", "-preset", compress.preset === "smallest" ? "slow" : "medium", "-crf", String(crf), "-pix_fmt", "yuv420p", "-profile:v", "high"];
      }
      args.push(...enc);
      const vf: string[] = [];
      const h = o.videoHeight ?? (compress?.preset === "smallest" ? 720 : compress?.preset === "balanced" ? 1080 : undefined);
      if (h && (p.video!.height ?? 0) > h) vf.push(`scale=-2:${h}:flags=lanczos`);
      if (needFpsFix) vf.push("fps=25");
      if (vf.length) args.push("-vf", vf.join(","));
    }
    if (audios.length) {
      const aCopy = audios.every((a) => rule.audio.includes("*") || rule.audio.includes(a.codec_name ?? ""));
      if (aCopy && !compress) args.push("-c:a", "copy");
      else if (compress) {
        const br = compress.preset === "best" ? 192 : compress.preset === "balanced" ? 128 : 96;
        if (target === "webm") args.push("-c:a", "libopus", "-b:a", `${br}k`);
        else if (target === "avi") args.push("-c:a", "libmp3lame", "-b:a", `${br}k`);
        else if (target === "mpeg") args.push("-c:a", "mp2", "-b:a", `${Math.max(br, 128)}k`);
        else args.push("-c:a", "aac", "-b:a", `${br}k`);
      } else args.push(...rule.aEnc);
    } else {
      args.push("-an");
    }
    args.push(...subArgs);
    if (rule.faststart) args.push("-movflags", "+faststart");
    args.push("-max_muxing_queue_size", "4096", "-f", rule.muxer, out);
    return args;
  };

  const out = ctx.tmp(`result.${FORMATS[target].extensions[0]}`);
  if (copyVideo && tr.pre.length) ctx.warn("Ohne Neukodierung wird am nächstgelegenen Schlüsselbild geschnitten. Für einen exakten Schnitt «Neu kodieren» aktivieren.");
  try {
    await runFfmpeg(ctx, build(copyVideo), tr.length, copyVideo ? "Video wird ohne Neukodierung umgepackt" : "Video wird kodiert");
  } catch (e) {
    if (!copyVideo || !(e instanceof JobError)) throw e;
    // Remux failed (e.g. broken timestamps) → fall back to transcoding.
    ctx.warn("Umpacken war nicht möglich; das Video wurde neu kodiert.");
    copyVideo = false;
    await fsp.rm(out, { force: true });
    await runFfmpeg(ctx, build(false), tr.length, "Video wird kodiert");
  }
  const info: Record<string, unknown> = { reencoded: !copyVideo, duration: tr.length, width: p.video.width, height: p.video.height };
  if (copyVideo) info.note = "Video ohne Neukodierung übernommen (kein Qualitätsverlust).";
  return { path: out, name: outName(input.name, target), format: target, resultInfo: info, usedCopy: copyVideo };
}

/**
 * Video cut editor: several parts of the video (or of several videos) on one timeline, gaps as
 * black frames with silence. Always re-encoded (frame-exact), scaled to the first video's size.
 */
export async function joinVideo(ctx: JobContext, target: FormatId): Promise<ProcessResult> {
  const o = ctx.options;
  const rule = RULES[target];
  if (!rule) throw new JobError("unsupported", "Nicht unterstütztes Videoformat.");
  const probes: Probe[] = [];
  for (const input of ctx.inputs) {
    ctx.setStage("Dateien werden analysiert");
    const p = await probe(ctx, input.path);
    if (!p.video) throw new JobError("no_video", `«${input.name}» enthält keine Videospur.`);
    probes.push(p);
  }
  const plan = planClips(ctx, probes);
  const s = await getSettings();
  if (plan.total > s.maxVideoMinutes * 60) throw new JobError("too_long", `Das Ergebnis wäre zu lang (maximal ${s.maxVideoMinutes} Minuten).`);
  const v0 = probes[plan.segs[0].src].video!;
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  let W = even(v0.width ?? 1280);
  let H = even(v0.height ?? 720);
  if (o.videoHeight && H > o.videoHeight) {
    W = even((W * o.videoHeight) / H);
    H = o.videoHeight;
  }
  let fps = Math.min(60, frameRate(v0) || 30);
  if (target === "mpeg") fps = MPEG2_RATES.reduce((b, r) => (Math.abs(r - fps) < Math.abs(b - fps) ? r : b), 25);
  const F = fps.toFixed(5);
  const audio = !o.mute;
  const AR = 48000;
  const fmt = `scale=${W}:${H}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=${F},format=yuv420p`;
  const afmt = `aresample=${AR},aformat=sample_fmts=fltp:channel_layouts=stereo`;
  const parts: string[] = [];
  const chain: string[] = [];
  plan.pieces.forEach((pc, k) => {
    if (pc.kind === "gap") {
      const d = pc.len.toFixed(3);
      parts.push(`color=c=black:s=${W}x${H}:r=${F}:d=${d},setsar=1,format=yuv420p[gv${k}]`);
      chain.push(`[gv${k}]`);
      if (audio) {
        parts.push(`anullsrc=r=${AR}:cl=stereo,atrim=duration=${d},${afmt}[ga${k}]`);
        chain.push(`[ga${k}]`);
      }
      return;
    }
    const i = pc.seg;
    const g = plan.segs[i];
    const p = probes[g.src];
    const a = (g.start - g.pre).toFixed(3);
    const b = (g.end - g.pre).toFixed(3);
    parts.push(`[${i}:${p.video!.index}]trim=start=${a}:end=${b},setpts=PTS-STARTPTS,${fmt}[v${i}]`);
    chain.push(`[v${i}]`);
    if (audio) {
      if (p.audio[0]) parts.push(`[${i}:${p.audio[0].index}]atrim=start=${a}:end=${b},asetpts=PTS-STARTPTS,${afmt}[a${i}]`);
      else parts.push(`anullsrc=r=${AR}:cl=stereo,atrim=duration=${g.len.toFixed(3)},${afmt}[a${i}]`);
      chain.push(`[a${i}]`);
    }
  });
  parts.push(`${chain.join("")}concat=n=${plan.pieces.length}:v=1:a=${audio ? 1 : 0}${audio ? "[vo][ao]" : "[vo]"}`);

  const out = ctx.tmp(`result.${FORMATS[target].extensions[0]}`);
  const args: string[] = [];
  for (const g of plan.segs) {
    const input = ctx.inputs[g.src];
    if (["ts", "mpeg", "avi"].includes(input.format)) args.push("-fflags", "+genpts");
    if (g.pre > 0) args.push("-ss", String(g.pre));
    args.push("-i", input.path);
  }
  args.push("-filter_complex", parts.join(";"), "-map", "[vo]");
  if (audio) args.push("-map", "[ao]");
  args.push(...rule.vEnc(ctx));
  if (audio) args.push(...rule.aEnc, "-ac", "2");
  else args.push("-an");
  args.push("-map_metadata", "-1");
  if (rule.faststart) args.push("-movflags", "+faststart");
  args.push("-max_muxing_queue_size", "4096", "-f", rule.muxer, out);
  await runFfmpeg(ctx, args, plan.total, plan.segs.length > 1 ? "Videoteile werden zusammengefügt" : "Video wird bearbeitet");
  return {
    path: out,
    name: outName(ctx.inputs[0].name, target, "-bearbeitet"),
    format: target,
    resultInfo: { reencoded: true, duration: Math.round(plan.total * 10) / 10, width: W, height: H, clips: plan.segs.length },
  };
}

export async function videoToGif(ctx: JobContext): Promise<ProcessResult> {
  const input = ctx.inputs[0];
  const p = await probe(ctx, input.path);
  if (!p.video) throw new JobError("no_video", "Die Datei enthält keine Videospur.");
  const o = ctx.options;
  const maxLen = 60;
  const tr = trimArgs(ctx, p.duration);
  let length = tr.length;
  const post = [...tr.post];
  if (length > maxLen) {
    ctx.warn(`GIFs sind auf ${maxLen} Sekunden begrenzt; der Rest wurde abgeschnitten.`);
    length = maxLen;
    post.splice(0, post.length, "-t", String(maxLen));
  } else if (!post.length && p.duration > 30 && o.trimEnd === undefined) {
    ctx.warn("Standardmässig werden die ersten 30 Sekunden verwendet. Über «Zuschneiden» lässt sich ein anderer Abschnitt wählen.");
    length = Math.min(30, length);
    post.push("-t", String(length));
  }
  const fps = o.gifFps ?? 12;
  const width = o.gifWidth ?? 480;
  const out = ctx.tmp("result.gif");
  const filter = `fps=${fps},scale='min(${width},iw)':-2:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=sierra2_4a`;
  await runFfmpeg(ctx, [...tr.pre, "-i", input.path, ...post, "-map", `0:${p.video.index}`, "-vf", filter, "-loop", "0", "-f", "gif", out], length, "GIF wird erzeugt");
  return { path: out, name: outName(input.name, "gif"), format: "gif", resultInfo: { duration: length, fps } };
}

export async function videoFrames(ctx: JobContext, target: "jpg" | "png"): Promise<ProcessResult> {
  const input = ctx.inputs[0];
  const p = await probe(ctx, input.path);
  if (!p.video) throw new JobError("no_video", "Die Datei enthält keine Videospur.");
  const o = ctx.options;
  const q = target === "jpg" ? ["-q:v", "2"] : [];
  if ((o.frameMode ?? "single") === "single") {
    const t = o.frameTime ?? Math.min(1, p.duration / 2);
    if (p.duration && t > p.duration) throw new JobError("bad_time", "Der Zeitpunkt liegt nach dem Ende des Videos.");
    const out = ctx.tmp(`result.${target}`);
    // Coarse input seek + exact output seek: fast for long videos and robust with B-frames/TS.
    const coarse = Math.max(0, t - 10);
    await runFfmpeg(ctx, [...(coarse > 0 ? ["-ss", coarse.toFixed(3)] : []), "-i", input.path, "-ss", (t - coarse).toFixed(3), "-map", `0:${p.video.index}`, "-frames:v", "1", ...q, "-update", "1", out], 0, "Einzelbild wird exportiert");
    try {
      await fsp.access(out);
    } catch {
      throw new JobError("no_frame", "Zu diesem Zeitpunkt wurde kein Bild gefunden.");
    }
    return { path: out, name: outName(input.name, target, `-${t.toFixed(1).replace(".", "_")}s`), format: target };
  }
  const interval = o.frameInterval ?? 1;
  const tr = trimArgs(ctx, p.duration);
  const maxFrames = 500;
  const expected = Math.ceil(tr.length / interval);
  if (expected > maxFrames) ctx.warn(`Es werden höchstens ${maxFrames} Bilder exportiert.`);
  const dir = ctx.tmp("frames");
  await fsp.mkdir(dir);
  await runFfmpeg(ctx, [...tr.pre, "-i", input.path, ...tr.post, "-map", `0:${p.video.index}`, "-vf", `fps=1/${interval}`, "-frames:v", String(maxFrames), ...q, `${dir}/bild-%04d.${target}`], tr.length, "Bildserie wird exportiert");
  const files = (await fsp.readdir(dir)).sort();
  if (!files.length) throw new JobError("no_frame", "Es wurden keine Bilder erzeugt.");
  const out = ctx.tmp("result.zip");
  await zipFiles(files.map((f) => ({ path: `${dir}/${f}`, name: f })), out, false);
  return { path: out, name: outName(input.name, "zip", "-bilder"), format: "zip", resultInfo: { files: files.length } };
}

export { checkDuration };
export type { InputFile };
