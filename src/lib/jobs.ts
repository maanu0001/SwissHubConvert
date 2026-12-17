import { query, queryOne, tx } from "./db";
import {
  categoryOf, FORMATS, getCompression, getConversion, isAvailable, JOB_TOOL_REQUIRES, OCR_INPUTS,
  type Category, type ExternalTool, type FormatId, type JobTool, type ToolAvailability, IMAGE_FORMATS, AUDIO_FORMATS, linkSourceFor,
} from "./capabilities";
import { parseOptions, type JobOptions } from "./options";
import { UserError } from "./errors";
import { newId, storageStatus, deleteFileRecord, isUuid } from "./storage";
import { randomToken, sha256, tokenMatches, encryptSecret } from "./security";
import { getSettings } from "./settings";
import { hit } from "./ratelimit";

export interface FileRow {
  id: string;
  kind: "input" | "output";
  storage_path: string | null;
  original_name: string;
  format: FormatId | null;
  mime: string | null;
  size_bytes: number;
  status: string;
  access_hash: Buffer;
  client_hash: string | null;
  meta: Record<string, unknown>;
  preview_path: string | null;
  created_at: Date;
  expires_at: Date;
  deleted_at: Date | null;
}

export type JobStatus = "queued" | "running" | "succeeded" | "failed" | "canceled";

export interface JobRow {
  id: string;
  batch_id: string | null;
  tool: JobTool;
  category: Category;
  source_format: FormatId | null;
  target_format: FormatId | null;
  input_file_ids: string[];
  output_file_id: string | null;
  options: JobOptions;
  queue: string;
  status: JobStatus;
  stage: string | null;
  progress: number | null;
  error_code: string | null;
  error_message: string | null;
  warnings: string[];
  result_info: Record<string, unknown> | null;
  attempts: number;
  max_attempts: number;
  priority: number;
  cancel_requested: boolean;
  locked_by: string | null;
  lease_until: Date | null;
  access_hash: Buffer;
  client_hash: string | null;
  input_name: string | null;
  input_size: number | null;
  output_size: number | null;
  parent_job_id: string | null;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
  files_deleted_at: Date | null;
  downloaded_at: Date | null;
}

// ---------------------------------------------------------------------------
// Tool availability reported by workers
// ---------------------------------------------------------------------------

let toolsCache: { at: number; value: ToolAvailability } | null = null;

export async function toolAvailability(): Promise<ToolAvailability> {
  if (toolsCache && Date.now() - toolsCache.at < 10_000) return toolsCache.value;
  const rows = await query<{ tools: Record<string, boolean> }>(
    "SELECT tools FROM worker_heartbeats WHERE last_seen_at > now() - interval '1 day'",
  );
  let value: ToolAvailability = null;
  if (rows.length) {
    const merged: Record<string, boolean> = {};
    for (const r of rows) for (const [k, v] of Object.entries(r.tools ?? {})) merged[k] = merged[k] || v;
    value = merged as ToolAvailability;
  }
  toolsCache = { at: Date.now(), value };
  return value;
}

// ---------------------------------------------------------------------------
// Admission control
// ---------------------------------------------------------------------------

export async function assertCanAcceptUpload(client: string, declaredBytes: number | null): Promise<void> {
  const s = await getSettings();
  if (s.maintenanceMessage) throw new UserError("maintenance", s.maintenanceMessage, 503);
  const st = await storageStatus();
  if (st.full) throw new UserError("storage_full", "Der Dienst ist momentan ausgelastet (Speicher knapp). Bitte später erneut versuchen.", 503);
  if (declaredBytes !== null && declaredBytes > s.maxUploadMb * 1024 * 1024) {
    throw new UserError("too_large", `Die Datei ist zu gross (maximal ${s.maxUploadMb} MB).`, 413);
  }
  const up = await hit(`upload:${client}`, 3600, s.uploadsPerHourPerClient);
  if (!up.allowed) throw new UserError("rate_limited", "Zu viele Uploads in kurzer Zeit. Bitte etwas warten.", 429);
  if (declaredBytes) await chargeVolume(client, declaredBytes);
}

