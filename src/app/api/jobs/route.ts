import { createJob, getJobForToken, publicJob, type JobRequest } from "@/lib/jobs";
import { UserError, jsonError } from "@/lib/errors";
import { clientOf, readJson } from "@/lib/api";
import { noStore, assertSameOrigin } from "@/lib/http";
import type { FormatId, JobTool } from "@/lib/capabilities";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Creates a job. Body: { tool, inputs: [{id, token}], target?, options?, password?, batchId? } */
export async function POST(req: Request): Promise<Response> {
  try {
    if (!assertSameOrigin(req)) throw new UserError("forbidden", "Ungültige Herkunft der Anfrage.", 403);
    const body = await readJson<Partial<JobRequest>>(req);
    if (typeof body.tool !== "string") throw new UserError("bad_tool", "Werkzeug fehlt.");
    const job = await createJob(
      {
        tool: body.tool as JobTool,
        inputs: Array.isArray(body.inputs) ? body.inputs.slice(0, 200) : [],
        target: typeof body.target === "string" ? (body.target as FormatId) : undefined,
        options: body.options ?? {},
        password: typeof body.password === "string" && body.password ? body.password : undefined,
        batchId: typeof body.batchId === "string" ? body.batchId : undefined,
      },
      clientOf(req),
    );
    return noStore(job, { status: 201 });
  } catch (e) {
    return jsonError(e);
  }
}

/** Batch status: ?ids=<id>.<token>,<id>.<token> (max 100) */
export async function GET(req: Request): Promise<Response> {
  try {
    const raw = new URL(req.url).searchParams.get("ids") ?? "";
    const pairs = raw.split(",").filter(Boolean).slice(0, 100);
    const jobs = [];
    for (const p of pairs) {
      const dot = p.indexOf(".");
      if (dot < 0) continue;
      const id = p.slice(0, dot);
      const token = p.slice(dot + 1);
      try {
        const j = await getJobForToken(id, token);
        jobs.push(await publicJob(j, token));
      } catch {
        jobs.push({ id, status: "missing" });
      }
    }
    return noStore({ jobs });
  } catch (e) {
    return jsonError(e);
  }
}
