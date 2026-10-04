import fs from "node:fs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { query } from "@/lib/db";
import { detectFile, sheetNames } from "@/lib/detect";
import { UserError, jsonError } from "@/lib/errors";
import { assertCanAcceptUpload, chargeVolume } from "@/lib/jobs";
import { clientHash, clientIp, randomToken, sanitizeFileName, sha256 } from "@/lib/security";
import { getSettings } from "@/lib/settings";
import { ensureDirFor, newId, relPathFor, removeStored } from "@/lib/storage";
import { FORMATS } from "@/lib/capabilities";
import { noStore, assertSameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Streaming upload: the raw request body is written straight to the private storage volume
 * (never buffered in memory), size-limited while streaming, then identified by its content.
 */
export async function POST(req: Request): Promise<Response> {
  let rel: string | null = null;
  let id: string | null = null;
  try {
    if (!assertSameOrigin(req)) throw new UserError("forbidden", "Ungültige Herkunft der Anfrage.", 403);
    if (!req.body) throw new UserError("empty", "Keine Datei empfangen.");
    const client = clientHash(clientIp(req.headers));
    const rawName = req.headers.get("x-file-name") ?? "";
    let name: string;
    try {
      name = sanitizeFileName(decodeURIComponent(rawName));
    } catch {
      name = sanitizeFileName(rawName);
    }
    const declared = Number(req.headers.get("content-length"));
    const declaredBytes = Number.isFinite(declared) && declared > 0 ? declared : null;
    await assertCanAcceptUpload(client, declaredBytes);
    const s = await getSettings();
    const limit = s.maxUploadMb * 1024 * 1024;

    id = newId();
    const token = randomToken();
    rel = relPathFor("in", id);
    const abs = await ensureDirFor(rel);
    await query(
      `INSERT INTO files (id, kind, storage_path, original_name, size_bytes, status, access_hash, client_hash, expires_at)
       VALUES ($1,'input',$2,$3,0,'uploading',$4,$5, now() + make_interval(hours => $6))`,
      [id, rel, name, sha256(token), client, s.fileRetentionHours],
    );

    let received = 0;
    const counter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        received += chunk.length;
        if (received > limit) return cb(new UserError("too_large", `Die Datei ist zu gross (maximal ${s.maxUploadMb} MB).`, 413));
        cb(null, chunk);
      },
    });
    try {
      await pipeline(Readable.fromWeb(req.body as import("node:stream/web").ReadableStream), counter, fs.createWriteStream(abs, { flags: "wx", mode: 0o640 }), { signal: req.signal });
    } catch (e) {
      if (e instanceof UserError) throw e;
      throw new UserError("upload_aborted", "Der Upload wurde abgebrochen.", 400);
    }
    if (declaredBytes && received !== declaredBytes) throw new UserError("upload_incomplete", "Der Upload ist unvollständig.", 400);
    if (!declaredBytes) await chargeVolume(client, received);

    const det = await detectFile(abs, name);
    if (!det.ok) throw new UserError(`rejected_${det.code}`, det.message, 415);
    const meta: Record<string, unknown> = {};
    if (det.note) meta.note = det.note;
    if (det.format === "xlsx" || det.format === "ods") {
      const sheets = await sheetNames(abs, det.format);
      if (sheets) meta.sheets = sheets;
    }
    await query("UPDATE files SET status = 'ready', format = $2, mime = $3, size_bytes = $4, meta = $5 WHERE id = $1", [id, det.format, FORMATS[det.format].mime, received, JSON.stringify(meta)]);
    return noStore({ id, token, name, size: received, format: det.format, note: det.note ?? null, meta }, { status: 201 });
  } catch (e) {
    if (rel) await removeStored(rel);
    if (id) await query("UPDATE files SET status = 'rejected', deleted_at = now() WHERE id = $1", [id]).catch(() => {});
    return jsonError(e);
  }
}
