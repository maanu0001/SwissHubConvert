import { cookies } from "next/headers";
import { config } from "./config";
import { query, queryOne } from "./db";
import { UserError } from "./errors";
import { hit, reset } from "./ratelimit";
import { hashPassword, randomToken, sha256, verifyPassword } from "./security";
import { removeInitialCredentialsFile } from "./admin-init";

export const SESSION_COOKIE = config.secureCookies ? "__Host-shc_admin" : "shc_admin";
const ABSOLUTE_HOURS = 12;
const IDLE_MINUTES = 120;

export interface AdminUser {
  id: string;
  username: string;
  must_change_password: boolean;
}

// A real scrypt hash of a random value, used to keep timing similar for unknown users.
let dummyHash: Promise<string> | null = null;

export async function login(username: string, password: string, client: string): Promise<{ token: string; user: AdminUser }> {
  const u = String(username ?? "").trim().toLowerCase().slice(0, 100);
  const pw = String(password ?? "").slice(0, 1024);
  const ipHits = await hit(`login-ip:${client}`, 15 * 60, 10);
  const userHits = await hit(`login-user:${u}`, 60 * 60, 20);
  if (!ipHits.allowed || !userHits.allowed) {
    throw new UserError("rate_limited", "Zu viele Anmeldeversuche. Bitte später erneut versuchen.", 429);
  }
  const row = await queryOne<AdminUser & { password_hash: string }>("SELECT id, username, must_change_password, password_hash FROM admin_users WHERE username = $1", [u]);
  dummyHash ??= hashPassword(randomToken());
  const ok = row ? await verifyPassword(pw, row.password_hash) : (await verifyPassword(pw, await dummyHash), false);
  if (!row || !ok) throw new UserError("invalid_login", "Benutzername oder Passwort ist falsch.", 401);
  await reset(`login-user:${u}`, 60 * 60);
  await query("DELETE FROM admin_sessions WHERE expires_at < now()");
  const token = randomToken(32);
  await query(
    "INSERT INTO admin_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(hours => $3))",
    [sha256(token), row.id, ABSOLUTE_HOURS],
  );
  await query("UPDATE admin_users SET last_login_at = now() WHERE id = $1", [row.id]);
  return { token, user: { id: row.id, username: row.username, must_change_password: row.must_change_password } };
}

export function sessionCookie(token: string) {
  return {
    name: SESSION_COOKIE,
    value: token,
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: "strict" as const,
    path: "/",
    maxAge: ABSOLUTE_HOURS * 3600,
  };
}

export async function sessionFromToken(token: string | undefined): Promise<AdminUser | null> {
  if (!token || token.length > 100) return null;
  const row = await queryOne<AdminUser & { last_seen_at: Date }>(
    `SELECT u.id, u.username, u.must_change_password, s.last_seen_at
     FROM admin_sessions s JOIN admin_users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now() AND s.last_seen_at > now() - make_interval(mins => $2)`,
    [sha256(token), IDLE_MINUTES],
  );
  if (!row) return null;
  if (Date.now() - row.last_seen_at.getTime() > 60_000) {
    await query("UPDATE admin_sessions SET last_seen_at = now() WHERE token_hash = $1", [sha256(token)]);
  }
  return { id: row.id, username: row.username, must_change_password: row.must_change_password };
}

/** Current admin from the session cookie (server components and route handlers). */
export async function currentAdmin(): Promise<AdminUser | null> {
  const jar = await cookies();
  return sessionFromToken(jar.get(SESSION_COOKIE)?.value);
}

/** For admin API routes. Throws 401/403. */
export async function requireAdmin(opts: { allowPasswordChange?: boolean } = {}): Promise<AdminUser> {
  const u = await currentAdmin();
  if (!u) throw new UserError("unauthorized", "Bitte anmelden.", 401);
  if (u.must_change_password && !opts.allowPasswordChange) throw new UserError("password_change_required", "Bitte zuerst das Passwort ändern.", 403);
  return u;
}

export async function logout(): Promise<void> {
  const jar = await cookies();
  const t = jar.get(SESSION_COOKIE)?.value;
  if (t) await query("DELETE FROM admin_sessions WHERE token_hash = $1", [sha256(t)]);
  jar.delete(SESSION_COOKIE);
}

export function passwordPolicyError(pw: string, username: string): string | null {
  if (pw.length < 12) return "Das Passwort muss mindestens 12 Zeichen lang sein.";
  if (pw.length > 256) return "Das Passwort ist zu lang.";
  if (pw.toLowerCase().includes(username.toLowerCase())) return "Das Passwort darf den Benutzernamen nicht enthalten.";
  if (new Set(pw).size < 6) return "Das Passwort ist zu einfach.";
  return null;
}

export async function changePassword(user: AdminUser, current: string, next: string, keepToken?: string): Promise<void> {
  const row = await queryOne<{ password_hash: string }>("SELECT password_hash FROM admin_users WHERE id = $1", [user.id]);
  if (!row || !(await verifyPassword(String(current ?? ""), row.password_hash))) throw new UserError("invalid_password", "Das aktuelle Passwort ist falsch.", 400);
  const err = passwordPolicyError(String(next ?? ""), user.username);
  if (err) throw new UserError("weak_password", err, 400);
  if (await verifyPassword(next, row.password_hash)) throw new UserError("same_password", "Das neue Passwort muss sich vom bisherigen unterscheiden.", 400);
  await query("UPDATE admin_users SET password_hash = $2, must_change_password = false, password_changed_at = now() WHERE id = $1", [user.id, await hashPassword(next)]);
  // End all other sessions.
  await query("DELETE FROM admin_sessions WHERE user_id = $1 AND token_hash <> $2", [user.id, keepToken ? sha256(keepToken) : Buffer.alloc(0)]);
  await removeInitialCredentialsFile();
}
