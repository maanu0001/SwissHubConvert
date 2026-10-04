import { chromium } from "@playwright/test";
const base = process.env.BASE ?? "http://localhost:3000";
const out = process.env.OUT ?? "/tmp/shots";
const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" }).catch(() => chromium.launch());
const pages = (process.env.PAGES ?? "/,/werkzeug/bilder-zu-pdf,/werkzeug/pdf-komprimieren,/kategorie/video,/werkzeug/link-download").split(",");
for (const vp of [{ w: 1280, h: 900, n: "desk" }, { w: 390, h: 844, n: "mob" }]) {
  const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, colorScheme: process.env.DARK ? "dark" : "light" });
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error") console.log("console error", m.text()); });
  for (const p of pages) {
    await page.goto(base + p, { waitUntil: "networkidle" });
    await page.screenshot({ path: `${out}/${vp.n}${p.replace(/\//g, "_") || "_home"}.png`, fullPage: true });
  }
  await ctx.close();
}
await browser.close();
