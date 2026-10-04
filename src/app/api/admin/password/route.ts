import { cookies } from "next/headers";
import { changePassword, requireAdmin, SESSION_COOKIE } from "@/lib/auth";
import { UserError, jsonError } from "@/lib/errors";
import { readJson } from "@/lib/api";
import { noStore, assertSameOrigin } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(req: Request): Promise<Response> {
  try {
    if (!assertSameOrigin(req)) throw new UserError("forbidden", "Ungültige Herkunft der Anfrage.", 403);
    const user = await requireAdmin({ allowPasswordChange: true });
    const { current, next } = await readJson<{ current?: string; next?: string }>(req, 4096);
    await changePassword(user, current ?? "", next ?? "", (await cookies()).get(SESSION_COOKIE)?.value);
    return noStore({ ok: true });
  } catch (e) {
    return jsonError(e);
  }
}