/** Counts bytes against the per-client and global daily volume. */
export async function chargeVolume(client: string, bytes: number): Promise<void> {
  const s = await getSettings();
  const own = await hit(`volume:${client}`, 86400, s.dailyVolumePerClientMb * 1024 * 1024, bytes);
  if (!own.allowed) throw new UserError("volume_limit", "Ihr Tagesvolumen ist erreicht. Bitte morgen erneut versuchen.", 429);
  const all = await hit("volume:global", 86400, s.dailyVolumeGlobalMb * 1024 * 1024, bytes);
  if (!all.allowed) throw new UserError("volume_limit", "Das tägliche Gesamtvolumen des Dienstes ist erreicht. Bitte später erneut versuchen.", 503);
}

async function assertCanEnqueue(client: string, count: number, link = false): Promise<void> {
  const s = await getSettings();
  if (s.maintenanceMessage) throw new UserError("maintenance", s.maintenanceMessage, 503);
  const st = await storageStatus();
  if (st.full) throw new UserError("storage_full", "Der Dienst ist momentan ausgelastet (Speicher knapp). Bitte später erneut versuchen.", 503);
  const q = await queryOne<{ n: number }>("SELECT COUNT(*)::int AS n FROM jobs WHERE status = 'queued'");
  if ((q?.n ?? 0) + count > s.maxQueuedJobs) throw new UserError("queue_full", "Die Warteschlange ist voll. Bitte in einigen Minuten erneut versuchen.", 503);
  const active = await queryOne<{ n: number }>("SELECT COUNT(*)::int AS n FROM jobs WHERE client_hash = $1 AND status IN ('queued','running')", [client]);
  if ((active?.n ?? 0) + count > s.maxActiveJobsPerClient) throw new UserError("too_many_active", `Sie haben bereits ${active?.n} laufende Aufträge. Bitte warten, bis diese fertig sind.`, 429);
  const r = await hit(`jobs:${client}`, 3600, s.jobsPerHourPerClient, count);
  if (!r.allowed) throw new UserError("rate_limited", "Zu viele Aufträge in kurzer Zeit. Bitte etwas warten.", 429);
  if (link) {
    const l = await hit(`links:${client}`, 3600, 20);
    if (!l.allowed) throw new UserError("rate_limited", "Zu viele Link-Downloads in kurzer Zeit. Bitte etwas warten.", 429);
  }
}

// ---------------------------------------------------------------------------
// Job creation
// ---------------------------------------------------------------------------

export interface InputRef {
  id: string;
  token: string;
}

export interface JobRequest {
  tool: JobTool;
  inputs: InputRef[];
  target?: FormatId;
  options?: unknown;
  password?: string;
  batchId?: string;
}

interface ValidatedJob {
  tool: JobTool;
  category: Category;
  sourceFormat: FormatId | null;
  targetFormat: FormatId | null;
  inputs: FileRow[];
  options: JobOptions;
  queue: string;
  requires: ExternalTool[];
}

async function loadInputs(refs: InputRef[]): Promise<FileRow[]> {
  const out: FileRow[] = [];
  for (const ref of refs) {
    if (!isUuid(ref?.id)) throw new UserError("bad_input", "Ungültige Datei-Referenz.");
    const f = await queryOne<FileRow>("SELECT * FROM files WHERE id = $1 AND kind = 'input'", [ref.id]);
    if (!f || !tokenMatches(ref.token, f.access_hash)) throw new UserError("not_found", "Datei nicht gefunden.", 404);
    if (f.deleted_at || f.expires_at < new Date()) throw new UserError("expired", "Die Datei ist abgelaufen oder wurde gelöscht. Bitte erneut hochladen.", 410);
    if (f.status !== "ready" || !f.format) throw new UserError("not_ready", "Die Datei ist noch nicht vollständig hochgeladen.", 409);
    out.push(f);
  }
  return out;
}

