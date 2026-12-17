import { Readable } from "node:stream";
import yazl from "yazl";
import { query } from "@/lib/db";
import { getJobForToken, type FileRow } from "@/lib/jobs";
import { absPath } from "@/lib/storage";
import { contentDisposition } from "@/lib/security";
import { UserError, jsonError } from "@/lib/errors";
import { markDownloaded } from "@/lib/purge";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Streams the results of several jobs as one ZIP: ?items=<id>.<token>,… (max 200). */
export async function GET(req: Request): Promise<Response> {
  try {
    const raw = new URL(req.url).searchParams.get("items") ?? "";
    const pairs = raw.split(",").filter(Boolean).slice(0, 200);
    const outputIds: string[] = [];
    const jobIds: string[] = [];
    for (const p of pairs) {
      const dot = p.indexOf(".");
      if (dot < 0) continue;
      const j = await getJobForToken(p.slice(0, dot), p.slice(dot + 1)).catch(() => null);
      if (j?.status === "succeeded" && j.output_file_id) {
        outputIds.push(j.output_file_id);
        jobIds.push(j.id);
      }
    }
    if (!outputIds.length) throw new UserError("empty", "Keine herunterladbaren Ergebnisse gefunden.", 404);
    const files = await query<FileRow>("SELECT * FROM files WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL AND expires_at > now()", [outputIds]);
    if (!files.length) throw new UserError("gone", "Die Ergebnisse sind abgelaufen.", 410);
    const zip = new yazl.ZipFile();
    const used = new Set<string>();
    for (const f of files) {
      let name = f.original_name;
      for (let i = 2; used.has(name.toLowerCase()); i++) name = f.original_name.replace(/(\.[^.]*)?$/, ` (${i})$1`);
      used.add(name.toLowerCase());
      // Already compressed media are stored to save CPU.
      const compress = !/\.(jpe?g|png|webp|avif|gif|heic|mp3|m4a|aac|ogg|opus|mp4|mov|mkv|webm|m4v|zip|docx|xlsx|pptx|odt|ods|odp)$/i.test(name);
      zip.addFile(absPath(f.storage_path!), name, { compress });
    }
    zip.end();
    // complete ZIP download: delete the results and originals afterwards
    zip.outputStream.once("end", () => void markDownloaded(jobIds).catch(() => {}));
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
    return new Response(Readable.toWeb(zip.outputStream as unknown as Readable) as unknown as ReadableStream, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": contentDisposition("attachment", `swisshub-convert-${stamp}.zip`),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    return jsonError(e);
  }
}
