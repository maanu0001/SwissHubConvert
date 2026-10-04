/**
 * Content-based file type detection. The extension is only used to disambiguate formats whose
 * content is identical (e.g. TXT/CSV/Markdown); it never overrides binary signatures.
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import { fileTypeFromFile } from "file-type";
import yauzl from "yauzl";
import { formatFromExtension, type FormatId } from "./capabilities";

export type DetectResult =
  | { ok: true; format: FormatId; note?: string; meta?: Record<string, unknown> }
  | { ok: false; code: string; message: string };

const FILETYPE_MAP: Record<string, FormatId> = {
  png: "png", apng: "png", jpg: "jpg", webp: "webp", avif: "avif", gif: "gif", heic: "heic",
  tif: "tiff", bmp: "bmp", ico: "ico",
  mp3: "mp3", wav: "wav", flac: "flac", aac: "aac", m4a: "m4a", ogg: "ogg", oga: "ogg", opus: "opus", aif: "aiff",
  mp4: "mp4", mov: "mov", qt: "mov", mkv: "mkv", webm: "webm", avi: "avi", m4v: "m4v", mpg: "mpeg", mts: "ts",
  pdf: "pdf", rtf: "rtf",
  "3gp": "mp4", f4v: "mp4", m4p: "m4a", m4b: "m4a",
};

/** Limits for ZIP based office files (zip bomb protection). */
export const ZIP_LIMITS = { maxEntries: 20_000, maxTotalUncompressed: 2 * 1024 ** 3, maxEntryRatio: 1000, ratioCheckMinBytes: 10 * 1024 ** 2 };

function reject(code: string, message: string): DetectResult {
  return { ok: false, code, message };
}

export async function detectFile(file: string, originalName: string): Promise<DetectResult> {
  const st = await fsp.stat(file);
  if (st.size === 0) return reject("empty", "Die Datei ist leer.");
  const ext = formatFromExtension(originalName);
  let ft: Awaited<ReturnType<typeof fileTypeFromFile>>;
  try {
    ft = await fileTypeFromFile(file);
  } catch (e) {
    console.warn("[detect] signature detection failed:", (e as Error).message);
    ft = undefined;
  }

  if (ft) {
    if (ft.ext === "zip" || ft.mime.startsWith("application/vnd.openxmlformats") || ft.mime.startsWith("application/vnd.oasis")) {
      return detectZipOffice(file, st.size);
    }
    if (ft.ext === "cfb") return detectCfb(file, ext);
    if (ft.ext === "asf") {
      // ASF holds WMA and WMV. Only audio (WMA) is supported.
      return ext === "wma" ? { ok: true, format: "wma" } : reject("unsupported", "WMV/ASF-Videos werden nicht unterstützt. Unterstützt wird WMA-Audio.");
    }
    if (ft.ext === "mp4" && ext === "m4a") return { ok: true, format: "m4a" };
    if (ft.ext === "mp4" && ext === "m4v") return { ok: true, format: "m4v" };
    if (ft.ext === "m4a" && ext === "mp4") return { ok: true, format: "m4a", note: "Die Datei enthält nur Audio (M4A)." };
    if (ft.ext === "ogg" && ext === "opus") return { ok: true, format: "opus" };
    if (ft.ext === "xml") return detectText(file, ext, st.size);
    const mapped = FILETYPE_MAP[ft.ext];
    if (mapped) {
      const note = ext && ext !== mapped ? `Inhalt erkannt als ${mapped.toUpperCase()} (Dateiendung passt nicht).` : undefined;
      return { ok: true, format: mapped, note };
    }
    return reject("unsupported", `Dieser Dateityp (${ft.ext.toUpperCase()}) wird nicht unterstützt.`);
  }

  // MPEG-PS with uncommon start codes and raw ADTS AAC may not be recognised by file-type.
  return detectText(file, ext, st.size);
}

// ---------------------------------------------------------------------------
// Text formats
// ---------------------------------------------------------------------------

async function readHead(file: string, bytes: number): Promise<Buffer> {
  const fh = await fsp.open(file, "r");
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await fh.close();
  }
}

function looksLikeText(buf: Buffer): boolean {
  if (buf.length === 0) return false;
  let start = 0;
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) start = 3;
  // UTF-16 with BOM
  if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff)) return true;
  let control = 0;
  for (let i = start; i < buf.length; i++) {
    const b = buf[i];
    if (b === 0) return false;
    if (b < 0x09 || (b > 0x0d && b < 0x20 && b !== 0x1b)) control++;
  }
  return control / buf.length < 0.01;
}

const TEXT_LIMIT = 200 * 1024 * 1024;

