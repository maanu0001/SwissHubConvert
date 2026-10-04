import { queryOne } from "@/lib/db";
import { getJobForToken, type FileRow } from "@/lib/jobs";
import { UserError, jsonError } from "@/lib/errors";
import { tokenFrom } from "@/lib/api";
import { streamStoredFile } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const { id } = await ctx.params;
    const j = await getJobForToken(id, tokenFrom(req));
    const f = j.output_file_id ? await queryOne<FileRow>("SELECT * FROM files WHERE id = $1", [j.output_file_id]) : undefined;
    if (!f || f.deleted_at || !f.preview_path) throw new UserError("gone", "Keine Vorschau verfügbar.", 404);
    return streamStoredFile(req, f.preview_path, { name: "vorschau.webp", format: null, mime: "image/webp", inline: true });
  } catch (e) {
    return jsonError(e);
  }
}
