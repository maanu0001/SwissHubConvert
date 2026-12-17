import { query, queryOne } from "./db";
import { deleteJobFiles } from "./jobs";
import { storageStatus } from "./storage";
import { deleteExpiredFiles } from "./purge";
import { getSettings } from "./settings";
import type { Category, FormatId, JobTool } from "./capabilities";

export interface HistoryFilter {
  q?: string;
  status?: string;
  category?: string;
  format?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export interface HistoryRow {
  id: string;
  tool: JobTool;
  category: Category;
  source_format: FormatId | null;
  target_format: FormatId | null;
  status: string;
  input_name: string | null;
  input_size: number | null;
  output_size: number | null;
  error_code: string | null;
  error_message: string | null;
  warnings: string[];
  result_info: Record<string, unknown> | null;
  created_at: Date;
  started_at: Date | null;
  finished_at: Date | null;
  files_deleted_at: Date | null;
  downloaded_at: Date | null;
  expires_at: Date | null;
  input_file_ids: string[];
  output_file_id: string | null;
  output_name: string | null;
  output_available: boolean;
  input_available: boolean;
  input_preview: boolean;
  output_preview: boolean;
  first_input_id: string | null;
  attempts: number;
}

const STATUSES = ["queued", "running", "succeeded", "failed", "canceled"];
const CATEGORIES = ["image", "audio", "video", "document", "pdf", "link"];

export async function listHistory(f: HistoryFilter): Promise<{ rows: HistoryRow[]; total: number; page: number; pageSize: number }> {
  const where: string[] = ["j.tool <> 'pdf_thumbs'"];
  const params: unknown[] = [];
  const add = (sql: string, v: unknown) => {
    params.push(v);
    where.push(sql.replace("?", `$${params.length}`));
  };
  if (f.q?.trim()) {
    params.push(`%${f.q.trim().replace(/[%_\\]/g, (m) => "\\" + m)}%`);
    params.push(f.q.trim());
    where.push(`(j.input_name ILIKE $${params.length - 1} OR j.id::text = $${params.length})`);
  }
  if (f.status && STATUSES.includes(f.status)) add("j.status = ?", f.status);
  if (f.status === "files_deleted") where.push("j.files_deleted_at IS NOT NULL");
  if (f.status === "downloaded") where.push("j.downloaded_at IS NOT NULL");
  if (f.category && CATEGORIES.includes(f.category)) add("j.category = ?", f.category);
  if (f.format && /^[a-z0-9]{2,5}$/.test(f.format)) {
    params.push(f.format);
    where.push(`(j.source_format = $${params.length} OR j.target_format = $${params.length})`);
  }
  if (f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from)) add("j.created_at >= ?::date", f.from);
  if (f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to)) add("j.created_at < (?::date + 1)", f.to);
  const pageSize = Math.min(Math.max(f.pageSize ?? 50, 10), 200);
  const page = Math.max(f.page ?? 1, 1);
  const w = `WHERE ${where.join(" AND ")}`;
  const total = (await queryOne<{ n: number }>(`SELECT COUNT(*)::int AS n FROM jobs j ${w}`, params))?.n ?? 0;
  const rows = await query<HistoryRow>(
    `SELECT j.id, j.tool, j.category, j.source_format, j.target_format, j.status, j.input_name, j.input_size, j.output_size,
            j.error_code, j.error_message, j.warnings, j.result_info, j.created_at, j.started_at, j.finished_at, j.files_deleted_at, j.downloaded_at,
            CASE WHEN (o.id IS NOT NULL AND o.deleted_at IS NULL) OR (i.id IS NOT NULL AND i.deleted_at IS NULL)
                 THEN GREATEST(CASE WHEN o.deleted_at IS NULL THEN o.expires_at END, CASE WHEN i.deleted_at IS NULL THEN i.expires_at END) END AS expires_at,
            j.input_file_ids, j.output_file_id, j.attempts,
            o.original_name AS output_name,
            (o.id IS NOT NULL AND o.deleted_at IS NULL AND o.expires_at > now()) AS output_available,
            (o.preview_path IS NOT NULL AND o.deleted_at IS NULL) AS output_preview,
            (i.id IS NOT NULL AND i.deleted_at IS NULL AND i.expires_at > now()) AS input_available,
            (i.preview_path IS NOT NULL AND i.deleted_at IS NULL) AS input_preview,
            i.id AS first_input_id
     FROM jobs j
     LEFT JOIN files o ON o.id = j.output_file_id
     LEFT JOIN files i ON i.id = j.input_file_ids[1]
     ${w}
     ORDER BY j.created_at DESC
     LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    params,
  );
  return { rows, total, page, pageSize };
}

export async function deleteHistory(ids: string[], mode: "files" | "entries"): Promise<number> {
  let n = 0;
  for (const id of ids.slice(0, 500)) {
    await deleteJobFiles(id, true);
    if (mode === "entries") await query("DELETE FROM jobs WHERE id = $1", [id]);
    n++;
  }
  return n;
}

export async function dashboardStats() {
  const storage = await storageStatus();
  const queue = await query<{ queue: string; status: string; n: number }>(
    "SELECT queue, status, COUNT(*)::int AS n FROM jobs WHERE status IN ('queued','running') GROUP BY queue, status",
  );
  const workers = await query<{ worker_id: string; queues: string[]; hostname: string; concurrency: number; running_jobs: number; tools: Record<string, boolean>; started_at: Date; last_seen_at: Date; alive: boolean }>(
    "SELECT *, last_seen_at > now() - interval '45 seconds' AS alive FROM worker_heartbeats ORDER BY last_seen_at DESC",
  );
  const last24 = await query<{ status: string; n: number }>(
    "SELECT status, COUNT(*)::int AS n FROM jobs WHERE created_at > now() - interval '24 hours' AND tool <> 'pdf_thumbs' GROUP BY status",
  );
  const top = await query<{ tool: string; source_format: string | null; target_format: string | null; n: number }>(
    `SELECT tool, source_format, target_format, COUNT(*)::int AS n FROM jobs
     WHERE created_at > now() - interval '30 days' AND tool <> 'pdf_thumbs'
     GROUP BY tool, source_format, target_format ORDER BY n DESC LIMIT 10`,
  );
  const durations = await queryOne<{ avg_ms: number | null; p95_ms: number | null }>(
    `SELECT AVG(EXTRACT(EPOCH FROM finished_at - started_at) * 1000)::int AS avg_ms,
            (PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM finished_at - started_at) * 1000))::int AS p95_ms
     FROM jobs WHERE status = 'succeeded' AND finished_at > now() - interval '24 hours'`,
  );
  const oldestQueued = await queryOne<{ age_s: number | null }>("SELECT EXTRACT(EPOCH FROM now() - MIN(created_at))::int AS age_s FROM jobs WHERE status = 'queued'");

  // privacy: what is on the server right now, and how files left it
  const present = await queryOne<{ n: number; bytes: string; oldest_s: number | null; next_s: number | null }>(
    `SELECT COUNT(*)::int AS n, COALESCE(SUM(size_bytes), 0)::bigint AS bytes,
            EXTRACT(EPOCH FROM now() - MIN(created_at))::int AS oldest_s,
            GREATEST(0, EXTRACT(EPOCH FROM MIN(expires_at) - now()))::int AS next_s
     FROM files WHERE deleted_at IS NULL AND status = 'ready'`,
  );
  const gone = await queryOne<{ downloaded: number; expired: number }>(
    `SELECT COUNT(*) FILTER (WHERE downloaded_at IS NOT NULL)::int AS downloaded,
            COUNT(*) FILTER (WHERE downloaded_at IS NULL AND files_deleted_at IS NOT NULL)::int AS expired
     FROM jobs WHERE tool <> 'pdf_thumbs' AND status = 'succeeded' AND created_at > now() - interval '24 hours'`,
  );
  // activity of the last 14 days (local calendar days)
  const daily = await query<{ d: string; ok: number; failed: number }>(
    `SELECT to_char(date_trunc('day', created_at AT TIME ZONE $1), 'YYYY-MM-DD') AS d,
            COUNT(*) FILTER (WHERE status = 'succeeded')::int AS ok,
            COUNT(*) FILTER (WHERE status = 'failed')::int AS failed
     FROM jobs WHERE tool <> 'pdf_thumbs' AND created_at > now() - interval '14 days'
     GROUP BY 1 ORDER BY 1`,
    [process.env.APP_TIMEZONE ?? "Europe/Zurich"],
  );
  const categories = await query<{ category: string; n: number }>(
    "SELECT category, COUNT(*)::int AS n FROM jobs WHERE tool <> 'pdf_thumbs' AND created_at > now() - interval '30 days' GROUP BY category ORDER BY n DESC",
  );
  const errors = await query<{ code: string | null; message: string | null; n: number }>(
    `SELECT error_code AS code, MIN(error_message) AS message, COUNT(*)::int AS n FROM jobs
     WHERE status = 'failed' AND tool <> 'pdf_thumbs' AND created_at > now() - interval '7 days'
     GROUP BY error_code ORDER BY n DESC LIMIT 6`,
  );
  const volume = await queryOne<{ input: string; output: string }>(
    `SELECT COALESCE(SUM(input_size), 0)::bigint AS input, COALESCE(SUM(output_size), 0)::bigint AS output
     FROM jobs WHERE tool <> 'pdf_thumbs' AND created_at > now() - interval '24 hours'`,
  );
  const retentionHours = (await getSettings()).fileRetentionHours;
  return {
    retentionHours,
    storage, queue, workers, last24, top, durations, oldestQueuedSeconds: oldestQueued?.age_s ?? null,
    present: { files: present?.n ?? 0, bytes: Number(present?.bytes ?? 0), oldestSeconds: present?.oldest_s ?? null, nextDeleteSeconds: present?.next_s ?? null },
    gone: { downloaded: gone?.downloaded ?? 0, expired: gone?.expired ?? 0 },
    daily, categories, errors,
    volume: { input: Number(volume?.input ?? 0), output: Number(volume?.output ?? 0) },
  };
}

/**
 * Emergency button: deletes every stored file now (originals, results, previews). Jobs that are
 * still running are canceled first.
 */
export async function purgeAllFiles(): Promise<number> {
  const active = await query<{ id: string }>("SELECT id FROM jobs WHERE status IN ('queued','running')");
  for (const j of active) await deleteJobFiles(j.id, true);
  await query("UPDATE files SET expires_at = now() WHERE deleted_at IS NULL");
  return deleteExpiredFiles();
}
