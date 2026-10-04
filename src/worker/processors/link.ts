import fs from "node:fs";
import fsp from "node:fs/promises";
import https from "node:https";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { config } from "@/lib/config";
import { linkSourceFor, type FormatId } from "@/lib/capabilities";
import { detectFile } from "@/lib/detect";
import { validateUrl, SsrfError } from "@/lib/ssrf";
import { sanitizeFileName } from "@/lib/security";
import { getSettings } from "@/lib/settings";
import { exec, ExecError, baseEnv } from "../exec";
import { BIN } from "../tools";
import { JobError, type JobContext } from "../context";

export interface Downloaded {
  path: string;
  name: string;
  format: FormatId;
  source: "youtube" | "direct";
  title?: string;
}

const MAX_REDIRECTS = 5;

function filenameFromHeaders(h: Record<string, string | string[] | undefined>, url: URL): string {
  const cd = String(h["content-disposition"] ?? "");
  const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(cd);
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(cd);
  let name = star ? decodeURIComponent(star[1]) : plain ? plain[1] : decodeURIComponent(url.pathname.split("/").pop() || "");
  name = sanitizeFileName(name, "download");
  return name;
}

/** Direct HTTPS download with SSRF protection, pinned DNS, manual redirects and size limit. */
export async function downloadDirect(ctx: JobContext, rawUrl: string): Promise<Downloaded> {
  let current = rawUrl;
  const out = ctx.tmp("download.bin");
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let target;
    try {
      target = await validateUrl(current);
    } catch (e) {
      if (e instanceof SsrfError) throw new JobError("blocked_url", e.message);
      throw e;
    }
    ctx.setStage(hop === 0 ? "Verbindung wird aufgebaut" : "Weiterleitung wird geprüft");
    const res = await new Promise<import("node:http").IncomingMessage>((resolve, reject) => {
      const req = https.request(
        target.url,
        {
          method: "GET",
          headers: { "user-agent": "SwissHubConvert/1.0 (+https://convert.swisshub.gg)", accept: "*/*" },
          // Pin the connection to the validated address (prevents DNS rebinding).
          lookup: (_h, _o, cb) => cb(null, target.address, target.family),
          timeout: 30_000,
          signal: ctx.signal,
        },
        resolve,
      );
      req.on("timeout", () => req.destroy(new Error("timeout")));
      req.on("error", reject);
      req.end();
    }).catch((e: Error) => {
      if (ctx.signal.aborted) throw new JobError("canceled", "Abgebrochen.");
      throw new JobError("download_failed", e.message === "timeout" ? "Der Server antwortet nicht." : "Die Datei konnte nicht heruntergeladen werden.");
    });
    const status = res.statusCode ?? 0;
    if ([301, 302, 303, 307, 308].includes(status)) {
      res.resume();
      const loc = res.headers.location;
      if (!loc) throw new JobError("download_failed", "Ungültige Weiterleitung.");
      current = new URL(loc, target.url).toString();
      continue;
    }
    if (status === 401 || status === 403) {
      res.resume();
      throw new JobError("forbidden", "Der Zugriff auf diese Datei erfordert eine Anmeldung oder ist gesperrt. Solche Inhalte werden nicht heruntergeladen.");
    }
    if (status < 200 || status >= 300) {
      res.resume();
      throw new JobError("download_failed", `Der Server hat mit Status ${status} geantwortet.`);
    }
    const limit = Math.min(config.linkMaxBytes, (await getSettings()).maxUploadMb * 1024 * 1024);
    const len = Number(res.headers["content-length"] ?? 0);
    if (len && len > limit) {
      res.destroy();
      throw new JobError("too_large", `Die Datei ist zu gross (maximal ${Math.round(limit / 1024 / 1024)} MB).`);
    }
    const ctype = String(res.headers["content-type"] ?? "");
    if (/^text\/html/i.test(ctype)) {
      res.destroy();
      throw new JobError("not_a_file", "Der Link führt zu einer Webseite, nicht zu einer Datei. Bitte einen direkten Datei-Link verwenden.");
    }
    let received = 0;
    ctx.setStage("Datei wird heruntergeladen");
    const counter = new Transform({
      transform(chunk: Buffer, _e, cb) {
        received += chunk.length;
        if (received > limit) return cb(new JobError("too_large", `Die Datei ist zu gross (maximal ${Math.round(limit / 1024 / 1024)} MB).`));
        if (len) ctx.setProgress(received / len);
        cb(null, chunk);
      },
    });
    try {
      await pipeline(res, counter, fs.createWriteStream(out), { signal: ctx.signal });
    } catch (e) {
      if (e instanceof JobError) throw e;
      if (ctx.signal.aborted) throw new JobError("canceled", "Abgebrochen.");
      throw new JobError("download_failed", "Der Download wurde unterbrochen.");
    }
    const name = filenameFromHeaders(res.headers, target.url);
    const det = await detectFile(out, name);
    if (!det.ok) throw new JobError("unsupported", `Die heruntergeladene Datei wird nicht unterstützt: ${det.message}`);
    return { path: out, name, format: det.format, source: "direct" };
  }
  throw new JobError("download_failed", "Zu viele Weiterleitungen.");
}

