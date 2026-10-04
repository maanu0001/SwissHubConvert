import crypto from "node:crypto";
import { config, requireAppSecret } from "./config";

/** 256-bit random token, URL-safe. */
export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function sha256(data: string | Buffer): Buffer {
  return crypto.createHash("sha256").update(data).digest();
}

export function tokenMatches(token: string | null | undefined, hash: Buffer | null | undefined): boolean {
  if (!token || !hash || token.length > 200) return false;
  const h = sha256(token);
  return h.length === hash.length && crypto.timingSafeEqual(h, hash);
}

function hmacKey(purpose: string): Buffer {
  return crypto.createHmac("sha256", requireAppSecret()).update(`swisshub-convert:${purpose}`).digest();
}

/** Pseudonymous client identifier (HMAC of IP); raw IPs are not stored. */
export function clientHash(ip: string): string {
  return crypto.createHmac("sha256", hmacKey("client")).update(ip).digest("base64url").slice(0, 22);
}

// --- Transient secret encryption (PDF passwords) --------------------------------------------

export function encryptSecret(plain: string): Buffer {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", hmacKey("transient-secret"), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]);
}

export function decryptSecret(blob: Buffer): string {
  const iv = blob.subarray(0, 12);
  const tag = blob.subarray(12, 28);
  const d = crypto.createDecipheriv("aes-256-gcm", hmacKey("transient-secret"), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(blob.subarray(28)), d.final()]).toString("utf8");
}

// --- Password hashing (scrypt, OWASP parameters N=2^17, r=8, p=1) ----------------------------

const SCRYPT = { N: 1 << 17, r: 8, p: 1, keylen: 64, maxmem: 256 * 1024 * 1024 };

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await new Promise<Buffer>((res, rej) =>
    crypto.scrypt(password.normalize("NFKC"), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: SCRYPT.maxmem }, (e, k) => (e ? rej(e) : res(k))),
  );
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, saltB64, keyB64] = parts;
  const expected = Buffer.from(keyB64, "base64");
  const key = await new Promise<Buffer>((res, rej) =>
    crypto.scrypt(password.normalize("NFKC"), Buffer.from(saltB64, "base64"), expected.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: SCRYPT.maxmem }, (e, k) => (e ? rej(e) : res(k))),
  );
  return crypto.timingSafeEqual(key, expected);
}

/** Cryptographically random password with ~144 bits of entropy, unambiguous alphabet. */
export function generatePassword(length = 24): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_";
  const out: string[] = [];
  while (out.length < length) {
    const b = crypto.randomBytes(1)[0];
    if (b < alphabet.length * Math.floor(256 / alphabet.length)) out.push(alphabet[b % alphabet.length]);
  }
  return out.join("");
}

/**
 * Determines the client IP. Only X-Forwarded-For entries appended by trusted proxies are used:
 * with N trusted hops the client is the N-th entry from the right.
 */
export function clientIp(headers: Headers): string {
  const hops = config.trustedProxyHops;
  if (hops > 0) {
    const xff = headers.get("x-forwarded-for");
    if (xff) {
      const list = xff.split(",").map((s) => s.trim()).filter(Boolean);
      const ip = list[list.length - hops];
      if (ip) return ip;
    }
    const real = headers.get("x-real-ip");
    if (real) return real.trim();
  }
  // Without a trusted proxy the socket address is not available to route handlers.
  return "direct";
}

/** Strips path components and control characters from a user-supplied file name. */
export function sanitizeFileName(name: string, fallback = "datei"): string {
  let n = String(name ?? "").normalize("NFC");
  n = n.split(/[\\/]/).pop() ?? "";
  n = n.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "").replace(/^\.+/, "").trim();
  if (n.length > 180) {
    const ext = /\.[a-z0-9]{1,8}$/i.exec(n)?.[0] ?? "";
    n = n.slice(0, 180 - ext.length) + ext;
  }
  return n || fallback;
}

export function baseName(name: string): string {
  return name.replace(/\.[a-z0-9]{1,8}$/i, "") || "datei";
}

/** RFC 6266 Content-Disposition with ASCII fallback. */
export function contentDisposition(type: "attachment" | "inline", name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
