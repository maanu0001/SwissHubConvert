import { queryOne } from "@/lib/db";
import { deleteInputCascade, type FileRow } from "@/lib/jobs";
import { UserError, jsonError } from "@/lib/errors";
import { tokenFrom } from "@/lib/api";
import { tokenMatches } from "@/lib/security";
import { isUuid } from "@/lib/storage";
import { noStore, assertSameOrigin } from "@/lib/http";

export const runtime = "nodejs";

/** Deletes an uploaded file immediately, including all results derived from it. */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    if (!assertSameOrigin(req)) throw new UserError("forbidden", "Ungültige Herkunft der Anfrage.", 403);
    const { id } = await ctx.params;
    if (!isUuid(id)) throw new UserError("not_found", "Datei nicht gefunden.", 404);
    const f = await queryOne<FileRow>("SELECT * FROM files WHERE id = $1 AND kind = 'input'", [id]);
    if (!f || !tokenMatches(tokenFrom(req), f.access_hash)) throw new UserError("not_found", "Datei nicht gefunden.", 404);
    await deleteInputCascade(f.id);
    return noStore({ deleted: true });
  } catch (e) {
    return jsonError(e);
  }
}
