import fsp from "node:fs/promises";
import path from "node:path";
import { config } from "@/lib/config";
import { query } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { removeStored } from "@/lib/storage";

/**
 * Retention & housekeeping. Safe to run concurrently (idempotent), but normally guarded by an
 * advisory lock so only one worker does it.
 */
export async function runCleanup(log = console.log): Promise<Record<string, number>> {
  const s = await getSettings(true);
  const stats: Record<string, number> = {};

  // 1) Files past retention: shorten expiry if the retention setting was reduced, then delete.
  await query(
    "UPDATE files SET expires_at = created_at + make_interval(hours => $1) WHERE deleted_at IS NULL AND expires_at > created_at + make_interval(hours => $1)",
    [s.fileRetentionHours],
  );
  const expired = await query<{ id: string; storage_path: string | null; preview_path: string | null }>(
    "UPDATE files SET deleted_at = now() WHERE deleted_at IS NULL AND expires_at <= now() RETURNING id, storage_path, preview_path",
  );
  for (const f of expired) {
    await removeStored(f.storage_path);
    await removeStored(f.preview_path);
  }
  stats.filesDeleted = expired.length;

  // 2) Uploads that never completed (client aborted): older than 6 hours.
  const stale = await query<{ id: string; storage_path: string | null }>(
    "UPDATE files SET deleted_at = now(), status = 'rejected' WHERE deleted_at IS NULL AND status = 'uploading' AND created_at < now() - interval '6 hours' RETURNING id, storage_path",
  );
  for (const f of stale) await removeStored(f.storage_path);
  stats.staleUploads = stale.length;

  // 3) Mark history entries whose files are gone.
  const marked = await query(
    `UPDATE jobs j SET files_deleted_at = now()
     WHERE files_deleted_at IS NULL AND status IN ('succeeded','failed','canceled')
       AND NOT EXISTS (SELECT 1 FROM files f WHERE f.deleted_at IS NULL AND (f.id = j.output_file_id OR f.id = ANY(j.input_file_ids)))
     RETURNING id`,
  );
  stats.historyMarked = marked.length;

  // 4) History metadata past retention (files are already gone by then).
  const old = await query<{ id: string }>(
    "DELETE FROM jobs WHERE created_at < now() - make_interval(days => $1) AND status IN ('succeeded','failed','canceled') RETURNING id",
    [s.historyRetentionDays],
  );
  await query("DELETE FROM files WHERE deleted_at IS NOT NULL AND created_at < now() - make_interval(days => $1)", [s.historyRetentionDays]);
  stats.historyDeleted = old.length;

  // 5) Transient secrets older than 1 hour (job never ran), counters, heartbeats.
  //    (Expired admin sessions are purged by the app – the worker has no access to admin tables.)
  await query("DELETE FROM transient_secrets WHERE created_at < now() - interval '1 hour'");
  await query("DELETE FROM rate_counters WHERE window_start < now() - interval '2 days'");
  await query("DELETE FROM worker_heartbeats WHERE last_seen_at < now() - interval '7 days'");

  // 6) Orphaned job temp dirs (worker crashed): older than the job timeout + 1 h.
  const jobsDir = path.join(config.tmpDir, "jobs");
  let removedTmp = 0;
  try {
    const cutoff = Date.now() - (config.jobTimeoutSeconds + 3600) * 1000;
    for (const d of await fsp.readdir(jobsDir)) {
      const p = path.join(jobsDir, d);
      const st = await fsp.stat(p).catch(() => null);
      if (st && st.mtimeMs < cutoff) {
        await fsp.rm(p, { recursive: true, force: true });
        removedTmp++;
      }
    }
  } catch {
    /* dir may not exist */
  }
  stats.tmpDirsRemoved = removedTmp;

  // 7) Orphaned storage files (no DB row) older than 1 day – e.g. after a crash mid-upload.
  stats.orphans = await removeOrphans();

  if (Object.values(stats).some((n) => n > 0)) log(`[cleanup] ${JSON.stringify(stats)}`);
  return stats;
}

async function removeOrphans(): Promise<number> {
  let removed = 0;
  const cutoff = Date.now() - 24 * 3600 * 1000;
  for (const kind of ["in", "out", "preview"]) {
    const base = path.join(config.storageDir, kind);
    let days: string[] = [];
    try {
      days = await fsp.readdir(base);
    } catch {
      continue;
    }
    for (const day of days) {
      const dayDir = path.join(base, day);
      const entries = await fsp.readdir(dayDir).catch(() => [] as string[]);
      if (!entries.length) {
        const st = await fsp.stat(dayDir).catch(() => null);
        if (st && st.mtimeMs < cutoff) await fsp.rmdir(dayDir).catch(() => {});
        continue;
      }
      const rels = entries.map((e) => path.posix.join(kind, day, e));
      const known = new Set(
        (await query<{ p: string }>(
          "SELECT storage_path AS p FROM files WHERE storage_path = ANY($1) AND deleted_at IS NULL UNION SELECT preview_path FROM files WHERE preview_path = ANY($1) AND deleted_at IS NULL",
          [rels],
        )).map((r) => r.p),
      );
      for (const rel of rels) {
        if (known.has(rel)) continue;
        const st = await fsp.stat(path.join(config.storageDir, rel)).catch(() => null);
        if (st && st.mtimeMs < cutoff) {
          await removeStored(rel);
          removed++;
        }
      }
    }
  }
  return removed;
}