export async function validateJob(req: JobRequest): Promise<ValidatedJob> {
  const tool = req.tool;
  if (!(tool in JOB_TOOL_REQUIRES) || tool === "pdf_thumbs") throw new UserError("bad_tool", "Unbekanntes Werkzeug.");
  const parsed = parseOptions(req.options);
  if (!parsed.ok) throw new UserError("bad_options", parsed.error);
  const options = parsed.value;
  const inputs = tool === "link_download" ? [] : await loadInputs(req.inputs ?? []);
  const one = () => {
    if (inputs.length !== 1) throw new UserError("bad_input", "Für dieses Werkzeug genau eine Datei auswählen.");
    return inputs[0];
  };
  const requires: ExternalTool[] = [...JOB_TOOL_REQUIRES[tool]];
  let category: Category;
  let sourceFormat: FormatId | null = null;
  let targetFormat: FormatId | null = req.target ?? null;
  let queue = "main";

  if (options.clips && tool !== "audio_join" && options.clips.some((c) => (c.input ?? 0) >= inputs.length)) {
    throw new UserError("bad_options", "Ein Clip verweist auf eine Datei, die fehlt.");
  }
  switch (tool) {
    case "convert": {
      const f = one();
      sourceFormat = f.format!;
      if (!targetFormat) throw new UserError("bad_target", "Bitte ein Zielformat wählen.");
      const conv = getConversion(sourceFormat, targetFormat);
      if (!conv) throw new UserError("unsupported_conversion", `${FORMATS[sourceFormat].label} kann nicht in ${FORMATS[targetFormat]?.label ?? targetFormat} umgewandelt werden.`);
      requires.push(...conv.requires);
      if (sourceFormat === "pdf" && (targetFormat === "docx" || targetFormat === "odt" || targetFormat === "rtf") && options.ocr) requires.push("ocrmypdf", "tesseract");
      category = categoryOf(sourceFormat);
      break;
    }
    case "compress": {
      const f = one();
      sourceFormat = f.format!;
      const c = getCompression(sourceFormat);
      if (!c) throw new UserError("unsupported", `${FORMATS[sourceFormat].label}-Dateien können nicht komprimiert werden.`);
      requires.push(...c.requires);
      targetFormat = options.toFlac && (sourceFormat === "wav" || sourceFormat === "aiff") ? "flac" : sourceFormat;
      category = categoryOf(sourceFormat);
      break;
    }
    case "images_to_pdf": {
      if (inputs.length < 1 || inputs.length > 200) throw new UserError("bad_input", "Bitte 1 bis 200 Bilder auswählen.");
      for (const f of inputs) {
        if (!(IMAGE_FORMATS as readonly string[]).includes(f.format!)) throw new UserError("bad_input", `«${f.original_name}» ist kein unterstütztes Bild.`);
        requires.push(...(FORMATS[f.format!].decodeRequires ?? []));
      }
      sourceFormat = inputs[0].format;
      targetFormat = "pdf";
      category = "pdf";
      break;
    }
    case "pdf_merge": {
      if (inputs.length < 2 || inputs.length > 100) throw new UserError("bad_input", "Bitte 2 bis 100 PDF-Dateien auswählen.");
      for (const f of inputs) if (f.format !== "pdf") throw new UserError("bad_input", `«${f.original_name}» ist keine PDF-Datei.`);
      sourceFormat = "pdf";
      targetFormat = "pdf";
      category = "pdf";
      break;
    }
    case "pdf_split":
    case "pdf_edit": {
      if (tool === "pdf_edit") {
        if (inputs.length < 1 || inputs.length > 20) throw new UserError("bad_input", "Bitte 1 bis 20 PDF-Dateien auswählen.");
        for (const f of inputs) if (f.format !== "pdf") throw new UserError("bad_input", `«${f.original_name}» ist keine PDF-Datei.`);
        if (!options.pageOps?.length) throw new UserError("bad_options", "Bitte mindestens eine Seite behalten.");
        if (options.pageOps.some((o) => (o.file ?? 0) >= inputs.length)) throw new UserError("bad_options", "Ungültige Datei-Referenz in der Seitenliste.");
      } else {
        const f = one();
        if (f.format !== "pdf") throw new UserError("bad_input", "Bitte eine PDF-Datei auswählen.");
        if (options.splitMode === "ranges" && !options.ranges?.trim()) throw new UserError("bad_options", "Bitte Seitenbereiche angeben.");
      }
      sourceFormat = "pdf";
      targetFormat = tool === "pdf_split" ? "zip" : "pdf";
      category = "pdf";
      break;
    }
    case "audio_join": {
      if (inputs.length < 1 || inputs.length > 50) throw new UserError("bad_input", "Bitte 1 bis 50 Audio- oder Videodateien auswählen.");
      for (const f of inputs) {
        const c = categoryOf(f.format!);
        if (c !== "audio" && c !== "video") throw new UserError("bad_input", `«${f.original_name}» ist keine Audio- oder Videodatei.`);
      }
      if (!targetFormat || !(AUDIO_FORMATS as readonly string[]).includes(targetFormat)) throw new UserError("bad_target", "Bitte ein Audio-Zielformat wählen.");
      if (options.clips) {
        const explicit = options.clips.some((c) => c.input !== undefined);
        if (!explicit && options.clips.length !== inputs.length) throw new UserError("bad_options", "Die Clip-Liste passt nicht zu den Dateien.");
        if (explicit && options.clips.some((c) => c.input === undefined || c.input >= inputs.length)) throw new UserError("bad_options", "Ein Clip verweist auf eine Datei, die fehlt.");
        if (!options.clips.length) throw new UserError("bad_options", "Mindestens ein Clip ist nötig.");
      }
      sourceFormat = inputs[0].format;
      category = "audio";
      break;
    }
    case "pdf_ocr": {
      const f = one();
      if (!OCR_INPUTS.includes(f.format!)) throw new UserError("bad_input", "Texterkennung ist nur für PDF und Bilder möglich.");
      requires.push(...(FORMATS[f.format!].decodeRequires ?? []));
      if (options.ocrOutput === "docx") requires.push("soffice");
      sourceFormat = f.format;
      targetFormat = options.ocrOutput ?? "pdf";
      category = "pdf";
      break;
    }
    case "link_download": {
      const s = await getSettings();
      if (!s.linkDownloadsEnabled) throw new UserError("disabled", "Link-Downloads sind derzeit deaktiviert.", 503);
      if (!options.url) throw new UserError("bad_options", "Bitte einen Link angeben.");
      let u: URL;
      try {
        u = new URL(options.url);
      } catch {
        throw new UserError("bad_url", "Ungültiger Link.");
      }
      if (u.protocol !== "https:" && u.protocol !== "http:") throw new UserError("bad_url", "Nur HTTP(S)-Links sind erlaubt.");
      if (u.username || u.password) throw new UserError("bad_url", "Links mit Zugangsdaten sind nicht erlaubt.");
      if (linkSourceFor(u).id === "youtube") requires.push("yt-dlp");
      const fetchWorker = await queryOne("SELECT 1 FROM worker_heartbeats WHERE 'fetch' = ANY(queues) AND last_seen_at > now() - interval '2 minutes' LIMIT 1");
      if (!fetchWorker) throw new UserError("tool_unavailable", "Link-Downloads sind momentan nicht verfügbar (kein Download-Worker aktiv).", 503);
      targetFormat = options.linkTarget === "mp3" ? "mp3" : options.linkTarget === "mp4" ? "mp4" : null;
      category = "link";
      queue = "fetch";
      break;
    }
    default:
      throw new UserError("bad_tool", "Unbekanntes Werkzeug.");
  }

  const tools = await toolAvailability();
  if (!isAvailable(requires, tools)) {
    throw new UserError("tool_unavailable", "Diese Umwandlung ist auf dem Server momentan nicht verfügbar.", 503);
  }
  return { tool, category, sourceFormat, targetFormat, inputs, options, queue, requires };
}

