/**
 * Compression: lossless optimisation first; lossy steps only when needed/allowed and always
 * reported in `resultInfo.steps` with `lossy: true`.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import yauzl from "yauzl";
import yazl from "yazl";
import { FORMATS, type CompressPreset, type FormatId } from "@/lib/capabilities";
import { checkZipBomb, listZip } from "@/lib/detect";
import { exec, ExecError, baseEnv } from "../exec";
import { BIN } from "../tools";
import { JobError, type JobContext, type ProcessResult } from "../context";
import { outName, fileSize } from "../util";
import { zipFiles } from "../zip";
import { MAX_PIXELS, magickEnv } from "./image";
import { convertAudio, convertVideo, probe } from "./media";
import { unlockedPdf, qpdf } from "./pdf";

/** Minimum relative saving for a step to be worth keeping. */
const MIN_GAIN = 0.03;
/** "Best quality": lossy fallback only if lossless gained less than this. */
const LOSSLESS_ENOUGH = 0.05;

interface Step {
  label: string;
  lossy: boolean;
}

interface Candidate {
  path: string;
  size: number;
  steps: Step[];
}

function preset(ctx: JobContext): CompressPreset {
  return ctx.options.preset ?? "best";
}

function better(a: Candidate | null, b: Candidate | null): Candidate | null {
  if (!a) return b;
  if (!b) return a;
  return b.size < a.size ? b : a;
}

async function candidate(p: string, steps: Step[]): Promise<Candidate | null> {
  try {
    return { path: p, size: await fileSize(p), steps };
  } catch {
    return null;
  }
}

function finish(ctx: JobContext, best: Candidate | null, originalSize: number, target: FormatId, extra: Record<string, unknown> = {}): ProcessResult {
  const input = ctx.inputs[0];
  const gain = best ? (originalSize - best.size) / originalSize : 0;
  const baseInfo = { originalSize, preset: preset(ctx), ...extra };
  if (!best || gain < MIN_GAIN) {
    return {
      path: input.path,
      name: input.name,
      format: input.format,
      reuseInputId: input.id,
      resultInfo: {
        ...baseInfo,
        resultSize: originalSize,
        savedBytes: 0,
        savedPercent: 0,
        noGain: true,
        lossy: false,
        steps: [],
        message: preset(ctx) === "best"
          ? "Keine sinnvolle Verkleinerung ohne Qualitätsverlust möglich. Die Datei ist bereits gut komprimiert – für eine stärkere Verkleinerung «Ausgewogen» oder «Kleinste Datei» wählen."
          : "Keine sinnvolle Verkleinerung möglich. Die Originaldatei wird unverändert bereitgestellt.",
      },
    };
  }
  const lossy = best.steps.some((s) => s.lossy);
  return {
    path: best.path,
    name: outName(input.name, target, "-komprimiert"),
    format: target,
    resultInfo: {
      ...baseInfo,
      resultSize: best.size,
      savedBytes: originalSize - best.size,
      savedPercent: Math.round(gain * 1000) / 10,
      lossy,
      steps: best.steps,
      noGain: false,
    },
  };
}

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

const IMG_Q: Record<CompressPreset, { jpg: number; webp: number; avif: number; heic: number; maxDim?: number; pngColors?: number; pngQuality?: number; gifLossy?: number; gifColors?: number }> = {
  best: { jpg: 90, webp: 92, avif: 70, heic: 85 },
  balanced: { jpg: 80, webp: 80, avif: 55, heic: 70, maxDim: 3840, pngColors: 256, pngQuality: 90, gifLossy: 30, gifColors: 256 },
  smallest: { jpg: 65, webp: 65, avif: 45, heic: 55, maxDim: 2048, pngColors: 128, pngQuality: 70, gifLossy: 80, gifColors: 128 },
};

