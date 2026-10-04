import { cancelJob, getJobForToken, publicJob } from "@/lib/jobs";
import { UserError, jsonError } from "@/lib/errors";
import { readJson } from "@/lib/api";
import { noStore, assertSameOrigin } from "@/lib/http";

export const runtime = "nodejs";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    if (!assertSameOrigin(req)) throw new UserError("forbidden", "Ungültige Herkunft der Anfrage.", 403);
    const { id } = await ctx.params;
    const { token } = await readJson<{ token?: string }>(req);
    const j = await getJobForToken(id, token ?? "");
    await cancelJob(j.id);
    return noStore(await publicJob(await getJobForToken(id, token ?? ""), token ?? ""));
  } catch (e) {
    return jsonError(e);
  }
}
