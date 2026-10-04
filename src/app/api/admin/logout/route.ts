import { logout } from "@/lib/auth";
import { UserError, jsonError } from "@/lib/errors";
import { noStore, assertSameOrigin } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(req: Request): Promise<Response> {
  try {
    if (!assertSameOrigin(req)) throw new UserError("forbidden", "Ungültige Herkunft der Anfrage.", 403);
    await logout();
    return noStore({ ok: true });
  } catch (e) {
    return jsonError(e);
  }
}
