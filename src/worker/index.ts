/**
 * Conversion worker: claims jobs from the PostgreSQL queue (FOR UPDATE SKIP LOCKED), runs them
 * in isolated temp directories with timeouts, keeps a lease alive via heartbeats, and requeues
 * jobs of crashed workers. Run with WORKER_QUEUES=main (conversions) or WORKER_QUEUES=fetch
 * (link downloads, separate container with internet access).
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import type pg from "pg";
import { config } from "@/lib/config";
import { pool, query, queryOne } from "@/lib/db";
import { FORMATS, categoryOf, getConversion, type FormatId } from "@/lib/capabilities";
import { decryptSecret } from "@/lib/security";
import { relPathFor, ensureDirFor, absPath } from "@/lib/storage";
import { getSettings } from "@/lib/settings";
import type { FileRow, JobRow } from "@/lib/jobs";
import { ExecError } from "./exec";
import { detectTools } from "./tools";
import { JobError, makeTmp, type InputFile, type JobContext, type ProcessResult } from "./context";
import { makePreview } from "./preview";
import { runCleanup } from "./cleanup";
import { convertImage, imagesToPdf, svgToPdf } from "./processors/image";
import { convertAudio, convertVideo, joinAudio, joinVideo, videoFrames, videoToGif } from "./processors/media";

/** GIF and still frames take one range: the first part of a cut arrangement. */
function firstClipAsTrim(ctx: JobContext): JobContext {
  const c = ctx.options.clips?.[0];
  if (!c) return ctx;
  return { ...ctx, options: { ...ctx.options, clips: undefined, trimStart: c.start, trimEnd: c.end } };
}
import { convertMarkdown, convertOffice, loTemplate, slidesToImages } from "./processors/office";
import { ocr, pdfEdit, pdfMerge, pdfSplit, pdfToImages, pdfToOffice, pdfToText } from "./processors/pdf";
import { filePreview } from "./processors/filepreview";
import { compress } from "./processors/compress";
import { download } from "./processors/link";

process.env.SHC_ROLE ??= "swisshub-worker";

const WORKER_ID = `${os.hostname()}-${process.pid}-${crypto.randomBytes(3).toString("hex")}`;
const QUEUES = config.workerQueues;
const CONCURRENCY = Math.max(1, config.workerConcurrency);
const LEASE_SECONDS = 90;

const running = new Map<string, { ac: AbortController; shutdown: boolean }>();
let stopping = false;
let wake: (() => void) | null = null;

