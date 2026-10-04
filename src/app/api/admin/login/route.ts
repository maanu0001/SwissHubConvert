import { cookies } from "next/headers";
import { login, sessionCookie } from "@/lib/auth";
import { UserError, jsonError } from "@/lib/errors";
import { clientOf, readJson } from "@/lib/api";
import { noStore, assertSameOrigin } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(req: Request): Promise<Response> {
  try {
    if (!assertSameOrigin(req)) throw new UserError("forbidden", "Ungültige Herkunft der Anfrage.", 403);
    const { username, password } = await readJson<{ username?: string; password?: string }>(req, 4096);
    const r = await login(username ?? "", password ?? "", clientOf(req));
    (await cookies()).set(sessionCookie(r.token));
    return noStore({ ok: true, mustChangePassword: r.user.must_change_password });
  } catch (e) {
    return jsonError(e);
  }
}
