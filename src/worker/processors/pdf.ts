import fsp from "node:fs/promises";
import path from "node:path";
import { parsePageRanges, parseRangeGroups } from "@/lib/options";
import { exec, ExecError, baseEnv } from "../exec";
import { BIN } from "../tools";
import { JobError, type InputFile, type JobContext, type ProcessResult } from "../context";
import { outName } from "../util";
import { zipFiles } from "../zip";
import { soffice } from "./office";
import { imagesToPdf } from "./image";

const MAX_RENDER_PAGES = 500;

function env(ctx: JobContext) {
  return baseEnv({ HOME: ctx.dir });
}

async function qpdf(ctx: JobContext, args: string[], stage?: string): Promise<void> {
  if (stage) ctx.setStage(stage);
  try {
    await exec(BIN.qpdf, ["--warning-exit-0", "--no-warn", ...args], { signal: ctx.signal, timeoutMs: Math.min(ctx.timeoutMs, 20 * 60_000), env: env(ctx) });
  } catch (e) {
    if (e instanceof ExecError && (e.kind === "canceled" || e.kind === "timeout")) throw e;
    const tail = e instanceof ExecError ? e.stderrTail : "";
    if (/invalid password/i.test(tail)) throw new JobError("wrong_password", "Das Passwort ist falsch.");
    throw new JobError("pdf_failed", "Die PDF-Datei ist beschädigt oder kann nicht verarbeitet werden.");
  }
}

export async function pageCount(ctx: JobContext, file: string): Promise<number> {
  try {
    const { stdout } = await exec(BIN.qpdf, ["--show-npages", file], { captureStdout: true, signal: ctx.signal, timeoutMs: 120_000, env: env(ctx) });
    const n = Number(stdout.trim());
    if (!Number.isFinite(n) || n < 1) throw new Error("bad count");
    return n;
  } catch (e) {
    if (e instanceof ExecError && e.kind === "canceled") throw e;
    throw new JobError("pdf_failed", "Die PDF-Datei ist beschädigt oder enthält keine Seiten.");
  }
}

async function isEncrypted(ctx: JobContext, file: string): Promise<boolean> {
  try {
    await exec(BIN.qpdf, ["--is-encrypted", file], { signal: ctx.signal, timeoutMs: 60_000, env: env(ctx) });
    return true; // exit 0 = encrypted
  } catch (e) {
    if (e instanceof ExecError && e.kind === "exit" && e.exitCode === 2) return false;
    if (e instanceof ExecError && e.kind === "canceled") throw e;
    throw new JobError("pdf_failed", "Die PDF-Datei ist beschädigt.");
  }
}

/**
 * Returns a path to an unencrypted copy of the PDF. The password is written to a 0600 file in
 * the job directory only for the duration of the qpdf call (never on a command line or in logs).
 */
export async function unlockedPdf(ctx: JobContext, input: InputFile, idx = 0): Promise<string> {
  if (!(await isEncrypted(ctx, input.path))) return input.path;
  ctx.setStage("PDF wird entschlüsselt");
  const out = ctx.tmp(`unlocked-${idx}.pdf`);
  // Owner-password-only PDFs (permissions) open without a user password.
  try {
    await qpdf(ctx, ["--decrypt", input.path, out]);
    return out;
  } catch (e) {
    if (!(e instanceof JobError)) throw e;
  }
  if (!ctx.password) throw new JobError("password_required", `«${input.name}» ist passwortgeschützt. Bitte das Passwort angeben.`);
  const pw = ctx.tmp(`.pw-${idx}`);
  await fsp.writeFile(pw, ctx.password, { mode: 0o600 });
  try {
    await qpdf(ctx, [`--password-file=${pw}`, "--decrypt", input.path, out]);
  } finally {
    await fsp.rm(pw, { force: true });
  }
  return out;
}

