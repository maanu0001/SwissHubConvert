/**
 * Operator CLI (run inside the app container):
 *   node dist/admin.mjs show-initial-credentials   – prints the initial credentials once and deletes the file
 *   node dist/admin.mjs reset-password [username]  – sets a new random password (must be changed on login)
 *   node dist/admin.mjs list                       – lists admin users
 */
import fsp from "node:fs/promises";
import { query, pool } from "@/lib/db";
import { generatePassword, hashPassword } from "@/lib/security";
import { INITIAL_CREDENTIALS_FILE } from "@/lib/admin-init";

async function main() {
  const [cmd, arg] = process.argv.slice(2);
  switch (cmd) {
    case "show-initial-credentials": {
      const file = INITIAL_CREDENTIALS_FILE();
      let content: string;
      try {
        content = await fsp.readFile(file, "utf8");
      } catch {
        console.error("Keine initialen Zugangsdaten vorhanden (bereits abgerufen oder Passwort schon geändert).");
        console.error("Neues Passwort setzen: node dist/admin.mjs reset-password admin");
        process.exitCode = 1;
        break;
      }
      process.stdout.write(content);
      await fsp.rm(file, { force: true });
      console.error("\n(Die Datei wurde gelöscht. Zugangsdaten jetzt sicher aufbewahren.)");
      break;
    }
    case "reset-password": {
      const username = arg ?? "admin";
      const pw = generatePassword(24);
      const rows = await query("UPDATE admin_users SET password_hash = $2, must_change_password = true, password_changed_at = now() WHERE username = $1 RETURNING id", [username, await hashPassword(pw)]);
      if (!rows.length) {
        console.error(`Benutzer «${username}» nicht gefunden.`);
        process.exitCode = 1;
        break;
      }
      await query("DELETE FROM admin_sessions WHERE user_id = $1", [(rows[0] as { id: string }).id]);
      // Lift login lockouts so the operator can sign in right away.
      await query("DELETE FROM rate_counters WHERE key LIKE 'login-%'");
      process.stdout.write(`Benutzername: ${username}\nNeues Passwort: ${pw}\n(Muss beim nächsten Login geändert werden. Alle Sitzungen und Login-Sperren wurden zurückgesetzt.)\n`);
      break;
    }
    case "list": {
      const rows = await query<{ username: string; must_change_password: boolean; last_login_at: Date | null }>("SELECT username, must_change_password, last_login_at FROM admin_users ORDER BY username");
      for (const r of rows) console.log(`${r.username}\tPasswortwechsel nötig: ${r.must_change_password ? "ja" : "nein"}\tLetzter Login: ${r.last_login_at?.toISOString() ?? "–"}`);
      break;
    }
    default:
      console.log("Befehle: show-initial-credentials | reset-password [benutzer] | list");
  }
  await pool().end();
}

main().catch((e) => {
  console.error("Fehler:", e.message);
  process.exit(1);
});
