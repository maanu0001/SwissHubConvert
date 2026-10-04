import fsp from "node:fs/promises";
import path from "node:path";
import sharp, { type Sharp, type SharpOptions } from "sharp";
import { PDFDocument } from "pdf-lib";
import { FORMATS, type FormatId } from "@/lib/capabilities";
import { exec, baseEnv } from "../exec";
import { BIN } from "../tools";
import { JobError, type InputFile, type JobContext, type ProcessResult } from "../context";
import { outName } from "../util";

sharp.cache(false);
sharp.concurrency(2);

export const MAX_PIXELS = Number(process.env.MAX_IMAGE_PIXELS ?? 200_000_000);

const DEFAULT_QUALITY: Partial<Record<FormatId, number>> = { jpg: 92, webp: 90, avif: 70, heic: 90, tiff: 92 };

// ---------------------------------------------------------------------------
// SVG sanitising (defence in depth: worker has no network and librsvg runs no scripts)
// ---------------------------------------------------------------------------

export function sanitizeSvg(svg: string): string {
  if (/<!ENTITY/i.test(svg)) throw new JobError("unsafe_svg", "Die SVG-Datei enthält XML-Entitäten und wird aus Sicherheitsgründen abgelehnt.");
  let s = svg.replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>/gi, "");
  s = s.replace(/<script[\s\S]*?<\/script\s*>/gi, "").replace(/<script\b[^>]*\/>/gi, "");
  s = s.replace(/<foreignObject[\s\S]*?<\/foreignObject\s*>/gi, "").replace(/<foreignObject\b[^>]*\/>/gi, "");
  s = s.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, "");
  s = s.replace(/\s+((?:xlink:)?href)\s*=\s*("([^"]*)"|'([^']*)')/gi, (m, _attr, _q, a, b) => {
    const v = String(a ?? b ?? "").trim();
    return v.startsWith("#") || /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(v) ? m : "";
  });
  s = s.replace(/@import[^;]*;?/gi, "");
  s = s.replace(/url\(\s*(['"]?)(?!#|data:image\/)[^)]*\)/gi, "none");
  return s;
}

// ---------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------

export interface Decoded {
  /** Source for sharp (file path or buffer). */
  src: string | Buffer;
  animated: boolean;
  hasAlpha: boolean;
  width: number;
  height: number;
  pages: number;
  density?: number;
  lossless: boolean;
  sharpOpts: SharpOptions;
}

export async function decode(ctx: JobContext, input: InputFile, wantAnimation: boolean, svgDensity?: number): Promise<Decoded> {
  let src: string | Buffer = input.path;
  const opts: SharpOptions = { limitInputPixels: MAX_PIXELS, failOn: "error" };
  if (input.format === "heic") {
    ctx.setStage("HEIC wird dekodiert");
    const out = ctx.tmp("heic-decoded.png");
    await exec(BIN.heifDec, [input.path, out], { signal: ctx.signal, timeoutMs: 120_000, env: baseEnv({ HOME: ctx.dir }) });
    const files = (await fsp.readdir(ctx.dir)).filter((f) => f.startsWith("heic-decoded") && f.endsWith(".png") && !f.includes("-depth") && !f.includes("-aux")).sort();
    if (!files.length) throw new JobError("decode_failed", "Die HEIC-Datei konnte nicht gelesen werden.");
    src = ctx.tmp(files.includes("heic-decoded.png") ? "heic-decoded.png" : files[0]);
  } else if (input.format === "bmp" || input.format === "ico") {
    ctx.setStage(`${FORMATS[input.format].label} wird dekodiert`);
    const coder = input.format === "bmp" ? "bmp" : "ico";
    const pattern = ctx.tmp("im-decoded-%d.png");
    await exec(BIN.magick, [`${coder}:${input.path}`, "-auto-orient", `png32:${pattern}`], { signal: ctx.signal, timeoutMs: 120_000, env: magickEnv(ctx) });
    const files = (await fsp.readdir(ctx.dir)).filter((f) => f.startsWith("im-decoded-"));
    if (!files.length) throw new JobError("decode_failed", "Die Bilddatei konnte nicht gelesen werden.");
    // ICO: use the largest contained image.
    let best = files[0];
    let bestPx = 0;
    for (const f of files) {
      const m = await sharp(ctx.tmp(f)).metadata();
      const px = (m.width ?? 0) * (m.height ?? 0);
      if (px > bestPx) {
        bestPx = px;
        best = f;
      }
    }
    src = ctx.tmp(best);
  } else if (input.format === "svg") {
    const raw = await fsp.readFile(input.path, "utf8");
    src = Buffer.from(sanitizeSvg(raw), "utf8");
    if (svgDensity) opts.density = svgDensity;
  }
  const meta = await sharp(src, { ...opts }).metadata().catch(() => {
    throw new JobError("decode_failed", "Die Bilddatei ist beschädigt oder kann nicht gelesen werden.");
  });
  const pages = meta.pages ?? 1;
  const animated = pages > 1 && (input.format === "gif" || input.format === "webp");
  if (animated && wantAnimation) opts.animated = true;
  if (!meta.width || !meta.height) throw new JobError("decode_failed", "Die Bildabmessungen konnten nicht bestimmt werden.");
  if (meta.width * meta.height > MAX_PIXELS) throw new JobError("too_large", "Das Bild hat zu viele Pixel.");
  const lossless = ["png", "tiff", "bmp", "ico", "svg", "gif"].includes(input.format) || (input.format === "webp" && (await isLosslessWebp(input.path)));
  return {
    src, animated, hasAlpha: !!meta.hasAlpha, width: meta.width, height: (pages > 1 && meta.pageHeight) ? meta.pageHeight : meta.height,
    pages, density: meta.density, lossless, sharpOpts: opts,
  };
}

async function isLosslessWebp(file: string): Promise<boolean> {
  const fh = await fsp.open(file, "r");
  try {
    const b = Buffer.alloc(64);
    await fh.read(b, 0, 64, 0);
    // VP8L chunk = lossless; VP8X may contain either – check for VP8L in the first chunks.
    return b.includes(Buffer.from("VP8L"));
  } finally {
    await fh.close();
  }
}

export function magickEnv(ctx: JobContext) {
  return baseEnv({ HOME: ctx.dir, MAGICK_TEMPORARY_PATH: ctx.dir, MAGICK_MEMORY_LIMIT: "1GiB", MAGICK_DISK_LIMIT: "4GiB" });
}

// ---------------------------------------------------------------------------
// Transform pipeline
// ---------------------------------------------------------------------------

const ASPECTS: Record<string, number> = { "1:1": 1, "4:3": 4 / 3, "3:2": 3 / 2, "16:9": 16 / 9, "9:16": 9 / 16, "3:4": 3 / 4, "2:3": 2 / 3 };

export async function transform(ctx: JobContext, d: Decoded, img: Sharp): Promise<Sharp> {
  const o = ctx.options;
  img = img.rotate(); // honour EXIF orientation
  if (o.rotate) img = img.rotate(o.rotate);
  if (o.flip) img = img.flip();
  if (o.flop) img = img.flop();
  const needsMaterialise = !!(o.crop || o.aspect) && !!(o.rotate || o.flip || o.flop);
  if (needsMaterialise) {
    const { data, info } = await img.png().toBuffer({ resolveWithObject: true });
    img = sharp(data, { limitInputPixels: MAX_PIXELS });
    d = { ...d, width: info.width, height: info.height };
  } else if (o.rotate === 90 || o.rotate === 270) {
    d = { ...d, width: d.height, height: d.width };
  }
  if (o.crop) {
    const { left, top, width, height } = o.crop;
    if (left + width > d.width || top + height > d.height) throw new JobError("bad_crop", `Der Zuschnitt liegt ausserhalb des Bildes (${d.width}×${d.height} px).`);
    img = img.extract({ left, top, width, height });
  } else if (o.aspect) {
    const r = ASPECTS[o.aspect];
    let w = d.width;
    let h = Math.round(w / r);
    if (h > d.height) {
      h = d.height;
      w = Math.round(h * r);
    }
    img = img.extract({ left: Math.floor((d.width - w) / 2), top: Math.floor((d.height - h) / 2), width: w, height: h });
  }
  if (o.width || o.height) {
    img = img.resize({ width: o.width, height: o.height, fit: o.fit ?? "inside", withoutEnlargement: !o.enlarge, kernel: "lanczos3" });
  }
  return img;
}

function needsFlatten(target: FormatId): boolean {
  return target === "jpg" || target === "bmp";
}

async function encode(ctx: JobContext, img: Sharp, d: Decoded, target: FormatId, out: string): Promise<void> {
  const o = ctx.options;
  const q = o.quality ?? DEFAULT_QUALITY[target];
  if (o.keepMetadata !== false) img = img.keepMetadata();
  if (needsFlatten(target) && d.hasAlpha) img = img.flatten({ background: o.background ?? "#ffffff" });
  switch (target) {
    case "png":
      await img.png({ compressionLevel: 9, adaptiveFiltering: true }).toFile(out);
      return;
    case "jpg":
      await img.jpeg({ quality: q, mozjpeg: true, chromaSubsampling: (q ?? 92) >= 90 ? "4:4:4" : "4:2:0" }).toFile(out);
      return;
    case "webp": {
      const lossless = o.lossless ?? (d.lossless && !d.animated);
      await img.webp(lossless ? { lossless: true, effort: 5 } : { quality: q, effort: 5, smartSubsample: true }).toFile(out);
      return;
    }
    case "avif":
      await img.avif(o.lossless ? { lossless: true, effort: 4 } : { quality: q, effort: 4, chromaSubsampling: "4:4:4" }).toFile(out);
      return;
    case "gif":
      await img.gif({ effort: 8, dither: 1, reuse: false }).toFile(out);
      return;
    case "tiff":
      await img.tiff({ compression: "deflate", predictor: "horizontal" }).toFile(out);
      return;
    case "heic": {
      const png = ctx.tmp("pre-heic.png");
      await img.png({ compressionLevel: 1 }).toFile(png);
      await exec(BIN.heifEnc, ["-q", String(q ?? 90), "-o", out, png], { signal: ctx.signal, timeoutMs: 300_000, env: baseEnv({ HOME: ctx.dir }) });
      return;
    }
    case "bmp": {
      const png = ctx.tmp("pre-bmp.png");
      await img.removeAlpha().png({ compressionLevel: 1 }).toFile(png);
      await exec(BIN.magick, [`png:${png}`, `BMP3:${out}`], { signal: ctx.signal, timeoutMs: 120_000, env: magickEnv(ctx) });
      return;
    }
    case "ico": {
      const png = ctx.tmp("pre-ico.png");
      await img.resize(256, 256, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toFile(png);
      await exec(BIN.magick, [`png:${png}`, "-define", "icon:auto-resize=256,128,64,48,32,16", `ico:${out}`], { signal: ctx.signal, timeoutMs: 120_000, env: magickEnv(ctx) });
      return;
    }
    default:
      throw new JobError("unsupported", `Zielformat ${target} wird für Bilder nicht unterstützt.`);
  }
}

export async function convertImage(ctx: JobContext, target: FormatId): Promise<ProcessResult> {
  const input = ctx.inputs[0];
  const t = FORMATS[target];
  ctx.setStage("Bild wird gelesen");
  let density: number | undefined;
  if (input.format === "svg" && (ctx.options.width || ctx.options.height)) {
    const m = await sharp(Buffer.from(sanitizeSvg(await fsp.readFile(input.path, "utf8")))).metadata();
    const scale = Math.max((ctx.options.width ?? 0) / (m.width || 1), (ctx.options.height ?? 0) / (m.height || 1), 1);
    density = Math.min(72 * scale, 2400);
  }
  const d = await decode(ctx, input, !!t.animation, density);
  if (d.animated && !t.animation) ctx.warn("Animation entfernt: Es wurde nur das erste Einzelbild übernommen.");
  if (d.animated && t.animation && (ctx.options.crop || ctx.options.aspect || ctx.options.rotate)) {
    throw new JobError("unsupported", "Zuschneiden und Drehen werden für animierte Bilder nicht unterstützt. Nur Skalieren ist möglich.");
  }
  if (d.hasAlpha && needsFlatten(target)) ctx.warn(`Transparenz durch Hintergrundfarbe ${ctx.options.background ?? "#ffffff"} ersetzt.`);
  if (target === "heic" && ctx.options.keepMetadata !== false) ctx.warn("EXIF-Metadaten werden in HEIC nicht übernommen.");
  ctx.setStage(`${t.label} wird erzeugt`);
  let img = sharp(d.src, d.sharpOpts);
  img = await transform(ctx, d, img);
  const out = ctx.tmp(`result.${t.extensions[0]}`);
  await encode(ctx, img, d, target, out);
  const m = await sharp(out, { limitInputPixels: false, animated: true }).metadata().catch(() => null);
  return {
    path: out,
    name: outName(input.name, target),
    format: target,
    resultInfo: m ? { width: m.width, height: m.pageHeight ?? m.height, frames: m.pages ?? 1 } : undefined,
  };
}

// ---------------------------------------------------------------------------
// Images → PDF
// ---------------------------------------------------------------------------

const PAGE_SIZES = { a4: [595.28, 841.89], letter: [612, 792] } as const;
const MM = 72 / 25.4;

async function readJpegOrientation(file: string): Promise<number> {
  const m = await sharp(file).metadata();
  return m.orientation ?? 1;
}

export async function imagesToPdf(ctx: JobContext, inputs: InputFile[], baseNameFrom?: string): Promise<ProcessResult> {
  const o = ctx.options;
  const pdf = await PDFDocument.create();
  pdf.setProducer("SwissHub Convert");
  pdf.setCreator("SwissHub Convert");
  let i = 0;
  for (const input of inputs) {
    i++;
    ctx.setStage(`Bild ${i} von ${inputs.length} wird eingefügt`);
    ctx.setProgress((i - 1) / inputs.length);
    if (ctx.signal.aborted) throw new JobError("canceled", "Abgebrochen.");
    let bytes: Buffer;
    let kind: "jpg" | "png";
    let w: number;
    let h: number;
    if (input.format === "jpg" && (await readJpegOrientation(input.path)) === 1 && !(o.rotate || o.crop || o.aspect || o.width || o.height)) {
      bytes = await fsp.readFile(input.path); // embedded as-is, no recompression
      const m = await sharp(bytes).metadata();
      kind = "jpg";
      w = m.width!;
      h = m.height!;
    } else if (input.format === "png" && !(o.rotate || o.crop || o.aspect || o.width || o.height)) {
      bytes = await fsp.readFile(input.path);
      const m = await sharp(bytes).metadata();
      kind = "png";
      w = m.width!;
      h = m.height!;
    } else {
      const d = await decode(ctx, input, false, input.format === "svg" ? 216 : undefined);
      if (d.animated) ctx.warn(`«${input.name}»: Nur das erste Einzelbild der Animation wurde übernommen.`);
      let img = sharp(d.src, d.sharpOpts);
      img = await transform(ctx, d, img);
      const r = await img.png({ compressionLevel: 6 }).toBuffer({ resolveWithObject: true });
      bytes = r.data;
      kind = "png";
      w = r.info.width;
      h = r.info.height;
    }
    const embedded = kind === "jpg" ? await pdf.embedJpg(bytes) : await pdf.embedPng(bytes);
    const size = o.pageSize ?? "image";
    if (size === "image") {
      // 96 dpi mapping keeps on-screen size natural.
      const pw = (w * 72) / 96;
      const ph = (h * 72) / 96;
      const page = pdf.addPage([pw, ph]);
      page.drawImage(embedded, { x: 0, y: 0, width: pw, height: ph });
    } else {
      let [pw, ph]: [number, number] = [PAGE_SIZES[size][0], PAGE_SIZES[size][1]];
      const landscape = o.orientation === "landscape" || (o.orientation !== "portrait" && w > h);
      if (landscape) [pw, ph] = [ph, pw];
      const margin = (o.margin ?? 10) * MM;
      const aw = pw - 2 * margin;
      const ah = ph - 2 * margin;
      const scale = Math.min(aw / w, ah / h);
      const dw = w * scale;
      const dh = h * scale;
      const page = pdf.addPage([pw, ph]);
      page.drawImage(embedded, { x: (pw - dw) / 2, y: (ph - dh) / 2, width: dw, height: dh });
    }
  }
  ctx.setProgress(1);
  ctx.setStage("PDF wird gespeichert");
  const out = ctx.tmp("result.pdf");
  await fsp.writeFile(out, await pdf.save({ useObjectStreams: true }));
  return { path: out, name: outName(baseNameFrom ?? inputs[0].name, "pdf"), format: "pdf", resultInfo: { pages: inputs.length } };
}

export async function svgToPdf(ctx: JobContext): Promise<ProcessResult> {
  const input = ctx.inputs[0];
  const clean = ctx.tmp("clean.svg");
  await fsp.writeFile(clean, sanitizeSvg(await fsp.readFile(input.path, "utf8")));
  const out = ctx.tmp("result.pdf");
  ctx.setStage("Vektor-PDF wird erzeugt");
  await exec(BIN.rsvg, ["-f", "pdf", "-o", out, clean], { signal: ctx.signal, timeoutMs: 120_000, cwd: path.dirname(clean), env: baseEnv({ HOME: ctx.dir }) });
  return { path: out, name: outName(input.name, "pdf"), format: "pdf" };
}
