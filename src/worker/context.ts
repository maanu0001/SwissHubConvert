import path from "node:path";
import type { JobRow, FileRow } from "@/lib/jobs";
import type { FormatId } from "@/lib/capabilities";
import type { JobOptions } from "@/lib/options";

export interface InputFile {
  id: string;
  path: string;
  name: string;
  format: FormatId;
  size: number;
  meta: Record<string, unknown>;
}

export interface JobContext {
  job: JobRow;
  options: JobOptions;
  inputs: InputFile[];
  /** Private scratch directory for this job; removed afterwards. */
  dir: string;
  signal: AbortSignal;
  /** PDF password (decrypted in memory only, never logged). */
  password?: string;
  setStage(stage: string): void;
  /** Real progress 0..1 from the tool; omit when unknown. */
  setProgress(p: number | null): void;
  warn(msg: string): void;
  /** Path inside the job dir. */
  tmp(name: string): string;
  timeoutMs: number;
}

export interface ProcessResult {
  /** Path of the produced file (inside ctx.dir). */
  path: string;
  /** User-facing file name. */
  name: string;
  format: FormatId;
  resultInfo?: Record<string, unknown>;
  /** Re-use an input file as result (no copy), e.g. compression without gain. */
  reuseInputId?: string;
  /** Link downloads: create a follow-up conversion job for the downloaded input. */
  followUp?: { target: FormatId; inputFileId: string };
}

/** Error carrying a user-facing German message. */
export class JobError extends Error {
  /** Internal detail for the worker log (never shown to users). */
  public detail?: string;
  constructor(public code: string, message: string, detail?: string) {
    super(message);
    this.detail = detail;
  }
}

export function makeTmp(dir: string) {
  return (name: string) => {
    const p = path.resolve(dir, name);
    if (!p.startsWith(dir + path.sep)) throw new Error("tmp path escapes job dir");
    return p;
  };
}

export type { FileRow };
