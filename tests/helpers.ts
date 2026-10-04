import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { query, queryOne } from "@/lib/db";
import { migrate } from "@/lib/migrate";
import { detectFile, listZip } from "@/lib/detect";
import { newId, relPathFor, ensureDirFor, absPath } from "@/lib/storage";
import { randomToken, sha256 } from "@/lib/security";
import type { JobRow, FileRow } from "@/lib/jobs";

export const FIX = path.resolve(__dirname, "fixtures/generated");
export const ROOT = path.resolve(__dirname, "..");

let migrated = false;
export async function ensureSchema() {
  if (!migrated) {
    await migrate(path.join(ROOT, "migrations"));
    migrated = true;
  }
}

/** Registers a fixture as an uploaded input file (same as the upload API, without HTTP). */
export async function registerInput(fixture: string, name = path.basename(fixture), client = "test-client") {
  const id = newId();
  const token = randomToken();
  const rel = relPathFor("in", id);
  const abs = await ensureDirFor(rel);
  await fsp.copyFile(path.isAbsolute(fixture) ? fixture : path.join(FIX, fixture), abs);
  const det = await detectFile(abs, name);
  if (!det.ok) throw new Error(`fixture not detected: ${fixture}: ${det.message}`);
  const size = (await fsp.stat(abs)).size;
  await query(
    `INSERT INTO files (id, kind, storage_path, original_name, format, mime, size_bytes, status, access_hash, client_hash, expires_at)
     VALUES ($1,'input',$2,$3,$4,'application/octet-stream',$5,'ready',$6,$7, now() + interval '1 day')`,
    [id, rel, name, det.format, size, sha256(token), client],
  );
  return { id, token, format: det.format };
}

export async function waitJob(id: string, timeoutMs = 170_000): Promise<JobRow> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const j = await queryOne<JobRow>("SELECT * FROM jobs WHERE id = $1", [id]);
    if (j && ["succeeded", "failed", "canceled"].includes(j.status)) return j;
    if (Date.now() > until) throw new Error(`job ${id} timed out in state ${j?.status} / ${j?.stage}`);
    await new Promise((r) => setTimeout(r, 150));
  }
}

export async function outputFile(j: JobRow): Promise<{ row: FileRow; path: string }> {
  const row = await queryOne<FileRow>("SELECT * FROM files WHERE id = $1", [j.output_file_id]);
  if (!row?.storage_path) throw new Error("no output");
  return { row, path: absPath(row.storage_path) };
}

let worker: ChildProcess | null = null;
export async function startWorker(extraEnv: Record<string, string> = {}) {
  if (worker) return;
  worker = spawn(process.execPath, ["--import", "tsx", path.join(ROOT, "src/worker/index.ts")], {
    env: { ...process.env, WORKER_CONCURRENCY: process.env.TEST_WORKER_CONCURRENCY ?? "4", WORKER_QUEUES: "main,fetch", ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
    cwd: ROOT,
  });
  fs.mkdirSync(path.join(ROOT, "tests/.tmp"), { recursive: true });
  const logFile = fs.createWriteStream(path.join(ROOT, "tests/.tmp/worker.log"), { flags: "a" });
  worker.stdout!.pipe(logFile);
  worker.stderr!.pipe(logFile);
  // wait for heartbeat
  const until = Date.now() + 120_000;
  while (Date.now() < until) {
    const r = await queryOne("SELECT 1 FROM worker_heartbeats LIMIT 1").catch(() => undefined);
    if (r) return;
    await new Promise((res) => setTimeout(res, 300));
  }
  throw new Error("worker did not start (see tests/.tmp/worker.log)");
}

export async function stopWorker() {
  if (!worker) return;
  const w = worker;
  worker = null;
  await new Promise<void>((res) => {
    w.once("exit", () => res());
    w.kill("SIGTERM");
    setTimeout(() => {
      w.kill("SIGKILL");
      res();
    }, 25_000).unref();
  });
}

export function killWorkerHard() {
  worker?.kill("SIGKILL");
  worker = null;
}

/** Content detection for outputs; ZIP results (multi-file) are verified by listing the archive. */
export async function detectOutput(p: string, name: string): Promise<{ ok: boolean; format?: string; entries?: string[]; message?: string }> {
  if (name.endsWith(".zip")) {
    const entries = await listZip(p);
    return { ok: entries.length > 0, format: "zip", entries: entries.map((e) => e.name) };
  }
  const d = await detectFile(p, name);
  return d.ok ? { ok: true, format: d.format } : { ok: false, message: d.message };
}