export interface CreatedJob {
  id: string;
  token: string;
}

export async function createJob(req: JobRequest, client: string): Promise<CreatedJob> {
  const v = await validateJob(req);
  await assertCanEnqueue(client, 1, v.tool === "link_download");
  if (req.password !== undefined && (typeof req.password !== "string" || req.password.length > 1024)) {
    throw new UserError("bad_password", "Ungültiges Passwort.");
  }
  const id = newId();
  const token = randomToken();
  const inputName = v.tool === "link_download" ? safeUrlLabel(v.options.url!) : v.inputs.map((f) => f.original_name).join(", ").slice(0, 500);
  const inputSize = v.inputs.reduce((a, f) => a + Number(f.size_bytes), 0);
  const batchId = isUuid(req.batchId) ? req.batchId : null;
  await tx(async (c) => {
    await c.query(
      `INSERT INTO jobs (id, batch_id, tool, category, source_format, target_format, input_file_ids, options, queue, status,
                         access_hash, client_hash, input_name, input_size, priority)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'queued',$10,$11,$12,$13,$14)`,
      [id, batchId, v.tool, v.category, v.sourceFormat, v.targetFormat, v.inputs.map((f) => f.id), JSON.stringify(v.options), v.queue,
        sha256(token), client, inputName, inputSize, v.tool === "pdf_thumbs" ? 10 : 0],
    );
    if (req.password) {
      await c.query("INSERT INTO transient_secrets (job_id, ciphertext) VALUES ($1, $2)", [id, encryptSecret(req.password)]);
    }
    await c.query("SELECT pg_notify('shc_jobs', $1)", [v.queue]);
  });
  return { id, token };
}