async function imageLossy(ctx: JobContext, file: string, format: FormatId, pr: CompressPreset, out: string): Promise<Step[] | null> {
  const q = IMG_Q[pr];
  const meta = await sharp(file, { limitInputPixels: MAX_PIXELS }).metadata();
  const animated = (meta.pages ?? 1) > 1;
  let img = sharp(file, { limitInputPixels: MAX_PIXELS, animated }).rotate();
  const steps: Step[] = [];
  if (q.maxDim && Math.max(meta.width ?? 0, (meta.pageHeight ?? meta.height) ?? 0) > q.maxDim) {
    img = img.resize({ width: q.maxDim, height: q.maxDim, fit: "inside", withoutEnlargement: true });
    steps.push({ label: `Auf max. ${q.maxDim} px Kantenlänge verkleinert`, lossy: true });
  }
  if (pr === "best") img = img.keepMetadata();
  switch (format) {
    case "jpg":
      await img.jpeg({ quality: q.jpg, mozjpeg: true }).toFile(out);
      steps.push({ label: `JPEG neu kodiert (Qualität ${q.jpg}, mozjpeg)`, lossy: true });
      return steps;
    case "webp":
      await img.webp({ quality: q.webp, effort: 6, smartSubsample: true }).toFile(out);
      steps.push({ label: `WebP neu kodiert (Qualität ${q.webp})`, lossy: true });
      return steps;
    case "avif":
      await img.avif({ quality: q.avif, effort: 6 }).toFile(out);
      steps.push({ label: `AVIF neu kodiert (Qualität ${q.avif})`, lossy: true });
      return steps;
    case "png":
      if (!q.pngColors) return null;
      await img.png({ palette: true, colors: q.pngColors, quality: q.pngQuality, effort: 10, compressionLevel: 9, dither: 1 }).toFile(out);
      steps.push({ label: `Farbpalette auf ${q.pngColors} Farben reduziert`, lossy: true });
      return steps;
    case "tiff":
      if (pr === "best") return null;
      await img.tiff({ compression: "jpeg", quality: q.jpg }).toFile(out);
      steps.push({ label: `TIFF mit JPEG-Kompression (Qualität ${q.jpg})`, lossy: true });
      return steps;
    case "heic": {
      const png = ctx.tmp("heic-src.png");
      await img.png({ compressionLevel: 1 }).toFile(png);
      await exec(BIN.heifEnc, ["-q", String(q.heic), "-o", out, png], { signal: ctx.signal, timeoutMs: 300_000, env: baseEnv({ HOME: ctx.dir }) });
      steps.push({ label: `HEIC neu kodiert (Qualität ${q.heic})`, lossy: true });
      return steps;
    }
    default:
      return null;
  }
}

