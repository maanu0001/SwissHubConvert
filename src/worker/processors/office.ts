/**
 * LibreOffice (headless) and pandoc based document conversions.
 *
 * Security: every conversion uses a fresh LibreOffice profile with macro execution disabled and
 * link updates off; the worker container has no network access, so external resources cannot be
 * fetched. pandoc always runs with --sandbox.
 */
import fsp from "node:fs/promises";
import path from "node:path";
import { config } from "@/lib/config";
import { FORMATS, PANDOC_READS, type FormatId } from "@/lib/capabilities";
import { CSV_DELIMITERS, CSV_ENCODINGS } from "@/lib/options";
import { exec, ExecError, baseEnv } from "../exec";
import { BIN } from "../tools";
import { JobError, type JobContext, type ProcessResult } from "../context";
import { outName } from "../util";
import { zipFiles } from "../zip";
import { pdfToImagesFiles } from "./pdf";

const REGISTRY = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="RemovePersonalInfoOnSaving" oor:op="fuse"><value>false</value></prop></item>
<item oor:path="/org.openoffice.Office.Writer/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>2</value></prop></item>
<item oor:path="/org.openoffice.Office.Calc/Content/Update"><prop oor:name="Link" oor:op="fuse"><value>2</value></prop></item>
<item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="OOXMLRecalcMode" oor:op="fuse"><value>1</value></prop></item>
<item oor:path="/org.openoffice.Office.Calc/Formula/Load"><prop oor:name="ODFRecalcMode" oor:op="fuse"><value>1</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="UseLocking" oor:op="fuse"><value>false</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Save/Document"><prop oor:name="CreateBackup" oor:op="fuse"><value>false</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="ShowTipOfTheDay" oor:op="fuse"><value>false</value></prop></item>
</oor:items>
`;

let templateReady: Promise<string> | null = null;

/** Creates (once per worker) an initialised LibreOffice profile that jobs copy. */
export function loTemplate(): Promise<string> {
  if (!templateReady) {
    templateReady = (async () => {
      const dir = path.join(config.tmpDir, "lo-template");
      await fsp.rm(dir, { recursive: true, force: true });
      await fsp.mkdir(path.join(dir, "user"), { recursive: true });
      await fsp.writeFile(path.join(dir, "user", "registrymodifications.xcu"), REGISTRY);
      // Warm-up run initialises the profile so job conversions start faster.
      const warm = path.join(config.tmpDir, "lo-warmup");
      await fsp.mkdir(warm, { recursive: true });
      await fsp.writeFile(path.join(warm, "w.txt"), "warmup");
      try {
        await exec(BIN.soffice, ["--headless", "--invisible", "--nologo", "--nodefault", "--nolockcheck", "--norestore", `-env:UserInstallation=file://${dir}`, "--convert-to", "pdf:writer_pdf_Export", "--outdir", warm, path.join(warm, "w.txt")], {
          timeoutMs: 180_000, env: baseEnv({ HOME: warm }),
        });
      } catch (e) {
        console.warn("[worker] LibreOffice warm-up failed:", (e as Error).message);
      }
      // Re-apply our security settings in case the warm-up rewrote the file.
      await fsp.writeFile(path.join(dir, "user", "registrymodifications.xcu"), REGISTRY);
      await fsp.rm(warm, { recursive: true, force: true });
      return dir;
    })();
  }
  return templateReady;
}

