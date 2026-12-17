import { expect, test } from "@playwright/test";
import path from "node:path";

const FIX = path.resolve(process.cwd(), "tests/fixtures/generated");

test("Mehrfachupload, Zielformat, Konvertierung und ZIP", async ({ page }) => {
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles([path.join(FIX, "sample.png"), path.join(FIX, "sample.jpg")]);
  await expect(page.getByText(/· hochgeladen/)).toHaveCount(2, { timeout: 30_000 });
  await page.getByLabel("Alle umwandeln in").selectOption("webp");
  await page.getByRole("button", { name: "Jetzt umwandeln" }).click();
  await expect(page.getByRole("link", { name: "Herunterladen", exact: true })).toHaveCount(2, { timeout: 60_000 });
  const zip = page.getByRole("link", { name: /Alle als ZIP/ });
  await expect(zip).toBeVisible();
  const res = await page.request.get((await zip.getAttribute("href"))!);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("application/zip");
  // Delete one file immediately
  await page.getByRole("button", { name: "sample.png löschen" }).click();
  await expect(page.getByRole("link", { name: "Herunterladen", exact: true })).toHaveCount(1);
});

test("Nicht unterstützte Datei wird verständlich abgelehnt", async ({ page }) => {
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles(path.join(FIX, "fake.png"));
  await expect(page.getByText(/wird nicht unterstützt/).first()).toBeVisible({ timeout: 30_000 });
});

test("Bilder zu PDF mit Reihenfolge", async ({ page }) => {
  await page.goto("/werkzeug/bilder-zu-pdf");
  await page.locator('input[type="file"]').setInputFiles([path.join(FIX, "sample.jpg"), path.join(FIX, "sample.png"), path.join(FIX, "sample.webp")]);
  await expect(page.getByText(/· hochgeladen/)).toHaveCount(3, { timeout: 30_000 });
  await page.getByRole("button", { name: "sample.webp nach vorne" }).click();
  const order = await page.locator("ol li").allInnerTexts();
  expect(order[1]).toContain("sample.webp");
  await page.getByRole("button", { name: "PDF erstellen" }).click();
  await expect(page.getByRole("link", { name: "Herunterladen", exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("bilder.pdf")).toBeVisible();
});

test("PDF komprimieren zeigt Grössen und Einsparung ehrlich an", async ({ page }) => {
  await page.goto("/werkzeug/pdf-komprimieren");
  await page.locator('input[type="file"]').setInputFiles(path.join(FIX, "scanned.pdf"));
  await expect(page.getByText(/· hochgeladen/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("radio", { name: /Ausgewogen/ }).check({ force: true });
  await page.getByRole("button", { name: "Komprimieren" }).click();
  await expect(page.getByText(/→|Keine sinnvolle Verkleinerung/).first()).toBeVisible({ timeout: 90_000 });
});

test("Passwortgeschützte PDF verlangt Passwort und klappt danach", async ({ page }) => {
  await page.goto("/werkzeug/pdf-zu-jpg");
  await page.locator('input[type="file"]').setInputFiles(path.join(FIX, "encrypted.pdf"));
  await expect(page.getByText(/· hochgeladen/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Jetzt umwandeln" }).click();
  await expect(page.getByText(/passwortgeschützt/).first()).toBeVisible({ timeout: 60_000 });
  await page.getByPlaceholder("PDF-Passwort").fill("geheim");
  await page.getByRole("button", { name: "Erneut versuchen" }).click();
  await expect(page.getByRole("link", { name: "Herunterladen", exact: true })).toBeVisible({ timeout: 60_000 });
});

test("Werkzeug wechseln behält die Dateien und lädt die Seite nicht neu", async ({ page }) => {
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles([path.join(FIX, "sample.mp3"), path.join(FIX, "sample.pdf")]);
  await expect(page.getByText(/· hochgeladen/)).toHaveCount(2, { timeout: 30_000 });
  await page.evaluate(() => ((window as unknown as { __same: number }).__same = 1));
  let rsc = 0;
  page.on("request", (r) => {
    if (r.headers()["rsc"]) rsc++;
  });
  await page.getByRole("button", { name: "PDF verkleinern" }).click();
  await expect(page).toHaveURL(/\/werkzeug\/pdf-komprimieren$/);
  await expect(page.getByText(/Hier nicht verwendbar: sample\.mp3/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Komprimieren" })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText(/· hochgeladen/)).toHaveCount(2);
  expect(await page.evaluate(() => (window as unknown as { __same?: number }).__same)).toBe(1);
  expect(rsc).toBe(0);
});