async function detectText(file: string, ext: FormatId | undefined, size: number): Promise<DetectResult> {
  const head = await readHead(file, 64 * 1024);
  if (!looksLikeText(head)) {
    return reject("unknown", "Der Dateityp konnte anhand des Inhalts nicht erkannt werden oder wird nicht unterstützt.");
  }
  if (size > TEXT_LIMIT) return reject("too_large", "Textdateien dürfen höchstens 200 MB gross sein.");
  const text = head.toString("utf8").replace(/^﻿/, "");
  const lead = text.replace(/^(\s|<\?xml[^>]*\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)*/i, "").slice(0, 2000).toLowerCase();
  if (lead.startsWith("<svg") || (ext === "svg" && /<svg[\s>]/i.test(text))) return { ok: true, format: "svg" };
  if (text.startsWith("{\\rtf")) return { ok: true, format: "rtf" };
  if (/^<!doctype html|^<html[\s>]/i.test(lead) || (ext === "html" && /<(html|body|p|div|h1)[\s>]/i.test(text))) return { ok: true, format: "html" };
  if (ext === "csv" || ext === "md" || ext === "txt") return { ok: true, format: ext };
  if (ext && ["svg", "html", "rtf"].includes(ext)) {
    return reject("mismatch", "Der Inhalt passt nicht zur Dateiendung.");
  }
  if (ext) return reject("mismatch", `Der Inhalt ist Text, die Endung deutet aber auf ${ext.toUpperCase()} hin.`);
  return { ok: true, format: "txt" };
}

// ---------------------------------------------------------------------------
// Legacy Office (OLE compound file): scan for characteristic stream names.
// ---------------------------------------------------------------------------

const utf16 = (s: string) => Buffer.from(s, "utf16le");
const CFB_MARKERS: { buf: Buffer; format: FormatId | "encrypted" }[] = [
  { buf: utf16("EncryptedPackage"), format: "encrypted" },
  { buf: utf16("WordDocument"), format: "doc" },
  { buf: utf16("Workbook"), format: "xls" },
  { buf: utf16("PowerPoint Document"), format: "ppt" },
];

async function detectCfb(file: string, ext: FormatId | undefined): Promise<DetectResult> {
  const found = new Set<string>();
  const overlap = 64;
  let tail = Buffer.alloc(0);
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 1024 * 1024 })) {
    const b = Buffer.concat([tail, chunk as Buffer]);
    for (const m of CFB_MARKERS) if (!found.has(m.format) && b.includes(m.buf)) found.add(m.format);
    tail = b.subarray(Math.max(0, b.length - overlap));
  }
  if (found.has("encrypted")) return reject("encrypted", "Passwortgeschützte Office-Dateien können nicht verarbeitet werden. Bitte den Schutz zuerst entfernen.");
  const candidates = (["doc", "xls", "ppt"] as FormatId[]).filter((f) => found.has(f));
  if (ext && candidates.includes(ext)) return { ok: true, format: ext };
  if (candidates.length === 1) return { ok: true, format: candidates[0] };
  if (candidates.length > 1) return { ok: true, format: candidates[0], note: "Mehrdeutige Office-Datei." };
  return reject("unsupported", "Diese Office-Datei (OLE-Format) wird nicht erkannt.");
}

// ---------------------------------------------------------------------------
// ZIP based office formats (OOXML, ODF)
// ---------------------------------------------------------------------------

function openZip(file: string): Promise<yauzl.ZipFile> {
  return new Promise((res, rej) => yauzl.open(file, { lazyEntries: true, autoClose: false, strictFileNames: false, validateEntrySizes: true }, (e, z) => (e || !z ? rej(e) : res(z))));
}

export interface ZipEntryInfo {
  name: string;
  compressedSize: number;
  uncompressedSize: number;
}

export async function listZip(file: string): Promise<ZipEntryInfo[]> {
  const zip = await openZip(file);
  try {
    return await new Promise<ZipEntryInfo[]>((res, rej) => {
      const entries: ZipEntryInfo[] = [];
      zip.on("entry", (e: yauzl.Entry) => {
        entries.push({ name: e.fileName, compressedSize: e.compressedSize, uncompressedSize: e.uncompressedSize });
        if (entries.length > ZIP_LIMITS.maxEntries) return rej(new Error("too many entries"));
        zip.readEntry();
      });
      zip.on("end", () => res(entries));
      zip.on("error", rej);
      zip.readEntry();
    });
  } finally {
    zip.close();
  }
}

