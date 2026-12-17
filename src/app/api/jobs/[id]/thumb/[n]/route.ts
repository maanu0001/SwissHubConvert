import { queryOne } from "@/lib/db";
import { getJobForToken, type FileRow } from "@/lib/jobs";
import { readZipEntry } from "@/lib/detect";
import { absPath } from "@/lib/storage";
import { UserError, jsonError } from "@/lib/errors";
import { tokenFrom } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Possible ZIP entries of an input preview job (see worker/processors/filepreview.ts). */
function entriesFor(n: string): { name: string; mime: string; limit: number }[] {
  if (n === "audio") return [{ name: "a.mp3", mime: "audio/mpeg", limit: 64 * 1024 * 1024 }];
  if (n === "peaks") return [{ name: "peaks.bin", mime: "application/octet-stream", limit: 4 * 1024 * 1024 }];
  const page = Number(n);
  if (!Number.isInteger(page) || page < 1 || page > 10000) throw new UserError("bad_page", "Ungültige Seite.", 400);
  return [
    { name: `p-${page}.png`, mime: "image/png", limit: 8 * 1024 * 1024 },
    { name: `p-${page}.webp`, mime: "image/webp", limit: 8 * 1024 * 1024 },
    { name: `p-${page}.jpg`, mime: "image/jpeg", limit: 8 * 1024 * 1024 },
  ];
}

/** Page thumbnail, video frame or audio proxy from a preview job (entry inside the job's ZIP result). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; n: string }> }): Promise<Response> {
  try {
    const { id, n } = await ctx.params;
    const entries = entriesFor(n);
    const j = await getJobForToken(id, tokenFrom(req));
    if (j.tool !== "pdf_thumbs" || j.status !== "succeeded" || !j.output_file_id) throw new UserError("not_ready", "Vorschau nicht verfügbar.", 409);
    const f = await queryOne<FileRow>("SELECT * FROM files WHERE id = $1", [j.output_file_id]);
    if (!f?.storage_path || f.deleted_at) throw new UserError("gone", "Vorschau nicht mehr verfügbar.", 410);
    for (const e of entries) {
      const data = await readZipEntry(absPath(f.storage_path), e.name, e.limit);
      if (!data) continue;
      return new Response(new Uint8Array(data), {
        headers: {
          "Content-Type": e.mime,
          "Content-Length": String(data.length),
          "Cache-Control": "private, max-age=3600",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
        },
      });
    }
    throw new UserError("not_found", "Seite nicht gefunden.", 404);
  } catch (e) {
    return jsonError(e);
  }
}
