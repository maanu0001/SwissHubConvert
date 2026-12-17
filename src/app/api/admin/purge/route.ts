import { requireAdmin } from "@/lib/auth";
import { purgeAllFiles } from "@/lib/admin";
import { UserError, jsonError } from "@/lib/errors";
import { noStore, assertSameOrigin } from "@/lib/http";

export const runtime = "nodejs";

/** Deletes every stored file immediately (emergency button in the admin overview). */
export async function POST(req: Request): Promise<Response> {
  try {
    if (!assertSameOrigin(req)) throw new UserError("forbidden", "Ungültige Herkunft der Anfrage.", 403);
    await requireAdmin();
    const deleted = await purgeAllFiles();
    return noStore({ deleted });
  } catch (e) {
    return jsonError(e);
  }
}