/** Formats for which the worker can render an input preview (pages, frames or audio proxy). */
export function previewSupported(format: FormatId): boolean {
  const c = FORMATS[format]?.category;
  if (format === "svg" || format === "zip") return false;
  return c === "image" || c === "video" || c === "audio" || c === "document" || format === "pdf";
}

/** Internal job (page thumbnails / input preview) that does not count against user limits. */
export async function createThumbJob(input: InputRef, client: string, password?: string, zoomPage?: number): Promise<CreatedJob> {
  const [f] = await loadInputs([input]);
  if (!f.format || !previewSupported(f.format)) throw new UserError("bad_input", "Für dieses Format gibt es keine Vorschau.");
  if (zoomPage !== undefined && (f.format !== "pdf" || !Number.isInteger(zoomPage) || zoomPage < 1 || zoomPage > 10000)) {
    throw new UserError("bad_input", "Ungültige Seite.");
  }
  const r = await hit(`thumbs:${client}`, 3600, 600);
  if (!r.allowed) throw new UserError("rate_limited", "Zu viele Anfragen.", 429);
  const id = newId();
  const token = randomToken();
  await tx(async (c) => {
    await c.query(
      `INSERT INTO jobs (id, tool, category, source_format, target_format, input_file_ids, options, queue, status, access_hash, client_hash, input_name, input_size, priority)
       VALUES ($1,'pdf_thumbs',$7,$8,NULL,$2,$9,'main','queued',$3,$4,$5,$6,10)`,
      [id, [f.id], sha256(token), client, f.original_name, f.size_bytes, categoryOf(f.format!), f.format, JSON.stringify(zoomPage ? { zoomPage } : {})],
    );
    if (password) await c.query("INSERT INTO transient_secrets (job_id, ciphertext) VALUES ($1, $2)", [id, encryptSecret(password)]);
    await c.query("SELECT pg_notify('shc_jobs', 'main')");
  });
  return { id, token };
}

