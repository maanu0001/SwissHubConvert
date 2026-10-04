import { requireAdmin } from "@/lib/auth";
import { deleteHistory } from "@/lib/admin";
import { UserError, jsonError } from "@/lib/errors";
import { readJson } from "@/lib/api";
import { isUuid } from "@/lib/storage";
import { noStore, assertSameOrigin } from "@/lib/http";

export const runtime = "nodejs";

/** Body: { ids: string[], mode: "files" | "entries" } */
export async function POST(req: Request): Promise<Response> {
  try {
    if (!assertSameOrigin(req)) throw new UserError("forbidden", "Ungültige Herkunft der Anfrage.", 403);
    await requireAdmin();
    const { ids, mode } = await readJson<{ ids?: unknown; mode?: unknown }>(req);
    if (!Array.isArray(ids) || !ids.every(isUuid)) throw new UserError("bad_ids", "Ungültige Auswahl.");
    const n = await deleteHistory(ids as string[], mode === "entries" ? "entries" : "files");
    return noStore({ deleted: n });
  } catch (e) {
    return jsonError(e);
  }
}
