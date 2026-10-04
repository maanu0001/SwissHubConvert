import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";

/** Sets a fresh random password via the operator CLI and returns it (must be changed on login). */
function resetPassword(): string {
  const out = execFileSync(process.execPath, ["--import", "tsx", "scripts/admin.ts", "reset-password", "admin"], { env: { ...process.env, ...envFile() } }).toString();
  return /Neues Passwort: (\S+)/.exec(out)![1];
}
function envFile(): Record<string, string> {
  return Object.fromEntries(fs.readFileSync(".env.dev", "utf8").split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
}

test("Admin-Endpunkte sind ohne Login geschützt", async ({ request }) => {
  for (const [method, url] of [["GET", "/api/admin/settings"], ["POST", "/api/admin/jobs/delete"], ["GET", "/api/admin/files/00000000-0000-4000-8000-000000000000/download"]] as const) {
    const r = method === "GET" ? await request.get(url) : await request.post(url, { data: { ids: [] } });
    expect(r.status(), url).toBe(401);
  }
});

test("Login, erzwungener Passwortwechsel, Verlauf und Einstellungen", async ({ page }) => {
  const pw = resetPassword();
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/login/);
  await page.getByLabel("Benutzername").fill("admin");
  await page.getByLabel("Passwort").fill("falsch-falsch");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByText("Benutzername oder Passwort ist falsch.")).toBeVisible();
  await page.getByLabel("Passwort").fill(pw);
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page).toHaveURL(/\/admin\/passwort/);
  // protected API refuses until password changed
  expect((await page.request.get("/api/admin/settings")).status()).toBe(403);
  await page.goto("/admin/verlauf");
  await expect(page).toHaveURL(/\/admin\/passwort/);
  const next = "Neues-Sicheres-Passwort-" + Date.now();
  await page.getByLabel("Aktuelles Passwort").fill(pw);
  await page.getByLabel("Neues Passwort", { exact: true }).fill(next);
  await page.getByLabel("Neues Passwort wiederholen").fill(next);
  await page.getByRole("button", { name: "Passwort ändern" }).click();
  await expect(page.getByRole("heading", { name: "Übersicht" })).toBeVisible();
  await expect(page.getByText("Worker", { exact: true })).toBeVisible();

  await page.goto("/admin/verlauf?status=succeeded");
  await expect(page.getByRole("heading", { name: "Verlauf" })).toBeVisible();
  await expect(page.getByText(/Aufträge$/)).toBeVisible();
  const firstOriginal = page.getByRole("link", { name: "Original" }).first();
  if (await firstOriginal.count()) {
    const href = await firstOriginal.getAttribute("href");
    expect((await page.request.get(href!)).status()).toBe(200);
  }

  await page.goto("/admin/einstellungen");
  await page.getByLabel("Aufbewahrung Dateien (Stunden)").fill("24");
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByText(/Gespeichert/)).toBeVisible();

  await page.getByRole("button", { name: "Abmelden" }).click();
  await expect(page).toHaveURL(/\/admin\/login/);
  expect((await page.request.get("/api/admin/settings")).status()).toBe(401);
});

test("Login-Rate-Limit greift", async ({ request }) => {
  let last = 0;
  for (let i = 0; i < 12; i++) {
    const r = await request.post("/api/admin/login", { data: { username: "niemand", password: "x" }, headers: { origin: "http://localhost:3000" } });
    last = r.status();
  }
  expect(last).toBe(429);
});
