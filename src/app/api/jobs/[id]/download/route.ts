import { queryOne } from "@/lib/db";
import { getJobForToken, type FileRow } from "@/lib/jobs";
import { UserError, jsonError } from "@/lib/errors";
import { tokenFrom } from "@/lib/api";
import { streamStoredFile } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const { id } = await ctx.params;
    const j = await getJobForToken(id, tokenFrom(req));
    if (j.status !== "succeeded" || !j.output_file_id) throw new UserError("not_ready", "Das Ergebnis ist noch nicht verfügbar.", 409);
    const f = await queryOne<FileRow>("SELECT * FROM files WHERE id = $1", [j.output_file_id]);
    if (!f || f.deleted_at || !f.storage_path || f.expires_at < new Date()) throw new UserError("gone", "Das Ergebnis ist abgelaufen oder wurde gelöscht.", 410);
    const inline = new URL(req.url).searchParams.get("inline") === "1";
    return streamStoredFile(req, f.storage_path, { name: f.original_name, format: f.format, mime: f.mime, inline });
  } catch (e) {
    return jsonError(e);
  }
}

export const GET = handle;
export const HEAD = handle;
