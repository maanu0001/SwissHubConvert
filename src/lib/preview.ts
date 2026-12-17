"use client";
/**
 * Input previews for the editor UI.
 *
 * The browser shows what it can render itself (blob URLs – nothing is uploaded twice). Everything
 * else – PDFs, Office documents, HEIC/TIFF, unusual video/audio codecs, waveforms of large audio
 * files – is rendered once by the worker ("preview job") and cached here per uploaded file.
 */
import { FORMATS, type FormatId } from "./capabilities";
import { fetchJobs, requestThumbs, type PublicJob } from "./client";

export interface FileRef {
  id: string;
  token: string;
}

export interface ServerPreview {
  job: FileRef;
  info: Record<string, unknown>;
  /** URL of page/frame n (1-based). */
  page(n: number): string;
  audioUrl: string;
  peaksUrl: string;
}

const cache = new Map<string, Promise<ServerPreview>>();

export class PreviewError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

/** Starts (once per file) and awaits the worker preview. */
export function serverPreview(file: FileRef, password?: string): Promise<ServerPreview> {
  return preview(file, password);
}

/** High-resolution render of one PDF page (zoom view); resolves to the image URL. */
export function zoomedPage(file: FileRef, page: number, password?: string): Promise<string> {
  return preview(file, password, page).then((sp) => sp.page(page));
}

function preview(file: FileRef, password?: string, zoomPage?: number): Promise<ServerPreview> {
  const key = `${file.id}${password ? ":pw" : ""}${zoomPage ? `:z${zoomPage}` : ""}`;
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      const job = await requestThumbs(file, password, zoomPage);
      const started = Date.now();
      for (;;) {
        await new Promise((r) => setTimeout(r, Date.now() - started < 4000 ? 600 : 1200));
        let j: PublicJob | undefined;
        try {
          j = (await fetchJobs([job])).jobs[0];
        } catch {
          continue;
        }
        if (j.status === "succeeded") {
          const q = `?token=${encodeURIComponent(job.token)}`;
          return {
            job,
            info: j.resultInfo ?? {},
            page: (n: number) => `/api/jobs/${job.id}/thumb/${n}${q}`,
            audioUrl: `/api/jobs/${job.id}/thumb/audio${q}`,
            peaksUrl: `/api/jobs/${job.id}/thumb/peaks${q}`,
          };
        }
        if (j.status === "failed" || j.status === "canceled" || j.status === "missing") {
          throw new PreviewError(j.error?.code ?? "failed", j.error?.message ?? "Die Vorschau konnte nicht erstellt werden.");
        }
        if (Date.now() - started > 10 * 60_000) throw new PreviewError("timeout", "Die Vorschau dauert zu lange.");
      }
    })();
    cache.set(key, p);
    p.catch(() => cache.delete(key));
  }
  return p;
}

export type PreviewKind = "image" | "pages" | "video" | "audio" | "text" | "none";

const TEXT_FORMATS: FormatId[] = ["txt", "md", "csv", "html"] as FormatId[];

/** How a file of this format is previewed and edited. */
export function previewKind(format: FormatId | undefined): PreviewKind {
  if (!format) return "none";
  const c = FORMATS[format]?.category;
  if (format === "pdf") return "pages";
  if (c === "image") return "image";
  if (c === "video") return "video";
  if (c === "audio") return "audio";
  if (TEXT_FORMATS.includes(format)) return "text";
  if (c === "document") return "pages";
  return "none";
}

/** Images the browser renders itself (SVG only inside <img>, where scripts never run). */
export function nativeImage(format: FormatId): boolean {
  return ["png", "jpg", "webp", "avif", "gif", "bmp", "ico", "svg"].includes(format);
}

/** Reads the start of a text file for the preview (max. 64 KB, decoded as UTF-8 with fallback). */
export async function readTextHead(file: File, limit = 64 * 1024): Promise<{ text: string; truncated: boolean }> {
  const buf = await file.slice(0, limit).arrayBuffer();
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    text = new TextDecoder("windows-1252").decode(buf);
  }
  return { text, truncated: file.size > limit };
}

