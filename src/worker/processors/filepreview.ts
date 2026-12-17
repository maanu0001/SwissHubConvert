import fsp from "node:fs/promises";
import sharp from "sharp";
import { FORMATS, getConversion, type FormatId } from "@/lib/capabilities";
import { exec, baseEnv } from "../exec";
import { BIN } from "../tools";
import { JobError, type JobContext, type ProcessResult } from "../context";
import { zipFiles } from "../zip";
import { MAX_PIXELS } from "./image";
import { probe } from "./media";
import { pageThumbs, pdfThumbs } from "./pdf";

/** Number of frames in a video filmstrip. */
export const FILMSTRIP_FRAMES = 12;

/**
 * Input preview for the editor (internal job, tool "pdf_thumbs" for historical reasons).
 * The result is a ZIP the API serves entry by entry:
 *   - PDF and documents: one PNG per page (documents are converted to PDF first)
 *   - images the browser cannot show (HEIC, TIFF, BMP, ICO …): p-1.webp (max. 1600 px)
 *   - videos: a filmstrip of evenly spaced frames p-1.jpg … p-N.jpg
 *   - audio: a.mp3 (mono proxy for playback and waveform)
 */
export async function filePreview(ctx: JobContext, convert: (ctx: JobContext, target: FormatId) => Promise<ProcessResult>): Promise<ProcessResult> {
  const input = ctx.inputs[0];
  const fmt = input.format;
  const cat = FORMATS[fmt].category;
  const env = baseEnv({ HOME: ctx.dir });
  const out = ctx.tmp("preview.zip");

  if (fmt === "pdf") return pdfThumbs(ctx);

  if (cat === "document") {
    if (!getConversion(fmt, "pdf")) throw new JobError("unsupported", "Für dieses Format gibt es keine Vorschau.");
    ctx.setStage("Dokument wird für die Vorschau gerendert");
    const sub: JobContext = { ...ctx, options: {} };
    const r = await convert(sub, "pdf");
    return pageThumbs(ctx, r.path, { converted: true });
  }

  if (cat === "image") {
    ctx.setStage("Vorschau wird erstellt");
    let src = input.path;
    if (fmt === "heic") {
      src = ctx.tmp("pv.png");
      await exec(BIN.heifDec, [input.path, src], { signal: ctx.signal, timeoutMs: 120_000, env });
    } else if (fmt === "bmp" || fmt === "ico") {
      src = ctx.tmp("pv.png");
      await exec(BIN.magick, [`${fmt}:${input.path}[0]`, `png:${src}`], { signal: ctx.signal, timeoutMs: 120_000, env: baseEnv({ HOME: ctx.dir, MAGICK_TEMPORARY_PATH: ctx.dir }) });
    } else if (fmt === "svg") {
      throw new JobError("unsupported", "Für SVG gibt es keine Server-Vorschau.");
    }
    const img = sharp(src, { limitInputPixels: MAX_PIXELS, pages: 1 }).rotate();
    const meta = await sharp(src, { limitInputPixels: MAX_PIXELS }).metadata();
    const swap = (meta.orientation ?? 1) >= 5;
    const width = swap ? meta.height : meta.width;
    const height = swap ? meta.width : (meta.pageHeight ?? meta.height);
    const file = ctx.tmp("p-1.webp");
    await img.resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toFile(file);
    await zipFiles([{ path: file, name: "p-1.webp" }], out, false);
    return { path: out, name: "vorschau.zip", format: "zip", resultInfo: { kind: "image", pages: 1, thumbs: 1, width, height } };
  }

  if (cat === "video") {
    const p = await probe(ctx, input.path);
    if (!p.video) throw new JobError("no_video", "Die Datei enthält keine Videospur.");
    const duration = p.duration;
    const n = duration > 2 ? FILMSTRIP_FRAMES : 1;
    const files: { path: string; name: string }[] = [];
    for (let i = 0; i < n; i++) {
      ctx.setStage("Filmstreifen wird erstellt");
      ctx.setProgress(i / n);
      const t = n === 1 ? 0 : ((i + 0.5) * duration) / n;
      const f = ctx.tmp(`p-${i + 1}.jpg`);
      try {
        await exec(BIN.ffmpeg, ["-hide_banner", "-nostdin", "-y", "-loglevel", "error", "-ss", t.toFixed(3), "-i", input.path, "-frames:v", "1", "-vf", "scale='min(360,iw)':-2", "-q:v", "4", f], { signal: ctx.signal, timeoutMs: 60_000, env });
        await fsp.access(f);
        files.push({ path: f, name: `p-${files.length + 1}.jpg` });
      } catch {
        /* skip frames that cannot be decoded (e.g. beyond the last keyframe) */
      }
    }
    if (!files.length) throw new JobError("decode_failed", "Aus dem Video konnten keine Bilder gelesen werden.");
    await zipFiles(files, out, false);
    ctx.setProgress(1);
    return {
      path: out, name: "vorschau.zip", format: "zip",
      resultInfo: { kind: "frames", pages: files.length, thumbs: files.length, duration, width: p.video.width, height: p.video.height, hasAudio: p.audio.length > 0 },
    };
  }

  if (cat === "audio") {
    const p = await probe(ctx, input.path);
    if (!p.audio.length) throw new JobError("no_audio", "Die Datei enthält keine Audiospur.");
    ctx.setStage("Wellenform wird berechnet");
    const files: { path: string; name: string }[] = [];
    const peaks = await audioPeaks(ctx, input.path, p.audio[0].index, p.duration);
    files.push({ path: peaks.path, name: "peaks.bin" });
    if (!FORMATS[fmt].browserPreview) {
      ctx.setStage("Hörprobe wird erstellt");
      const a = ctx.tmp("a.mp3");
      await exec(BIN.ffmpeg, ["-hide_banner", "-nostdin", "-y", "-loglevel", "error", "-i", input.path, "-map", `0:${p.audio[0].index}`, "-vn", "-t", "3600", "-ac", "1", "-ar", "22050", "-c:a", "libmp3lame", "-b:a", "64k", a], {
        signal: ctx.signal, timeoutMs: 600_000, env,
      });
      files.push({ path: a, name: "a.mp3" });
    }
    await zipFiles(files, out, false);
    return { path: out, name: "vorschau.zip", format: "zip", resultInfo: { kind: "audio", pages: 0, thumbs: 0, duration: p.duration, peaksPerSecond: peaks.perSecond, proxy: !FORMATS[fmt].browserPreview } };
  }

  throw new JobError("unsupported", `Für ${FORMATS[fmt].label} gibt es keine Vorschau.`);
}

