/**
 * Validated job options shared by client and server. Every key is optional; workers apply
 * high-quality defaults. Unknown keys are rejected.
 */
import { z } from "zod";

const seconds = z.number().min(0).max(24 * 3600);
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const CSV_DELIMITERS = { ",": 44, ";": 59, "\t": 9, "|": 124 } as const;
export const CSV_ENCODINGS = {
  "utf-8": { label: "UTF-8", lo: "76" },
  "windows-1252": { label: "Windows-1252 (Westeuropa)", lo: "1" },
  "iso-8859-1": { label: "ISO-8859-1", lo: "12" },
  "iso-8859-15": { label: "ISO-8859-15", lo: "22" },
  "utf-16": { label: "UTF-16", lo: "65535" },
} as const;

export const jobOptionsSchema = z
  .object({
    // image
    width: z.number().int().min(1).max(20000).optional(),
    height: z.number().int().min(1).max(20000).optional(),
    fit: z.enum(["inside", "cover", "fill"]).optional(),
    enlarge: z.boolean().optional(),
    crop: z
      .object({ left: z.number().int().min(0), top: z.number().int().min(0), width: z.number().int().min(1), height: z.number().int().min(1) })
      .strict()
      .optional(),
    aspect: z.enum(["1:1", "4:3", "3:2", "16:9", "9:16", "3:4", "2:3"]).optional(),
    rotate: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
    flip: z.boolean().optional(),
    flop: z.boolean().optional(),
    background: hex.optional(),
    quality: z.number().int().min(1).max(100).optional(),
    lossless: z.boolean().optional(),
    keepMetadata: z.boolean().optional(),
    // pdf creation
    pageSize: z.enum(["image", "a4", "letter"]).optional(),
    orientation: z.enum(["auto", "portrait", "landscape"]).optional(),
    margin: z.number().min(0).max(50).optional(),
    // audio
    bitrate: z.number().int().min(32).max(512).optional(),
    sampleRate: z.union([z.literal(8000), z.literal(16000), z.literal(22050), z.literal(32000), z.literal(44100), z.literal(48000), z.literal(96000)]).optional(),
    channels: z.union([z.literal(1), z.literal(2)]).optional(),
    alac: z.boolean().optional(),
    trimStart: seconds.optional(),
    trimEnd: seconds.optional(),
    fadeIn: z.number().min(0).max(60).optional(),
    fadeOut: z.number().min(0).max(60).optional(),
    volume: z.number().min(-30).max(30).optional(), // gain in dB
    normalize: z.boolean().optional(),
    // cut editor (audio_join, video with several parts): segments in playback order; `input` =
    // index of the source file (default: clip index), `at` = position on the output timeline
    // (space before it stays silent/black; without `at` the clips follow each other)
    clips: z.array(z.object({ start: seconds.optional(), end: seconds.optional(), input: z.number().int().min(0).max(49).optional(), at: seconds.optional() }).strict()).max(100).optional(),
    crossfade: z.number().min(0).max(10).optional(),
    // video
    videoHeight: z.union([z.literal(2160), z.literal(1440), z.literal(1080), z.literal(720), z.literal(480), z.literal(360), z.literal(240)]).optional(),
    reencode: z.boolean().optional(),
    mute: z.boolean().optional(),
    gifFps: z.number().int().min(1).max(30).optional(),
    gifWidth: z.number().int().min(64).max(1280).optional(),
    frameMode: z.enum(["single", "interval"]).optional(),
    frameTime: seconds.optional(),
    frameInterval: z.number().min(0.1).max(3600).optional(),
    // documents
    csvDelimiter: z.enum([",", ";", "\t", "|"]).optional(),
    csvEncoding: z.enum(["utf-8", "windows-1252", "iso-8859-1", "iso-8859-15", "utf-16"]).optional(),
    sheet: z.number().int().min(0).max(1000).optional(), // 0 = all sheets (ZIP), N = N-th sheet
    dpi: z.number().int().min(36).max(600).optional(),
    pages: z.string().max(500).optional(),
    pdfMode: z.enum(["layout", "text"]).optional(),
    ocr: z.boolean().optional(),
    // compress
    preset: z.enum(["best", "balanced", "smallest"]).optional(),
    losslessOnly: z.boolean().optional(),
    toFlac: z.boolean().optional(),
    // pdf tools
    splitMode: z.enum(["each", "ranges"]).optional(),
    ranges: z.string().max(500).optional(),
    pageOps: z
      .array(
        z
          .object({
            page: z.number().int().min(1).max(10000),
            rotate: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]).optional(),
            // index of the input PDF (pdf_edit with several PDFs); default 0
            file: z.number().int().min(0).max(19).optional(),
          })
          .strict(),
      )
      .max(10000)
      .optional(),
    // preview job: render only this page in high resolution (zoom view)
    zoomPage: z.number().int().min(1).max(10000).optional(),
    ocrOutput: z.enum(["pdf", "txt", "docx"]).optional(),
    ocrLanguages: z.array(z.enum(["deu", "eng"])).min(1).max(2).optional(),
    ocrForce: z.boolean().optional(),
    // link download
    url: z.string().url().max(2000).optional(),
    linkTarget: z.enum(["mp4", "mp3", "original"]).optional(),
  })
  .strict();

