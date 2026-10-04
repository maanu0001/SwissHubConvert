import { requireAdmin } from "@/lib/auth";
import { getSettings, saveSettings, validateSettings } from "@/lib/settings";
import { UserError, jsonError } from "@/lib/errors";
import { readJson } from "@/lib/api";
import { noStore, assertSameOrigin } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  try {
    await requireAdmin();
    return noStore(await getSettings(true));
  } catch (e) {
    return jsonError(e);
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    if (!assertSameOrigin(req)) throw new UserError("forbidden", "Ungültige Herkunft der Anfrage.", 403);
    await requireAdmin();
    const body = await readJson<Record<string, unknown>>(req);
    const v = validateSettings(body);
    if (!v.ok) throw new UserError("bad_settings", v.error);
    await saveSettings(v.value);
    return noStore(await getSettings(true));
  } catch (e) {
    return jsonError(e);
  }
}
