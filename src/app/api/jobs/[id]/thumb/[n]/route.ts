import { queryOne } from "@/lib/db";
import { getJobForToken, type FileRow } from "@/lib/jobs";
import { readZipEntry } from "@/lib/detect";
import { absPath } from "@/lib/storage";
import { UserError, jsonError } from "@/lib/errors";
import { tokenFrom } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Page thumbnail from a pdf_thumbs job (PNG inside the job's ZIP result). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; n: string }> }): Promise<Response> {
  try {
    const { id, n } = await ctx.params;
    const page = Number(n);
    if (!Number.isInteger(page) || page < 1 || page > 10000) throw new UserError("bad_page", "Ungültige Seite.", 400);
    const j = await getJobForToken(id, tokenFrom(req));
    if (j.tool !== "pdf_thumbs" || j.status !== "succeeded" || !j.output_file_id) throw new UserError("not_ready", "Vorschau nicht verfügbar.", 409);
    const f = await queryOne<FileRow>("SELECT * FROM files WHERE id = $1", [j.output_file_id]);
    if (!f?.storage_path || f.deleted_at) throw new UserError("gone", "Vorschau nicht mehr verfügbar.", 410);
    const png = await readZipEntry(absPath(f.storage_path), `p-${page}.png`, 5 * 1024 * 1024);
    if (!png) throw new UserError("not_found", "Seite nicht gefunden.", 404);
    return new Response(new Uint8Array(png), {
      headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" },
    });
  } catch (e) {
    return jsonError(e);
  }
}
