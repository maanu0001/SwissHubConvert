import { requireAdmin } from "@/lib/auth";
import { queryOne } from "@/lib/db";
import type { FileRow } from "@/lib/jobs";
import { isUuid } from "@/lib/storage";
import { UserError, jsonError } from "@/lib/errors";
import { streamStoredFile } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    await requireAdmin();
    const { id } = await ctx.params;
    if (!isUuid(id)) throw new UserError("not_found", "Datei nicht gefunden.", 404);
    const f = await queryOne<FileRow>("SELECT * FROM files WHERE id = $1", [id]);
    if (!f || f.deleted_at || !f.preview_path) throw new UserError("gone", "Keine Vorschau vorhanden.", 404);
    return streamStoredFile(req, f.preview_path, { name: "vorschau.webp", format: null, mime: "image/webp", inline: true });
  } catch (e) {
    return jsonError(e);
  }
}