export async function soffice(ctx: JobContext, input: string, convertTo: string, opts: { infilter?: string; outdir?: string; stage?: string } = {}): Promise<string[]> {
  const tpl = await loTemplate();
  const profile = ctx.tmp(`lo-profile-${Math.random().toString(36).slice(2, 8)}`);
  await fsp.cp(tpl, profile, { recursive: true });
  const outdir = opts.outdir ?? ctx.tmp(`lo-out-${Math.random().toString(36).slice(2, 8)}`);
  await fsp.mkdir(outdir, { recursive: true });
  const args = [
    "--headless", "--invisible", "--nologo", "--nodefault", "--nolockcheck", "--norestore", "--nofirststartwizard",
    `-env:UserInstallation=file://${profile}`,
    ...(opts.infilter ? [`--infilter=${opts.infilter}`] : []),
    "--convert-to", convertTo, "--outdir", outdir, input,
  ];
  ctx.setStage(opts.stage ?? "Dokument wird mit LibreOffice umgewandelt");
  try {
    await exec(BIN.soffice, args, { signal: ctx.signal, timeoutMs: Math.min(ctx.timeoutMs, 15 * 60_000), env: baseEnv({ HOME: profile, SAL_USE_VCLPLUGIN: "svp" }) });
  } catch (e) {
    if (e instanceof ExecError && (e.kind === "canceled" || e.kind === "timeout")) throw e;
    throw new JobError("office_failed", "Das Dokument konnte nicht umgewandelt werden. Möglicherweise ist es beschädigt oder passwortgeschützt.");
  } finally {
    await fsp.rm(profile, { recursive: true, force: true }).catch(() => {});
  }
  const files = (await fsp.readdir(outdir)).map((f) => path.join(outdir, f));
  if (!files.length) throw new JobError("office_failed", "LibreOffice hat keine Ausgabe erzeugt. Das Dokument ist möglicherweise beschädigt oder passwortgeschützt.");
  return files;
}

const EXPORT_FILTERS: Partial<Record<FormatId, Record<string, string>>> = {
  docx: { text: "docx:MS Word 2007 XML" },
  doc: { text: "doc:MS Word 97" },
  odt: { text: "odt:writer8" },
  rtf: { text: "rtf:Rich Text Format" },
  txt: { text: "txt:Text (encoded):UTF8" },
  html: { text: "html:HTML (StarWriter)" },
  xlsx: { sheet: "xlsx:Calc MS Excel 2007 XML" },
  xls: { sheet: "xls:MS Excel 97" },
  ods: { sheet: "ods:calc8" },
  pptx: { slides: "pptx:Impress MS PowerPoint 2007 XML" },
  ppt: { slides: "ppt:MS PowerPoint 97" },
  odp: { slides: "odp:impress8" },
  pdf: { text: "pdf:writer_pdf_Export", sheet: "pdf:calc_pdf_Export", slides: "pdf:impress_pdf_Export" },
};

function isUtf8(buf: Buffer): boolean {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(buf);
    return true;
  } catch {
    return false;
  }
}

async function textEncoding(file: string): Promise<"utf-8" | "utf-16" | "windows-1252"> {
  const fh = await fsp.open(file, "r");
  try {
    const b = Buffer.alloc(1024 * 1024);
    const { bytesRead } = await fh.read(b, 0, b.length, 0);
    const head = b.subarray(0, bytesRead);
    if ((head[0] === 0xff && head[1] === 0xfe) || (head[0] === 0xfe && head[1] === 0xff)) return "utf-16";
    // A multi-byte sequence may be cut at the 1 MB boundary; trim up to 3 bytes before validating.
    for (let cut = 0; cut <= 3; cut++) if (isUtf8(head.subarray(0, Math.max(0, head.length - cut)))) return "utf-8";
    return "windows-1252";
  } finally {
    await fh.close();
  }
}

/** Guesses the CSV delimiter from the first lines. */
async function guessDelimiter(file: string): Promise<keyof typeof CSV_DELIMITERS> {
  const fh = await fsp.open(file, "r");
  try {
    const b = Buffer.alloc(64 * 1024);
    const { bytesRead } = await fh.read(b, 0, b.length, 0);
    const lines = b.subarray(0, bytesRead).toString("latin1").split(/\r?\n/).filter(Boolean).slice(0, 20);
    let best: keyof typeof CSV_DELIMITERS = ",";
    let bestScore = -1;
    for (const d of Object.keys(CSV_DELIMITERS) as (keyof typeof CSV_DELIMITERS)[]) {
      const counts = lines.map((l) => l.split(d).length - 1);
      if (!counts.length || counts[0] === 0) continue;
      const consistent = counts.filter((c) => c === counts[0]).length / counts.length;
      const score = consistent * 10 + counts[0] / 10;
      if (score > bestScore) {
        bestScore = score;
        best = d;
      }
    }
    return best;
  } finally {
    await fh.close();
  }
}

