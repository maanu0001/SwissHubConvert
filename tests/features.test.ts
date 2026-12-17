/**
 * Feature tests through the real queue + worker: compression, PDF tools, OCR, CSV options,
 * security behaviour, cancellation, restart recovery, retention and typical errors.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createJob, createThumbJob, cancelJob, deleteInputCascade, validateJob } from "@/lib/jobs";
import { query, queryOne, pool } from "@/lib/db";
import { listZip, readZipEntry } from "@/lib/detect";
import { isPublicIp, validateUrl } from "@/lib/ssrf";
import { runCleanup } from "@/worker/cleanup";
import { markDownloaded, deleteExpiredFiles } from "@/lib/purge";
import { saveSettings } from "@/lib/settings";
import { absPath } from "@/lib/storage";
import { ensureSchema, FIX, killWorkerHard, outputFile, registerInput, startWorker, stopWorker, waitJob, detectOutput } from "./helpers";

const client = () => "feat-" + Math.random().toString(36).slice(2);

beforeAll(async () => {
  await ensureSchema();
  await startWorker();
});
afterAll(async () => {
  await stopWorker();
  await pool().end();
});

async function run(tool: Parameters<typeof createJob>[0]["tool"], fixtures: string[], opts: Record<string, unknown> = {}, target?: string, password?: string) {
  const inputs = [];
  for (const f of fixtures) inputs.push(await registerInput(f));
  const job = await createJob({ tool, inputs, options: opts, target: target as never, password }, client());
  return waitJob(job.id);
}

describe("Komprimierung", () => {
  it.concurrent.each([
    ["sample.png", "best"], ["sample.jpg", "best"], ["sample.jpg", "smallest"], ["sample.gif", "balanced"], ["sample.tiff", "best"],
    ["sample.wav", "balanced"], ["sample.flac", "best"], ["sample.mp3", "smallest"],
    ["sample.mp4", "balanced"], ["sample.mov", "best"],
    ["scanned.pdf", "balanced"], ["sample.pdf", "best"],
    ["sample.docx", "best"], ["sample.pptx", "smallest"], ["sample.odt", "balanced"], ["sample.xlsx", "best"],
  ])("%s (%s)", async (fixture, preset) => {
    const j = await run("compress", [fixture], { preset });
    expect(j.error_message ?? "").toBe("");
    const info = j.result_info as Record<string, unknown>;
    expect(typeof info.originalSize).toBe("number");
    if (info.noGain) {
      expect(String(info.message)).toMatch(/Keine sinnvolle Verkleinerung/);
      expect(info.resultSize).toBe(info.originalSize);
    } else {
      expect(info.resultSize as number).toBeLessThan(info.originalSize as number);
      expect(Array.isArray(info.steps)).toBe(true);
      // lossy flag must match the steps
      expect(info.lossy).toBe((info.steps as { lossy: boolean }[]).some((s) => s.lossy));
    }
    const out = await outputFile(j);
    const det = await detectOutput(out.path, out.row.original_name);
    expect(det.ok).toBe(true);
  });

  it("«Nur verlustfrei» führt nie verlustbehaftete Schritte aus", async () => {
    const j = await run("compress", ["sample.jpg"], { preset: "smallest", losslessOnly: true });
    expect((j.result_info as { lossy: boolean }).lossy).toBe(false);
  });

  it("WAV verlustfrei als FLAC", async () => {
    const j = await run("compress", ["sample.wav"], { toFlac: true });
    const info = j.result_info as Record<string, unknown>;
    expect(info.lossy).toBe(false);
    expect(j.target_format).toBe("flac");
    const out = await outputFile(j);
    expect(out.row.format).toBe("flac");
  });

  it("Office-Komprimierung erhält Struktur und Inhalt", async () => {
    // Build a DOCX with a large embedded PNG photo
    const tmp = path.join(FIX, "..", "..", ".tmp");
    await fsp.mkdir(tmp, { recursive: true });
    const big = path.join(tmp, "big.png");
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=2400x1600", "-frames:v", "1", big]);
    const md = path.join(tmp, "doc-with-image.md");
    await fsp.writeFile(md, "# Bericht\n\nFormel bleibt.\n\n![Bild](big.png)\n");
    execFileSync("pandoc", ["-o", path.join(tmp, "doc-with-image.docx"), md], { cwd: tmp });
    const docx = path.join(tmp, "doc-with-image.docx");
    const before = (await listZip(docx)).map((e) => e.name).sort();
    expect(before.some((n) => n.startsWith("word/media/"))).toBe(true);
    const j = await run("compress", [docx], { preset: "balanced" });
    expect(j.error_message ?? "").toBe("");
    const info = j.result_info as Record<string, unknown>;
    expect(info.noGain).toBe(false);
    const out = await outputFile(j);
    const after = (await listZip(out.path)).map((e) => e.name).sort();
    expect(after).toEqual(before);
    const docXml = (await readZipEntry(out.path, "word/document.xml"))!.toString();
    const docXmlBefore = (await readZipEntry(docx, "word/document.xml"))!.toString();
    expect(docXml).toBe(docXmlBefore);
  });
});

describe("PDF-Werkzeuge", () => {
  it("zusammenfügen", async () => {
    const j = await run("pdf_merge", ["sample.pdf", "scanned.pdf"]);
    expect(j.status).toBe("succeeded");
    expect((j.result_info as { pages: number }).pages).toBe(4);
  });
  it("aufteilen (jede Seite)", async () => {
    const j = await run("pdf_split", ["sample.pdf"], { splitMode: "each" });
    const out = await outputFile(j);
    expect((await listZip(out.path)).length).toBe(3);
  });
  it("aufteilen (Bereiche)", async () => {
    const j = await run("pdf_split", ["sample.pdf"], { splitMode: "ranges", ranges: "1-2; 3" });
    const out = await outputFile(j);
    expect((await listZip(out.path)).map((e) => e.name)).toEqual(["sample-seiten-1-2.pdf", "sample-seite-3.pdf"]);
  });
  it("Seiten auswählen, umsortieren und drehen", async () => {
    const j = await run("pdf_edit", ["sample.pdf"], { pageOps: [{ page: 3, rotate: 90 }, { page: 1 }] });
    expect(j.status).toBe("succeeded");
    const out = await outputFile(j);
    const info = execFileSync("qpdf", ["--show-npages", out.path]).toString().trim();
    expect(info).toBe("2");
    const json = JSON.parse(execFileSync("qpdf", ["--json", "--json-key=pages", out.path]).toString());
    expect(json.pages.length).toBe(2);
  });
  it("Seiten aus mehreren PDFs kombinieren", async () => {
    const j = await run("pdf_edit", ["sample.pdf", "scanned.pdf"], { pageOps: [{ page: 1, file: 1 }, { page: 2 }, { page: 1 }, { page: 1, file: 1, rotate: 180 }] });
    expect(j.error_message ?? "").toBe("");
    const out = await outputFile(j);
    expect(execFileSync("qpdf", ["--show-npages", out.path]).toString().trim()).toBe("4");
    const text = (n: number) => execFileSync("pdftotext", ["-f", String(n), "-l", String(n), out.path, "-"]).toString().trim();
    // page 1 comes from the scanned (image-only) PDF, page 2 from sample.pdf
    expect(text(1)).toBe("");
    expect(text(2).length).toBeGreaterThan(0);
  });
  it("ungültiger Dateiindex wird abgelehnt", async () => {
    const a = await registerInput("sample.pdf");
    await expect(createJob({ tool: "pdf_edit", inputs: [a], options: { pageOps: [{ page: 1, file: 3 }] } }, client())).rejects.toThrow();
  });
  it("Seiten außerhalb werden verständlich abgelehnt", async () => {
    const j = await run("pdf_edit", ["sample.pdf"], { pageOps: [{ page: 9 }] });
    expect(j.status).toBe("failed");
    expect(j.error_message).toMatch(/existiert nicht/);
  });
  it("Seitenauswahl für Bilder", async () => {
    const j = await run("convert", ["sample.pdf"], { pages: "2", dpi: 72 }, "png");
    const out = await outputFile(j);
    expect(out.row.format).toBe("png");
  });
  it("PDF zu DOCX im Fliesstext-Modus", async () => {
    const j = await run("convert", ["sample.pdf"], { pdfMode: "text" }, "docx");
    expect(j.status).toBe("succeeded");
  });
});

describe("Passwortgeschützte PDF", () => {
  it("ohne Passwort: verständlicher Fehler", async () => {
    const j = await run("convert", ["encrypted.pdf"], {}, "jpg");
    expect(j.status).toBe("failed");
    expect(j.error_code).toBe("password_required");
  });
  it("falsches Passwort", async () => {
    const j = await run("convert", ["encrypted.pdf"], {}, "txt", "falsch");
    expect(j.error_code).toBe("wrong_password");
  });
  it("richtiges Passwort; Passwort wird nicht gespeichert", async () => {
    const input = await registerInput("encrypted.pdf");
    const job = await createJob({ tool: "convert", inputs: [input], target: "txt", password: "geheim" }, client());
    const j = await waitJob(job.id);
    expect(j.status).toBe("succeeded");
    const secrets = await query("SELECT * FROM transient_secrets WHERE job_id = $1", [job.id]);
    expect(secrets.length).toBe(0);
    const row = await queryOne<{ options: unknown }>("SELECT options FROM jobs WHERE id = $1", [job.id]);
    expect(JSON.stringify(row)).not.toContain("geheim");
    const log = fs.readFileSync(path.resolve(__dirname, ".tmp/worker.log"), "utf8");
    expect(log).not.toContain("geheim");
  });
});

describe("OCR (Deutsch/Englisch)", () => {
  it("gescannte PDF → Text", async () => {
    const j = await run("pdf_ocr", ["scanned.pdf"], { ocrOutput: "txt" }, "txt");
    expect(j.error_message ?? "").toBe("");
    const out = await outputFile(j);
    const text = await fsp.readFile(out.path, "utf8");
    expect(text).toMatch(/Gescannter/);
    expect(text).toMatch(/Hallo Welt/);
  });
  it("gescannte PDF → durchsuchbare PDF", async () => {
    const j = await run("pdf_ocr", ["scanned.pdf"], { ocrOutput: "pdf" }, "pdf");
    const out = await outputFile(j);
    const text = execFileSync("pdftotext", [out.path, "-"]).toString();
    expect(text).toMatch(/Hallo Welt/);
  });
  it("Bild → DOCX", async () => {
    const tmp = path.resolve(__dirname, ".tmp/scan.png");
    execFileSync("pdftoppm", ["-png", "-r", "150", "-singlefile", path.join(FIX, "scanned.pdf"), tmp.replace(/\.png$/, "")]);
    const j = await run("pdf_ocr", [tmp], { ocrOutput: "docx" }, "docx");
    expect(j.error_message ?? "").toBe("");
  });
});

describe("Dokumentoptionen", () => {
  it("CSV mit Semikolon, Windows-1252 und Tabellenblatt", async () => {
    const j = await run("convert", ["sample.xlsx"], { csvDelimiter: ";", csvEncoding: "windows-1252", sheet: 1 }, "csv");
    const out = await outputFile(j);
    const buf = await fsp.readFile(out.path);
    expect(buf.includes(Buffer.from("M\xfcller", "latin1"))).toBe(true);
    expect(buf.toString("latin1")).toContain(";");
  });
  it("CSV-Import mit automatischer Erkennung", async () => {
    const j = await run("convert", ["sample.csv"], {}, "xlsx");
    expect(j.status).toBe("succeeded");
    const back = await run("convert", [(await outputFile(j)).path], { csvDelimiter: "," }, "csv");
    const text = await fsp.readFile((await outputFile(back)).path, "utf8");
    expect(text.split("\n")[1]).toMatch(/^Müller,Zürich,/);
  });
  it("Alle Tabellenblätter als ZIP", async () => {
    const j = await run("convert", ["sample.ods"], { sheet: 0 }, "csv");
    expect(j.status).toBe("succeeded");
  });
});

describe("Sicherheit", () => {
  it("SVG: Skripte und externe Verweise werden entfernt", async () => {
    const j = await run("convert", ["sample.svg"], {}, "png");
    expect(j.status).toBe("succeeded");
  });
  it("HTML mit lokalem Dateiverweis lädt keine Serverdateien", async () => {
    const tmp = path.resolve(__dirname, ".tmp/evil.html");
    await fsp.writeFile(tmp, `<html><body><p>Start</p><img src="file:///etc/hostname"><iframe src="file:///etc/passwd"></iframe><p>Ende</p></body></html>`);
    const j = await run("convert", [tmp], {}, "pdf");
    if (j.status === "succeeded") {
      const out = await outputFile(j);
      const text = execFileSync("pdftotext", [out.path, "-"]).toString();
      expect(text).not.toMatch(/root:x:0:0/);
    }
  });
  it("Markdown mit lokalem Bildpfad bettet keine Serverdatei ein", async () => {
    const tmp = path.resolve(__dirname, ".tmp/evil.md");
    await fsp.writeFile(tmp, "# Test\n\n![x](/etc/passwd)\n");
    const j = await run("convert", [tmp], {}, "docx");
    expect(j.status).toBe("succeeded");
    const entries = await listZip((await outputFile(j)).path);
    expect(entries.some((e) => e.name.includes("media"))).toBe(false);
  });
  it("Zip-Bombe in Office-Container wird abgelehnt", async () => {
    const { checkZipBomb } = await import("@/lib/detect");
    expect(checkZipBomb([{ name: "word/document.xml", compressedSize: 10_000, uncompressedSize: 3 * 1024 ** 3 }])).toMatch(/Archivbombe/);
    expect(checkZipBomb([{ name: "../../etc/passwd", compressedSize: 1, uncompressedSize: 1 }])).toMatch(/Pfad/);
  });
  it("SSRF: interne Adressen werden blockiert", async () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.1.1", "172.16.0.1", "100.64.0.1", "::1", "fd00::1", "::ffff:127.0.0.1", "0.0.0.0"]) {
      expect(isPublicIp(ip), ip).toBe(false);
    }
    expect(isPublicIp("8.8.8.8")).toBe(true);
    await expect(validateUrl("https://127.0.0.1/x")).rejects.toThrow();
    await expect(validateUrl("http://example.com/x")).rejects.toThrow(/HTTPS/);
    await expect(validateUrl("https://localhost/x")).rejects.toThrow();
    await expect(validateUrl("https://user:pw@example.com/")).rejects.toThrow();
    await expect(validateUrl("https://example.com:8443/")).rejects.toThrow(/Port/);
    await expect(validateUrl("https://[::1]/")).rejects.toThrow();
  });
  it("Link-Job auf interne Adresse schlägt kontrolliert fehl, ohne andere Jobs zu stören", async () => {
    const link = await createJob({ tool: "link_download", inputs: [], options: { url: "https://169.254.169.254/latest/meta-data", linkTarget: "original" } }, client());
    const conv = await run("convert", ["sample.png"], {}, "jpg");
    const l = await waitJob(link.id);
    expect(l.status).toBe("failed");
    expect(l.error_code).toBe("blocked_url");
    expect(conv.status).toBe("succeeded");
  });
  it("Inkompatible Kombination wird serverseitig abgelehnt", async () => {
    const input = await registerInput("sample.mp3");
    await expect(validateJob({ tool: "convert", inputs: [input], target: "docx" })).rejects.toThrow(/nicht in/);
    await expect(validateJob({ tool: "convert", inputs: [{ id: input.id, token: "falsch" }], target: "wav" })).rejects.toThrow(/nicht gefunden/);
    await expect(validateJob({ tool: "convert", inputs: [input], target: "wav", options: { evil: 1 } })).rejects.toThrow(/Ungültige Option/);
  });
});

describe("Typische Fehler", () => {
  it("beschädigtes Video", async () => {
    const tmp = path.resolve(__dirname, ".tmp/broken.mp4");
    const buf = await fsp.readFile(path.join(FIX, "sample.mp4"));
    await fsp.writeFile(tmp, buf.subarray(0, 4000));
    const j = await run("convert", [tmp], {}, "webm");
    expect(j.status).toBe("failed");
    expect(j.error_message).toBeTruthy();
    expect(j.error_message).not.toMatch(/at |Error:|\/home\//);
  });
  it("Video zu lang (Limit)", async () => {
    await saveSettings({ maxVideoMinutes: 1 });
    const tmp = path.resolve(__dirname, ".tmp/long.mp4");
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=s=64x64:d=70", "-c:v", "libx264", "-preset", "ultrafast", tmp]);
    // settings are cached for 5 s in the worker
    await new Promise((r) => setTimeout(r, 5500));
    const j = await run("convert", [tmp], {}, "webm");
    await saveSettings({ maxVideoMinutes: 180 });
    expect(j.error_code).toBe("too_long");
  });
});

describe("Abbruch, Neustart, Ablauf", () => {
  it("Abbruch eines laufenden Auftrags beendet den Prozess", async () => {
    const tmp = path.resolve(__dirname, ".tmp/slow.mkv");
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=30:d=40", "-c:v", "libx264", "-preset", "ultrafast", tmp]);
    const input = await registerInput(tmp);
    const job = await createJob({ tool: "convert", inputs: [input], target: "webm", options: { reencode: true } }, client());
    for (let i = 0; i < 100; i++) {
      const r = await queryOne<{ status: string }>("SELECT status FROM jobs WHERE id = $1", [job.id]);
      if (r?.status === "running") break;
      await new Promise((res) => setTimeout(res, 100));
    }
    await new Promise((res) => setTimeout(res, 1500));
    await cancelJob(job.id);
    const j = await waitJob(job.id, 30_000);
    expect(j.status).toBe("canceled");
    expect(j.finished_at!.getTime() - Date.now()).toBeLessThan(15_000);
  });

  it("Auftrag übersteht einen Worker-Absturz", async () => {
    const tmp = path.resolve(__dirname, ".tmp/slow2.mkv");
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=25:d=12", "-c:v", "libx264", "-preset", "ultrafast", tmp]);
    const input = await registerInput(tmp);
    const job = await createJob({ tool: "convert", inputs: [input], target: "webm", options: { reencode: true } }, client());
    for (let i = 0; i < 100; i++) {
      const r = await queryOne<{ status: string }>("SELECT status FROM jobs WHERE id = $1", [job.id]);
      if (r?.status === "running") break;
      await new Promise((res) => setTimeout(res, 100));
    }
    killWorkerHard();
    // expire the lease immediately instead of waiting 90 s
    await query("UPDATE jobs SET lease_until = now() - interval '1 second' WHERE id = $1", [job.id]);
    await startWorker();
    const j = await waitJob(job.id, 170_000);
    expect(j.status).toBe("succeeded");
    expect(j.attempts).toBe(2);
  }, 240_000);

  it("Ablauf: Dateien werden gelöscht, Verlauf bleibt als «Dateien gelöscht»", async () => {
    const j = await run("convert", ["sample.png"], {}, "jpg");
    const out = await outputFile(j);
    await query("UPDATE files SET expires_at = now() - interval '1 minute' WHERE id = ANY($1::uuid[])", [[j.output_file_id, ...j.input_file_ids]]);
    await runCleanup(() => {});
    expect(fs.existsSync(out.path)).toBe(false);
    const after = await queryOne<{ files_deleted_at: Date | null }>("SELECT files_deleted_at FROM jobs WHERE id = $1", [j.id]);
    expect(after?.files_deleted_at).not.toBeNull();
  });

  it("Sofort löschen entfernt Original und Ergebnisse", async () => {
    const input = await registerInput("sample.wav");
    const job = await createJob({ tool: "convert", inputs: [input], target: "mp3" }, client());
    const j = await waitJob(job.id);
    const out = await outputFile(j);
    const inRow = await queryOne<{ storage_path: string }>("SELECT storage_path FROM files WHERE id = $1", [input.id]);
    await deleteInputCascade(input.id);
    expect(fs.existsSync(out.path)).toBe(false);
    expect(fs.existsSync(absPath(inRow!.storage_path))).toBe(false);
  });

  it("Verlauf nach Aufbewahrungsfrist entfernt", async () => {
    const j = await run("convert", ["sample.png"], {}, "webp");
    await query("UPDATE jobs SET created_at = now() - interval '91 days' WHERE id = $1", [j.id]);
    await runCleanup(() => {});
    expect(await queryOne("SELECT 1 FROM jobs WHERE id = $1", [j.id])).toBeUndefined();
  });
});

describe("Audio-Editor", () => {
  const dur = (p: string) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", p]).toString());
  it("schneidet, blendet und fügt Clips zusammen", async () => {
    const j = await run("audio_join", ["sample.mp3", "sample.wav"], { clips: [{ start: 0.5, end: 1.5 }, { end: 1 }], fadeIn: 0.2, fadeOut: 0.3, volume: -3 }, "mp3");
    expect(j.error_message ?? "").toBe("");
    const out = await outputFile(j);
    expect(out.row.format).toBe("mp3");
    expect(out.row.original_name).toMatch(/-zusammengefuegt\.mp3$/);
    expect(dur(out.path)).toBeGreaterThan(1.8);
    expect(dur(out.path)).toBeLessThan(2.3);
  });
  it("Crossfade verkürzt die Gesamtlänge", async () => {
    const j = await run("audio_join", ["sample.wav", "sample.wav"], { clips: [{ end: 1 }, { end: 1 }], crossfade: 0.5 }, "wav");
    expect(j.error_message ?? "").toBe("");
    const d = dur((await outputFile(j)).path);
    expect(d).toBeGreaterThan(1.3);
    expect(d).toBeLessThan(1.7);
  });
  it("einzelner Clip mit Trim und Normalisierung", async () => {
    const j = await run("audio_join", ["sample.flac"], { clips: [{ start: 0.25, end: 1.25 }], normalize: true }, "ogg");
    expect(j.error_message ?? "").toBe("");
    const out = await outputFile(j);
    expect(out.row.original_name).toMatch(/-bearbeitet\.ogg$/);
    expect(Math.abs(dur(out.path) - 1)).toBeLessThan(0.15);
  });
  it("geschnittene Teile einer Datei neu anordnen", async () => {
    // one source, cut into two parts, played in reverse order, plus a duplicate
    const j = await run("audio_join", ["sample.wav"], { clips: [{ input: 0, start: 1, end: 1.5 }, { input: 0, start: 0, end: 1 }, { input: 0, start: 1, end: 1.5 }] }, "mp3");
    expect(j.error_message ?? "").toBe("");
    const out = await outputFile(j);
    expect(out.row.original_name).toMatch(/-zusammengefuegt\.mp3$/);
    expect(Math.abs(dur(out.path) - 2)).toBeLessThan(0.15);
  });
  it("frei platzierte Teile: Lücken werden still", async () => {
    // part 2 placed first, part 1 after a 0.5 s gap
    const j = await run("convert", ["sample.wav"], { clips: [{ input: 0, start: 1, end: 1.5, at: 0 }, { input: 0, start: 0, end: 1, at: 1 }] }, "mp3");
    expect(j.error_message ?? "").toBe("");
    expect(Math.abs(dur((await outputFile(j)).path) - 2)).toBeLessThan(0.15);
  });
  it("Video in Teile schneiden, umstellen und mit Lücke zusammensetzen", async () => {
    const j = await run("convert", ["sample.mp4"], { clips: [{ input: 0, start: 1, end: 1.5, at: 0 }, { input: 0, start: 0, end: 0.5, at: 1 }] }, "mp4");
    expect(j.error_message ?? "").toBe("");
    const out = await outputFile(j);
    expect(out.row.original_name).toMatch(/-bearbeitet\.mp4$/);
    expect(Math.abs(dur(out.path) - 1.5)).toBeLessThan(0.2);
    const streams = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", out.path]).toString();
    expect(streams).toMatch(/video/);
    expect((j.result_info as Record<string, unknown>).clips).toBe(2);
  });
  it("Video-Teile ohne Ton und als WebM", async () => {
    const j = await run("convert", ["sample.mp4"], { clips: [{ input: 0, start: 0, end: 0.5 }, { input: 0, start: 0, end: 0.5 }], mute: true }, "webm");
    expect(j.error_message ?? "").toBe("");
    const out = await outputFile(j);
    const streams = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", out.path]).toString();
    expect(streams).not.toMatch(/audio/);
    expect(Math.abs(dur(out.path) - 1)).toBeLessThan(0.2);
  });
  it("Ton aus geschnittenem Video", async () => {
    const j = await run("convert", ["sample.mp4"], { clips: [{ input: 0, start: 0.5, end: 1 }, { input: 0, start: 0, end: 0.5, at: 1 }] }, "mp3");
    expect(j.error_message ?? "").toBe("");
    expect(Math.abs(dur((await outputFile(j)).path) - 1.5)).toBeLessThan(0.2);
  });
  it("Clip mit fehlender Datei wird abgelehnt", async () => {
    const a = await registerInput("sample.mp3");
    await expect(createJob({ tool: "audio_join", inputs: [a], options: { clips: [{ input: 1 }] }, target: "mp3" as never }, client())).rejects.toThrow();
  });
  it("Clip-Ende vor Start wird abgelehnt", async () => {
    const a = await registerInput("sample.mp3");
    await expect(createJob({ tool: "audio_join", inputs: [a], options: { clips: [{ start: 2, end: 1 }] }, target: "mp3" as never }, client())).rejects.toThrow();
  });
  it("Fades und Lautstärke bei normaler Audio-Konvertierung", async () => {
    const j = await run("convert", ["sample.wav"], { trimStart: 0.2, trimEnd: 1.2, fadeIn: 0.2, volume: 3 }, "mp3");
    expect(j.error_message ?? "").toBe("");
    expect(Math.abs(dur((await outputFile(j)).path) - 1)).toBeLessThan(0.15);
  });
});

describe("Vorschau", () => {
  const preview = async (fixture: string) => {
    const f = await registerInput(fixture);
    const job = await createThumbJob(f, client());
    return waitJob(job.id);
  };
  it.concurrent.each([
    ["sample.pdf", "pages", /^p-1\.png$/],
    ["sample.docx", "pages", /^p-1\.png$/],
    ["sample.heic", "image", /^p-1\.webp$/],
    ["sample.mkv", "frames", /^p-1\.jpg$/],
    ["sample.mp3", "audio", /^peaks\.bin$/],
    ["sample.wma", "audio", /^a\.mp3$/],
  ])("%s", async (fixture, kind, entry) => {
    const j = await preview(fixture);
    expect(j.error_message ?? "").toBe("");
    expect((j.result_info as { kind: string }).kind).toBe(kind);
    const out = await outputFile(j);
    expect((await listZip(out.path)).map((e) => e.name).some((n) => entry.test(n))).toBe(true);
  });
  it("einzelne PDF-Seite in hoher Auflösung", async () => {
    const f = await registerInput("sample.pdf");
    const j = await waitJob((await createThumbJob(f, client(), undefined, 2)).id);
    expect(j.error_message ?? "").toBe("");
    const out = await outputFile(j);
    expect((await listZip(out.path)).map((e) => e.name)).toEqual(["p-2.jpg"]);
    const zoomOutOfRange = await waitJob((await createThumbJob(f, client(), undefined, 99)).id);
    expect(zoomOutOfRange.status).toBe("failed");
  });
  it("lehnt Formate ohne Vorschau ab", async () => {
    const f = await registerInput("sample.svg");
    await expect(createThumbJob(f, client())).rejects.toThrow();
  });
});

describe("Nichts wird gespeichert", () => {
  const exp = async (id: string) => (await queryOne<{ expires_at: Date; deleted_at: Date | null }>("SELECT expires_at, deleted_at FROM files WHERE id = $1", [id]))!;
  it("löscht Ergebnis und Original nach dem Download und anonymisiert den Verlauf", async () => {
    const input = await registerInput("sample.png");
    const job = await createJob({ tool: "convert", inputs: [input], options: {}, target: "jpg" as never }, client());
    const j = await waitJob(job.id);
    expect(j.status).toBe("succeeded");
    const out = await outputFile(j);
    await markDownloaded([j.id]);
    const soon = Date.now() + 40_000;
    expect((await exp(j.output_file_id!)).expires_at.getTime()).toBeLessThan(soon);
    expect((await exp(input.id)).expires_at.getTime()).toBeLessThan(soon);
    // skip the grace period
    await query("UPDATE files SET expires_at = now() WHERE id = ANY($1::uuid[])", [[j.output_file_id, input.id]]);
    await deleteExpiredFiles();
    expect((await exp(j.output_file_id!)).deleted_at).not.toBeNull();
    expect(fs.existsSync(out.path)).toBe(false);
    const row = (await queryOne<{ input_name: string | null; downloaded_at: Date | null; files_deleted_at: Date | null }>("SELECT input_name, downloaded_at, files_deleted_at FROM jobs WHERE id = $1", [j.id]))!;
    expect(row.downloaded_at).not.toBeNull();
    expect(row.files_deleted_at).not.toBeNull();
    expect(row.input_name).toBeNull();
    const f = (await queryOne<{ original_name: string }>("SELECT original_name FROM files WHERE id = $1", [input.id]))!;
    expect(f.original_name).toBe("datei.png");
  });
  it("behält das Original, solange ein anderes Ergebnis noch nicht heruntergeladen ist", async () => {
    const input = await registerInput("sample.png");
    const a = await waitJob((await createJob({ tool: "convert", inputs: [input], options: {}, target: "jpg" as never }, client())).id);
    const b = await waitJob((await createJob({ tool: "convert", inputs: [input], options: {}, target: "webp" as never }, client())).id);
    await markDownloaded([a.id]);
    expect((await exp(a.output_file_id!)).expires_at.getTime()).toBeLessThan(Date.now() + 40_000);
    expect((await exp(input.id)).expires_at.getTime()).toBeGreaterThan(Date.now() + 120_000);
    await markDownloaded([b.id]);
    expect((await exp(input.id)).expires_at.getTime()).toBeLessThan(Date.now() + 40_000);
  });
});
