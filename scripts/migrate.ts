/** Applies database migrations and creates the initial admin (first installation). */
import { migrate } from "@/lib/migrate";
import { ensureInitialAdmin } from "@/lib/admin-init";
import { pool } from "@/lib/db";

async function main() {
  const applied = await migrate();
  console.log(applied.length ? `[migrate] angewendet: ${applied.join(", ")}` : "[migrate] Schema ist aktuell.");
  if (await ensureInitialAdmin()) {
    console.log("[setup] Initialer Admin-Benutzer «admin» wurde angelegt.");
    console.log("[setup] Zugangsdaten EINMALIG abrufen mit:  docker compose exec app node dist/admin.mjs show-initial-credentials");
  }
  await pool().end();
}

main().catch((e) => {
  console.error("[migrate] Fehler:", e.message);
  process.exit(1);
});