function log(...a: unknown[]) {
  console.log(new Date().toISOString(), ...a);
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

async function runConversion(ctx: JobContext, target: FormatId): Promise<ProcessResult> {
  const src = ctx.inputs[0].format;
  const conv = getConversion(src, target!);
  if (!conv) throw new JobError("unsupported_conversion", "Diese Umwandlung wird nicht unterstützt.");
  // cut editor arrangement (several parts, or a part moved away from the start)
  const cut = (ctx.options.clips?.length ?? 0) > 1 || (ctx.options.clips?.[0]?.at ?? 0) > 0;
  switch (conv.pipeline) {
    case "image.raster":
    case "image.svg-raster":
      return convertImage(ctx, target!);
    case "image.svg-pdf":
      return svgToPdf(ctx);
    case "image.pdf":
      return imagesToPdf(ctx, ctx.inputs);
    case "audio.ffmpeg":
      return cut ? joinAudio(ctx, target!) : convertAudio(ctx, target!);
    case "video.audio":
      return cut ? joinAudio(ctx, target!) : convertAudio(ctx, target!, { fromVideo: true });
    case "video.ffmpeg":
      return cut ? joinVideo(ctx, target!) : convertVideo(ctx, target!);
    case "video.gif":
      return videoToGif(firstClipAsTrim(ctx));
    case "video.frames":
      return videoFrames(firstClipAsTrim(ctx), target as "jpg" | "png");
    case "doc.office":
    case "doc.sheet-csv":
      return convertOffice(ctx, target!);
    case "doc.pandoc":
      return convertMarkdown(ctx, target!);
    case "doc.slides-images":
      return slidesToImages(ctx, target as "png" | "jpg");
    case "pdf.images":
      return pdfToImages(ctx, target as "png" | "jpg" | "tiff");
    case "pdf.text":
      return pdfToText(ctx);
    case "pdf.office":
      return pdfToOffice(ctx, target as "docx" | "odt" | "rtf");
  }
  throw new JobError("unsupported", "Unbekannte Pipeline.");
}

async function dispatch(ctx: JobContext): Promise<ProcessResult> {
  const j = ctx.job;
  const target = j.target_format as FormatId | null;
  switch (j.tool) {
    case "convert":
      return runConversion(ctx, target!);
    case "compress":
      return compress(ctx);
    case "images_to_pdf":
      return imagesToPdf(ctx, ctx.inputs, ctx.inputs.length > 1 ? "bilder.pdf" : undefined);
    case "pdf_merge":
      return pdfMerge(ctx);
    case "pdf_split":
      return pdfSplit(ctx);
    case "pdf_edit":
      return pdfEdit(ctx);
    case "pdf_ocr":
      return ocr(ctx);
    case "pdf_thumbs":
      return filePreview(ctx, runConversion);
    case "audio_join":
      return joinAudio(ctx, target!);
    case "link_download":
      return linkDownload(ctx);
  }
  throw new JobError("bad_tool", "Unbekanntes Werkzeug.");
}

/** Link download: stores the file as a regular input, then hands over to the main pipeline. */
async function linkDownload(ctx: JobContext): Promise<ProcessResult> {
  const d = await download(ctx);
  const target = ctx.options.linkTarget ?? "original";
  const id = crypto.randomUUID();
  const rel = relPathFor("in", id);
  const abs = await ensureDirFor(rel);
  await moveFile(d.path, abs);
  const size = (await fsp.stat(abs)).size;
  const s = await getSettings();
  await query(
    `INSERT INTO files (id, kind, storage_path, original_name, format, mime, size_bytes, status, access_hash, client_hash, meta, expires_at)
     VALUES ($1,'input',$2,$3,$4,$5,$6,'ready',$7,$8,$9, now() + make_interval(hours => $10))`,
    [id, rel, d.name, d.format, FORMATS[d.format].mime, size, ctx.job.access_hash, ctx.job.client_hash, JSON.stringify({ source: d.source, url: ctx.options.url, title: d.title }), s.fileRetentionHours],
  );
  await query("UPDATE jobs SET input_file_ids = ARRAY[$2::uuid], source_format = $3, input_size = $4, input_name = $5 WHERE id = $1", [ctx.job.id, id, d.format, size, d.name]);
  const wanted = target === "original" ? null : (target as FormatId);
  if (!wanted || wanted === d.format) {
    return { path: abs, name: d.name, format: d.format, reuseInputId: id, resultInfo: { source: d.source, title: d.title } };
  }
  if (!getConversion(d.format, wanted)) {
    throw new JobError("unsupported_conversion", `Die heruntergeladene Datei (${FORMATS[d.format].label}) kann nicht in ${FORMATS[wanted].label} umgewandelt werden.`);
  }
  return { path: abs, name: d.name, format: d.format, followUp: { target: wanted, inputFileId: id }, resultInfo: { source: d.source, title: d.title } };
}

// ---------------------------------------------------------------------------
// Job execution
// ---------------------------------------------------------------------------

async function moveFile(from: string, to: string): Promise<void> {
  try {
    await fsp.rename(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EXDEV") throw e;
    await fsp.copyFile(from, to);
    await fsp.rm(from, { force: true });
  }
}

async function loadInputs(job: JobRow): Promise<InputFile[]> {
  if (!job.input_file_ids.length) return [];
  const rows = await query<FileRow>("SELECT * FROM files WHERE id = ANY($1::uuid[])", [job.input_file_ids]);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return job.input_file_ids.map((id) => {
    const f = byId.get(id);
    if (!f || f.deleted_at || !f.storage_path || !f.format) throw new JobError("input_missing", "Die Originaldatei ist nicht mehr vorhanden.");
    return { id: f.id, path: absPath(f.storage_path), name: f.original_name, format: f.format, size: Number(f.size_bytes), meta: f.meta };
  });
}

async function takePassword(jobId: string): Promise<string | undefined> {
  const r = await queryOne<{ ciphertext: Buffer }>("DELETE FROM transient_secrets WHERE job_id = $1 RETURNING ciphertext", [jobId]);
  if (!r) return undefined;
  try {
    return decryptSecret(r.ciphertext);
  } catch {
    return undefined;
  }
}

function friendlyError(e: unknown): { code: string; message: string } {
  if (e instanceof JobError) return { code: e.code, message: e.message };
  if (e instanceof ExecError) {
    if (e.kind === "timeout") return { code: "timeout", message: "Die Verarbeitung hat das Zeitlimit überschritten. Bitte eine kleinere Datei versuchen." };
    if (e.kind === "canceled") return { code: "canceled", message: "Abgebrochen." };
    if (/SIGXFSZ|File size limit/i.test(`${e.message} ${e.stderrTail}`)) return { code: "too_large", message: "Das Ergebnis würde die maximale Dateigrösse überschreiten." };
    if (/No space left/i.test(e.stderrTail)) return { code: "disk_full", message: "Auf dem Server ist kein Speicherplatz mehr frei." };
    return { code: "tool_failed", message: "Die Verarbeitung ist fehlgeschlagen. Die Datei ist möglicherweise beschädigt." };
  }
  const msg = (e as Error)?.message ?? "";
  if (/Input file contains unsupported image format|Input buffer contains unsupported image format|VipsJpeg|vips/i.test(msg)) return { code: "decode_failed", message: "Das Bild ist beschädigt oder kann nicht gelesen werden." };
  if (/pixel limit/i.test(msg)) return { code: "too_large", message: "Das Bild hat zu viele Pixel." };
  if (/ENOSPC/i.test(msg)) return { code: "disk_full", message: "Auf dem Server ist kein Speicherplatz mehr frei." };
  return { code: "internal", message: "Unerwarteter Fehler bei der Verarbeitung." };
}

async function runJob(job: JobRow): Promise<void> {
  const ac = new AbortController();
  const entry = { ac, shutdown: false };
  running.set(job.id, entry);
  const dir = path.join(config.tmpDir, "jobs", `${job.id}-${crypto.randomBytes(3).toString("hex")}`);
  const started = Date.now();
  const warnings: string[] = [];
  let lastWrite = 0;
  let pending: { stage?: string | null; progress?: number | null } = {};
  let flushTimer: NodeJS.Timeout | null = null;
  const flush = async () => {
    flushTimer = null;
    const p = pending;
    pending = {};
    lastWrite = Date.now();
    const sets: string[] = [];
    const vals: unknown[] = [job.id];
    if ("stage" in p) {
      vals.push(p.stage);
      sets.push(`stage = $${vals.length}`);
    }
    if ("progress" in p) {
      vals.push(p.progress);
      sets.push(`progress = $${vals.length}`);
    }
    if (sets.length) await query(`UPDATE jobs SET ${sets.join(", ")} WHERE id = $1 AND status = 'running'`, vals).catch(() => {});
  };
  const schedule = () => {
    if (flushTimer) return;
    const wait = Math.max(0, 1000 - (Date.now() - lastWrite));
    flushTimer = setTimeout(() => void flush(), wait);
  };

  try {
    await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
    const s = await getSettings();
    const inputs = await loadInputs(job);
    const password = await takePassword(job.id);
    const timeoutMs = config.jobTimeoutSeconds * 1000;
    const jobTimer = setTimeout(() => ac.abort(new Error("timeout")), timeoutMs);
    const ctx: JobContext = {
      job, options: job.options ?? {}, inputs, dir, signal: ac.signal, password, timeoutMs,
      setStage: (stage) => {
        pending.stage = stage;
        schedule();
      },
      setProgress: (p) => {
        pending.progress = p === null ? null : Math.round(p * 1000) / 1000;
        schedule();
      },
      warn: (m) => {
        if (!warnings.includes(m)) warnings.push(m);
      },
      tmp: makeTmp(dir),
    };
    let result: ProcessResult;
    try {
      result = await dispatch(ctx);
    } finally {
      clearTimeout(jobTimer);
    }
    if (flushTimer) clearTimeout(flushTimer);
    if (ac.signal.aborted) throw new ExecError("abgebrochen", "job", null, "", ac.signal.reason instanceof Error && ac.signal.reason.message === "timeout" ? "timeout" : "canceled");

    // Store output
    let outputId: string | null = null;
    let outputSize: number | null = null;
    if (!result.followUp) {
      outputId = crypto.randomUUID();
      const rel = relPathFor("out", outputId);
      const abs = await ensureDirFor(rel);
      if (result.reuseInputId) await fsp.copyFile(result.path, abs, fs.constants.COPYFILE_FICLONE);
      else await moveFile(result.path, abs);
      outputSize = (await fsp.stat(abs)).size;
      let previewRel: string | null = null;
      const pv = path.join(dir, "preview.webp");
      if (job.tool !== "pdf_thumbs" && (await makePreview(abs, result.format, pv, dir))) {
        previewRel = relPathFor("preview", outputId);
        await moveFile(pv, await ensureDirFor(previewRel));
      }
      await query(
        `INSERT INTO files (id, kind, storage_path, original_name, format, mime, size_bytes, status, access_hash, client_hash, preview_path, expires_at)
         VALUES ($1,'output',$2,$3,$4,$5,$6,'ready',$7,$8,$9, now() + make_interval(hours => $10))`,
        [outputId, rel, result.name, result.format, FORMATS[result.format].mime, outputSize, job.access_hash, job.client_hash, previewRel, s.fileRetentionHours],
      );
    }
    // Input previews for the admin area (best effort, first input only).
    await inputPreview(inputs[0] ?? null, dir).catch(() => {});

    let info: Record<string, unknown> = { ...(result.resultInfo ?? {}), durationMs: Date.now() - started };
    if (result.followUp) {
      const childId = crypto.randomUUID();
      await query(
        `INSERT INTO jobs (id, batch_id, tool, category, source_format, target_format, input_file_ids, options, queue, status, access_hash, client_hash, input_name, input_size, parent_job_id)
         SELECT $2, batch_id, 'convert', $3, $4, $5, ARRAY[$6::uuid], '{}', 'main', 'queued', access_hash, client_hash, input_name, input_size, id FROM jobs WHERE id = $1`,
        [job.id, childId, categoryOf(result.format), result.format, result.followUp.target, result.followUp.inputFileId],
      );
      await query("SELECT pg_notify('shc_jobs', 'main')");
      info = { ...info, childJobId: childId };
    }
    await query(
      `UPDATE jobs SET status = 'succeeded', finished_at = now(), stage = NULL, progress = 1, output_file_id = $2, output_size = $3,
              result_info = $4, warnings = $5, locked_by = NULL, lease_until = NULL WHERE id = $1`,
      [job.id, outputId, outputSize, JSON.stringify(info), JSON.stringify(warnings)],
    );
    log(`[job ${job.id}] ${job.tool} ${job.source_format ?? ""}→${job.target_format ?? ""} ok in ${Date.now() - started} ms`);
  } catch (e) {
    if (flushTimer) clearTimeout(flushTimer);
    if (entry.shutdown) {
      // Worker is shutting down: put the job back without counting the attempt.
      await query("UPDATE jobs SET status = 'queued', attempts = GREATEST(attempts - 1, 0), locked_by = NULL, lease_until = NULL, stage = NULL, progress = NULL WHERE id = $1 AND status = 'running'", [job.id]);
      log(`[job ${job.id}] requeued (shutdown)`);
    } else {
      const cancel = await queryOne<{ cancel_requested: boolean }>("SELECT cancel_requested FROM jobs WHERE id = $1", [job.id]);
      const timedOut = ac.signal.aborted && ac.signal.reason instanceof Error && ac.signal.reason.message === "timeout";
      if (cancel?.cancel_requested) {
        await query("UPDATE jobs SET status = 'canceled', finished_at = now(), error_code = 'canceled', error_message = 'Abgebrochen.', stage = NULL, locked_by = NULL, lease_until = NULL, warnings = $2 WHERE id = $1", [job.id, JSON.stringify(warnings)]);
        log(`[job ${job.id}] canceled`);
      } else {
        const fe = timedOut ? { code: "timeout", message: "Die Verarbeitung hat das Zeitlimit überschritten. Bitte eine kleinere Datei versuchen." } : friendlyError(e);
        await query(
          "UPDATE jobs SET status = 'failed', finished_at = now(), error_code = $2, error_message = $3, stage = NULL, locked_by = NULL, lease_until = NULL, warnings = $4, result_info = $5 WHERE id = $1",
          [job.id, fe.code, fe.message, JSON.stringify(warnings), JSON.stringify({ durationMs: Date.now() - started })],
        );
        // Internal details go to the worker log only (never file contents or passwords).
        const detail = e instanceof ExecError ? `${e.cmd}: ${e.message} | ${e.stderrTail.slice(-600).replace(/\s+/g, " ")}` : e instanceof JobError ? `${e.message}${e.detail ? ` | ${e.detail.replace(/\s+/g, " ")}` : ""}` : (e as Error)?.stack ?? String(e);
        log(`[job ${job.id}] failed (${fe.code}): ${detail}`);
      }
    }
  } finally {
    running.delete(job.id);
    await query("DELETE FROM transient_secrets WHERE job_id = $1", [job.id]).catch(() => {});
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    wake?.();
  }
}

async function inputPreview(input: InputFile | null, dir: string): Promise<void> {
  if (!input) return;
  const row = await queryOne<{ preview_path: string | null }>("SELECT preview_path FROM files WHERE id = $1", [input.id]);
  if (!row || row.preview_path) return;
  const pv = path.join(dir, "input-preview.webp");
  if (await makePreview(input.path, input.format, pv, dir)) {
    const rel = relPathFor("preview", input.id);
    await moveFile(pv, await ensureDirFor(rel));
    await query("UPDATE files SET preview_path = $2 WHERE id = $1 AND deleted_at IS NULL", [input.id, rel]);
  }
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

async function claim(): Promise<JobRow | undefined> {
  return queryOne<JobRow>(
    `UPDATE jobs SET status = 'running', locked_by = $1, lease_until = now() + make_interval(secs => $3),
            attempts = attempts + 1, started_at = COALESCE(started_at, now()), stage = 'Wird gestartet', progress = NULL
     WHERE id = (
       SELECT id FROM jobs WHERE status = 'queued' AND queue = ANY($2) AND NOT cancel_requested
       ORDER BY priority DESC, created_at
       FOR UPDATE SKIP LOCKED LIMIT 1
     ) RETURNING *`,
    [WORKER_ID, QUEUES, LEASE_SECONDS],
  );
}

async function heartbeat(tools: Record<string, boolean>): Promise<void> {
  await query(
    `INSERT INTO worker_heartbeats (worker_id, queues, hostname, concurrency, running_jobs, tools, started_at, last_seen_at)
     VALUES ($1,$2,$3,$4,$5,$6, now(), now())
     ON CONFLICT (worker_id) DO UPDATE SET running_jobs = EXCLUDED.running_jobs, tools = EXCLUDED.tools, last_seen_at = now()`,
    [WORKER_ID, QUEUES, os.hostname(), CONCURRENCY, running.size, JSON.stringify(tools)],
  );
  const ids = [...running.keys()];
  if (ids.length) {
    await query("UPDATE jobs SET lease_until = now() + make_interval(secs => $3) WHERE id = ANY($1::uuid[]) AND locked_by = $2", [ids, WORKER_ID, LEASE_SECONDS]);
    const canceled = await query<{ id: string }>("SELECT id FROM jobs WHERE id = ANY($1::uuid[]) AND cancel_requested", [ids]);
    for (const c of canceled) running.get(c.id)?.ac.abort(new Error("canceled"));
  }
}

/** Jobs whose lease expired (worker crashed/killed): retry or fail. */
async function reap(): Promise<void> {
  const requeued = await query<{ id: string }>(
    `UPDATE jobs SET status = 'queued', locked_by = NULL, lease_until = NULL, stage = NULL, progress = NULL
     WHERE status = 'running' AND lease_until < now() AND attempts < max_attempts AND NOT cancel_requested RETURNING id`,
  );
  const failed = await query<{ id: string }>(
    `UPDATE jobs SET status = CASE WHEN cancel_requested THEN 'canceled' ELSE 'failed' END, finished_at = now(),
            error_code = CASE WHEN cancel_requested THEN 'canceled' ELSE 'worker_lost' END,
            error_message = CASE WHEN cancel_requested THEN 'Abgebrochen.' ELSE 'Die Verarbeitung wurde mehrfach unterbrochen (Server-Neustart oder Absturz). Die Datei ist möglicherweise zu gross oder beschädigt.' END,
            locked_by = NULL, lease_until = NULL, stage = NULL
     WHERE status = 'running' AND lease_until < now() RETURNING id`,
  );
  if (requeued.length || failed.length) log(`[reaper] requeued=${requeued.length} failed=${failed.length}`);
  if (requeued.length) await query("SELECT pg_notify('shc_jobs', 'main')");
}

async function listen(): Promise<pg.PoolClient> {
  const c = await pool().connect();
  c.on("notification", (n) => {
    if (n.channel === "shc_jobs") wake?.();
    if (n.channel === "shc_cancel" && n.payload) running.get(n.payload)?.ac.abort(new Error("canceled"));
  });
  await c.query("LISTEN shc_jobs");
  await c.query("LISTEN shc_cancel");
  return c;
}

async function waitForSchema(): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await query("SELECT 1 FROM jobs LIMIT 1");
      return;
    } catch (e) {
      if (i % 10 === 0) log("[worker] waiting for database schema…", (e as Error).message);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

async function main() {
  log(`[worker] ${WORKER_ID} queues=${QUEUES.join(",")} concurrency=${CONCURRENCY}`);
  await fsp.mkdir(path.join(config.tmpDir, "jobs"), { recursive: true, mode: 0o700 });
  await fsp.mkdir(config.storageDir, { recursive: true, mode: 0o750 });
  await waitForSchema();
  const tools = detectTools(QUEUES);
  log("[worker] tools:", JSON.stringify(tools));
  if (QUEUES.includes("main") && tools.soffice) void loTemplate();
  await heartbeat(tools);

  let listener = await listen().catch(() => null);
  const hb = setInterval(() => {
    heartbeat(tools).catch((e) => log("[worker] heartbeat failed:", e.message));
  }, 10_000);
  const reaper = setInterval(() => {
    reap().catch((e) => log("[worker] reaper failed:", e.message));
  }, 30_000);
  const cleanupTick = async () => {
    if (!QUEUES.includes("main")) return;
    const c = await pool().connect();
    try {
      const { rows } = await c.query<{ ok: boolean }>("SELECT pg_try_advisory_lock(777001) AS ok");
      if (rows[0]?.ok) {
        try {
          await runCleanup(log);
        } finally {
          await c.query("SELECT pg_advisory_unlock(777001)");
        }
      }
    } finally {
      c.release();
    }
  };
  void cleanupTick().catch((e) => log("[cleanup] failed:", e.message));
  const cleaner = setInterval(() => void cleanupTick().catch((e) => log("[cleanup] failed:", e.message)), 60_000);
  await reap().catch(() => {});

  const shutdown = async (sig: string) => {
    if (stopping) return;
    stopping = true;
    log(`[worker] ${sig} – stopping, ${running.size} running job(s) will be requeued`);
    for (const r of running.values()) {
      r.shutdown = true;
      r.ac.abort(new Error("shutdown"));
    }
    wake?.();
    const deadline = Date.now() + 20_000;
    while (running.size && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
    clearInterval(hb);
    clearInterval(reaper);
    clearInterval(cleaner);
    await query("DELETE FROM worker_heartbeats WHERE worker_id = $1", [WORKER_ID]).catch(() => {});
    listener?.release();
    await pool().end().catch(() => {});
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  while (!stopping) {
    if (!listener) listener = await listen().catch(() => null);
    let claimed = false;
    while (!stopping && running.size < CONCURRENCY) {
      let job: JobRow | undefined;
      try {
        job = await claim();
      } catch (e) {
        log("[worker] claim failed:", (e as Error).message);
        break;
      }
      if (!job) break;
      claimed = true;
      void runJob(job);
    }
    if (stopping) break;
    await new Promise<void>((resolve) => {
      const t = setTimeout(resolve, claimed ? 250 : 2000);
      wake = () => {
        clearTimeout(t);
        wake = null;
        resolve();
      };
    });
  }
}

main().catch((e) => {
  console.error("[worker] fatal:", e);
  process.exit(1);
});