/** Waveform peaks (0..1) with `perSecond` buckets. */
export interface Peaks {
  data: Float32Array;
  perSecond: number;
  duration: number;
}

const peakCache = new WeakMap<File, Promise<Peaks>>();

/** Decodes audio in the browser (files up to 40 MB) and computes peaks; otherwise null. */
export function localPeaks(file: File): Promise<Peaks> | null {
  if (file.size > 40 * 1024 * 1024 || typeof window === "undefined" || !("AudioContext" in window || "webkitAudioContext" in window)) return null;
  let p = peakCache.get(file);
  if (!p) {
    p = (async () => {
      const Ctx = (window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext) as typeof AudioContext;
      const ac = new Ctx();
      try {
        const audio = await ac.decodeAudioData(await file.arrayBuffer());
        const perSecond = audio.duration > 1200 ? 20 : 100;
        const n = Math.max(1, Math.ceil(audio.duration * perSecond));
        const per = audio.length / n;
        const data = new Float32Array(n);
        for (let c = 0; c < audio.numberOfChannels; c++) {
          const ch = audio.getChannelData(c);
          for (let b = 0; b < n; b++) {
            let m = data[b];
            const end = Math.min(ch.length, Math.floor((b + 1) * per));
            for (let i = Math.floor(b * per); i < end; i += 2) {
              const v = ch[i] < 0 ? -ch[i] : ch[i];
              if (v > m) m = v;
            }
            data[b] = m;
          }
        }
        return { data, perSecond, duration: audio.duration };
      } finally {
        ac.close().catch(() => {});
      }
    })();
    peakCache.set(file, p);
  }
  return p;
}

/** Peaks rendered by the worker (always available, also for long files and unusual codecs). */
export async function remotePeaks(sp: ServerPreview): Promise<Peaks> {
  const res = await fetch(sp.peaksUrl, { cache: "force-cache" });
  if (!res.ok) throw new PreviewError("peaks", "Die Wellenform konnte nicht geladen werden.");
  const bytes = new Uint8Array(await res.arrayBuffer());
  const data = new Float32Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) data[i] = bytes[i] / 255;
  return { data, perSecond: Number(sp.info.peaksPerSecond ?? 50), duration: Number(sp.info.duration ?? bytes.length / 50) };
}

/** Peaks: local decode when possible, worker otherwise. */
export async function peaksFor(file: File, ref: FileRef): Promise<{ peaks: Peaks; server: ServerPreview | null }> {
  const local = localPeaks(file);
  if (local) {
    try {
      return { peaks: await local, server: null };
    } catch {
      /* codec not supported by this browser */
    }
  }
  const sp = await serverPreview(ref);
  return { peaks: await remotePeaks(sp), server: sp };
}

/** Grabs evenly spaced frames from a playable video (client side, for the trim timeline). */
export async function videoFrames(url: string, count: number, height = 72): Promise<{ frames: string[]; duration: number; width: number; height: number }> {
  const v = document.createElement("video");
  v.muted = true;
  v.preload = "auto";
  v.playsInline = true;
  v.src = url;
  await new Promise<void>((res, rej) => {
    v.onloadedmetadata = () => res();
    v.onerror = () => rej(new PreviewError("video", "Video kann im Browser nicht abgespielt werden."));
  });
  const duration = v.duration;
  if (!Number.isFinite(duration) || !v.videoWidth) throw new PreviewError("video", "Video kann im Browser nicht abgespielt werden.");
  const w = Math.round((v.videoWidth / v.videoHeight) * height);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = height;
  const g = canvas.getContext("2d")!;
  const frames: string[] = [];
  for (let i = 0; i < count; i++) {
    const t = ((i + 0.5) * duration) / count;
    await new Promise<void>((res) => {
      const done = () => {
        v.removeEventListener("seeked", done);
        res();
      };
      v.addEventListener("seeked", done);
      v.currentTime = t;
      setTimeout(done, 3000);
    });
    g.drawImage(v, 0, 0, w, height);
    frames.push(canvas.toDataURL("image/jpeg", 0.7));
  }
  const dims = { width: v.videoWidth, height: v.videoHeight };
  v.removeAttribute("src");
  v.load();
  return { frames, duration, ...dims };
}