async function compressImage(ctx: JobContext): Promise<ProcessResult> {
  const input = ctx.inputs[0];
  const pr = preset(ctx);
  const orig = input.size;
  let best: Candidate | null = null;
  let src = input.path;
  ctx.setStage("Verlustfreie Optimierung");

  if (input.format === "heic") {
    const dec = ctx.tmp("heic.png");
    await exec(BIN.heifDec, [input.path, dec], { signal: ctx.signal, timeoutMs: 120_000, env: baseEnv({ HOME: ctx.dir }) });
    src = dec;
  }
  if (input.format === "bmp") {
    return finish(ctx, null, orig, "bmp", { hint: "BMP ist ein unkomprimiertes Format. Für kleinere Dateien bitte in PNG (verlustfrei) umwandeln." });
  }

  // 1) lossless
  try {
    if (input.format === "png") {
      const out = ctx.tmp("lossless.png");
      await sharp(src, { limitInputPixels: MAX_PIXELS }).keepMetadata().png({ compressionLevel: 9, adaptiveFiltering: true, effort: 10 }).toFile(out);
      best = better(best, await candidate(out, [{ label: "PNG verlustfrei neu komprimiert", lossy: false }]));
    } else if (input.format === "jpg") {
      const out = ctx.tmp("lossless.jpg");
      await exec(BIN.jpegtran, ["-copy", "all", "-optimize", "-progressive", "-outfile", out, input.path], { signal: ctx.signal, timeoutMs: 120_000, env: baseEnv({ HOME: ctx.dir }) });
      best = better(best, await candidate(out, [{ label: "JPEG verlustfrei optimiert (Huffman, progressiv)", lossy: false }]));
    } else if (input.format === "webp" && (await fsp.readFile(input.path)).subarray(0, 64).includes(Buffer.from("VP8L"))) {
      const out = ctx.tmp("lossless.webp");
      const meta = await sharp(src).metadata();
      await sharp(src, { animated: (meta.pages ?? 1) > 1 }).keepMetadata().webp({ lossless: true, effort: 6 }).toFile(out);
      best = better(best, await candidate(out, [{ label: "WebP verlustfrei neu kodiert", lossy: false }]));
    } else if (input.format === "gif") {
      const out = ctx.tmp("lossless.gif");
      await exec(BIN.gifsicle, ["-O3", "--no-warnings", "-o", out, input.path], { signal: ctx.signal, timeoutMs: 300_000, env: baseEnv({ HOME: ctx.dir }) });
      best = better(best, await candidate(out, [{ label: "GIF verlustfrei optimiert (gifsicle -O3)", lossy: false }]));
    } else if (input.format === "tiff") {
      const out = ctx.tmp("lossless.tiff");
      await sharp(src, { limitInputPixels: MAX_PIXELS }).keepMetadata().tiff({ compression: "deflate", predictor: "horizontal" }).toFile(out);
      best = better(best, await candidate(out, [{ label: "TIFF verlustfrei (Deflate) komprimiert", lossy: false }]));
    }
  } catch (e) {
    if (e instanceof ExecError && e.kind === "canceled") throw e;
    if (e instanceof ExecError && e.kind === "timeout") throw e;
    // lossless step failed → continue with lossy if allowed
  }

  const losslessGain = best ? (orig - best.size) / orig : 0;
  const tryLossy = !ctx.options.losslessOnly && (pr !== "best" || losslessGain < LOSSLESS_ENOUGH);
  if (tryLossy) {
    ctx.setStage(pr === "best" ? "Schonende verlustbehaftete Optimierung" : "Verlustbehaftete Optimierung");
    if (input.format === "gif") {
      if (pr !== "best") {
        const q = IMG_Q[pr];
        const out = ctx.tmp("lossy.gif");
        await exec(BIN.gifsicle, ["-O3", `--lossy=${q.gifLossy}`, "--colors", String(q.gifColors), "--no-warnings", "-o", out, input.path], { signal: ctx.signal, timeoutMs: 300_000, env: baseEnv({ HOME: ctx.dir }) });
        const c = await candidate(out, [{ label: `GIF verlustbehaftet optimiert (lossy ${q.gifLossy}, ${q.gifColors} Farben)`, lossy: true }]);
        if (c && (!best || c.size < best.size * (1 - MIN_GAIN))) best = c;
      }
    } else {
      const out = ctx.tmp(`lossy.${FORMATS[input.format].extensions[0]}`);
      const steps = await imageLossy(ctx, src, input.format, pr, out);
      if (steps) {
        const c = await candidate(out, steps);
        // For "best", a lossy result must beat lossless clearly (≥10 %) to be worth the quality loss.
        const threshold = pr === "best" ? 0.9 : 1 - MIN_GAIN;
        if (c && c.size < (best?.size ?? orig) * threshold) best = c;
      }
    }
  }
  return finish(ctx, best, orig, input.format);
}

// ---------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------

const AUDIO_BR: Partial<Record<FormatId, Record<CompressPreset, number>>> = {
  mp3: { best: 192, balanced: 128, smallest: 96 },
  aac: { best: 160, balanced: 128, smallest: 80 },
  m4a: { best: 160, balanced: 128, smallest: 80 },
  ogg: { best: 160, balanced: 112, smallest: 80 },
  opus: { best: 128, balanced: 96, smallest: 64 },
  wma: { best: 160, balanced: 128, smallest: 96 },
};