/** Renders PDF pages to images; returns file paths in page order. */
export async function pdfToImagesFiles(ctx: JobContext, pdf: string, target: "png" | "jpg" | "tiff", dpi: number, pagesSpec?: string): Promise<string[]> {
  const total = await pageCount(ctx, pdf);
  let pages = pagesSpec?.trim() ? parsePageRanges(pagesSpec, total) : null;
  if (pagesSpec?.trim() && (!pages || !pages.length)) throw new JobError("bad_pages", "Die gewählten Seiten existieren nicht.");
  let src = pdf;
  if (pages) {
    src = ctx.tmp("auswahl.pdf");
    await qpdf(ctx, ["--empty", "--pages", pdf, pages.join(","), "--", src], "Seiten werden ausgewählt");
  }
  const n = pages?.length ?? total;
  if (n > MAX_RENDER_PAGES) {
    ctx.warn(`Es werden höchstens ${MAX_RENDER_PAGES} Seiten als Bilder exportiert.`);
  }
  const dir = ctx.tmp(`render-${Math.random().toString(36).slice(2, 8)}`);
  await fsp.mkdir(dir);
  const fmtArgs = target === "png" ? ["-png"] : target === "jpg" ? ["-jpeg", "-jpegopt", "quality=92,optimize=y"] : ["-tiff", "-tiffcompression", "deflate"];
  // Render page by page for real progress and cancellation.
  const last = Math.min(n, MAX_RENDER_PAGES);
  for (let p = 1; p <= last; p++) {
    ctx.setStage(`Seite ${p} von ${last} wird gerendert`);
    ctx.setProgress((p - 1) / last);
    try {
      await exec(BIN.pdftocairo, [...fmtArgs, "-r", String(dpi), "-f", String(p), "-l", String(p), "-singlefile", src, path.join(dir, `seite-${String(p).padStart(4, "0")}`)], {
        signal: ctx.signal, timeoutMs: 300_000, env: env(ctx),
      });
    } catch (e) {
      if (e instanceof ExecError && (e.kind === "canceled" || e.kind === "timeout")) throw e;
      throw new JobError("render_failed", `Seite ${p} konnte nicht gerendert werden.`);
    }
  }
  ctx.setProgress(1);
  return (await fsp.readdir(dir)).sort().map((f) => path.join(dir, f));
}

export async function pdfToImages(ctx: JobContext, target: "png" | "jpg" | "tiff"): Promise<ProcessResult> {
  const input = ctx.inputs[0];
  const pdf = await unlockedPdf(ctx, input);
  const files = await pdfToImagesFiles(ctx, pdf, target, ctx.options.dpi ?? 150, ctx.options.pages);
  if (files.length === 1) return { path: files[0], name: outName(input.name, target), format: target };
  const out = ctx.tmp("result.zip");
  await zipFiles(files.map((f) => ({ path: f, name: outName(input.name, target, "-" + path.basename(f).replace(/\.[^.]+$/, "")) })), out, false);
  return { path: out, name: outName(input.name, "zip", "-seiten"), format: "zip", resultInfo: { files: files.length } };
}

async function extractText(ctx: JobContext, pdf: string, layout: boolean, out: string): Promise<string> {
  ctx.setStage("Text wird extrahiert");
  try {
    await exec(BIN.pdftotext, [...(layout ? ["-layout"] : []), "-enc", "UTF-8", pdf, out], { signal: ctx.signal, timeoutMs: 600_000, env: env(ctx) });
  } catch (e) {
    if (e instanceof ExecError && (e.kind === "canceled" || e.kind === "timeout")) throw e;
    throw new JobError("pdf_failed", "Der Text konnte nicht extrahiert werden.");
  }
  return fsp.readFile(out, "utf8");
}

