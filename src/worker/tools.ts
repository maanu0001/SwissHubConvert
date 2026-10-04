import { spawnSync } from "node:child_process";
import type { ExternalTool } from "@/lib/capabilities";
import { baseEnv, which } from "./exec";

export const BIN = {
  ffmpeg: "ffmpeg",
  ffprobe: "ffprobe",
  soffice: process.env.SOFFICE_BIN ?? "soffice",
  pandoc: "pandoc",
  gs: "gs",
  qpdf: "qpdf",
  pdftocairo: "pdftocairo",
  pdftotext: "pdftotext",
  pdfinfo: "pdfinfo",
  ocrmypdf: "ocrmypdf",
  tesseract: "tesseract",
  heifDec: "heif-dec",
  heifEnc: "heif-enc",
  magick: "magick",
  rsvg: "rsvg-convert",
  jpegtran: "jpegtran",
  gifsicle: "gifsicle",
  ytdlp: process.env.YTDLP_BIN ?? "yt-dlp",
};

function detectMagick(): boolean {
  if (which("magick", ["-version"])) return true;
  if (which("convert", ["-version"])) {
    BIN.magick = "convert";
    return true;
  }
  return false;
}

function detectHeif(): { dec: boolean; enc: boolean } {
  let dec = which("heif-dec", ["--version"]);
  if (!dec && which("heif-convert", ["--version"])) {
    BIN.heifDec = "heif-convert";
    dec = true;
  }
  let enc = false;
  try {
    const r = spawnSync("heif-enc", ["--list-encoders"], { encoding: "utf8", timeout: 10_000, env: baseEnv() });
    enc = r.status === 0 && /x265|hevc/i.test(`${r.stdout}${r.stderr}`);
  } catch {
    enc = false;
  }
  return { dec, enc };
}

function tesseractLangs(): boolean {
  try {
    const r = spawnSync("tesseract", ["--list-langs"], { encoding: "utf8", timeout: 10_000, env: baseEnv() });
    const out = `${r.stdout}${r.stderr}`;
    return r.status === 0 && /\bdeu\b/.test(out) && /\beng\b/.test(out);
  } catch {
    return false;
  }
}

export function detectTools(queues: string[]): Record<ExternalTool, boolean> {
  const heif = detectHeif();
  const tools: Record<ExternalTool, boolean> = {
    ffmpeg: which("ffmpeg", ["-version"]) && which("ffprobe", ["-version"]),
    soffice: which(BIN.soffice, ["--version"]),
    pandoc: which("pandoc", ["--version"]),
    gs: which("gs", ["--version"]),
    qpdf: which("qpdf", ["--version"]),
    poppler: which("pdftocairo", ["-v"]) && which("pdftotext", ["-v"]) && which("pdfinfo", ["-v"]),
    ocrmypdf: which("ocrmypdf", ["--version"]),
    tesseract: tesseractLangs(),
    "heif-dec": heif.dec,
    "heif-enc": heif.enc,
    magick: detectMagick(),
    rsvg: which("rsvg-convert", ["--version"]),
    jpegtran: which("jpegtran", ["-version"]) || which("jpegtran", ["-h"]),
    gifsicle: which("gifsicle", ["--version"]),
    "yt-dlp": queues.includes("fetch") ? which(BIN.ytdlp, ["--version"]) : false,
  };
  // The fetch worker only reports what it is responsible for; avoid claiming conversion tools are missing.
  if (!queues.includes("main")) {
    return { "yt-dlp": tools["yt-dlp"], ffmpeg: tools.ffmpeg } as Record<ExternalTool, boolean>;
  }
  return tools;
}
