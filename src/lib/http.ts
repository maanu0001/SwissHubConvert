import fs from "node:fs";
import { Readable } from "node:stream";
import { absPath } from "./storage";
import { contentDisposition } from "./security";
import { FORMATS, type FormatId } from "./capabilities";

const SAFE_INLINE = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif", "audio/mpeg", "audio/wav", "audio/flac", "audio/aac", "audio/mp4", "audio/ogg", "audio/opus", "video/mp4", "video/webm", "video/x-m4v"]);

/**
 * Streams a stored file. Supports single HTTP ranges (needed for media seeking).
 * Inline display is only allowed for a fixed allow-list of passive media types; everything else
 * is forced to download. A sandbox CSP prevents any script execution even if a browser sniffs.
 */
export async function streamStoredFile(
  req: Request,
  rel: string,
  opts: { name: string; format: FormatId | null; mime?: string | null; inline?: boolean; size?: number; onComplete?: () => void },
): Promise<Response> {
  const p = absPath(rel);
  let st: fs.Stats;
  try {
    st = await fs.promises.stat(p);
  } catch {
    return Response.json({ error: { code: "gone", message: "Die Datei ist nicht mehr vorhanden." } }, { status: 410 });
  }
  const mime = opts.mime ?? (opts.format ? FORMATS[opts.format]?.mime : null) ?? "application/octet-stream";
  const inline = !!opts.inline && SAFE_INLINE.has(mime);
  const headers = new Headers({
    "Content-Type": inline ? mime : "application/octet-stream",
    "Content-Disposition": contentDisposition(inline ? "inline" : "attachment", opts.name),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
    "Content-Security-Policy": "default-src 'none'; sandbox; frame-ancestors 'self'",
    "Accept-Ranges": "bytes",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  const size = st.size;
  const range = req.headers.get("range");
  let start = 0;
  let end = size - 1;
  let status = 200;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (m && (m[1] || m[2])) {
      if (m[1]) {
        start = Number(m[1]);
        end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      } else {
        start = Math.max(0, size - Number(m[2]));
      }
      if (start > end || start >= size) {
        return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
      }
      status = 206;
      headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
    }
  }
  headers.set("Content-Length", String(end - start + 1));
  if (req.method === "HEAD") return new Response(null, { status, headers });
  const node = fs.createReadStream(p, { start, end });
  // the whole file was sent (not just a range): e.g. delete it after the download
  if (opts.onComplete && start === 0 && end === size - 1) node.once("end", opts.onComplete);
  return new Response(Readable.toWeb(node) as unknown as ReadableStream, { status, headers });
}

export function noStore(body: unknown, init: ResponseInit = {}): Response {
  return Response.json(body, { ...init, headers: { "Cache-Control": "no-store", ...(init.headers ?? {}) } });
}

/** Rejects cross-site state-changing requests (defence in depth on top of SameSite cookies). */
export function assertSameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return req.headers.get("sec-fetch-site") !== "cross-site";
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
