import { UserError } from "./errors";
import { clientHash, clientIp } from "./security";

export function clientOf(req: Request): string {
  return clientHash(clientIp(req.headers));
}

export async function readJson<T = Record<string, unknown>>(req: Request, maxBytes = 256 * 1024): Promise<T> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > maxBytes) throw new UserError("too_large", "Anfrage zu gross.", 413);
  const text = await req.text();
  if (text.length > maxBytes) throw new UserError("too_large", "Anfrage zu gross.", 413);
  try {
    return JSON.parse(text || "{}") as T;
  } catch {
    throw new UserError("bad_json", "Ungültige Anfrage.");
  }
}

export function tokenFrom(req: Request): string {
  const url = new URL(req.url);
  return req.headers.get("x-access-token") ?? url.searchParams.get("token") ?? "";
}
