import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { config } from "./config";
import { tx } from "./db";
import { generatePassword, hashPassword } from "./security";

export const INITIAL_CREDENTIALS_FILE = () => path.join(config.secretsDir, "initial-admin-credentials.txt");

/**
 * Creates exactly one admin user on first installation. The random password is written only to
 * a private file (0600) in SECRETS_DIR – never to logs, git or public files. Returns true if a
 * user was created.
 */
export async function ensureInitialAdmin(): Promise<boolean> {
  return tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(424243)");
    const { rows } = await c.query<{ n: number }>("SELECT COUNT(*)::int AS n FROM admin_users");
    if (rows[0].n > 0) return false;
    const password = generatePassword(24);
    const hash = await hashPassword(password);
    await c.query("INSERT INTO admin_users (id, username, password_hash, must_change_password) VALUES ($1, 'admin', $2, true)", [crypto.randomUUID(), hash]);
    await fsp.mkdir(config.secretsDir, { recursive: true, mode: 0o700 });
    const file = INITIAL_CREDENTIALS_FILE();
    const content = [
      "SwissHub Convert – initiale Admin-Zugangsdaten",
      `Erstellt: ${new Date().toISOString()}`,
      "",
      "Benutzername: admin",
      `Passwort:     ${password}`,
      "",
      "Beim ersten Login muss das Passwort geändert werden.",
      "Diese Datei wird nach dem Abruf bzw. nach der Passwortänderung automatisch gelöscht.",
      "",
    ].join("\n");
    await fsp.writeFile(file, content, { mode: 0o600, flag: "w" });
    await fsp.chmod(file, 0o600);
    return true;
  });
}

export async function removeInitialCredentialsFile(): Promise<void> {
  await fsp.rm(INITIAL_CREDENTIALS_FILE(), { force: true }).catch(() => {});
}