async function csvImportFilter(ctx: JobContext, file: string): Promise<string> {
  const delim = ctx.options.csvDelimiter ?? (await guessDelimiter(file));
  const enc = ctx.options.csvEncoding ?? (await textEncoding(file));
  // separator, text delimiter ("), charset, start line, column formats, language, quoted-as-text, detect special numbers
  return `Text - txt - csv (StarCalc):${CSV_DELIMITERS[delim]},34,${CSV_ENCODINGS[enc].lo},1,,0,false,true`;
}

function csvExportFilter(ctx: JobContext): string {
  const delim = ctx.options.csvDelimiter ?? ",";
  const enc = ctx.options.csvEncoding ?? "utf-8";
  const sheet = ctx.options.sheet === 0 ? -1 : ctx.options.sheet ?? 1;
  // … token 9: save as shown, 10: export formulas, 11: remove spaces, 12: sheet (N or -1 = all)
  return `csv:Text - txt - csv (StarCalc):${CSV_DELIMITERS[delim]},34,${CSV_ENCODINGS[enc].lo},1,,0,false,true,true,false,false,${sheet}`;
}

/** Copies the input into the job dir with a predictable name so LibreOffice output names are known. */
async function stageInput(ctx: JobContext, ext: string): Promise<string> {
  const p = ctx.tmp(`dokument.${ext}`);
  await fsp.copyFile(ctx.inputs[0].path, p);
  return p;
}

async function inputFilterFor(ctx: JobContext, format: FormatId, file: string): Promise<string | undefined> {
  if (format === "html") return "HTML (StarWriter)";
  if (format === "txt") {
    const enc = await textEncoding(file);
    return `Text (encoded):${enc === "utf-8" ? "UTF8" : enc === "utf-16" ? "UNICODE" : "MS_1252"},LF,,`;
  }
  if (format === "csv") return csvImportFilter(ctx, file);
  return undefined;
}

export async function convertOffice(ctx: JobContext, target: FormatId): Promise<ProcessResult> {
  const input = ctx.inputs[0];
  const src = input.format;
  const family = FORMATS[src].family!;
  const staged = await stageInput(ctx, FORMATS[src].extensions[0]);
  const infilter = await inputFilterFor(ctx, src, staged);

  if (target === "csv") {
    const sheetCount = ctx.options.sheet;
    const files = await soffice(ctx, staged, csvExportFilter(ctx), { infilter });
    const csvs = files.filter((f) => f.endsWith(".csv")).sort();
    if (!csvs.length) throw new JobError("office_failed", "Es wurde keine CSV-Datei erzeugt. Existiert das gewählte Tabellenblatt?");
    if (csvs.length === 1) return { path: csvs[0], name: outName(input.name, "csv", sheetSuffix(csvs[0])), format: "csv" };
    const out = ctx.tmp("result.zip");
    await zipFiles(csvs.map((f) => ({ path: f, name: outName(input.name, "csv", sheetSuffix(f)) })), out);
    return { path: out, name: outName(input.name, "zip", "-tabellen"), format: "zip", resultInfo: { files: csvs.length, sheet: sheetCount ?? 1 } };
  }

  const filter = EXPORT_FILTERS[target]?.[family];
  if (!filter) throw new JobError("unsupported", "Diese Dokumentumwandlung wird nicht unterstützt.");
  const files = await soffice(ctx, staged, filter, { infilter });
  const ext = filter.split(":")[0];
  const produced = files.find((f) => f.endsWith(`.${ext}`)) ?? files[0];
  const out = ctx.tmp(`result.${FORMATS[target].extensions[0]}`);
  await fsp.rename(produced, out);
  return { path: out, name: outName(input.name, target), format: target };
}

function sheetSuffix(file: string): string {
  const m = /^dokument-(.+)\.csv$/.exec(path.basename(file));
  return m ? `-${m[1]}` : "";
}

// ---------------------------------------------------------------------------
// Markdown via pandoc
// ---------------------------------------------------------------------------

const PANDOC_FMT: Partial<Record<FormatId, string>> = { docx: "docx", odt: "odt", html: "html", txt: "plain", rtf: "rtf", md: "gfm" };

let referenceOdt: Promise<string> | null = null;
/**
 * pandoc's --sandbox cannot read its own built-in ODT/DOCX templates (pandoc 3.1.x), so the
 * default reference document is exported once and passed explicitly (allowed in sandbox mode).
 */
