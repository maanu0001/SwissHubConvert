import { config } from "./config";
import { query } from "./db";

export interface RuntimeSettings {
  fileRetentionHours: number;
  historyRetentionDays: number;
  maxUploadMb: number;
  maxVideoMinutes: number;
  maxActiveJobsPerClient: number;
  dailyVolumePerClientMb: number;
  dailyVolumeGlobalMb: number;
  maxStorageMb: number;
  minFreeDiskMb: number;
  maxQueuedJobs: number;
  uploadsPerHourPerClient: number;
  jobsPerHourPerClient: number;
  linkDownloadsEnabled: boolean;
  maintenanceMessage: string;
}

const MB = 1024 * 1024;

export const SETTINGS_DEFAULTS: RuntimeSettings = {
  fileRetentionHours: config.fileRetentionHours,
  historyRetentionDays: config.historyRetentionDays,
  maxUploadMb: Math.round(config.maxUploadBytes / MB),
  maxVideoMinutes: Math.round(config.maxVideoSeconds / 60),
  maxActiveJobsPerClient: config.maxActiveJobsPerClient,
  dailyVolumePerClientMb: Math.round(config.dailyVolumePerClientBytes / MB),
  dailyVolumeGlobalMb: Math.round(config.dailyVolumeGlobalBytes / MB),
  maxStorageMb: Math.round(config.maxStorageBytes / MB),
  minFreeDiskMb: Math.round(config.minFreeDiskBytes / MB),
  maxQueuedJobs: config.maxQueuedJobs,
  uploadsPerHourPerClient: config.uploadsPerHourPerClient,
  jobsPerHourPerClient: config.jobsPerHourPerClient,
  linkDownloadsEnabled: config.linkDownloadsEnabled,
  maintenanceMessage: "",
};

/** Bounds for admin-editable numeric settings: [min, max]. */
export const SETTINGS_BOUNDS: Partial<Record<keyof RuntimeSettings, [number, number]>> = {
  fileRetentionHours: [1, 24 * 30],
  historyRetentionDays: [1, 3650],
  maxUploadMb: [1, Math.round(config.maxUploadBytes / MB)],
  maxVideoMinutes: [1, 24 * 60],
  maxActiveJobsPerClient: [1, 1000],
  dailyVolumePerClientMb: [1, 10_000_000],
  dailyVolumeGlobalMb: [1, 100_000_000],
  maxStorageMb: [100, 100_000_000],
  minFreeDiskMb: [0, 10_000_000],
  maxQueuedJobs: [1, 100_000],
  uploadsPerHourPerClient: [1, 100_000],
  jobsPerHourPerClient: [1, 100_000],
};

let cache: { at: number; value: RuntimeSettings } | null = null;

export async function getSettings(fresh = false): Promise<RuntimeSettings> {
  if (!fresh && cache && Date.now() - cache.at < 5000) return cache.value;
  const rows = await query<{ key: string; value: unknown }>("SELECT key, value FROM settings");
  const s: RuntimeSettings = { ...SETTINGS_DEFAULTS };
  for (const r of rows) {
    if (r.key in s) {
      const def = (SETTINGS_DEFAULTS as unknown as Record<string, unknown>)[r.key];
      if (typeof r.value === typeof def) (s as unknown as Record<string, unknown>)[r.key] = r.value;
    }
  }
  cache = { at: Date.now(), value: s };
  return s;
}

export function validateSettings(input: Record<string, unknown>): { ok: true; value: Partial<RuntimeSettings> } | { ok: false; error: string } {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (!(k in SETTINGS_DEFAULTS)) return { ok: false, error: `Unbekannte Einstellung: ${k}` };
    const def = (SETTINGS_DEFAULTS as unknown as Record<string, unknown>)[k];
    if (typeof def === "number") {
      const n = Number(v);
      const [min, max] = SETTINGS_BOUNDS[k as keyof RuntimeSettings] ?? [0, Number.MAX_SAFE_INTEGER];
      if (!Number.isFinite(n) || n < min || n > max) return { ok: false, error: `${k} muss zwischen ${min} und ${max} liegen.` };
      out[k] = Math.round(n);
    } else if (typeof def === "boolean") {
      out[k] = Boolean(v);
    } else {
      out[k] = String(v ?? "").slice(0, 500);
    }
  }
  return { ok: true, value: out as Partial<RuntimeSettings> };
}

export async function saveSettings(values: Partial<RuntimeSettings>): Promise<void> {
  for (const [k, v] of Object.entries(values)) {
    await query(
      "INSERT INTO settings (key, value, updated_at) VALUES ($1, $2::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()",
      [k, JSON.stringify(v)],
    );
  }
  cache = null;
}
