#!/usr/bin/env node
/**
 * Deployment smoke test: uploads sample files through the public API and runs real conversions
 * per category, then checks downloads. Usage:
 *   BASE=https://convert.swisshub.gg node scripts/smoke-test.mjs
 * (Needs the fixtures from `npm run fixtures`. Set INSECURE=1 for self-signed test certificates.)
 */
import fs from "node:fs";
import path from "node:path";

if (process.env.INSECURE === "1") process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
const BASE = process.env.BASE ?? "http://localhost:3000";
const FIX = path.resolve(process.env.FIXTURES ?? "tests/fixtures/generated");
const ORIGIN = { origin: new URL(BASE).origin };

const CASES = [
  ["sample.png", "convert", "webp"], ["sample.heic", "convert", "jpg"], ["sample.bmp", "convert", "png"], ["sample.png", "convert", "ico"],
  ["sample.svg", "convert", "pdf"], ["sample.gif", "convert", "webp"],
  ["sample.wav", "convert", "mp3"], ["sample.flac", "convert", "m4a"], ["sample.wma", "convert", "ogg"],
  ["sample.mov", "convert", "mp4"], ["sample.mp4", "convert", "webm"], ["sample.mp4", "convert", "mp3"], ["sample.mp4", "convert", "gif"],
  ["sample.docx", "convert", "pdf"], ["sample.md", "convert", "docx"], ["sample.xlsx", "convert", "csv"], ["sample.pptx", "convert", "png"],
  ["sample.pdf", "convert", "jpg"], ["sample.pdf", "convert", "docx"], ["scanned.pdf", "pdf_ocr", "txt"],
  ["sample.pdf", "compress", null], ["sample.jpg", "compress", null], ["sample.docx", "compress", null],
];

async function upload(file) {
  const body = fs.readFileSync(path.join(FIX, file));
  const r = await fetch(`${BASE}/api/uploads`, { method: "POST", headers: { ...ORIGIN, "x-file-name": encodeURIComponent(file), "content-type": "application/octet-stream" }, body });
  const j = await r.json();
  if (!r.ok) throw new Error(`upload ${file}: ${j.error?.message}`);
  return j;
}

async function job(tool, input, target) {
  const r = await fetch(`${BASE}/api/jobs`, {
    method: "POST",
    headers: { ...ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ tool, inputs: [{ id: input.id, token: input.token }], target: target ?? undefined, options: tool === "pdf_ocr" ? { ocrOutput: "txt" } : tool === "compress" ? { preset: "balanced" } : {} }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`job: ${j.error?.message}`);
  for (let i = 0; i < 600; i++) {
    const s = await (await fetch(`${BASE}/api/jobs?ids=${j.id}.${j.token}`)).json();
    const st = s.jobs[0];
    if (["succeeded", "failed", "canceled"].includes(st.status)) return st;
    await new Promise((res) => setTimeout(res, 500));
  }
  throw new Error("timeout");
}

let failed = 0;
const results = await Promise.all(
  CASES.map(async ([file, tool, target]) => {
    const t0 = Date.now();
    try {
      const input = await upload(file);
      const st = await job(tool, input, target);
      if (st.status !== "succeeded") throw new Error(st.error?.message ?? st.status);
      const dl = await fetch(BASE + st.output.downloadUrl);
      const size = (await dl.arrayBuffer()).byteLength;
      if (!dl.ok || size !== st.output.size) throw new Error(`download ${dl.status}`);
      return `✓ ${file} → ${tool}${target ? ` ${target}` : ""}: ${st.output.name} (${size} B, ${Date.now() - t0} ms)`;
    } catch (e) {
      failed++;
      return `✗ ${file} → ${tool}${target ? ` ${target}` : ""}: ${e.message}`;
    }
  }),
);
console.log(results.join("\n"));
console.log(failed ? `\n${failed} fehlgeschlagen` : `\nAlle ${CASES.length} Prüfungen erfolgreich.`);
process.exit(failed ? 1 : 0);