export async function pdfToText(ctx: JobContext): Promise<ProcessResult> {
  const input = ctx.inputs[0];
  const pdf = await unlockedPdf(ctx, input);
  const out = ctx.tmp("result.txt");
  const text = await extractText(ctx, pdf, true, out);
  const pages = await pageCount(ctx, pdf);
  if (text.replace(/\s/g, "").length < pages * 10) {
    ctx.warn("Kaum Text gefunden – vermutlich ein gescanntes Dokument. Bitte das Werkzeug «PDF-Texterkennung (OCR)» verwenden.");
  }
  return { path: out, name: outName(input.name, "txt"), format: "txt", resultInfo: { pages, characters: text.length } };
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Reflows pdftotext output (form feed = page break) into simple HTML paragraphs. */
export function textToHtml(text: string, title: string): string {
  const pages = text.split("\f");
  const body = pages
    .map((pg, i) => {
      const paras = pg.split(/\n\s*\n/).map((p) => p.replace(/-\n(?=\p{Ll})/gu, "").replace(/\s*\n\s*/g, " ").trim()).filter(Boolean);
      const style = i > 0 ? ' style="page-break-before: always"' : "";
      return paras.map((p, j) => `<p${j === 0 ? style : ""}>${escapeHtml(p)}</p>`).join("\n");
    })
    .filter(Boolean)
    .join("\n");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body>${body}</body></html>`;
}

const OFFICE_FILTERS: Record<string, string> = { docx: "docx:MS Word 2007 XML", odt: "odt:writer8", rtf: "rtf:Rich Text Format" };

export async function pdfToOffice(ctx: JobContext, target: "docx" | "odt" | "rtf"): Promise<ProcessResult> {
  const input = ctx.inputs[0];
  let pdf = await unlockedPdf(ctx, input);
  if (ctx.options.ocr) pdf = await runOcr(ctx, pdf, { sidecar: false }).then((r) => r.pdf);
  const mode = ctx.options.pdfMode ?? "layout";
  const out = ctx.tmp(`result.${target}`);
  if (mode === "text") {
    const text = await extractText(ctx, pdf, false, ctx.tmp("text.txt"));
    if (!text.trim()) throw new JobError("no_text", "Die PDF enthält keinen Text. Bitte «Texterkennung (OCR)» aktivieren.");
    const html = ctx.tmp("text.html");
    await fsp.writeFile(html, textToHtml(text, input.name));
    const files = await soffice(ctx, html, OFFICE_FILTERS[target], { infilter: "HTML (StarWriter)" });
    await fsp.rename(files[0], out);
  } else {
    const staged = ctx.tmp("dokument.pdf");
    await fsp.copyFile(pdf, staged);
    const files = await soffice(ctx, staged, OFFICE_FILTERS[target], { infilter: "writer_pdf_import", stage: "PDF-Layout wird nachgebildet" });
    await fsp.rename(files[0], out);
    ctx.warn("Layout-Modus: Text steht in frei positionierten Textrahmen. Für gut bearbeitbaren Fliesstext den Modus «Fliesstext» wählen.");
  }
  return { path: out, name: outName(input.name, target), format: target };
}

// ---------------------------------------------------------------------------
// Merge / split / edit
// ---------------------------------------------------------------------------

export async function pdfMerge(ctx: JobContext): Promise<ProcessResult> {
  const unlocked: string[] = [];
  for (let i = 0; i < ctx.inputs.length; i++) {
    ctx.setStage(`Datei ${i + 1} von ${ctx.inputs.length} wird vorbereitet`);
    unlocked.push(await unlockedPdf(ctx, ctx.inputs[i], i));
  }
  const out = ctx.tmp("result.pdf");
  const pagesArgs = unlocked.flatMap((f) => [f, "1-z"]);
  await qpdf(ctx, ["--empty", "--pages", ...pagesArgs, "--", out], "PDFs werden zusammengefügt");
  return { path: out, name: outName(ctx.inputs[0].name, "pdf", "-zusammengefuegt"), format: "pdf", resultInfo: { files: ctx.inputs.length, pages: await pageCount(ctx, out) } };
}

export async function pdfSplit(ctx: JobContext): Promise<ProcessResult> {
  const input = ctx.inputs[0];
  const pdf = await unlockedPdf(ctx, input);
  const total = await pageCount(ctx, pdf);
  const groups = ctx.options.splitMode === "ranges" && ctx.options.ranges ? parseRangeGroups(ctx.options.ranges, total) : Array.from({ length: total }, (_, i) => [i + 1]);
  if (!groups || !groups.length || groups.some((g) => !g.length)) throw new JobError("bad_pages", `Ungültige Bereiche. Die PDF hat ${total} Seiten.`);
  if (groups.length > 1000) throw new JobError("too_many", "Höchstens 1000 Teildateien.");
  const parts: { path: string; name: string }[] = [];
  for (let i = 0; i < groups.length; i++) {
    ctx.setStage(`Teil ${i + 1} von ${groups.length} wird erstellt`);
    ctx.setProgress(i / groups.length);
    const p = ctx.tmp(`teil-${i + 1}.pdf`);
    await qpdf(ctx, ["--empty", "--pages", pdf, groups[i].join(","), "--", p]);
    const label = groups[i].length === 1 ? `seite-${groups[i][0]}` : `seiten-${groups[i][0]}-${groups[i][groups[i].length - 1]}`;
    parts.push({ path: p, name: outName(input.name, "pdf", `-${label}`) });
  }
  ctx.setProgress(1);
  if (parts.length === 1) return { path: parts[0].path, name: parts[0].name, format: "pdf" };
  const out = ctx.tmp("result.zip");
  await zipFiles(parts, out);
  return { path: out, name: outName(input.name, "zip", "-geteilt"), format: "zip", resultInfo: { files: parts.length } };
}

export async function pdfEdit(ctx: JobContext): Promise<ProcessResult> {
  const input = ctx.inputs[0];
  const pdfs: string[] = [];
  const totals: number[] = [];
  for (let i = 0; i < ctx.inputs.length; i++) {
    pdfs.push(await unlockedPdf(ctx, ctx.inputs[i], i));
    totals.push(await pageCount(ctx, pdfs[i]));
  }
  const ops = ctx.options.pageOps ?? [];
  if (!ops.length) throw new JobError("bad_pages", "Es muss mindestens eine Seite übrig bleiben.");
  for (const op of ops) {
    const fi = op.file ?? 0;
    if (fi >= pdfs.length) throw new JobError("bad_pages", "Ungültige Datei in der Seitenliste.");
    if (op.page > totals[fi]) throw new JobError("bad_pages", `Seite ${op.page} existiert nicht (die PDF hat ${totals[fi]} Seiten).`);
  }
  // Consecutive pages from the same file become one qpdf page spec ("file 1,2,5").
  const pageArgs: string[] = [];
  for (const op of ops) {
    const f = pdfs[op.file ?? 0];
    if (pageArgs.length && pageArgs[pageArgs.length - 2] === f) pageArgs[pageArgs.length - 1] += `,${op.page}`;
    else pageArgs.push(f, String(op.page));
  }
  const ordered = ctx.tmp("geordnet.pdf");
  await qpdf(ctx, ["--empty", "--pages", ...pageArgs, "--", ordered], "Seiten werden neu angeordnet");
  const rot: Record<number, number[]> = {};
  ops.forEach((o, i) => {
    if (o.rotate) (rot[o.rotate] ??= []).push(i + 1);
  });
  const out = ctx.tmp("result.pdf");
  const rotArgs = Object.entries(rot).map(([deg, pages]) => `--rotate=+${deg}:${pages.join(",")}`);
  if (rotArgs.length) await qpdf(ctx, [ordered, ...rotArgs, out], "Seiten werden gedreht");
  else await fsp.rename(ordered, out);
  return { path: out, name: outName(input.name, "pdf", "-bearbeitet"), format: "pdf", resultInfo: { pages: ops.length, files: pdfs.length } };
}

export async function pdfThumbs(ctx: JobContext): Promise<ProcessResult> {
  const pdf = await unlockedPdf(ctx, ctx.inputs[0]);
  if (ctx.options.zoomPage) return zoomPage(ctx, pdf, ctx.options.zoomPage);
  return pageThumbs(ctx, pdf);
}

/** Renders one page in high resolution for the zoom view (ZIP with a single p-<n>.jpg). */
async function zoomPage(ctx: JobContext, pdf: string, page: number): Promise<ProcessResult> {
  const total = await pageCount(ctx, pdf);
  if (page > total) throw new JobError("bad_page", `Seite ${page} existiert nicht (die PDF hat ${total} Seiten).`);
  ctx.setStage("Seite wird gerendert");
  const base = ctx.tmp("zoom");
  // long edge 2200 px: sharp on high-DPI screens, still a few hundred KB as JPEG
  await exec(BIN.pdftocairo, ["-jpeg", "-jpegopt", "quality=88,optimize=y", "-scale-to", "2200", "-f", String(page), "-l", String(page), "-singlefile", pdf, base], { signal: ctx.signal, timeoutMs: 120_000, env: env(ctx) });
  const out = ctx.tmp("zoom.zip");
  await zipFiles([{ path: `${base}.jpg`, name: `p-${page}.jpg` }], out, false);
  return { path: out, name: "vorschau.zip", format: "zip", resultInfo: { kind: "zoom", pages: total, page } };
}

/** Renders page thumbnails (max. 300 pages) of a PDF into a ZIP with entries p-<n>.png. */
export async function pageThumbs(ctx: JobContext, pdf: string, extra: Record<string, unknown> = {}): Promise<ProcessResult> {
  const total = await pageCount(ctx, pdf);
  const n = Math.min(total, 300);
  const dir = ctx.tmp("thumbs");
  await fsp.mkdir(dir, { recursive: true });
  ctx.setStage("Vorschaubilder werden erstellt");
  await exec(BIN.pdftocairo, ["-png", "-scale-to", "360", "-f", "1", "-l", String(n), pdf, path.join(dir, "p")], { signal: ctx.signal, timeoutMs: 600_000, env: env(ctx) });
  const files = (await fsp.readdir(dir)).sort();
  const out = ctx.tmp("thumbs.zip");
  // pdftocairo pads numbers depending on page count; normalise to p-<n>.png
  await zipFiles(files.map((f) => ({ path: path.join(dir, f), name: `p-${Number(/(\d+)\.png$/.exec(f)?.[1])}.png` })), out, false);
  return { path: out, name: "vorschau.zip", format: "zip", resultInfo: { kind: "pages", pages: total, thumbs: files.length, ...extra } };
}

// ---------------------------------------------------------------------------
// OCR
// ---------------------------------------------------------------------------

export async function runOcr(ctx: JobContext, pdf: string, opts: { sidecar: boolean }): Promise<{ pdf: string; text?: string }> {
  const langs = (ctx.options.ocrLanguages ?? ["deu", "eng"]).join("+");
  const out = ctx.tmp(`ocr-${Math.random().toString(36).slice(2, 8)}.pdf`);
  const sidecar = ctx.tmp("ocr.txt");
  const args = [
    "-l", langs, "--output-type", "pdf", "--optimize", "1", "--jobs", "2",
    ctx.options.ocrForce ? "--force-ocr" : "--skip-text",
    "--rotate-pages", "--deskew",
    ...(opts.sidecar ? ["--sidecar", sidecar] : []),
    pdf, out,
  ];
  ctx.setStage("Texterkennung (OCR) läuft");
  ctx.setProgress(null);
  try {
    await exec(BIN.ocrmypdf, args, { signal: ctx.signal, timeoutMs: ctx.timeoutMs, env: baseEnv({ HOME: ctx.dir, TMPDIR: ctx.dir, OMP_THREAD_LIMIT: "1" }) });
  } catch (e) {
    if (e instanceof ExecError && (e.kind === "canceled" || e.kind === "timeout")) throw e;
    const tail = e instanceof ExecError ? e.stderrTail : "";
    if (/DigitalSignatureError|digital signature/i.test(tail)) throw new JobError("signed_pdf", "Die PDF ist digital signiert. Eine Texterkennung würde die Signatur ungültig machen und wird deshalb nicht durchgeführt.");
    if (/EncryptedPdfError/i.test(tail)) throw new JobError("password_required", "Die PDF ist verschlüsselt. Bitte das Passwort angeben.");
    if (/PriorOcrFoundError|page already has text/i.test(tail)) throw new JobError("has_text", "Die PDF enthält bereits Text. Option «Erkennung erzwingen» verwenden.");
    throw new JobError("ocr_failed", "Die Texterkennung ist fehlgeschlagen.");
  }
  const text = opts.sidecar ? await fsp.readFile(sidecar, "utf8").catch(() => "") : undefined;
  return { pdf: out, text };
}

export async function ocr(ctx: JobContext): Promise<ProcessResult> {
  const input = ctx.inputs[0];
  let pdf: string;
  if (input.format === "pdf") pdf = await unlockedPdf(ctx, input);
  else {
    // Image → PDF first (lossless where possible), then OCR.
    const r = await imagesToPdf({ ...ctx, options: { pageSize: "image" } }, [input]);
    pdf = r.path;
  }
  const target = ctx.options.ocrOutput ?? "pdf";
  const r = await runOcr(ctx, pdf, { sidecar: true });
  const textLen = (r.text ?? "").replace(/\s|\[OCR skipped on page.*?\]/g, "").length;
  if (textLen === 0) ctx.warn("Es wurde kein Text erkannt. Ist das Dokument lesbar und in Deutsch oder Englisch?");
  if (target === "pdf") return { path: r.pdf, name: outName(input.name, "pdf", "-ocr"), format: "pdf", resultInfo: { characters: textLen } };
  if (target === "txt") {
    const out = ctx.tmp("result.txt");
    await fsp.writeFile(out, (r.text ?? "").replace(/\[OCR skipped on page[^\]]*\]\n?/g, ""));
    return { path: out, name: outName(input.name, "txt"), format: "txt", resultInfo: { characters: textLen } };
  }
  const text = await extractText(ctx, r.pdf, false, ctx.tmp("ocr-plain.txt"));
  const html = ctx.tmp("ocr.html");
  await fsp.writeFile(html, textToHtml(text, input.name));
  const files = await soffice(ctx, html, OFFICE_FILTERS.docx, { infilter: "HTML (StarWriter)" });
  const out = ctx.tmp("result.docx");
  await fsp.rename(files[0], out);
  return { path: out, name: outName(input.name, "docx"), format: "docx", resultInfo: { characters: textLen } };
}

export { qpdf };
