/** Generates docs/FORMATE.md from the central capability matrix (`npm run matrix`). */
import fs from "node:fs";
import { CONVERSIONS, COMPRESSIONS, FORMATS, type FormatId } from "@/lib/capabilities";

const lines: string[] = ["# Unterstützte Formate (generiert aus `src/lib/capabilities.ts`)", ""];
const byFrom = new Map<FormatId, string[]>();
for (const c of CONVERSIONS) {
  if (c.sameFormat) continue;
  const l = byFrom.get(c.from) ?? [];
  l.push(FORMATS[c.to].label.split(" ")[0] + (c.multiOutput ? "*" : ""));
  byFrom.set(c.from, l);
}
for (const cat of ["image", "audio", "video", "document", "pdf"]) {
  lines.push(`## ${{ image: "Bilder", audio: "Audio", video: "Video", document: "Dokumente", pdf: "PDF" }[cat]}`, "", "| Quelle | Ziele |", "|---|---|");
  for (const f of Object.values(FORMATS).filter((f) => f.category === cat)) lines.push(`| ${f.label} | ${(byFrom.get(f.id) ?? []).join(", ")} |`);
  lines.push("");
}
lines.push("\\* mehrere Seiten/Folien als ZIP", "", `Gesamt: ${CONVERSIONS.filter((c) => !c.sameFormat).length} Formatkombinationen + ${CONVERSIONS.filter((c) => c.sameFormat).length} Bearbeitungen im gleichen Format.`, "");
lines.push("## Komprimierung", "", "| Format | Verlustfrei | Verlustbehaftet |", "|---|---|---|");
for (const c of COMPRESSIONS) lines.push(`| ${FORMATS[c.format].label} | ${c.losslessStep} | ${c.lossyStep} |`);
fs.writeFileSync("docs/FORMATE.md", lines.join("\n") + "\n");
console.log("docs/FORMATE.md geschrieben");