export type JobOptions = z.infer<typeof jobOptionsSchema>;

export function parseOptions(input: unknown): { ok: true; value: JobOptions } | { ok: false; error: string } {
  const r = jobOptionsSchema.safeParse(input ?? {});
  if (!r.success) {
    const first = r.error.issues[0];
    return { ok: false, error: `Ungültige Option ${first?.path.join(".") ?? ""}: ${first?.message ?? ""}`.trim() };
  }
  const v = r.data;
  if (v.trimStart !== undefined && v.trimEnd !== undefined && v.trimEnd <= v.trimStart) {
    return { ok: false, error: "Das Ende muss nach dem Start liegen." };
  }
  for (const c of v.clips ?? []) {
    if (c.start !== undefined && c.end !== undefined && c.end <= c.start) return { ok: false, error: "Bei einem Clip muss das Ende nach dem Start liegen." };
  }
  if (v.pages !== undefined && v.pages.trim() && !parsePageRanges(v.pages, 100000)) return { ok: false, error: "Ungültige Seitenangabe. Beispiel: 1-3, 5, 8-" };
  if (v.ranges !== undefined && v.ranges.trim() && !parseRangeGroups(v.ranges, 100000)) return { ok: false, error: "Ungültige Bereiche. Beispiel: 1-3; 4-6; 7-" };
  return { ok: true, value: v };
}

/**
 * Parses page selections like "1-3, 5, 8-" (1-based, inclusive). Returns null if invalid.
 * `total` caps open ranges.
 */
export function parsePageRanges(spec: string, total: number): number[] | null {
  const out: number[] = [];
  const parts = spec.split(",").map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return null;
  for (const p of parts) {
    const m = /^(\d+)?\s*(-)?\s*(\d+)?$/.exec(p);
    if (!m || (!m[1] && !m[3])) return null;
    const a = m[1] ? Number(m[1]) : 1;
    const b = m[2] ? (m[3] ? Number(m[3]) : total) : a;
    if (a < 1 || b < a) return null;
    for (let i = a; i <= Math.min(b, total); i++) out.push(i);
    if (out.length > 100000) return null;
  }
  return out;
}

/** Parses "1-3; 4-6; 7-" into groups of pages (each group becomes one output PDF). */
export function parseRangeGroups(spec: string, total: number): number[][] | null {
  const groups = spec.split(/[;\n]/).map((s) => s.trim()).filter(Boolean);
  if (!groups.length) return null;
  const out: number[][] = [];
  for (const g of groups) {
    const r = parsePageRanges(g, total);
    if (!r) return null;
    out.push(r);
  }
  return out;
}

/** Parses "1:23.5", "01:02:03" or "83" into seconds. */
export function parseTime(s: string): number | null {
  const t = s.trim().replace(",", ".");
  if (!t) return null;
  const parts = t.split(":");
  if (parts.length > 3) return null;
  let total = 0;
  for (const p of parts) {
    if (!/^\d+(\.\d+)?$/.test(p)) return null;
    total = total * 60 + Number(p);
  }
  return total;
}
