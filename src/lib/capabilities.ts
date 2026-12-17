/**
 * Central capability matrix.
 *
 * Everything the UI offers, the API accepts and the tests exercise is derived from this file.
 * A conversion is only listed when a concrete pipeline with real decoders/encoders exists;
 * each pipeline declares the external binaries it needs (`requires`) so that a missing tool on
 * the worker hides the affected targets instead of failing at run time.
 *
 * This module is imported by both client and server code: keep it free of Node-only imports.
 */

export type Category = "image" | "audio" | "video" | "document" | "pdf" | "link";
export type DocFamily = "text" | "sheet" | "slides";

export type ExternalTool =
  | "ffmpeg"
  | "soffice"
  | "pandoc"
  | "gs"
  | "qpdf"
  | "poppler"
  | "ocrmypdf"
  | "tesseract"
  | "heif-dec"
  | "heif-enc"
  | "magick"
  | "rsvg"
  | "jpegtran"
  | "gifsicle"
  | "yt-dlp";

export const FORMAT_IDS = [
  // images
  "png", "jpg", "webp", "avif", "gif", "heic", "tiff", "bmp", "ico", "svg",
  // audio
  "mp3", "wav", "flac", "aac", "m4a", "ogg", "opus", "aiff", "wma",
  // video
  "mp4", "mov", "mkv", "webm", "avi", "m4v", "mpeg", "ts",
  // documents
  "doc", "docx", "odt", "rtf", "txt", "md", "html",
  "xls", "xlsx", "ods", "csv",
  "ppt", "pptx", "odp",
  // pdf & containers
  "pdf", "zip",
] as const;
export type FormatId = (typeof FORMAT_IDS)[number];

export interface FormatDef {
  id: FormatId;
  label: string;
  category: Exclude<Category, "link"> | "archive";
  family?: DocFamily;
  /** First extension is used for output files. */
  extensions: string[];
  mime: string;
  alpha?: boolean;
  animation?: boolean;
  /** true: always lossless; false: always lossy; "optional": depends on settings/codec */
  lossless?: boolean | "optional";
  /** External tool needed to read this format (beyond the built-in libraries). */
  decodeRequires?: ExternalTool[];
  /** External tool needed to write this format. */
  encodeRequires?: ExternalTool[];
  /** Format can be shown inline as preview in a browser (safe raster/media types only). */
  browserPreview?: "image" | "audio" | "video";
}

const F = (d: FormatDef) => d;