async function compressAudio(ctx: JobContext): Promise<ProcessResult> {
  const input = ctx.inputs[0];
  const pr = preset(ctx);
  const orig = input.size;
  const f = input.format;
  let best: Candidate | null = null;
  const sub = (options: JobContext["options"]): JobContext => ({ ...ctx, options: { ...options, trimStart: undefined, trimEnd: undefined } });

  if (f === "flac" || ((f === "wav" || f === "aiff") && ctx.options.toFlac)) {
    const r = await convertAudio(sub({}), "flac", { forceReencode: true });
    // convertAudio uses compression level 8 – the highest standard level.
    await fsp.rename(r.path, ctx.tmp("lossless.flac"));
    best = better(best, await candidate(ctx.tmp("lossless.flac"), [{ label: f === "flac" ? "FLAC mit höchster Kompressionsstufe neu kodiert (verlustfrei)" : "In FLAC umgewandelt (verlustfrei)", lossy: false }]));
    const gain = best ? (orig - best.size) / orig : 0;
    if (!ctx.options.losslessOnly && pr !== "best" && gain < 0.5) {
      const p = await probe(ctx, input.path);
      const a = p.audio[0];
      const hi = Number(a?.bits_per_raw_sample ?? 16) > 16 || Number(a?.sample_rate ?? 44100) > 48000;
      if (hi) {
        const r2 = await convertAudio(sub({ sampleRate: 44100 }), "flac", { forceReencode: true });
        await fsp.rename(r2.path, ctx.tmp("reduced.flac"));
        best = better(best, await candidate(ctx.tmp("reduced.flac"), [{ label: "Auf 16 bit / 44,1 kHz reduziert (CD-Qualität)", lossy: true }]));
      }
    }
    return finish(ctx, best, orig, best?.path.endsWith(".flac") ? "flac" : f);
  }
  if (f === "wav" || f === "aiff") {
    if (ctx.options.losslessOnly || pr === "best") {
      return finish(ctx, null, orig, f, { hint: `${FORMATS[f].label} ist unkomprimiert. Verlustfrei verkleinern lässt es sich nur durch Umwandlung in FLAC (Option «In FLAC umwandeln»).` });
    }
    const r = await convertAudio(sub({ sampleRate: pr === "smallest" ? 32000 : 44100 }), f, { forceReencode: true });
    best = await candidate(r.path, [{ label: pr === "smallest" ? "Auf 16 bit / 32 kHz reduziert" : "Auf 16 bit / 44,1 kHz reduziert", lossy: true }]);
    return finish(ctx, best, orig, f);
  }
  // lossy formats: lossless remux first (removes padding/junk), then lower bitrate if allowed
  const p = await probe(ctx, input.path);
  const srcBitrate = Number(p.format.bit_rate ?? 0) / 1000 || (orig * 8) / 1000 / Math.max(1, p.duration);
  const r0 = await convertAudio(sub({}), f, {});
  await fsp.rename(r0.path, ctx.tmp(`remux.${FORMATS[f].extensions[0]}`));
  best = better(best, await candidate(ctx.tmp(`remux.${FORMATS[f].extensions[0]}`), [{ label: "Ohne Neukodierung neu verpackt", lossy: false }]));
  const target = AUDIO_BR[f]?.[pr];
  const gain = best ? (orig - best.size) / orig : 0;
  if (!ctx.options.losslessOnly && target && (pr !== "best" || gain < LOSSLESS_ENOUGH) && srcBitrate > target * 1.15) {
    const r = await convertAudio(sub({ bitrate: target }), f, { forceReencode: true });
    const c = await candidate(r.path, [{ label: `Neu kodiert mit ${target} kbit/s (vorher ca. ${Math.round(srcBitrate)} kbit/s)`, lossy: true }]);
    if (c && c.size < (best?.size ?? orig) * 0.9) best = c;
  }
  return finish(ctx, best, orig, f);
}

// ---------------------------------------------------------------------------
// Video
// ---------------------------------------------------------------------------