/** Reads a small entry fully (max `limit` bytes). */
export async function readZipEntry(file: string, name: string, limit = 2 * 1024 * 1024): Promise<Buffer | null> {
  const zip = await openZip(file);
  try {
    return await new Promise<Buffer | null>((res, rej) => {
      zip.on("entry", (e: yauzl.Entry) => {
        if (e.fileName !== name) return zip.readEntry();
        if (e.uncompressedSize > limit) return rej(new Error("entry too large"));
        zip.openReadStream(e, (err, rs) => {
          if (err || !rs) return rej(err);
          const parts: Buffer[] = [];
          let n = 0;
          rs.on("data", (d: Buffer) => {
            n += d.length;
            if (n > limit) rs.destroy(new Error("entry too large"));
            else parts.push(d);
          });
          rs.on("end", () => res(Buffer.concat(parts)));
          rs.on("error", rej);
        });
      });
      zip.on("end", () => res(null));
      zip.on("error", rej);
      zip.readEntry();
    });
  } finally {
    zip.close();
  }
}

export function checkZipBomb(entries: ZipEntryInfo[]): string | null {
  let total = 0;
  for (const e of entries) {
    if (e.name.includes("..") || e.name.startsWith("/") || e.name.includes("\\") || /^[a-z]:/i.test(e.name)) return "Unzulässiger Pfad im Archiv.";
    total += e.uncompressedSize;
    if (e.uncompressedSize > ZIP_LIMITS.ratioCheckMinBytes && e.uncompressedSize / Math.max(1, e.compressedSize) > ZIP_LIMITS.maxEntryRatio) return "Verdächtig hohe Kompressionsrate (mögliche Archivbombe).";
  }
  if (total > ZIP_LIMITS.maxTotalUncompressed) return "Entpackt zu gross (mögliche Archivbombe).";
  return null;
}

const ODF_MIMES: Record<string, FormatId> = {
  "application/vnd.oasis.opendocument.text": "odt",
  "application/vnd.oasis.opendocument.text-web": "odt",
  "application/vnd.oasis.opendocument.spreadsheet": "ods",
  "application/vnd.oasis.opendocument.presentation": "odp",
};

async function detectZipOffice(file: string, _size: number): Promise<DetectResult> {
  let entries: ZipEntryInfo[];
  try {
    entries = await listZip(file);
  } catch (e) {
    const msg = (e as Error).message;
    if (msg === "too many entries") return reject("zip_bomb", "Das Archiv enthält zu viele Einträge.");
    return reject("corrupt", "Die Datei ist beschädigt oder kein gültiges Office-Dokument.");
  }
  const bomb = checkZipBomb(entries);
  if (bomb) return reject("zip_bomb", bomb);
  const names = new Set(entries.map((e) => e.name));
  if (names.has("mimetype")) {
    const mt = (await readZipEntry(file, "mimetype", 200))?.toString("ascii").trim() ?? "";
    const f = ODF_MIMES[mt];
    if (f) return { ok: true, format: f };
    return reject("unsupported", "Dieses OpenDocument-Format wird nicht unterstützt.");
  }
  if (names.has("[Content_Types].xml")) {
    const hasMacros = [...names].some((n) => /vbaProject\.bin$/i.test(n));
    const note = hasMacros ? "Das Dokument enthält Makros. Makros werden nie ausgeführt und können im Ergebnis fehlen." : undefined;
    if (names.has("word/document.xml") || [...names].some((n) => /^word\/document\d*\.xml$/.test(n))) return { ok: true, format: "docx", note };
    if (names.has("xl/workbook.xml") || names.has("xl/workbook.bin")) {
      if (names.has("xl/workbook.bin")) return reject("unsupported", "Binäre Excel-Arbeitsmappen (XLSB) werden nicht unterstützt.");
      return { ok: true, format: "xlsx", note };
    }
    if (names.has("ppt/presentation.xml")) return { ok: true, format: "pptx", note };
  }
  return reject("unsupported", "ZIP-Archive werden nicht unterstützt. Erlaubt sind Office-Dokumente (DOCX, XLSX, PPTX, ODT, ODS, ODP).");
}

/** Sheet names of XLSX/ODS files (best effort, for the CSV sheet picker). */
export async function sheetNames(file: string, format: FormatId): Promise<string[] | null> {
  try {
    if (format === "xlsx") {
      const xml = (await readZipEntry(file, "xl/workbook.xml", 5 * 1024 * 1024))?.toString("utf8");
      if (!xml) return null;
      return [...xml.matchAll(/<(?:\w+:)?sheet\b[^>]*\bname="([^"]*)"/g)].map((m) => decodeXml(m[1])).slice(0, 500);
    }
    if (format === "ods") {
      const xml = (await readZipEntry(file, "content.xml", 50 * 1024 * 1024))?.toString("utf8");
      if (!xml) return null;
      return [...xml.matchAll(/<table:table\b[^>]*\btable:name="([^"]*)"/g)].map((m) => decodeXml(m[1])).slice(0, 500);
    }
  } catch {
    return null;
  }
  return null;
}

function decodeXml(s: string): string {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}
