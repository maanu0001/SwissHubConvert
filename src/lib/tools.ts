/**
 * Tool catalogue for the UI (home page, categories, search). Each tool maps onto a job tool and,
 * for conversions, filters the capability matrix – it never introduces conversions of its own.
 */
import {
  AUDIO_FORMATS, IMAGE_FORMATS, SHEET_FORMATS, SLIDE_FORMATS, TEXT_DOC_FORMATS, VIDEO_FORMATS,
  type Category, type FormatId, type JobTool, COMPRESSIONS, OCR_INPUTS, INPUT_FORMATS,
} from "./capabilities";

export interface ToolDef {
  slug: string;
  title: string;
  short: string;
  description: string;
  category: Category;
  tool: JobTool;
  /** Accepted input formats (detected by content). */
  sources: readonly FormatId[];
  /** Restrict selectable targets. */
  targets?: readonly FormatId[];
  defaultTarget?: FormatId;
  /** Show same-format target (edit only). */
  allowSame?: boolean;
  /** Focus of the options panel. */
  focus?: "edit" | "trim" | "gif" | "frames" | "resolution";
  keywords: string[];
  quick?: boolean;
  multi?: boolean;
}

const RASTER_IMG = IMAGE_FORMATS;
const DOCS = [...TEXT_DOC_FORMATS, ...SHEET_FORMATS, ...SLIDE_FORMATS] as FormatId[];
const OFFICE_COMPRESS = COMPRESSIONS.filter((c) => ["docx", "xlsx", "pptx", "odt", "ods", "odp"].includes(c.format)).map((c) => c.format);