async function compressVideo(ctx: JobContext): Promise<ProcessResult> {
  const input = ctx.inputs[0];
  const pr = preset(ctx);
  const orig = input.size;
  const f = input.format;
  const sub: JobContext = { ...ctx, options: { ...ctx.options, reencode: false, videoHeight: undefined, trimStart: undefined, trimEnd: undefined } };
  let best: Candidate | null = null;
  // 1) lossless remux
  const r0 = await convertVideo(sub, f);
  const remuxPath = ctx.tmp(`remux.${FORMATS[f].extensions[0]}`);
  await fsp.rename(r0.path, remuxPath);
  if (r0.usedCopy) best = await candidate(remuxPath, [{ label: "Ohne Neukodierung neu verpackt", lossy: false }]);
  const gain = best ? (orig - best.size) / orig : 0;
  if (ctx.options.losslessOnly || (pr === "best" && gain >= LOSSLESS_ENOUGH)) return finish(ctx, best, orig, f);
  // 2) re-encode
  const r = await convertVideo({ ...sub, options: { ...sub.options, videoHeight: ctx.options.videoHeight } }, f, { crfBest: 20, crfBalanced: 24, crfSmall: 28, preset: pr });
  const steps: Step[] = [{ label: pr === "best" ? "Neu kodiert in sehr hoher Qualität (CRF 20)" : pr === "balanced" ? "Neu kodiert (CRF 24, max. 1080p)" : "Neu kodiert (CRF 28, max. 720p, Audio 96 kbit/s)", lossy: true }];
  const c = await candidate(r.path, steps);
  const threshold = pr === "best" ? 0.9 : 1 - MIN_GAIN;
  if (c && c.size < (best?.size ?? orig) * threshold) best = c;
  return finish(ctx, best, orig, f);
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

const GS_PRESETS: Record<CompressPreset, { dpi: number; settings: string; label: string }> = {
  best: { dpi: 300, settings: "/prepress", label: "Bilder über 300 dpi verkleinert, hohe JPEG-Qualität (Ghostscript)" },
  balanced: { dpi: 150, settings: "/ebook", label: "Bilder auf 150 dpi verkleinert und als JPEG komprimiert (Ghostscript)" },
  smallest: { dpi: 96, settings: "/screen", label: "Bilder auf 96 dpi verkleinert, starke JPEG-Kompression (Ghostscript)" },
};

async function compressPdf(ctx: JobContext): Promise<ProcessResult> {
  const input = ctx.inputs[0];
  const pr = preset(ctx);
  const orig = input.size;
  const src = await unlockedPdf(ctx, input);
  if (src !== input.path) ctx.warn("Der Passwortschutz wurde für die komprimierte Datei entfernt.");
  let best: Candidate | null = null;
  const lossless = ctx.tmp("lossless.pdf");
  await qpdf(ctx, ["--object-streams=generate", "--compress-streams=y", "--recompress-flate", "--compression-level=9", "--decode-level=generalized", src, lossless], "Verlustfreie Struktur-Optimierung");
  best = await candidate(lossless, [{ label: "PDF-Struktur verlustfrei optimiert (Objekt-Streams, Neukomprimierung)", lossy: false }]);
  const gain = best ? (orig - best.size) / orig : 0;
  if (!ctx.options.losslessOnly && (pr !== "best" || gain < LOSSLESS_ENOUGH)) {
    const g = GS_PRESETS[pr];
    const gsOut = ctx.tmp("gs.pdf");
    ctx.setStage("Bilder werden optimiert (Ghostscript)");
    try {
      await exec(BIN.gs, [
        "-dSAFER", "-dBATCH", "-dNOPAUSE", "-dQUIET", "-sDEVICE=pdfwrite", "-dCompatibilityLevel=1.7",
        `-dPDFSETTINGS=${g.settings}`, "-dDetectDuplicateImages=true", "-dCompressFonts=true", "-dSubsetFonts=true",
        "-dDownsampleColorImages=true", "-dDownsampleGrayImages=true", "-dDownsampleMonoImages=true",
        `-dColorImageResolution=${g.dpi}`, `-dGrayImageResolution=${g.dpi}`, `-dMonoImageResolution=${Math.max(g.dpi * 2, 300)}`,
        "-dColorImageDownsampleThreshold=1.5", "-dGrayImageDownsampleThreshold=1.5",
        "-dPreserveAnnots=true", "-dAutoRotatePages=/None",
        `-sOutputFile=${gsOut}`, src,
      ], { signal: ctx.signal, timeoutMs: ctx.timeoutMs, env: baseEnv({ HOME: ctx.dir, TMPDIR: ctx.dir }) });
      const post = ctx.tmp("gs-opt.pdf");
      await qpdf(ctx, ["--object-streams=generate", "--compress-streams=y", gsOut, post]);
      const c = await candidate(post, [{ label: g.label, lossy: true }]);
      const threshold = pr === "best" ? 0.9 : 1 - MIN_GAIN;
      if (c && c.size < (best?.size ?? orig) * threshold) {
        best = c;
        ctx.warn("Digitale Signaturen werden durch die verlustbehaftete Optimierung ungültig; Formularfelder bleiben in der Regel erhalten.");
      }
    } catch (e) {
      if (e instanceof ExecError && (e.kind === "canceled" || e.kind === "timeout")) throw e;
      ctx.warn("Die Bildoptimierung mit Ghostscript war für diese Datei nicht möglich; nur verlustfreie Optimierung angewendet.");
    }
  }
  return finish(ctx, best, orig, "pdf");
}

// ---------------------------------------------------------------------------
// Office (OOXML / ODF): optimise embedded images, keep everything else byte-identical in content
// ---------------------------------------------------------------------------

const MEDIA_RE = /^(word\/media|xl\/media|ppt\/media|Pictures)\/[^/]+\.(png|jpe?g)$/i;
const OFFICE_IMG: Record<CompressPreset, { maxDim?: number; jpg: number }> = {
  best: { jpg: 90 },
  balanced: { maxDim: 2000, jpg: 80 },
  smallest: { maxDim: 1280, jpg: 65 },
};

async function extractAll(ctx: JobContext, file: string, dir: string): Promise<{ name: string; path: string; mtime: Date }[]> {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true, validateEntrySizes: true }, (err, zip) => {
      if (err || !zip) return reject(new JobError("corrupt", "Das Dokument ist beschädigt."));
      const out: { name: string; path: string; mtime: Date }[] = [];
      let i = 0;
      zip.on("entry", (e: yauzl.Entry) => {
        if (/\/$/.test(e.fileName)) {
          zip.readEntry();
          return;
        }
        const p = path.join(dir, `e${i++}`);
        zip.openReadStream(e, (err2, rs) => {
          if (err2 || !rs) return reject(new JobError("corrupt", "Das Dokument ist beschädigt."));
          const ws = fs.createWriteStream(p);
          rs.pipe(ws);
          ws.on("close", () => {
            out.push({ name: e.fileName, path: p, mtime: e.getLastModDate() });
            if (ctx.signal.aborted) return reject(new JobError("canceled", "Abgebrochen."));
            zip.readEntry();
          });
          rs.on("error", () => reject(new JobError("corrupt", "Das Dokument ist beschädigt.")));
        });
      });
      zip.on("end", () => resolve(out));
      zip.on("error", () => reject(new JobError("corrupt", "Das Dokument ist beschädigt.")));
      zip.readEntry();
    });
  });
}