function pandocReferenceOdt(): Promise<string> {
  if (!referenceOdt) {
    referenceOdt = (async () => {
      const p = path.join(config.tmpDir, "pandoc-reference.odt");
      await fsp.mkdir(config.tmpDir, { recursive: true });
      await exec(BIN.pandoc, ["-o", p, "--print-default-data-file", "reference.odt"], { timeoutMs: 60_000, env: baseEnv() });
      return p;
    })().catch((e) => {
      referenceOdt = null;
      throw e;
    });
  }
  return referenceOdt;
}

async function pandoc(ctx: JobContext, from: string, to: string, input: string, out: string, extra: string[] = []): Promise<void> {
  ctx.setStage("Dokument wird mit pandoc umgewandelt");
  try {
    await exec(BIN.pandoc, ["--sandbox", "-f", from, "-t", to, ...extra, "-o", out, input], { signal: ctx.signal, timeoutMs: 300_000, cwd: ctx.dir, env: baseEnv({ HOME: ctx.dir }) });
  } catch (e) {
    if (e instanceof ExecError && (e.kind === "canceled" || e.kind === "timeout")) throw e;
    throw new JobError("pandoc_failed", "Das Dokument konnte nicht umgewandelt werden.");
  }
}

export async function convertMarkdown(ctx: JobContext, target: FormatId): Promise<ProcessResult> {
  const input = ctx.inputs[0];
  const title = input.name.replace(/\.[^.]+$/, "");
  const out = ctx.tmp(`result.${FORMATS[target].extensions[0]}`);
  if (input.format === "md") {
    const staged = await stageInput(ctx, "md");
    if (target === "html" || target === "txt" || target === "rtf") {
      const extra = target === "txt" ? ["--wrap=none"] : ["-s", "--metadata", `title=${title}`];
      await pandoc(ctx, "gfm", target === "html" ? "html5" : PANDOC_FMT[target]!, staged, out, extra);
      return { path: out, name: outName(input.name, target), format: target };
    }
    // ODT (pandoc, sandboxed) is the intermediate for DOCX/DOC/PDF; LibreOffice converts it with high fidelity.
    const odt = target === "odt" ? out : ctx.tmp("zwischen.odt");
    await pandoc(ctx, "gfm", "odt", staged, odt, ["--reference-doc", await pandocReferenceOdt()]);
    if (target === "odt") return { path: out, name: outName(input.name, target), format: target };
    const filter = EXPORT_FILTERS[target]?.text;
    if (!filter) throw new JobError("unsupported", "Diese Umwandlung wird nicht unterstützt.");
    const files = await soffice(ctx, odt, filter);
    await fsp.rename(files[0], out);
    return { path: out, name: outName(input.name, target), format: target };
  }
  // X → Markdown
  let src = await stageInput(ctx, FORMATS[input.format].extensions[0]);
  let from = input.format;
  if (!PANDOC_READS.includes(from)) {
    const infilter = await inputFilterFor(ctx, from, src);
    const files = await soffice(ctx, src, "docx:MS Word 2007 XML", { infilter });
    src = files[0];
    from = "docx";
  }
  await pandoc(ctx, PANDOC_FMT[from] ?? from, "gfm", src, out, ["--wrap=none"]);
  return { path: out, name: outName(input.name, "md"), format: "md" };
}

// ---------------------------------------------------------------------------
// Presentations → images
// ---------------------------------------------------------------------------

export async function slidesToImages(ctx: JobContext, target: "png" | "jpg"): Promise<ProcessResult> {
  const input = ctx.inputs[0];
  const staged = await stageInput(ctx, FORMATS[input.format].extensions[0]);
  const [pdf] = await soffice(ctx, staged, "pdf:impress_pdf_Export", { stage: "Folien werden gerendert" });
  const files = await pdfToImagesFiles(ctx, pdf, target, ctx.options.dpi ?? 150, ctx.options.pages);
  if (files.length === 1) {
    return { path: files[0], name: outName(input.name, target, "-folie-1"), format: target };
  }
  const out = ctx.tmp("result.zip");
  await zipFiles(files.map((f, i) => ({ path: f, name: outName(input.name, target, `-folie-${String(i + 1).padStart(2, "0")}`) })), out, false);
  return { path: out, name: outName(input.name, "zip", "-folien"), format: "zip", resultInfo: { files: files.length } };
}

export { EXPORT_FILTERS };
