/**
 * Static configuration from environment variables.
 * Values that admins may change at runtime live in the `settings` table (see settings.ts);
 * the env values here are their defaults and hard upper bounds.
 */
import path from "node:path";

function str(name: string, def: string): string {
  const v = process.env[name];
  return v === undefined || v === "" ? def : v;
}
function int(name: string, def: number): number {
  const v = process.env[name];
  if (v === undefined || v === "") return def;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`Ungültige Zahl in ${name}`);
  return Math.floor(n);
}
function bool(name: string, def: boolean): boolean {
  const v = process.env[name];
  if (v === undefined || v === "") return def;
  return ["1", "true", "yes", "on"].includes(v.toLowerCase());
}

const MB = 1024 * 1024;

export const config = {
  databaseUrl: str("DATABASE_URL", "postgres://swisshub:swisshub@localhost:5432/swisshub_convert"),
  /** Root of the private file storage (never served directly). */
  storageDir: path.resolve(str("STORAGE_DIR", "./data/storage")),
  /** Scratch directory for worker temp files. */
  tmpDir: path.resolve(str("TMP_DIR", "./data/tmp")),
  /** Directory for operator secrets (initial admin credentials). Not public. */
  secretsDir: path.resolve(str("SECRETS_DIR", "./data/secrets")),
  /** Server-side secret used for HMACs (client IP hashing) and transient secret encryption. */
  appSecret: str("APP_SECRET", ""),
  publicUrl: str("PUBLIC_URL", "http://localhost:3000"),
  /** Number of reverse proxies in front of the app whose X-Forwarded-For entries are trusted. */
  trustedProxyHops: int("TRUSTED_PROXY_HOPS", 0),
  /** Secure cookies (must be true behind HTTPS). */
  secureCookies: bool("SECURE_COOKIES", process.env.NODE_ENV === "production"),

  // Default limits (admin-adjustable in settings, never above these hard maxima)
  maxUploadBytes: int("MAX_UPLOAD_MB", 2048) * MB,
  maxFilesPerBatch: int("MAX_FILES_PER_BATCH", 50),
  maxVideoSeconds: int("MAX_VIDEO_SECONDS", 3 * 60 * 60),
  dailyVolumePerClientBytes: int("DAILY_VOLUME_PER_CLIENT_MB", 10 * 1024) * MB,
  dailyVolumeGlobalBytes: int("DAILY_VOLUME_GLOBAL_MB", 200 * 1024) * MB,
  maxStorageBytes: int("MAX_STORAGE_MB", 100 * 1024) * MB,
  minFreeDiskBytes: int("MIN_FREE_DISK_MB", 5 * 1024) * MB,
  maxQueuedJobs: int("MAX_QUEUED_JOBS", 500),
  maxActiveJobsPerClient: int("MAX_ACTIVE_JOBS_PER_CLIENT", 20),
  uploadsPerHourPerClient: int("UPLOADS_PER_HOUR_PER_CLIENT", 300),
  jobsPerHourPerClient: int("JOBS_PER_HOUR_PER_CLIENT", 300),
  linkJobsPerHourPerClient: int("LINK_JOBS_PER_HOUR_PER_CLIENT", 20),

  fileRetentionHours: int("FILE_RETENTION_HOURS", 24),
  historyRetentionDays: int("HISTORY_RETENTION_DAYS", 90),

  // Worker
  workerConcurrency: int("WORKER_CONCURRENCY", 2),
  workerQueues: str("WORKER_QUEUES", "main").split(",").map((s) => s.trim()).filter(Boolean),
  jobTimeoutSeconds: int("JOB_TIMEOUT_SECONDS", 60 * 60),
  /** Maximum size of any single file a worker process may write (prlimit --fsize). */
  maxOutputBytes: int("MAX_OUTPUT_MB", 8 * 1024) * MB,
  linkDownloadsEnabled: bool("LINK_DOWNLOADS_ENABLED", true),
  linkMaxBytes: int("LINK_MAX_MB", 2048) * MB,
};

export type AppConfig = typeof config;

export function requireAppSecret(): string {
  if (!config.appSecret || config.appSecret.length < 32) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("APP_SECRET fehlt oder ist zu kurz (mindestens 32 Zeichen).");
    }
    return "dev-only-insecure-secret-dev-only-insecure-secret";
  }
  return config.appSecret;
}