async function writeOfficeZip(entries: { name: string; path: string; mtime: Date }[], out: string): Promise<void> {
  const zip = new yazl.ZipFile();
  // ODF requires "mimetype" first and stored uncompressed.
  const sorted = [...entries.filter((e) => e.name === "mimetype"), ...entries.filter((e) => e.name !== "mimetype")];
  for (const e of sorted) {
    if (e.name === "mimetype") zip.addFile(e.path, e.name, { compress: false, mtime: e.mtime });
    else zip.addFile(e.path, e.name, { compressionLevel: 9, mtime: e.mtime } as unknown as { compress: boolean });
  }
  zip.end();
  await new Promise<void>((res, rej) => {
    zip.outputStream.pipe(fs.createWriteStream(out)).on("close", () => res()).on("error", rej);
  });
}

async function compressOffice(ctx: JobContext): Promise<ProcessResult> {
  const input = ctx.inputs[0];
  const pr = preset(ctx);
  const orig = input.size;
  const listing = await listZip(input.path).catch(() => {
    throw new JobError("corrupt", "Das Dokument ist beschädigt.");
  });
  const bomb = checkZipBomb(listing);
  if (bomb) throw new JobError("zip_bomb", bomb);
  const dir = ctx.tmp("office");
  await fsp.mkdir(dir);
  ctx.setStage("Dokument wird entpackt");
  const entries = await extractAll(ctx, input.path, dir);
  const media = entries.filter((e) => MEDIA_RE.test(e.name));
  const steps: Step[] = [{ label: "ZIP-Container mit maximaler Kompression neu gepackt", lossy: false }];
  let losslessImages = 0;
  let lossyImages = 0;

  const optimise = async (allowLossy: boolean) => {
    let i = 0;
    for (const e of media) {
      i++;
      ctx.setStage(`Bild ${i} von ${media.length} wird optimiert`);
      ctx.setProgress(i / Math.max(1, media.length));
      const isPng = /\.png$/i.test(e.name);
      const before = (await fsp.stat(e.path)).size;
      const tmp = `${e.path}.opt`;
      try {
        const meta = await sharp(e.path, { limitInputPixels: MAX_PIXELS }).metadata();
        if (!allowLossy) {
          if (isPng) await sharp(e.path, { limitInputPixels: MAX_PIXELS }).keepMetadata().png({ compressionLevel: 9, adaptiveFiltering: true, effort: 10 }).toFile(tmp);
          else await exec(BIN.jpegtran, ["-copy", "all", "-optimize", "-outfile", tmp, e.path], { signal: ctx.signal, timeoutMs: 120_000, env: baseEnv({ HOME: ctx.dir }) });
        } else {
          const q = OFFICE_IMG[pr];
          let img = sharp(e.path, { limitInputPixels: MAX_PIXELS }).rotate();
          if (q.maxDim && Math.max(meta.width ?? 0, meta.height ?? 0) > q.maxDim) img = img.resize({ width: q.maxDim, height: q.maxDim, fit: "inside", withoutEnlargement: true });
          if (isPng) await img.png({ compressionLevel: 9, adaptiveFiltering: true, effort: 10, ...(pr === "smallest" ? { palette: true, quality: 85 } : {}) }).toFile(tmp);
          else await img.jpeg({ quality: q.jpg, mozjpeg: true }).toFile(tmp);
        }
        const after = (await fsp.stat(tmp)).size;
        if (after < before * 0.97) {
          await fsp.rename(tmp, e.path);
          if (allowLossy) lossyImages++;
          else losslessImages++;
        } else await fsp.rm(tmp, { force: true });
      } catch (err) {
        if (err instanceof ExecError && (err.kind === "canceled" || err.kind === "timeout")) throw err;
        await fsp.rm(tmp, { force: true });
        // Unreadable image (e.g. unusual colour space): keep the original bytes untouched.
      }
    }
  };

  await optimise(false);
  const losslessOut = ctx.tmp(`lossless.${FORMATS[input.format].extensions[0]}`);
  await writeOfficeZip(entries, losslessOut);
  if (losslessImages) steps.push({ label: `${losslessImages} eingebettete Bilder verlustfrei optimiert`, lossy: false });
  let best = await candidate(losslessOut, [...steps]);
  const gain = best ? (orig - best.size) / orig : 0;
  if (!ctx.options.losslessOnly && media.length && (pr !== "best" || gain < LOSSLESS_ENOUGH)) {
    await optimise(true);
    if (lossyImages) {
      const out = ctx.tmp(`lossy.${FORMATS[input.format].extensions[0]}`);
      await writeOfficeZip(entries, out);
      const q = OFFICE_IMG[pr];
      const lossySteps = [...steps, { label: `${lossyImages} eingebettete Bilder neu kodiert${q.maxDim ? ` (max. ${q.maxDim} px)` : ""}, JPEG-Qualität ${q.jpg} – Text, Formeln und Struktur unverändert`, lossy: true }];
      const c = await candidate(out, lossySteps);
      const threshold = pr === "best" ? 0.9 : 1 - MIN_GAIN;
      if (c && c.size < (best?.size ?? orig) * threshold) best = c;
    }
  }
  // Sanity check: the result must still be a readable archive with the same entries.
  if (best) {
    const check = await listZip(best.path);
    if (check.length !== entries.length) throw new JobError("internal", "Interner Fehler bei der Dokumentoptimierung.");
  }
  return finish(ctx, best, orig, input.format, { images: media.length });
}

// ---------------------------------------------------------------------------

export async function compress(ctx: JobContext): Promise<ProcessResult> {
  const f = ctx.inputs[0].format;
  const cat = FORMATS[f].category;
  if (cat === "image") return compressImage(ctx);
  if (cat === "audio") return compressAudio(ctx);
  if (cat === "video") return compressVideo(ctx);
  if (f === "pdf") return compressPdf(ctx);
  if (["docx", "xlsx", "pptx", "odt", "ods", "odp"].includes(f)) return compressOffice(ctx);
  throw new JobError("unsupported", `${FORMATS[f].label}-Dateien können nicht komprimiert werden.`);
}

export { magickEnv };
