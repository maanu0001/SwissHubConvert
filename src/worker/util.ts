import fsp from "node:fs/promises";
import { outputExtension, type FormatId } from "@/lib/capabilities";
import { baseName, sanitizeFileName } from "@/lib/security";

export function outName(original: string, target: FormatId, suffix = ""): string {
  return sanitizeFileName(`${baseName(original)}${suffix}.${outputExtension(target)}`);
}

export async function fileSize(p: string): Promise<number> {
  return (await fsp.stat(p)).size;
}

export async function exists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

/** "1.5 MB" style formatting for result messages. */
export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const u = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0).replace(".", ",")} ${u[i]}`;
}
