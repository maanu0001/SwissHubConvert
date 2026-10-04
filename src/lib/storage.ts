import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "./config";
import { query, queryOne } from "./db";
import { getSettings } from "./settings";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function newId(): string {
  return crypto.randomUUID();
}

export function isUuid(s: unknown): s is string {
  return typeof s === "string" && UUID_RE.test(s);
}

/** Relative storage path for a file id. Ids are random UUIDs; names never come from users. */
export function relPathFor(kind: "in" | "out" | "preview", id: string): string {
  if (!isUuid(id)) throw new Error("invalid id");
  const day = new Date().toISOString().slice(0, 10);
  return kind === "preview" ? path.posix.join("preview", day, `${id}.webp`) : path.posix.join(kind, day, id);
}

/** Resolves a relative storage path and guarantees it stays inside STORAGE_DIR. */
export function absPath(rel: string): string {
  const root = config.storageDir;
  const p = path.resolve(root, rel);
  if (p !== root && !p.startsWith(root + path.sep)) throw new Error("path escapes storage root");
  return p;
}

export async function ensureDirFor(rel: string): Promise<string> {
  const p = absPath(rel);
  await fsp.mkdir(path.dirname(p), { recursive: true, mode: 0o750 });
  return p;
}

export async function removeStored(rel: string | null | undefined): Promise<void> {
  if (!rel) return;
  await fsp.rm(absPath(rel), { force: true, recursive: true }).catch(() => {});
}

export function openRead(rel: string, opts?: { start?: number; end?: number }): fs.ReadStream {
  return fs.createReadStream(absPath(rel), opts);
}

export interface StorageStatus {
  usedBytes: number;
  fileCount: number;
  diskFreeBytes: number;
  diskTotalBytes: number;
  maxStorageBytes: number;
  minFreeBytes: number;
  full: boolean;
  reason?: string;
}

export async function storageStatus(): Promise<StorageStatus> {
  const s = await getSettings();
  const row = await queryOne<{ used: number; n: number }>(
    "SELECT COALESCE(SUM(size_bytes),0)::bigint AS used, COUNT(*)::bigint AS n FROM files WHERE deleted_at IS NULL",
  );
  await fsp.mkdir(config.storageDir, { recursive: true });
  const st = await fsp.statfs(config.storageDir);
  const diskFree = st.bavail * st.bsize;
  const diskTotal = st.blocks * st.bsize;
  const maxStorage = s.maxStorageMb * 1024 * 1024;
  const minFree = s.minFreeDiskMb * 1024 * 1024;
  const used = row?.used ?? 0;
  let reason: string | undefined;
  if (diskFree < minFree) reason = "Freier Speicherplatz unter dem Mindestwert";
  else if (used >= maxStorage) reason = "Speicherkontingent ausgeschöpft";
  return { usedBytes: used, fileCount: row?.n ?? 0, diskFreeBytes: diskFree, diskTotalBytes: diskTotal, maxStorageBytes: maxStorage, minFreeBytes: minFree, full: !!reason, reason };
}

/** Marks a file as deleted and removes its data and preview. */
export async function deleteFileRecord(id: string): Promise<void> {
  const rows = await query<{ storage_path: string | null; preview_path: string | null }>(
    "UPDATE files SET deleted_at = COALESCE(deleted_at, now()) WHERE id = $1 RETURNING storage_path, preview_path",
    [id],
  );
  for (const r of rows) {
    await removeStored(r.storage_path);
    await removeStored(r.preview_path);
  }
}
