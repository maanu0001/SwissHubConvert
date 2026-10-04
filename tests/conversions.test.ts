/**
 * Real conversions through the queue + worker, generated from the capability matrix.
 * Default: a representative subset per category. FULL_MATRIX=1 runs every listed combination.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { CONVERSIONS, FORMATS, type ConversionDef } from "@/lib/capabilities";
import { createJob } from "@/lib/jobs";
import { detectOutput, ensureSchema, FIX, outputFile, registerInput, startWorker, stopWorker, waitJob } from "./helpers";
import { pool } from "@/lib/db";

const REPRESENTATIVE = new Set([
  // images
  "png>jpg", "png>webp", "png>avif", "jpg>png", "webp>gif", "gif>webp", "heic>jpg", "jpg>heic", "tiff>png", "bmp>png", "png>bmp",
  "ico>png", "png>ico", "svg>png", "svg>pdf", "jpg>pdf", "avif>jpg", "gif>png",
  // audio
  "wav>mp3", "mp3>wav", "flac>m4a", "m4a>aac", "ogg>opus", "aiff>flac", "wma>mp3", "opus>ogg", "aac>m4a", "mp3>wma",
  // video
  "mov>mp4", "mkv>mp4", "mp4>webm", "webm>mp4", "avi>mp4", "mp4>avi", "mp4>mpeg", "ts>mkv", "mpeg>mp4", "m4v>mov", "mp4>mp3", "webm>wav", "mp4>gif", "mp4>jpg", "mkv>ts",
  // documents
  "docx>pdf", "doc>docx", "odt>docx", "rtf>odt", "html>pdf", "txt>docx", "md>docx", "md>pdf", "docx>md", "html>md", "docx>txt",
  "xlsx>csv", "csv>xlsx", "xls>ods", "ods>pdf", "pptx>pdf", "ppt>pptx", "odp>png", "pptx>jpg",
  // pdf
  "pdf>jpg", "pdf>png", "pdf>txt", "pdf>docx", "pdf>odt",
]);

const full = process.env.FULL_MATRIX === "1";
const cases: ConversionDef[] = CONVERSIONS.filter((c) => (full || REPRESENTATIVE.has(`${c.from}>${c.to}`)) && fs.existsSync(path.join(FIX, `sample.${c.from}`)));

beforeAll(async () => {
  await ensureSchema();
  await startWorker();
});
afterAll(async () => {
  await stopWorker();
  await pool().end();
});

describe(`Konvertierungen (${full ? "vollständige Matrix" : "repräsentativ"}: ${cases.length})`, () => {
  it("representative list only names conversions that exist in the matrix", () => {
    for (const key of REPRESENTATIVE) {
      const [from, to] = key.split(">");
      expect(CONVERSIONS.some((c) => c.from === from && c.to === to), key).toBe(true);
    }
  });

  it.concurrent.each(cases.map((c) => [`${c.from} → ${c.to}`, c] as const))("%s", async (_label, c) => {
    const input = await registerInput(`sample.${c.from}`);
    const job = await createJob({ tool: "convert", inputs: [input], target: c.to }, "matrix-client-" + Math.random());
    const done = await waitJob(job.id);
    expect(done.error_message ?? "", `${c.from}→${c.to}: ${done.error_message}`).toBe("");
    expect(done.status).toBe("succeeded");
    const out = await outputFile(done);
    expect(out.row.size_bytes).toBeGreaterThan(0);
    const det = await detectOutput(out.path, out.row.original_name);
    expect(det.ok, JSON.stringify(det)).toBe(true);
    if (det.ok) {
      const acceptable = [c.to, ...(c.multiOutput || c.pipeline === "video.frames" || c.to === "csv" ? ["zip"] : [])];
      expect(acceptable, `${c.from}→${c.to} produced ${det.format}`).toContain(det.format);
    }
    expect(out.row.original_name.endsWith(`.${FORMATS[(det.format ?? c.to) as keyof typeof FORMATS].extensions[0]}`)).toBe(true);
  });
});
