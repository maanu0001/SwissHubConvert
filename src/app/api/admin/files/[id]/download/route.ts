import { requireAdmin } from "@/lib/auth";
import { queryOne } from "@/lib/db";
import type { FileRow } from "@/lib/jobs";
import { isUuid } from "@/lib/storage";
import { UserError, jsonError } from "@/lib/errors";
import { streamStoredFile } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Protected access to originals and results for admins (while files are retained). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    await requireAdmin();
    const { id } = await ctx.params;
    if (!isUuid(id)) throw new UserError("not_found", "Datei nicht gefunden.", 404);
    const f = await queryOne<FileRow>("SELECT * FROM files WHERE id = $1", [id]);
    if (!f || f.deleted_at || !f.storage_path) throw new UserError("gone", "Die Datei wurde gelöscht.", 410);
    const inline = new URL(req.url).searchParams.get("inline") === "1";
    return streamStoredFile(req, f.storage_path, { name: f.original_name, format: f.format, mime: f.mime, inline });
  } catch (e) {
    return jsonError(e);
  }
}