function ytError(tail: string): JobError {
  if (/confirm you.?re not a bot|Sign in to confirm/i.test(tail)) {
    return new JobError("yt_blocked", "YouTube blockiert derzeit Downloads von diesem Server («Bestätige, dass du kein Bot bist»). Ohne Anmeldung ist das nicht umgehbar – bitte später erneut versuchen.");
  }
  if (/Private video|members-only|Join this channel/i.test(tail)) return new JobError("yt_private", "Das Video ist privat oder nur für Mitglieder verfügbar und kann nicht heruntergeladen werden.");
  if (/confirm your age|age-restricted|inappropriate for some users/i.test(tail)) return new JobError("yt_age", "Altersbeschränkte Videos erfordern eine Anmeldung und werden nicht unterstützt.");
  if (/DRM/i.test(tail)) return new JobError("yt_drm", "Das Video ist DRM-geschützt und kann nicht heruntergeladen werden.");
  if (/requires payment|rental|purchase/i.test(tail)) return new JobError("yt_paid", "Kostenpflichtige Inhalte werden nicht unterstützt.");
  if (/does not pass filter|is_live|live event|livestream/i.test(tail)) return new JobError("yt_filter", "Livestreams und zu lange Videos werden nicht unterstützt.");
  if (/File is larger than max-filesize/i.test(tail)) return new JobError("too_large", "Das Video ist grösser als das erlaubte Maximum.");
  if (/Video unavailable|not available|removed|Incomplete YouTube ID|Unsupported URL/i.test(tail)) return new JobError("yt_unavailable", "Das Video ist nicht verfügbar oder der Link ist ungültig.");
  if (/HTTP Error 429|Too Many Requests/i.test(tail)) return new JobError("yt_rate", "YouTube begrenzt derzeit die Anfragen. Bitte später erneut versuchen.");
  if (/HTTP Error 403/i.test(tail)) return new JobError("yt_blocked", "YouTube hat den Download verweigert (HTTP 403). Bitte später erneut versuchen.");
  return new JobError("yt_failed", "Der Download von YouTube ist fehlgeschlagen.");
}

export async function downloadYoutube(ctx: JobContext, url: string, target: "mp4" | "mp3" | "original"): Promise<Downloaded> {
  const u = new URL(url);
  if (u.searchParams.has("list") && !u.searchParams.has("v")) throw new JobError("yt_playlist", "Playlists werden nicht unterstützt. Bitte den Link eines einzelnen Videos verwenden.");
  const s = await getSettings();
  const limit = Math.min(config.linkMaxBytes, s.maxUploadMb * 1024 * 1024);
  const maxSeconds = s.maxVideoMinutes * 60;
  const dir = ctx.tmp("yt");
  await fsp.mkdir(dir);
  const format = target === "mp3" ? "ba/b" : target === "mp4" ? "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b" : "bv*+ba/b";
  const args = [
    "--ignore-config", "--no-playlist", "--use-extractors", "youtube",
    "--no-cookies-from-browser", "--no-cache-dir", "--no-mtime", "--no-part", "--no-write-thumbnail",
    "--socket-timeout", "30", "--retries", "3",
    "--match-filter", `!is_live & duration <= ${maxSeconds}`,
    "--max-filesize", String(limit),
    "-f", format,
    ...(target === "mp4" ? ["--merge-output-format", "mp4"] : target === "original" ? ["--merge-output-format", "mkv"] : []),
    "--newline", "--progress",
    "--progress-template", "download:PROG %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s",
    "--print", "before_dl:TITLE %(title)s",
    "--print", "after_move:FILE %(filepath)s",
    "-o", path.join(dir, "media.%(ext)s"),
    "--", url,
  ];
  ctx.setStage("Video wird von YouTube geladen");
  ctx.setProgress(0);
  let title: string | undefined;
  let file: string | undefined;
  try {
    await exec(BIN.ytdlp, args, {
      signal: ctx.signal,
      timeoutMs: ctx.timeoutMs,
      env: baseEnv({ HOME: ctx.dir, XDG_CACHE_HOME: ctx.dir, ...(process.env.HTTPS_PROXY ? { HTTPS_PROXY: process.env.HTTPS_PROXY } : {}) }),
      onStdoutLine: (line) => {
        if (line.startsWith("TITLE ")) title = line.slice(6).trim();
        else if (line.startsWith("FILE ")) file = line.slice(5).trim();
        else if (line.startsWith("PROG ")) {
          const [, done, total, est] = line.split(" ");
          const t = Number(total) || Number(est);
          if (t && Number(done)) ctx.setProgress(Math.min(0.99, Number(done) / t));
        }
      },
    });
  } catch (e) {
    if (e instanceof ExecError && (e.kind === "canceled" || e.kind === "timeout")) throw e;
    const tail = e instanceof ExecError ? e.stderrTail : String(e);
    const err = ytError(tail);
    err.detail = tail.slice(-500); // worker log only
    throw err;
  }
  if (!file) {
    const files = await fsp.readdir(dir);
    if (!files.length) throw new JobError("yt_filter", "Das Video wurde nicht heruntergeladen (zu lang, Livestream oder nicht verfügbar).");
    file = path.join(dir, files[0]);
  }
  if (!path.resolve(file).startsWith(dir + path.sep)) throw new JobError("internal", "Unerwarteter Dateipfad.");
  const name = sanitizeFileName(`${title ?? "youtube-video"}${path.extname(file)}`);
  const det = await detectFile(file, name);
  if (!det.ok) throw new JobError("unsupported", "Die heruntergeladene Datei wird nicht unterstützt.");
  return { path: file, name, format: det.format, source: "youtube", title };
}

export async function download(ctx: JobContext): Promise<Downloaded> {
  const url = ctx.options.url;
  if (!url) throw new JobError("bad_options", "Kein Link angegeben.");
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new JobError("bad_url", "Ungültiger Link.");
  }
  const source = linkSourceFor(u);
  if (source.id === "youtube") return downloadYoutube(ctx, url, ctx.options.linkTarget ?? "mp4");
  return downloadDirect(ctx, url);
}
