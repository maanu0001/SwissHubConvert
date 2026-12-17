/**
 * "Nothing is kept": results are deleted right after their download, the uploaded originals as
 * soon as no other conversion still needs them, and history entries lose file names and links
 * once their files are gone. Everything that is never downloaded is removed by the retention
 * cleanup (default 1 hour).
 */
import { query } from "./db";
import { removeStored } from "./storage";

/** Short grace period after a completed download (some browsers request a file twice). */
export const DOWNLOAD_GRACE_SECONDS = 30;

/** Deletes all files whose expiry has passed and anonymises the affected history. */
export async function deleteExpiredFiles(): Promise<number> {
  const expired = await query<{ storage_path: string | null; preview_path: string | null }>(
    "UPDATE files SET deleted_at = now() WHERE deleted_at IS NULL AND expires_at <= now() RETURNING storage_path, preview_path",
  );
  for (const f of expired) {
    await removeStored(f.storage_path);
    await removeStored(f.preview_path);
  }
  await forgetDeleted();
  return expired.length;
}

/**
 * History entries whose files are all gone: mark them and drop names and source links, so only
 * anonymous statistics remain (formats, sizes, durations, status).
 */
export async function forgetDeleted(): Promise<number> {
  const marked = await query(
    `UPDATE jobs j SET files_deleted_at = COALESCE(files_deleted_at, now()), input_name = NULL, options = options - 'url'
     WHERE (files_deleted_at IS NULL OR input_name IS NOT NULL OR options ? 'url')
       AND status IN ('succeeded','failed','canceled')
       AND NOT EXISTS (SELECT 1 FROM files f WHERE f.deleted_at IS NULL AND (f.id = j.output_file_id OR f.id = ANY(j.input_file_ids)))
     RETURNING id`,
  );
  await query(
    `UPDATE files SET original_name = 'datei' || COALESCE(substring(original_name from '\\.[A-Za-z0-9]{1,8}$'), ''), meta = '{}'
     WHERE deleted_at IS NOT NULL AND (meta <> '{}' OR original_name !~ '^datei(\\.[A-Za-z0-9]{1,8})?$')`,
  );
  return marked.length;
}

/**
 * Called when the result of these jobs was downloaded completely: the result is deleted after
 * the grace period, and so are the originals unless another conversion still needs them.
 */
export async function markDownloaded(jobIds: string[]): Promise<void> {
  if (!jobIds.length) return;
  const grace = `${DOWNLOAD_GRACE_SECONDS} seconds`;
  const jobs = await query<{ output_file_id: string | null; input_file_ids: string[] }>(
    "UPDATE jobs SET downloaded_at = COALESCE(downloaded_at, now()) WHERE id = ANY($1::uuid[]) AND status = 'succeeded' RETURNING output_file_id, input_file_ids",
    [jobIds],
  );
  const outputs = jobs.map((j) => j.output_file_id).filter((x): x is string => !!x);
  await query("UPDATE files SET expires_at = LEAST(expires_at, now() + $2::interval) WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL", [outputs, grace]);

  const inputs = [...new Set(jobs.flatMap((j) => j.input_file_ids))];
  if (inputs.length) {
    // an original stays while another (non-preview) job on it is pending or has an undownloaded result
    const freed = await query<{ id: string }>(
      `UPDATE files f SET expires_at = LEAST(f.expires_at, now() + $2::interval)
       WHERE f.id = ANY($1::uuid[]) AND f.deleted_at IS NULL AND NOT EXISTS (
         SELECT 1 FROM jobs o
         WHERE f.id = ANY(o.input_file_ids) AND o.tool <> 'pdf_thumbs' AND o.downloaded_at IS NULL
           AND (o.status IN ('queued','running')
                OR (o.status = 'succeeded' AND EXISTS (SELECT 1 FROM files x WHERE x.id = o.output_file_id AND x.deleted_at IS NULL))))
       RETURNING f.id`,
      [inputs, grace],
    );
    const ids = freed.map((r) => r.id);
    if (ids.length) {
      // previews (page thumbnails, waveforms) of those originals go with them
      await query(
        `UPDATE files SET expires_at = LEAST(expires_at, now() + $2::interval)
         WHERE deleted_at IS NULL AND id IN (SELECT output_file_id FROM jobs WHERE tool = 'pdf_thumbs' AND input_file_ids && $1::uuid[] AND output_file_id IS NOT NULL)`,
        [ids, grace],
      );
    }
  }
  const t = setTimeout(() => void deleteExpiredFiles().catch(() => {}), (DOWNLOAD_GRACE_SECONDS + 1) * 1000);
  t.unref?.();
}