export const FORMATS: Record<FormatId, FormatDef> = {
  png: F({ id: "png", label: "PNG", category: "image", extensions: ["png"], mime: "image/png", alpha: true, lossless: true, browserPreview: "image" }),
  jpg: F({ id: "jpg", label: "JPG", category: "image", extensions: ["jpg", "jpeg", "jfif"], mime: "image/jpeg", lossless: false, browserPreview: "image" }),
  webp: F({ id: "webp", label: "WebP", category: "image", extensions: ["webp"], mime: "image/webp", alpha: true, animation: true, lossless: "optional", browserPreview: "image" }),
  avif: F({ id: "avif", label: "AVIF", category: "image", extensions: ["avif"], mime: "image/avif", alpha: true, lossless: "optional", browserPreview: "image" }),
  gif: F({ id: "gif", label: "GIF", category: "image", extensions: ["gif"], mime: "image/gif", alpha: true, animation: true, lossless: false, browserPreview: "image" }),
  heic: F({ id: "heic", label: "HEIC/HEIF", category: "image", extensions: ["heic", "heif"], mime: "image/heic", alpha: true, lossless: false, decodeRequires: ["heif-dec"], encodeRequires: ["heif-enc"] }),
  tiff: F({ id: "tiff", label: "TIFF", category: "image", extensions: ["tiff", "tif"], mime: "image/tiff", alpha: true, lossless: true }),
  bmp: F({ id: "bmp", label: "BMP", category: "image", extensions: ["bmp"], mime: "image/bmp", lossless: true, decodeRequires: ["magick"], encodeRequires: ["magick"] }),
  ico: F({ id: "ico", label: "ICO", category: "image", extensions: ["ico"], mime: "image/x-icon", alpha: true, lossless: true, decodeRequires: ["magick"], encodeRequires: ["magick"] }),
  svg: F({ id: "svg", label: "SVG", category: "image", extensions: ["svg"], mime: "image/svg+xml", alpha: true, lossless: true }),

  mp3: F({ id: "mp3", label: "MP3", category: "audio", extensions: ["mp3"], mime: "audio/mpeg", lossless: false, browserPreview: "audio" }),
  wav: F({ id: "wav", label: "WAV", category: "audio", extensions: ["wav"], mime: "audio/wav", lossless: true, browserPreview: "audio" }),
  flac: F({ id: "flac", label: "FLAC", category: "audio", extensions: ["flac"], mime: "audio/flac", lossless: true, browserPreview: "audio" }),
  aac: F({ id: "aac", label: "AAC", category: "audio", extensions: ["aac"], mime: "audio/aac", lossless: false, browserPreview: "audio" }),
  m4a: F({ id: "m4a", label: "M4A", category: "audio", extensions: ["m4a"], mime: "audio/mp4", lossless: "optional", browserPreview: "audio" }),
  ogg: F({ id: "ogg", label: "OGG (Vorbis)", category: "audio", extensions: ["ogg", "oga"], mime: "audio/ogg", lossless: false, browserPreview: "audio" }),
  opus: F({ id: "opus", label: "OPUS", category: "audio", extensions: ["opus"], mime: "audio/opus", lossless: false, browserPreview: "audio" }),
  aiff: F({ id: "aiff", label: "AIFF", category: "audio", extensions: ["aiff", "aif"], mime: "audio/aiff", lossless: true }),
  wma: F({ id: "wma", label: "WMA", category: "audio", extensions: ["wma"], mime: "audio/x-ms-wma", lossless: false }),

  mp4: F({ id: "mp4", label: "MP4", category: "video", extensions: ["mp4"], mime: "video/mp4", lossless: false, browserPreview: "video" }),
  mov: F({ id: "mov", label: "MOV", category: "video", extensions: ["mov"], mime: "video/quicktime", lossless: false }),
  mkv: F({ id: "mkv", label: "MKV", category: "video", extensions: ["mkv"], mime: "video/x-matroska", lossless: false }),
  webm: F({ id: "webm", label: "WebM", category: "video", extensions: ["webm"], mime: "video/webm", lossless: false, browserPreview: "video" }),
  avi: F({ id: "avi", label: "AVI", category: "video", extensions: ["avi"], mime: "video/x-msvideo", lossless: false }),
  m4v: F({ id: "m4v", label: "M4V", category: "video", extensions: ["m4v"], mime: "video/x-m4v", lossless: false, browserPreview: "video" }),
  mpeg: F({ id: "mpeg", label: "MPEG", category: "video", extensions: ["mpg", "mpeg"], mime: "video/mpeg", lossless: false }),
  ts: F({ id: "ts", label: "TS", category: "video", extensions: ["ts", "mts", "m2ts"], mime: "video/mp2t", lossless: false }),

  doc: F({ id: "doc", label: "DOC (Word 97–2003)", category: "document", family: "text", extensions: ["doc"], mime: "application/msword", decodeRequires: ["soffice"], encodeRequires: ["soffice"] }),
  docx: F({ id: "docx", label: "DOCX (Word)", category: "document", family: "text", extensions: ["docx"], mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", decodeRequires: ["soffice"], encodeRequires: ["soffice"] }),
  odt: F({ id: "odt", label: "ODT", category: "document", family: "text", extensions: ["odt"], mime: "application/vnd.oasis.opendocument.text", decodeRequires: ["soffice"], encodeRequires: ["soffice"] }),
  rtf: F({ id: "rtf", label: "RTF", category: "document", family: "text", extensions: ["rtf"], mime: "application/rtf", decodeRequires: ["soffice"], encodeRequires: ["soffice"] }),
  txt: F({ id: "txt", label: "TXT", category: "document", family: "text", extensions: ["txt"], mime: "text/plain", decodeRequires: ["soffice"], encodeRequires: ["soffice"] }),
  md: F({ id: "md", label: "Markdown", category: "document", family: "text", extensions: ["md", "markdown"], mime: "text/markdown", decodeRequires: ["pandoc"], encodeRequires: ["pandoc"] }),
  html: F({ id: "html", label: "HTML", category: "document", family: "text", extensions: ["html", "htm"], mime: "text/html", decodeRequires: ["soffice"], encodeRequires: ["soffice"] }),
  xls: F({ id: "xls", label: "XLS (Excel 97–2003)", category: "document", family: "sheet", extensions: ["xls"], mime: "application/vnd.ms-excel", decodeRequires: ["soffice"], encodeRequires: ["soffice"] }),
  xlsx: F({ id: "xlsx", label: "XLSX (Excel)", category: "document", family: "sheet", extensions: ["xlsx"], mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", decodeRequires: ["soffice"], encodeRequires: ["soffice"] }),
  ods: F({ id: "ods", label: "ODS", category: "document", family: "sheet", extensions: ["ods"], mime: "application/vnd.oasis.opendocument.spreadsheet", decodeRequires: ["soffice"], encodeRequires: ["soffice"] }),
  csv: F({ id: "csv", label: "CSV", category: "document", family: "sheet", extensions: ["csv", "tsv"], mime: "text/csv", decodeRequires: ["soffice"], encodeRequires: ["soffice"] }),
  ppt: F({ id: "ppt", label: "PPT (PowerPoint 97–2003)", category: "document", family: "slides", extensions: ["ppt"], mime: "application/vnd.ms-powerpoint", decodeRequires: ["soffice"], encodeRequires: ["soffice"] }),
  pptx: F({ id: "pptx", label: "PPTX (PowerPoint)", category: "document", family: "slides", extensions: ["pptx"], mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation", decodeRequires: ["soffice"], encodeRequires: ["soffice"] }),
  odp: F({ id: "odp", label: "ODP", category: "document", family: "slides", extensions: ["odp"], mime: "application/vnd.oasis.opendocument.presentation", decodeRequires: ["soffice"], encodeRequires: ["soffice"] }),

  pdf: F({ id: "pdf", label: "PDF", category: "pdf", extensions: ["pdf"], mime: "application/pdf" }),
  zip: F({ id: "zip", label: "ZIP", category: "archive", extensions: ["zip"], mime: "application/zip" }),
};

export const IMAGE_FORMATS = ["png", "jpg", "webp", "avif", "gif", "heic", "tiff", "bmp", "ico", "svg"] as const satisfies readonly FormatId[];
export const RASTER_TARGETS = ["png", "jpg", "webp", "avif", "gif", "heic", "tiff", "bmp", "ico"] as const satisfies readonly FormatId[];
export const AUDIO_FORMATS = ["mp3", "wav", "flac", "aac", "m4a", "ogg", "opus", "aiff", "wma"] as const satisfies readonly FormatId[];
export const VIDEO_FORMATS = ["mp4", "mov", "mkv", "webm", "avi", "m4v", "mpeg", "ts"] as const satisfies readonly FormatId[];
export const TEXT_DOC_FORMATS = ["doc", "docx", "odt", "rtf", "txt", "md", "html"] as const satisfies readonly FormatId[];
export const SHEET_FORMATS = ["xls", "xlsx", "ods", "csv"] as const satisfies readonly FormatId[];
export const SLIDE_FORMATS = ["ppt", "pptx", "odp"] as const satisfies readonly FormatId[];

/** Formats an uploaded file may be detected as. */
export const INPUT_FORMATS: FormatId[] = FORMAT_IDS.filter((f) => f !== "zip");

// ---------------------------------------------------------------------------
// Conversion pipelines
// ---------------------------------------------------------------------------

export type PipelineId =
  | "image.raster" // sharp/libvips (+ heif/magick adapters)
  | "image.svg-raster" // sanitised SVG rasterised by libvips/librsvg
  | "image.svg-pdf" // sanitised SVG → vector PDF via rsvg-convert
  | "image.pdf" // raster image → PDF (pdf-lib, no recompression for JPG/PNG)
  | "audio.ffmpeg"
  | "video.ffmpeg" // remux when possible, otherwise transcode
  | "video.audio" // extract audio track
  | "video.gif"
  | "video.frames"
  | "doc.office" // LibreOffice headless
  | "doc.pandoc" // Markdown in/out (pandoc --sandbox), LibreOffice for the rest of the chain
  | "doc.sheet-csv" // LibreOffice with CSV filter options
  | "doc.slides-images" // LibreOffice → PDF → poppler rasterisation
  | "pdf.images" // poppler pdftocairo
  | "pdf.text" // poppler pdftotext
  | "pdf.office"; // LibreOffice PDF import (layout) or text reflow

export interface ConversionDef {
  from: FormatId;
  to: FormatId;
  pipeline: PipelineId;
  requires: ExternalTool[];
  /** Target output is lossy (re-encoding with loss is possible/likely). */
  lossy: boolean;
  /** User-facing notes about limitations; shown before conversion. */
  notes: string[];
  /** Result is a ZIP of several files (e.g. one image per page). */
  multiOutput?: boolean;
  /** Same format in and out: only meaningful with edit options (resize, crop, trim …). */
  sameFormat?: boolean;
}

const uniq = <T,>(a: T[]) => Array.from(new Set(a));

function imageNotes(from: FormatId, to: FormatId): string[] {
  const s = FORMATS[from];
  const t = FORMATS[to];
  const notes: string[] = [];
  if (from === "svg" && to !== "pdf") notes.push("SVG wird gerastert: Das Ergebnis ist ein Pixelbild, keine Vektorgrafik.");
  if (s.animation && !t.animation) notes.push("Bei animierten Bildern wird nur das erste Einzelbild übernommen.");
  if (s.alpha && !t.alpha && to !== "pdf") notes.push("Das Zielformat unterstützt keine Transparenz: Transparente Bereiche erhalten die gewählte Hintergrundfarbe.");
  if (to === "gif") notes.push("GIF ist auf 256 Farben pro Bild beschränkt; feine Farbverläufe können leiden. Halbtransparenz wird zu voller Transparenz oder Deckkraft.");
  if (to === "ico") notes.push("Es wird ein Symbol mit den Grössen 16, 32, 48, 64, 128 und 256 px erzeugt (quadratisch eingepasst).");
  if (t.lossless === false || to === "avif" || to === "webp") {
    if (to === "webp") notes.push("WebP wird bei verlustfreien Quellen verlustfrei gespeichert, sonst in hoher Qualität verlustbehaftet.");
    else if (to !== "gif") notes.push(`${t.label} ist ein verlustbehaftetes Format; es wird eine hohe Qualitätsstufe verwendet.`);
  }
  if (to === "heic") notes.push("HEIC wird nicht von allen Programmen und Browsern geöffnet.");
  if (to === "bmp") notes.push("BMP ist unkomprimiert; die Datei wird sehr gross.");
  return notes;
}

const AUDIO_NOTES: Partial<Record<FormatId, string>> = {
  mp3: "MP3 ist verlustbehaftet; Standard ist höchste VBR-Qualität (V0).",
  aac: "AAC als rohe ADTS-Datei kann keine Metadaten oder Cover speichern; für Metadaten M4A wählen.",
  m4a: "M4A wird mit AAC (256 kbit/s) erzeugt; optional verlustfrei mit ALAC.",
  ogg: "OGG Vorbis ist verlustbehaftet (Qualitätsstufe 8).",
  opus: "OPUS ist verlustbehaftet (192 kbit/s, 48 kHz).",
  wma: "WMA ist verlustbehaftet (WMA v2, 192 kbit/s); Metadaten werden soweit möglich übernommen.",
  wav: "WAV ist unkomprimiert; Metadaten werden nur eingeschränkt unterstützt.",
  aiff: "AIFF ist unkomprimiert; Metadaten werden nur eingeschränkt unterstützt.",
};

function audioNotes(from: FormatId, to: FormatId): string[] {
  const notes: string[] = [];
  const t = FORMATS[to];
  if (AUDIO_NOTES[to]) notes.push(AUDIO_NOTES[to]!);
  if (FORMATS[from].lossless === false && t.lossless === true) {
    notes.push("Ein verlustfreies Zielformat stellt verlorene Qualität der Quelle nicht wieder her, die Datei wird nur grösser.");
  }
  return notes;
}

const VIDEO_TARGET_NOTES: Partial<Record<FormatId, string>> = {
  mp4: "Wenn Video- und Audiocodec kompatibel sind (H.264/H.265/AV1 + AAC/MP3/Opus), wird ohne Neukodierung umgepackt. Sonst H.264 (CRF 18) + AAC.",
  m4v: "Wie MP4: Umpacken ohne Neukodierung wenn möglich, sonst H.264 + AAC.",
  mov: "Umpacken ohne Neukodierung wenn möglich, sonst H.264 + AAC.",
  mkv: "MKV nimmt fast alle Codecs auf – meist reines Umpacken ohne Qualitätsverlust.",
  webm: "WebM erlaubt nur VP8/VP9/AV1 + Opus/Vorbis. Sonst wird zu VP9 + Opus neu kodiert (langsamer).",
  avi: "AVI ist ein älteres Format: MPEG-4 Part 2 (Xvid) + MP3 bei Neukodierung; Untertitel und Kapitel gehen verloren.",
  mpeg: "MPEG-PS verwendet MPEG-2 Video + MP2 Audio (Neukodierung, hohe Bitrate).",
  ts: "MPEG-TS: Umpacken für H.264/H.265 + AAC/MP3/AC-3, sonst H.264 + AAC.",
};

function videoNotes(_from: FormatId, to: FormatId): string[] {
  const notes: string[] = [];
  if (VIDEO_TARGET_NOTES[to]) notes.push(VIDEO_TARGET_NOTES[to]!);
  if (to !== "mkv") notes.push("Untertitelspuren werden nur übernommen, wenn das Zielformat sie unterstützt.");
  return notes;
}

const DOC_PAIR_NOTES = (from: FormatId, to: FormatId): string[] => {
  const n: string[] = [];
  if (to === "txt") n.push("Nur Text: Formatierung, Bilder und Tabellenlayout gehen verloren.");
  if (to === "md") n.push("Markdown enthält nur Grundformatierung (Überschriften, Listen, Tabellen, Links); Layout und eingebettete Bilder gehen verloren.");
  if (to === "html" && from !== "md") n.push("Eingebettete Bilder werden nicht mitgeliefert; nur die HTML-Datei wird erzeugt.");
  if (to === "rtf") n.push("RTF unterstützt nicht alle modernen Formatierungen.");
  if (from === "html") n.push("Externe Ressourcen (Bilder, Stylesheets aus dem Internet) werden aus Sicherheitsgründen nicht geladen.");
  if (["doc", "xls", "ppt"].includes(to)) n.push("Altes Binärformat: Manche neueren Funktionen können verloren gehen.");
  if (["docx", "xlsx", "pptx", "doc", "xls", "ppt"].includes(to) && ["odt", "ods", "odp"].includes(from)) n.push("Kleinere Layoutabweichungen zwischen LibreOffice- und Microsoft-Formaten sind möglich.");
  if (["odt", "ods", "odp"].includes(to) && ["docx", "xlsx", "pptx", "doc", "xls", "ppt"].includes(from)) n.push("Kleinere Layoutabweichungen zwischen Microsoft- und LibreOffice-Formaten sind möglich.");
  if (to === "csv") n.push("CSV enthält nur die Werte eines Tabellenblatts (oder alle Blätter als ZIP); Formeln, Formatierung und Diagramme gehen verloren.");
  if (from === "csv") n.push("Trennzeichen und Zeichencodierung der CSV-Datei können in den erweiterten Einstellungen festgelegt werden.");
  if (to === "pdf") n.push("Die Darstellung entspricht dem LibreOffice-Rendering; fehlende Schriftarten werden ersetzt.");
  if (["xls", "xlsx", "ods", "doc", "docx", "odt", "ppt", "pptx", "odp"].includes(from)) n.push("Makros werden nie ausgeführt.");
  return n;
};

/** Formats pandoc reads/writes directly in the Markdown pipeline. */
export const PANDOC_READS: FormatId[] = ["docx", "odt", "html"];
export const PANDOC_WRITES: FormatId[] = ["odt", "html", "txt", "rtf"];

function buildConversions(): ConversionDef[] {
  const out: ConversionDef[] = [];
  const push = (c: ConversionDef) => out.push({ ...c, requires: uniq(c.requires) });

  // Images ↔ images
  for (const from of IMAGE_FORMATS) {
    for (const to of RASTER_TARGETS) {
      if (from === to) {
        push({
          from, to, pipeline: "image.raster", requires: [...(FORMATS[from].decodeRequires ?? []), ...(FORMATS[to].encodeRequires ?? [])],
          lossy: FORMATS[to].lossless !== true, sameFormat: true,
          notes: ["Gleiches Format: zum Skalieren, Zuschneiden oder Drehen."],
        });
        continue;
      }
      const requires: ExternalTool[] = [...(FORMATS[from].decodeRequires ?? []), ...(FORMATS[to].encodeRequires ?? [])];
      push({
        from, to,
        pipeline: from === "svg" ? "image.svg-raster" : "image.raster",
        requires,
        lossy: FORMATS[to].lossless !== true || to === "gif",
        notes: imageNotes(from, to),
      });
    }
    // Image → PDF
    push({
      from, to: "pdf",
      pipeline: from === "svg" ? "image.svg-pdf" : "image.pdf",
      requires: from === "svg" ? ["rsvg"] : [...(FORMATS[from].decodeRequires ?? [])],
      lossy: false,
      notes: from === "svg"
        ? ["SVG wird als Vektor-PDF ausgegeben; externe Verweise werden aus Sicherheitsgründen entfernt."]
        : ["JPG und PNG werden ohne Neukodierung eingebettet; andere Formate verlustfrei als PNG."],
    });
  }

  // Audio ↔ audio
  for (const from of AUDIO_FORMATS) {
    for (const to of AUDIO_FORMATS) {
      if (from === to) {
        push({ from, to, pipeline: "audio.ffmpeg", requires: ["ffmpeg"], lossy: false, sameFormat: true, notes: ["Gleiches Format: zum Zuschneiden oder Ändern von Kanälen/Abtastrate. Ohne Änderungen wird verlustfrei kopiert."] });
        continue;
      }
      push({ from, to, pipeline: "audio.ffmpeg", requires: ["ffmpeg"], lossy: FORMATS[to].lossless === false, notes: audioNotes(from, to) });
    }
  }

  // Video ↔ video, video → audio / gif / frames
  for (const from of VIDEO_FORMATS) {
    for (const to of VIDEO_FORMATS) {
      if (from === to) {
        push({ from, to, pipeline: "video.ffmpeg", requires: ["ffmpeg"], lossy: false, sameFormat: true, notes: ["Gleiches Format: zum Zuschneiden, Ändern der Auflösung oder Entfernen des Tons. Ohne Neukodierung wenn möglich."] });
        continue;
      }
      push({ from, to, pipeline: "video.ffmpeg", requires: ["ffmpeg"], lossy: true, notes: videoNotes(from, to) });
    }
    for (const to of AUDIO_FORMATS) {
      push({
        from, to, pipeline: "video.audio", requires: ["ffmpeg"], lossy: FORMATS[to].lossless === false,
        notes: ["Die erste Audiospur wird extrahiert. Passt der Codec zum Zielformat, wird ohne Neukodierung kopiert.", ...(AUDIO_NOTES[to] ? [AUDIO_NOTES[to]!] : [])],
      });
    }
    push({
      from, to: "gif", pipeline: "video.gif", requires: ["ffmpeg"], lossy: true,
      notes: ["GIF ist auf 256 Farben beschränkt und hat keinen Ton. Standard: 12 Bilder/s, 480 px breit, max. 30 Sekunden."],
    });
    for (const to of ["jpg", "png"] as const) {
      push({
        from, to, pipeline: "video.frames", requires: ["ffmpeg"], lossy: to === "jpg",
        notes: ["Ein Einzelbild zu einem Zeitpunkt oder eine Bildserie in einem Intervall (als ZIP)."],
      });
    }
  }

  // Text documents
  for (const from of TEXT_DOC_FORMATS) {
    for (const to of [...TEXT_DOC_FORMATS, "pdf"] as FormatId[]) {
      if (from === to) continue;
      const usesPandoc = from === "md" || to === "md";
      const requires: ExternalTool[] = usesPandoc ? ["pandoc"] : ["soffice"];
      // Markdown routes through pandoc; formats pandoc cannot read/write directly go via LibreOffice (DOCX).
      if (to === "md" && !PANDOC_READS.includes(from)) requires.push("soffice");
      if (from === "md" && !PANDOC_WRITES.includes(to)) requires.push("soffice");
      push({ from, to, pipeline: usesPandoc ? "doc.pandoc" : "doc.office", requires, lossy: false, notes: DOC_PAIR_NOTES(from, to) });
    }
  }
  // Spreadsheets
  for (const from of SHEET_FORMATS) {
    for (const to of [...SHEET_FORMATS, "pdf"] as FormatId[]) {
      if (from === to) continue;
      push({
        from, to,
        pipeline: from === "csv" || to === "csv" ? "doc.sheet-csv" : "doc.office",
        requires: ["soffice"], lossy: false, notes: DOC_PAIR_NOTES(from, to),
        multiOutput: false,
      });
    }
  }
  // Presentations
  for (const from of SLIDE_FORMATS) {
    for (const to of [...SLIDE_FORMATS, "pdf"] as FormatId[]) {
      if (from === to) continue;
      push({ from, to, pipeline: "doc.office", requires: ["soffice"], lossy: false, notes: DOC_PAIR_NOTES(from, to) });
    }
    for (const to of ["png", "jpg"] as const) {
      push({
        from, to, pipeline: "doc.slides-images", requires: ["soffice", "poppler"], lossy: to === "jpg", multiOutput: true,
        notes: ["Jede Folie wird als einzelnes Bild exportiert (ZIP). Animationen und Übergänge gehen verloren.", "Makros werden nie ausgeführt."],
      });
    }
  }
  // PDF → images / text / editable
  for (const to of ["png", "jpg", "tiff"] as const) {
    push({
      from: "pdf", to, pipeline: "pdf.images", requires: ["poppler", "qpdf"], lossy: to === "jpg", multiOutput: true,
      notes: ["Jede Seite wird als Bild exportiert (bei mehreren Seiten als ZIP). Standard: 150 dpi."],
    });
  }
  push({
    from: "pdf", to: "txt", pipeline: "pdf.text", requires: ["poppler", "qpdf"], lossy: false,
    notes: ["Extrahiert den eingebetteten Text. Gescannte Seiten ohne Textebene benötigen OCR (Werkzeug «PDF-Texterkennung»)."],
  });
  for (const to of ["docx", "odt", "rtf"] as const) {
    push({
      from: "pdf", to, pipeline: "pdf.office", requires: ["soffice", "poppler", "qpdf"], lossy: false,
      notes: [
        "PDF ist ein Druckformat: Die Layouttreue ist begrenzt. Modus «Layout» setzt Textfelder frei positioniert, Modus «Fliesstext» liefert gut bearbeitbaren Text ohne Layout.",
        "Gescannte PDFs zuerst mit der Texterkennung (OCR) verarbeiten, oder OCR in den Optionen aktivieren.",
      ],
    });
  }
  return out;
}

export const CONVERSIONS: ConversionDef[] = buildConversions();

const CONVERSION_INDEX = new Map<string, ConversionDef>(CONVERSIONS.map((c) => [`${c.from}>${c.to}`, c]));

export function getConversion(from: FormatId, to: FormatId): ConversionDef | undefined {
  return CONVERSION_INDEX.get(`${from}>${to}`);
}

/** Tools available on the workers. `null` = unknown (treated as available). */
export type ToolAvailability = Partial<Record<ExternalTool, boolean>> | null;

export function isAvailable(requires: ExternalTool[], tools: ToolAvailability): boolean {
  if (!tools) return true;
  return requires.every((t) => tools[t] !== false);
}

export function conversionTargets(from: FormatId, tools: ToolAvailability = null, filter?: (c: ConversionDef) => boolean): ConversionDef[] {
  return CONVERSIONS.filter((c) => c.from === from && isAvailable(c.requires, tools) && (!filter || filter(c)));
}

// ---------------------------------------------------------------------------
// Compression
// ---------------------------------------------------------------------------

export type CompressPreset = "best" | "balanced" | "smallest";

export const COMPRESS_PRESETS: { id: CompressPreset; label: string; description: string }[] = [
  { id: "best", label: "Beste Qualität", description: "Zuerst verlustfrei. Nur wenn das kaum etwas bringt, sehr schonende verlustbehaftete Optimierung (wird im Ergebnis ausgewiesen)." },
  { id: "balanced", label: "Ausgewogen", description: "Spürbar kleinere Dateien bei guter Qualität (verlustbehaftet)." },
  { id: "smallest", label: "Kleinste Datei", description: "Maximale Verkleinerung; sichtbare/hörbare Qualitätseinbussen möglich." },
];

export interface CompressionDef {
  format: FormatId;
  requires: ExternalTool[];
  /** What the lossless stage does, shown to the user. */
  losslessStep: string;
  /** What lossy stages do. */
  lossyStep: string;
}

const C = (format: FormatId, requires: ExternalTool[], losslessStep: string, lossyStep: string): CompressionDef => ({ format, requires, losslessStep, lossyStep });

export const COMPRESSIONS: CompressionDef[] = [
  C("png", [], "Verlustfreie Neukomprimierung (maximale Kompression).", "Farbreduktion auf eine optimierte Palette (Quantisierung)."),
  C("jpg", ["jpegtran"], "Verlustfreie Huffman-Optimierung (jpegtran), Metadaten bleiben.", "Neukodierung mit mozjpeg in geringerer Qualität."),
  C("webp", [], "Verlustfreie Neukodierung, falls die Quelle verlustfrei ist.", "Neukodierung mit geringerer Qualität."),
  C("avif", [], "Keine verlustfreie Optimierung möglich.", "Neukodierung mit geringerer Qualität."),
  C("gif", ["gifsicle"], "Verlustfreie Optimierung (gifsicle -O3), Animation bleibt.", "Farbreduktion und verlustbehaftete LZW-Optimierung."),
  C("tiff", [], "Verlustfreie Kompression (Deflate).", "JPEG-Kompression innerhalb der TIFF-Datei."),
  C("heic", ["heif-dec", "heif-enc"], "Keine verlustfreie Optimierung möglich.", "Neukodierung mit geringerer Qualität."),
  C("bmp", ["magick"], "BMP kann nicht sinnvoll komprimiert werden (verlustfreie RLE nur für 8 bit).", "–"),

  C("mp3", ["ffmpeg"], "Entfernen eingebetteter Bild-Duplikate nicht nötig – Audio bleibt unverändert.", "Neukodierung mit geringerer Bitrate."),
  C("wav", ["ffmpeg"], "WAV ist unkomprimiert und lässt sich verlustfrei nur als FLAC verkleinern (Option).", "Reduktion auf 16 bit / 44,1 kHz."),
  C("flac", ["ffmpeg"], "Neukodierung mit höchster FLAC-Kompressionsstufe (verlustfrei).", "Reduktion auf 16 bit / 44,1 kHz (bleibt FLAC)."),
  C("aac", ["ffmpeg"], "Keine verlustfreie Optimierung möglich.", "Neukodierung mit geringerer Bitrate."),
  C("m4a", ["ffmpeg"], "Umpacken mit optimierter Struktur.", "Neukodierung mit geringerer Bitrate."),
  C("ogg", ["ffmpeg"], "Keine verlustfreie Optimierung möglich.", "Neukodierung mit geringerer Qualität."),
  C("opus", ["ffmpeg"], "Keine verlustfreie Optimierung möglich.", "Neukodierung mit geringerer Bitrate."),
  C("aiff", ["ffmpeg"], "AIFF ist unkomprimiert; verlustfrei nur als FLAC verkleinerbar (Option).", "Reduktion auf 16 bit / 44,1 kHz."),
  C("wma", ["ffmpeg"], "Keine verlustfreie Optimierung möglich.", "Neukodierung mit geringerer Bitrate."),

  ...VIDEO_FORMATS.map((f) => C(f, ["ffmpeg"], "Umpacken ohne Neukodierung (entfernt Overhead, Faststart).", "Neukodierung (H.264/VP9) mit höherem CRF-Wert, optional geringerer Auflösung.")),

  C("pdf", ["qpdf", "gs"], "Verlustfreie Struktur-Optimierung (Objekt-Streams, Neukomprimierung).", "Bilder werden neu abgetastet und als JPEG komprimiert (Ghostscript)."),
  C("docx", [], "ZIP-Container und PNG-Bilder werden verlustfrei neu komprimiert.", "Eingebettete Bilder werden verkleinert/neu kodiert – Text, Formeln und Struktur bleiben unverändert."),
  C("xlsx", [], "ZIP-Container und PNG-Bilder werden verlustfrei neu komprimiert.", "Eingebettete Bilder werden verkleinert/neu kodiert – Zellen, Formeln und Struktur bleiben unverändert."),
  C("pptx", [], "ZIP-Container und PNG-Bilder werden verlustfrei neu komprimiert.", "Eingebettete Bilder werden verkleinert/neu kodiert – Folien und Struktur bleiben unverändert."),
  C("odt", [], "ZIP-Container und PNG-Bilder werden verlustfrei neu komprimiert.", "Eingebettete Bilder werden verkleinert/neu kodiert – Inhalt bleibt unverändert."),
  C("ods", [], "ZIP-Container und PNG-Bilder werden verlustfrei neu komprimiert.", "Eingebettete Bilder werden verkleinert/neu kodiert – Inhalt bleibt unverändert."),
  C("odp", [], "ZIP-Container und PNG-Bilder werden verlustfrei neu komprimiert.", "Eingebettete Bilder werden verkleinert/neu kodiert – Inhalt bleibt unverändert."),
];

export function getCompression(format: FormatId): CompressionDef | undefined {
  return COMPRESSIONS.find((c) => c.format === format);
}

// ---------------------------------------------------------------------------
// PDF operations
// ---------------------------------------------------------------------------

export type JobTool =
  | "convert"
  | "compress"
  | "images_to_pdf"
  | "pdf_merge"
  | "pdf_split"
  | "pdf_edit"
  | "pdf_ocr"
  | "pdf_thumbs"
  | "audio_join"
  | "link_download";

export const JOB_TOOL_REQUIRES: Record<JobTool, ExternalTool[]> = {
  convert: [],
  compress: [],
  images_to_pdf: [],
  pdf_merge: ["qpdf"],
  pdf_split: ["qpdf"],
  pdf_edit: ["qpdf"],
  pdf_ocr: ["ocrmypdf", "tesseract", "qpdf"],
  pdf_thumbs: ["poppler", "qpdf"],
  audio_join: ["ffmpeg"],
  link_download: [], // YouTube additionally needs yt-dlp (checked per source)
};

/** Inputs accepted by OCR: PDFs and raster images. */
export const OCR_INPUTS: FormatId[] = ["pdf", "png", "jpg", "tiff", "webp", "bmp", "gif", "heic"];
export const OCR_OUTPUTS = ["pdf", "txt", "docx"] as const;

// ---------------------------------------------------------------------------
// Link sources
// ---------------------------------------------------------------------------

export interface LinkSourceDef {
  id: "youtube" | "direct";
  label: string;
  hosts: string[];
  description: string;
  limitations: string[];
}

export const LINK_SOURCES: LinkSourceDef[] = [
  {
    id: "youtube",
    label: "YouTube",
    hosts: ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"],
    description: "Öffentliche Einzelvideos als MP4 (beste verfügbare Qualität) oder als MP3.",
    limitations: [
      "Nur öffentliche, frei zugängliche Einzelvideos – keine Playlists, Livestreams, privaten, altersbeschränkten oder kostenpflichtigen Inhalte.",
      "Kein Login, keine Cookies, keine Umgehung von DRM oder Zugriffsbeschränkungen.",
      "YouTube blockiert Downloads aus Rechenzentren zeitweise («Bestätige, dass du kein Bot bist»). Dann schlägt der Auftrag mit einer verständlichen Meldung fehl.",
      "Laut den YouTube-Nutzungsbedingungen ist das Herunterladen nur erlaubt, wenn YouTube dies anbietet oder die Rechteinhaber zugestimmt haben (z. B. eigene oder frei lizenzierte Videos). Die Verantwortung liegt bei Ihnen.",
    ],
  },
  {
    id: "direct",
    label: "Direkte Datei-Links",
    hosts: [],
    description: "Öffentlich erreichbare HTTPS-Links direkt auf eine Bild-, Audio-, Video-, PDF- oder Office-Datei.",
    limitations: [
      "Nur HTTPS auf öffentliche Adressen; interne Netze und Weiterleitungen dorthin werden blockiert.",
      "Keine Webseiten, keine Logins; der Inhalt wird nach dem Download wie ein Upload geprüft.",
    ],
  },
];

export function linkSourceFor(url: URL): LinkSourceDef {
  const host = url.hostname.toLowerCase();
  const yt = LINK_SOURCES[0];
  if (yt.hosts.includes(host)) return yt;
  return LINK_SOURCES[1];
}

// ---------------------------------------------------------------------------
// Helpers for extensions
// ---------------------------------------------------------------------------

const EXT_INDEX = new Map<string, FormatId>();
for (const f of Object.values(FORMATS)) for (const e of f.extensions) if (!EXT_INDEX.has(e)) EXT_INDEX.set(e, f.id);

export function formatFromExtension(name: string): FormatId | undefined {
  const m = /\.([a-z0-9]+)$/i.exec(name);
  return m ? EXT_INDEX.get(m[1].toLowerCase()) : undefined;
}

export function outputExtension(id: FormatId): string {
  return FORMATS[id].extensions[0];
}

export function categoryOf(id: FormatId): Category {
  const c = FORMATS[id].category;
  return c === "archive" ? "document" : c;
}

export const CATEGORY_LABELS: Record<Category, string> = {
  image: "Bilder",
  audio: "Audio",
  video: "Video",
  document: "Dokumente",
  pdf: "PDF",
  link: "Links",
};
