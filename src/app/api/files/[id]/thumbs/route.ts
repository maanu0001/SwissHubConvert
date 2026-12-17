import { createThumbJob } from "@/lib/jobs";
import { UserError, jsonError } from "@/lib/errors";
import { clientOf, readJson } from "@/lib/api";
import { noStore, assertSameOrigin } from "@/lib/http";

export const runtime = "nodejs";

/** Starts rendering page thumbnails for the PDF page editor. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    if (!assertSameOrigin(req)) throw new UserError("forbidden", "Ungültige Herkunft der Anfrage.", 403);
    const { id } = await ctx.params;
    const { token, password, page } = await readJson<{ token?: string; password?: string; page?: unknown }>(req);
    const zoomPage = page === undefined || page === null ? undefined : Number(page);
    const job = await createThumbJob({ id, token: token ?? "" }, clientOf(req), typeof password === "string" && password ? password.slice(0, 1024) : undefined, zoomPage);
    return noStore(job, { status: 201 });
  } catch (e) {
    return jsonError(e);
  }
}
