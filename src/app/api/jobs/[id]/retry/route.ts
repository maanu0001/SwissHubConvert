import { getJobForToken, retryJob } from "@/lib/jobs";
import { UserError, jsonError } from "@/lib/errors";
import { clientOf, readJson } from "@/lib/api";
import { noStore, assertSameOrigin } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    if (!assertSameOrigin(req)) throw new UserError("forbidden", "Ungültige Herkunft der Anfrage.", 403);
    const { id } = await ctx.params;
    const { token, password } = await readJson<{ token?: string; password?: string }>(req);
    const j = await getJobForToken(id, token ?? "");
    const created = await retryJob(j, clientOf(req), typeof password === "string" && password ? password.slice(0, 1024) : undefined);
    return noStore(created, { status: 201 });
  } catch (e) {
    return jsonError(e);
  }
}