export const TOOLS: ToolDef[] = [
  // --- quick tools (home page) ---
  { slug: "bilder-umwandeln", title: "JPG, PNG, WebP umwandeln", short: "Bilder umwandeln", description: "Bilder zwischen JPG, PNG, WebP, AVIF, GIF, HEIC, TIFF, BMP und ICO umwandeln – mit Skalieren, Zuschneiden und Drehen.", category: "image", tool: "convert", sources: RASTER_IMG, keywords: ["jpg", "jpeg", "png", "webp", "avif", "heic", "gif", "tiff", "bmp", "ico", "svg", "bild", "foto", "konvertieren"], quick: true },
  { slug: "bilder-zu-pdf", title: "Bilder zu PDF", short: "Bilder zu PDF", description: "Mehrere Bilder zu einer PDF zusammenstellen. Reihenfolge per Drag-and-drop festlegen.", category: "pdf", tool: "images_to_pdf", sources: IMAGE_FORMATS, keywords: ["jpg zu pdf", "png zu pdf", "foto pdf", "scan"], quick: true, multi: true },
  { slug: "pdf-zu-jpg", title: "PDF zu JPG", short: "PDF zu JPG", description: "Jede PDF-Seite als JPG-Bild exportieren (mehrere Seiten als ZIP).", category: "pdf", tool: "convert", sources: ["pdf"], targets: ["jpg", "png", "tiff"], defaultTarget: "jpg", keywords: ["pdf bild", "pdf png", "seiten exportieren"], quick: true },
  { slug: "pdf-komprimieren", title: "PDF komprimieren", short: "PDF verkleinern", description: "PDF-Dateien verkleinern – zuerst verlustfrei, auf Wunsch mit Bildoptimierung.", category: "pdf", tool: "compress", sources: ["pdf"], keywords: ["pdf verkleinern", "pdf kleiner", "pdf grösse"], quick: true },
  { slug: "pdf-zusammenfuegen", title: "PDF zusammenfügen", short: "PDFs zusammenfügen", description: "Mehrere PDF-Dateien in gewünschter Reihenfolge zu einer PDF verbinden.", category: "pdf", tool: "pdf_merge", sources: ["pdf"], keywords: ["pdf verbinden", "pdf merge", "kombinieren"], multi: true },
  { slug: "word-zu-pdf", title: "Word zu PDF", short: "Word zu PDF", description: "DOCX, DOC, ODT und RTF als PDF speichern.", category: "document", tool: "convert", sources: ["docx", "doc", "odt", "rtf"], targets: ["pdf"], defaultTarget: "pdf", keywords: ["docx pdf", "doc pdf", "word", "odt pdf"], quick: true },
  { slug: "video-zu-mp4", title: "Video zu MP4", short: "Video zu MP4", description: "Videos in MP4 umwandeln – ohne Neukodierung, wenn die Codecs passen.", category: "video", tool: "convert", sources: VIDEO_FORMATS, targets: ["mp4"], defaultTarget: "mp4", keywords: ["mov mp4", "mkv mp4", "avi mp4", "webm mp4"], quick: true },
  { slug: "video-zu-mp3", title: "Video zu MP3", short: "Video zu MP3", description: "Die Tonspur eines Videos als MP3 speichern.", category: "video", tool: "convert", sources: VIDEO_FORMATS, targets: ["mp3"], defaultTarget: "mp3", keywords: ["audio extrahieren", "ton aus video", "mp4 mp3"], quick: true },
  { slug: "wav-zu-mp3", title: "WAV zu MP3", short: "WAV zu MP3", description: "WAV-Dateien in MP3 in höchster Qualität umwandeln.", category: "audio", tool: "convert", sources: ["wav"], targets: ["mp3"], defaultTarget: "mp3", keywords: ["wav mp3", "audio"] },
  { slug: "video-komprimieren", title: "Video komprimieren", short: "Video verkleinern", description: "Videos verkleinern – zuerst ohne Qualitätsverlust, dann mit wählbarer Stufe.", category: "video", tool: "compress", sources: VIDEO_FORMATS, keywords: ["video verkleinern", "mp4 kleiner"], quick: true },

  // --- images ---
  { slug: "bild-bearbeiten", title: "Bild skalieren, zuschneiden, drehen", short: "Bild bearbeiten", description: "Grösse ändern, auf ein Seitenverhältnis zuschneiden oder drehen – im gleichen oder einem anderen Format.", category: "image", tool: "convert", sources: IMAGE_FORMATS, allowSame: true, focus: "edit", keywords: ["skalieren", "grösse ändern", "zuschneiden", "drehen", "spiegeln", "resize", "crop"] },
  { slug: "bild-komprimieren", title: "Bild komprimieren", short: "Bild verkleinern", description: "JPG, PNG, WebP, AVIF, GIF, TIFF und HEIC verkleinern.", category: "image", tool: "compress", sources: ["png", "jpg", "webp", "avif", "gif", "tiff", "heic", "bmp"], keywords: ["bild verkleinern", "jpg komprimieren", "png komprimieren"] },
  { slug: "svg-umwandeln", title: "SVG zu PNG/JPG/PDF", short: "SVG umwandeln", description: "SVG-Grafiken sicher rastern oder als Vektor-PDF speichern.", category: "image", tool: "convert", sources: ["svg"], keywords: ["svg png", "svg pdf", "vektor"] },
  { slug: "heic-zu-jpg", title: "HEIC zu JPG", short: "HEIC zu JPG", description: "iPhone-Fotos (HEIC/HEIF) in JPG umwandeln.", category: "image", tool: "convert", sources: ["heic"], defaultTarget: "jpg", keywords: ["iphone", "heif", "heic jpg"] },

  // --- audio ---
  { slug: "audio-umwandeln", title: "Audio umwandeln", short: "Audio umwandeln", description: "MP3, WAV, FLAC, AAC, M4A, OGG, OPUS, AIFF und WMA umwandeln. Bitrate, Abtastrate und Kanäle optional.", category: "audio", tool: "convert", sources: AUDIO_FORMATS, keywords: ["mp3", "wav", "flac", "aac", "m4a", "ogg", "opus", "aiff", "wma", "musik"] },
  { slug: "audio-editor", title: "Audio-Editor: schneiden & zusammenfügen", short: "Audio-Editor", description: "Mehrere Dateien auf einer Spur wie in Audacity: schneiden, Teile frei verschieben, duplizieren, löschen, überblenden und die Lautstärke anpassen – gespeichert als eine Datei.", category: "audio", tool: "audio_join", sources: [...AUDIO_FORMATS, ...VIDEO_FORMATS], targets: AUDIO_FORMATS, defaultTarget: "mp3", multi: true, quick: true, keywords: ["audio schneiden", "zusammenfügen", "mp3 verbinden", "anordnen", "überblenden", "fade", "lautstärke", "editor", "podcast", "wellenform"] },
  { slug: "audio-zuschneiden", title: "Audio schneiden", short: "Audio schneiden", description: "Schneiden, Teile frei verschieben, duplizieren und löschen – wie in einem Audio-Editor.", category: "audio", tool: "convert", sources: AUDIO_FORMATS, allowSame: true, focus: "trim", keywords: ["schneiden", "kürzen", "trim"] },
  { slug: "audio-komprimieren", title: "Audio komprimieren", short: "Audio verkleinern", description: "Audiodateien verkleinern; WAV/AIFF verlustfrei als FLAC.", category: "audio", tool: "compress", sources: AUDIO_FORMATS, keywords: ["mp3 verkleinern", "audio kleiner"] },
  { slug: "audio-aus-video", title: "Audio aus Video extrahieren", short: "Audio extrahieren", description: "Tonspur eines Videos als MP3, WAV, FLAC, M4A, OGG oder OPUS speichern – wenn möglich ohne Neukodierung.", category: "audio", tool: "convert", sources: VIDEO_FORMATS, targets: AUDIO_FORMATS, keywords: ["video ton", "extrahieren"] },

  // --- video ---
  { slug: "video-umwandeln", title: "Video umwandeln", short: "Video umwandeln", description: "Zwischen MP4, MOV, MKV, WebM, AVI, M4V, MPEG und TS umwandeln – ohne Neukodierung, wenn möglich.", category: "video", tool: "convert", sources: VIDEO_FORMATS, targets: VIDEO_FORMATS, keywords: ["mov", "mkv", "webm", "avi", "mpeg", "ts", "konvertieren"] },
  { slug: "video-zuschneiden", title: "Video schneiden & Auflösung ändern", short: "Video schneiden", description: "Video schneiden, Teile frei verschieben, duplizieren und löschen, Auflösung verkleinern oder Ton entfernen.", category: "video", tool: "convert", sources: VIDEO_FORMATS, targets: VIDEO_FORMATS, allowSame: true, focus: "trim", keywords: ["schneiden", "kürzen", "auflösung", "720p", "1080p", "ton entfernen"] },
  { slug: "video-zu-gif", title: "Video zu GIF", short: "Video zu GIF", description: "Einen Abschnitt eines Videos als animiertes GIF speichern.", category: "video", tool: "convert", sources: VIDEO_FORMATS, targets: ["gif"], defaultTarget: "gif", focus: "gif", keywords: ["gif erstellen", "animation"] },
  { slug: "video-einzelbilder", title: "Einzelbilder aus Video", short: "Einzelbilder", description: "Ein Standbild zu einem Zeitpunkt oder eine Bildserie (ZIP) exportieren.", category: "video", tool: "convert", sources: VIDEO_FORMATS, targets: ["jpg", "png"], defaultTarget: "jpg", focus: "frames", keywords: ["screenshot", "standbild", "frame"] },

  // --- documents ---
  { slug: "dokumente-umwandeln", title: "Textdokumente umwandeln", short: "Dokumente", description: "DOCX, DOC, ODT, RTF, TXT, Markdown und HTML untereinander und als PDF.", category: "document", tool: "convert", sources: TEXT_DOC_FORMATS, keywords: ["word", "docx", "odt", "rtf", "markdown", "html", "txt"] },
  { slug: "tabellen-umwandeln", title: "Tabellen & CSV umwandeln", short: "Tabellen", description: "XLSX, XLS, ODS und CSV umwandeln – mit Trennzeichen, Zeichencodierung und Tabellenblatt.", category: "document", tool: "convert", sources: SHEET_FORMATS, keywords: ["excel", "xlsx", "csv", "ods", "tabelle"] },
  { slug: "praesentationen-umwandeln", title: "Präsentationen umwandeln", short: "Präsentationen", description: "PPTX, PPT und ODP umwandeln, als PDF speichern oder Folien als Bilder exportieren.", category: "document", tool: "convert", sources: SLIDE_FORMATS, keywords: ["powerpoint", "pptx", "folien", "odp"] },
  { slug: "dokumente-zu-pdf", title: "Dokumente zu PDF", short: "Zu PDF", description: "Text-, Tabellen- und Präsentationsdokumente als PDF speichern.", category: "document", tool: "convert", sources: DOCS, targets: ["pdf"], defaultTarget: "pdf", keywords: ["excel pdf", "powerpoint pdf", "pdf erstellen"] },
  { slug: "dokument-komprimieren", title: "Office-Dokument komprimieren", short: "Dokument verkleinern", description: "DOCX, XLSX, PPTX, ODT, ODS und ODP verkleinern, indem eingebettete Bilder optimiert werden.", category: "document", tool: "compress", sources: OFFICE_COMPRESS, keywords: ["word verkleinern", "pptx kleiner"] },

  // --- pdf ---
  { slug: "pdf-aufteilen", title: "PDF aufteilen", short: "PDF aufteilen", description: "Jede Seite einzeln oder nach Seitenbereichen in separate PDFs aufteilen.", category: "pdf", tool: "pdf_split", sources: ["pdf"], keywords: ["pdf trennen", "split", "seiten extrahieren"] },
  { slug: "pdf-seiten", title: "PDF-Seiten bearbeiten", short: "Seiten bearbeiten", description: "Seiten als Vorschau sehen, per Drag-and-drop umsortieren, drehen, duplizieren und löschen – auch Seiten aus mehreren PDFs kombinieren.", category: "pdf", tool: "pdf_edit", sources: ["pdf"], multi: true, quick: true, keywords: ["seiten drehen", "umsortieren", "seiten löschen", "reihenfolge", "pdf editor", "seiten einfügen", "duplizieren"] },
  { slug: "pdf-zu-bildern", title: "PDF zu Bildern", short: "PDF zu PNG", description: "PDF-Seiten als PNG, JPG oder TIFF exportieren.", category: "pdf", tool: "convert", sources: ["pdf"], targets: ["png", "jpg", "tiff"], defaultTarget: "png", keywords: ["pdf png", "pdf tiff"] },
  { slug: "pdf-zu-word", title: "PDF zu Word", short: "PDF zu Word", description: "PDF in ein bearbeitbares DOCX-, ODT- oder RTF-Dokument umwandeln. Die Layouttreue ist begrenzt.", category: "pdf", tool: "convert", sources: ["pdf"], targets: ["docx", "odt", "rtf"], defaultTarget: "docx", keywords: ["pdf docx", "pdf bearbeiten", "pdf odt"] },
  { slug: "pdf-zu-text", title: "Text aus PDF extrahieren", short: "PDF zu Text", description: "Den eingebetteten Text einer PDF als TXT speichern.", category: "pdf", tool: "convert", sources: ["pdf"], targets: ["txt"], defaultTarget: "txt", keywords: ["text extrahieren", "pdf txt"] },
  { slug: "pdf-ocr", title: "Texterkennung (OCR)", short: "OCR", description: "Gescannte PDFs und Bilder durchsuchbar machen oder als Text/DOCX ausgeben – Deutsch und Englisch.", category: "pdf", tool: "pdf_ocr", sources: OCR_INPUTS, keywords: ["scan", "ocr", "durchsuchbar", "texterkennung"] },

  // --- links ---
  { slug: "link-download", title: "Link-Download (YouTube & Datei-Links)", short: "Link-Download", description: "Öffentliche YouTube-Videos als MP4 oder MP3 sowie direkte Datei-Links herunterladen und umwandeln.", category: "link", tool: "link_download", sources: [], keywords: ["youtube", "yt", "mp3", "mp4", "url", "herunterladen"] },
];