/**
 * Waveform peaks: mono, max. amplitude per bucket as one byte (0–255). 50 buckets per second,
 * fewer for long files so the result stays below ~200 KB.
 */
async function audioPeaks(ctx: JobContext, file: string, stream: number, duration: number): Promise<{ path: string; perSecond: number }> {
  const rate = duration > 1800 ? 1000 : 4000;
  const perSecond = duration > 3600 ? Math.max(1, Math.floor(180_000 / duration)) : 50;
  const raw = ctx.tmp("peaks.raw");
  await exec(BIN.ffmpeg, ["-hide_banner", "-nostdin", "-y", "-loglevel", "error", "-i", file, "-map", `0:${stream}`, "-vn", "-ac", "1", "-ar", String(rate), "-f", "s16le", "-acodec", "pcm_s16le", raw], {
    signal: ctx.signal, timeoutMs: 600_000, env: baseEnv({ HOME: ctx.dir }),
  });
  const buf = await fsp.readFile(raw);
  const samples = Math.floor(buf.length / 2);
  const per = Math.max(1, Math.round(rate / perSecond));
  const out = Buffer.alloc(Math.ceil(samples / per));
  for (let b = 0; b < out.length; b++) {
    let m = 0;
    const end = Math.min(samples, (b + 1) * per);
    for (let i = b * per; i < end; i++) {
      const v = Math.abs(buf.readInt16LE(i * 2));
      if (v > m) m = v;
    }
    out[b] = Math.min(255, Math.round((m / 32768) * 255));
  }
  await fsp.rm(raw, { force: true });
  const p = ctx.tmp("peaks.bin");
  await fsp.writeFile(p, out);
  return { path: p, perSecond };
}