function safeUrlLabel(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname}${u.pathname}`.slice(0, 300);
  } catch {
    return "Link";
  }
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

export interface PublicJob {
  id: string;
  tool: JobTool;
  status: JobStatus;
  stage: string | null;
  progress: number | null;
  queuePosition: number | null;
  error: { code: string; message: string } | null;
  warnings: string[];
  resultInfo: Record<string, unknown> | null;
  sourceFormat: FormatId | null;
  targetFormat: FormatId | null;
  output: null | { name: string; size: number; format: FormatId | null; mime: string | null; downloadUrl: string; previewUrl: string | null; previewKind: "image" | "audio" | "video" | null; expiresAt: string };
  filesDeleted: boolean;
  downloaded: boolean;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export async function getJobForToken(id: string, token: string): Promise<JobRow> {
  if (!isUuid(id)) throw new UserError("not_found", "Auftrag nicht gefunden.", 404);
  const j = await queryOne<JobRow>("SELECT * FROM jobs WHERE id = $1", [id]);
  if (!j || !tokenMatches(token, j.access_hash)) throw new UserError("not_found", "Auftrag nicht gefunden.", 404);
  return j;
}

export async function publicJob(j: JobRow, token: string): Promise<PublicJob> {
  let queuePosition: number | null = null;
  if (j.status === "queued") {
    const r = await queryOne<{ n: number }>(
      "SELECT COUNT(*)::int AS n FROM jobs WHERE status = 'queued' AND queue = $1 AND (priority > $2 OR (priority = $2 AND created_at < $3))",
      [j.queue, j.priority, j.created_at],
    );
    queuePosition = (r?.n ?? 0) + 1;
  }
  let output: PublicJob["output"] = null;
  if (j.status === "succeeded" && j.output_file_id) {
    const f = await queryOne<FileRow>("SELECT * FROM files WHERE id = $1", [j.output_file_id]);
    if (f && !f.deleted_at && f.expires_at > new Date()) {
      const t = encodeURIComponent(token);
      const fmt = f.format ? FORMATS[f.format] : null;
      const kind = fmt?.browserPreview ?? (f.preview_path ? "image" : null);
      const previewUrl = f.preview_path ? `/api/jobs/${j.id}/preview?token=${t}` : fmt?.browserPreview ? `/api/jobs/${j.id}/download?inline=1&token=${t}` : null;
      output = {
        name: f.original_name,
        size: Number(f.size_bytes),
        format: f.format,
        mime: f.mime,
        downloadUrl: `/api/jobs/${j.id}/download?token=${t}`,
        previewUrl,
        previewKind: f.preview_path ? "image" : previewUrl ? (kind as "image" | "audio" | "video") : null,
        expiresAt: f.expires_at.toISOString(),
      };
    }
  }
  return {
    id: j.id,
    tool: j.tool,
    status: j.status,
    stage: j.stage,
    progress: j.progress,
    queuePosition,
    error: j.status === "failed" || j.status === "canceled" ? { code: j.error_code ?? "failed", message: j.error_message ?? (j.status === "canceled" ? "Abgebrochen." : "Die Verarbeitung ist fehlgeschlagen.") } : null,
    warnings: j.warnings ?? [],
    resultInfo: j.result_info,
    sourceFormat: j.source_format,
    targetFormat: j.target_format,
    output,
    filesDeleted: !!j.files_deleted_at,
    downloaded: !!j.downloaded_at,
    createdAt: j.created_at.toISOString(),
    startedAt: j.started_at?.toISOString() ?? null,
    finishedAt: j.finished_at?.toISOString() ?? null,
  };
}

// ---------------------------------------------------------------------------
// Cancel / retry / delete
// ---------------------------------------------------------------------------

export async function cancelJob(id: string, reason = "Vom Benutzer abgebrochen."): Promise<void> {
  await query(
    `UPDATE jobs SET status = 'canceled', finished_at = now(), error_code = 'canceled', error_message = $2
     WHERE id = $1 AND status = 'queued'`,
    [id, reason],
  );
  const r = await query("UPDATE jobs SET cancel_requested = true WHERE id = $1 AND status = 'running' RETURNING id", [id]);
  if (r.length) await query("SELECT pg_notify('shc_cancel', $1)", [id]);
  await query("DELETE FROM transient_secrets WHERE job_id = $1 AND EXISTS (SELECT 1 FROM jobs WHERE id = $1 AND status IN ('canceled','failed','succeeded'))", [id]);
}

export async function retryJob(j: JobRow, client: string, password?: string): Promise<CreatedJob> {
  if (j.status !== "failed" && j.status !== "canceled") throw new UserError("not_retryable", "Nur fehlgeschlagene oder abgebrochene Aufträge können wiederholt werden.", 409);
  if (j.tool === "link_download") {
    return createJob({ tool: j.tool, inputs: [], target: j.target_format ?? undefined, options: j.options, batchId: j.batch_id ?? undefined }, client);
  }
  // Re-use inputs by id; the caller proved access with the job token.
  const inputs = await query<FileRow>("SELECT * FROM files WHERE id = ANY($1::uuid[])", [j.input_file_ids]);
  if (inputs.length !== j.input_file_ids.length || inputs.some((f) => f.deleted_at || f.expires_at < new Date())) {
    throw new UserError("expired", "Die Originaldatei ist nicht mehr vorhanden. Bitte erneut hochladen.", 410);
  }
  await assertCanEnqueue(client, 1);
  const id = newId();
  const token = randomToken();
  await tx(async (c) => {
    await c.query(
      `INSERT INTO jobs (id, batch_id, tool, category, source_format, target_format, input_file_ids, options, queue, status, access_hash, client_hash, input_name, input_size, parent_job_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'queued',$10,$11,$12,$13,$14)`,
      [id, j.batch_id, j.tool, j.category, j.source_format, j.target_format, j.input_file_ids, JSON.stringify(j.options), j.queue, sha256(token), client, j.input_name, j.input_size, j.id],
    );
    if (password) await c.query("INSERT INTO transient_secrets (job_id, ciphertext) VALUES ($1, $2)", [id, encryptSecret(password)]);
    await c.query("SELECT pg_notify('shc_jobs', $1)", [j.queue]);
  });
  return { id, token };
}

/** Deletes the files of a job (output) and marks the history entry. */
export async function deleteJobFiles(jobId: string, alsoInputs: boolean): Promise<void> {
  const j = await queryOne<JobRow>("SELECT * FROM jobs WHERE id = $1", [jobId]);
  if (!j) return;
  if (j.status === "queued" || j.status === "running") await cancelJob(j.id, "Dateien gelöscht.");
  if (j.output_file_id) await deleteFileRecord(j.output_file_id);
  if (alsoInputs) for (const fid of j.input_file_ids) await deleteFileRecord(fid);
  await query("UPDATE jobs SET files_deleted_at = COALESCE(files_deleted_at, now()) WHERE id = $1", [jobId]);
}

/** Deletes an uploaded file and everything derived from it (public "Löschen"). */
export async function deleteInputCascade(fileId: string): Promise<void> {
  const jobs = await query<{ id: string }>("SELECT id FROM jobs WHERE $1 = ANY(input_file_ids)", [fileId]);
  for (const j of jobs) await deleteJobFiles(j.id, false);
  await deleteFileRecord(fileId);
  // Jobs whose other inputs still exist keep them; mark all affected jobs.
  await query("UPDATE jobs SET files_deleted_at = COALESCE(files_deleted_at, now()) WHERE $1 = ANY(input_file_ids)", [fileId]);
}
