"use client";
/** Browser-side helpers for the converter UI. */
import type { FormatId, JobTool, ToolAvailability } from "./capabilities";
import type { JobOptions } from "./options";

export interface UploadResult {
  id: string;
  token: string;
  name: string;
  size: number;
  format: FormatId;
  note: string | null;
  meta: { sheets?: string[]; note?: string };
}

export interface ApiError {
  code: string;
  message: string;
}

export class ApiFailure extends Error {
  constructor(public code: string, message: string, public status: number) {
    super(message);
  }
}

/** Upload with real byte progress (XHR) and abort support. */
export function uploadFile(file: File, onProgress: (loaded: number, total: number) => void): { promise: Promise<UploadResult>; abort: () => void } {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<UploadResult>((resolve, reject) => {
    xhr.open("POST", "/api/uploads");
    xhr.setRequestHeader("x-file-name", encodeURIComponent(file.name));
    xhr.setRequestHeader("content-type", "application/octet-stream");
    xhr.upload.onprogress = (e) => onProgress(e.loaded, e.lengthComputable ? e.total : file.size);
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* ignore */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body as UploadResult);
      else {
        const err = (body as { error?: ApiError })?.error;
        reject(new ApiFailure(err?.code ?? "upload_failed", err?.message ?? (xhr.status === 413 ? "Die Datei ist zu gross." : "Der Upload ist fehlgeschlagen."), xhr.status));
      }
    };
    xhr.onerror = () => reject(new ApiFailure("network", "Netzwerkfehler beim Upload.", 0));
    xhr.onabort = () => reject(new ApiFailure("aborted", "Upload abgebrochen.", 0));
    xhr.send(file);
  });
  return { promise, abort: () => xhr.abort() };
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) }, cache: "no-store" });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    /* empty */
  }
  if (!res.ok) {
    const err = (body as { error?: ApiError })?.error;
    throw new ApiFailure(err?.code ?? "error", err?.message ?? "Anfrage fehlgeschlagen.", res.status);
  }
  return body as T;
}

export function createJob(body: { tool: JobTool; inputs: { id: string; token: string }[]; target?: FormatId; options?: JobOptions; password?: string; batchId?: string }) {
  return api<{ id: string; token: string }>("/api/jobs", { method: "POST", body: JSON.stringify(body) });
}

export interface PublicJob {
  id: string;
  status: "queued" | "running" | "succeeded" | "failed" | "canceled" | "missing";
  stage: string | null;
  progress: number | null;
  queuePosition: number | null;
  error: ApiError | null;
  warnings: string[];
  resultInfo: Record<string, unknown> | null;
  sourceFormat: FormatId | null;
  targetFormat: FormatId | null;
  output: null | { name: string; size: number; format: FormatId | null; mime: string | null; downloadUrl: string; previewUrl: string | null; previewKind: "image" | "audio" | "video" | null; expiresAt: string };
  filesDeleted: boolean;
  downloaded?: boolean;
}

export function fetchJobs(refs: { id: string; token: string }[]) {
  const ids = refs.map((r) => `${r.id}.${r.token}`).join(",");
  return api<{ jobs: PublicJob[] }>(`/api/jobs?ids=${encodeURIComponent(ids)}`);
}

export function cancelJob(ref: { id: string; token: string }) {
  return api<PublicJob>(`/api/jobs/${ref.id}/cancel`, { method: "POST", body: JSON.stringify({ token: ref.token }) });
}

export function retryJob(ref: { id: string; token: string }, password?: string) {
  return api<{ id: string; token: string }>(`/api/jobs/${ref.id}/retry`, { method: "POST", body: JSON.stringify({ token: ref.token, password }) });
}

export function checkUpload(ref: { id: string; token: string }) {
  return api<{ available: boolean }>(`/api/files/${ref.id}?token=${encodeURIComponent(ref.token)}`);
}

export function deleteUpload(ref: { id: string; token: string }) {
  return api<{ deleted: boolean }>(`/api/files/${ref.id}?token=${encodeURIComponent(ref.token)}`, { method: "DELETE" });
}

export function requestThumbs(ref: { id: string; token: string }, password?: string, page?: number) {
  return api<{ id: string; token: string }>(`/api/files/${ref.id}/thumbs`, { method: "POST", body: JSON.stringify({ token: ref.token, password, page }) });
}

export interface PublicConfig {
  maxUploadMb: number;
  maxVideoMinutes: number;
  fileRetentionHours: number;
  linkDownloadsEnabled: boolean;
  maintenanceMessage: string | null;
  busy: boolean;
  tools: ToolAvailability;
}

export function fetchConfig() {
  return api<PublicConfig>("/api/config");
}

export function zipUrl(refs: { id: string; token: string }[]): string {
  return `/api/zip?items=${encodeURIComponent(refs.map((r) => `${r.id}.${r.token}`).join(","))}`;
}

export function formatBytes(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "–";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString("de-CH", { maximumFractionDigits: v < 10 ? 1 : 0 })} ${units[i]}`;
}

export function formatSeconds(s: number): string {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}