export function toolBySlug(slug: string): ToolDef | undefined {
  return TOOLS.find((t) => t.slug === slug);
}

/** The home page converter: every input format, every target. */
export const UNIVERSAL_TOOL: ToolDef = {
  slug: "universal",
  title: "Datei umwandeln",
  short: "Umwandeln",
  description: "Bilder, Audio, Video, Dokumente und PDF in ein anderes Format umwandeln.",
  category: "document",
  tool: "convert",
  sources: INPUT_FORMATS,
  keywords: [],
};

/**
 * Which tool a URL shows. Switching tools only rewrites the URL (no page load), so the active tool
 * is derived from the path: "/" is the universal converter, "/werkzeug/<slug>" a tool.
 */
export function toolFromPath(pathname: string | null): { tool: ToolDef; universal: boolean } | null {
  if (pathname === "/") return { tool: UNIVERSAL_TOOL, universal: true };
  const m = pathname?.match(/^\/werkzeug\/([^/]+)\/?$/);
  const t = m ? toolBySlug(decodeURIComponent(m[1])) : undefined;
  return t && t.tool !== "link_download" ? { tool: t, universal: false } : null;
}

export const CATEGORY_ORDER: Category[] = ["image", "audio", "video", "document", "pdf", "link"];

export const CATEGORY_SLUGS: Record<string, Category> = {
  bilder: "image",
  audio: "audio",
  video: "video",
  dokumente: "document",
  pdf: "pdf",
  links: "link",
};

export function categorySlug(c: Category): string {
  return Object.entries(CATEGORY_SLUGS).find(([, v]) => v === c)![0];
}

export function searchTools(q: string): ToolDef[] {
  const terms = q.toLowerCase().normalize("NFC").split(/\s+/).filter(Boolean);
  if (!terms.length) return TOOLS;
  return TOOLS.filter((t) => {
    const hay = `${t.title} ${t.short} ${t.description} ${t.keywords.join(" ")} ${t.sources.join(" ")}`.toLowerCase();
    return terms.every((term) => hay.includes(term));
  });
}
