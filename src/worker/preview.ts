import fsp from "node:fs/promises";
import sharp from "sharp";
import { FORMATS, type FormatId } from "@/lib/capabilities";
import { exec, baseEnv } from "./exec";
import { BIN } from "./tools";
import { MAX_PIXELS } from "./processors/image";

/**
 * Creates a small WebP preview (max 480 px) for images, PDFs and videos.
 * Returns false when no preview is possible; never throws.
 */
export async function makePreview(file: string, format: FormatId, out: string, dir: string): Promise<boolean> {
  try {
    const env = baseEnv({ HOME: dir });
    const cat = FORMATS[format]?.category;
    let src: string = file;
    if (format === "pdf") {
      const base = `${dir}/pv-pdf`;
      await exec(BIN.pdftocairo, ["-png", "-singlefile", "-scale-to", "480", "-f", "1", "-l", "1", file, base], { timeoutMs: 60_000, env });
      src = `${base}.png`;
    } else if (cat === "video") {
      src = `${dir}/pv-video.png`;
      await exec(BIN.ffmpeg, ["-hide_banner", "-nostdin", "-y", "-loglevel", "error", "-ss", "1", "-i", file, "-frames:v", "1", "-vf", "scale='min(480,iw)':-2", src], { timeoutMs: 60_000, env }).catch(async () => {
        await exec(BIN.ffmpeg, ["-hide_banner", "-nostdin", "-y", "-loglevel", "error", "-i", file, "-frames:v", "1", "-vf", "scale='min(480,iw)':-2", src], { timeoutMs: 60_000, env });
      });
    } else if (format === "heic") {
      src = `${dir}/pv-heic.png`;
      await exec(BIN.heifDec, [file, src], { timeoutMs: 60_000, env });
    } else if (format === "bmp" || format === "ico") {
      src = `${dir}/pv-im.png`;
      await exec(BIN.magick, [`${format}:${file}[0]`, `png:${src}`], { timeoutMs: 60_000, env: baseEnv({ HOME: dir, MAGICK_TEMPORARY_PATH: dir }) });
    } else if (format === "svg") {
      return false; // never preview user SVG (only rasterised results are shown)
    } else if (cat !== "image") {
      return false;
    }
    await sharp(src, { limitInputPixels: MAX_PIXELS, pages: 1 })
      .rotate()
      .resize({ width: 480, height: 480, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" })
      .webp({ quality: 75 })
      .toFile(out);
    return true;
  } catch {
    await fsp.rm(out, { force: true }).catch(() => {});
    return false;
  }
}
