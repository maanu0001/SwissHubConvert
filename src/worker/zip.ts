import fs from "node:fs";
import yazl from "yazl";

/** Writes a ZIP with the given files. Names are sanitised and made unique. */
export async function zipFiles(files: { path: string; name: string }[], out: string, compress = true): Promise<void> {
  const zip = new yazl.ZipFile();
  const used = new Set<string>();
  for (const f of files) {
    let name = f.name.replace(/[\\/]/g, "_").replace(/^\.+/, "") || "datei";
    if (used.has(name.toLowerCase())) {
      const m = /^(.*?)(\.[^.]*)?$/.exec(name)!;
      let i = 2;
      while (used.has(`${m[1]} (${i})${m[2] ?? ""}`.toLowerCase())) i++;
      name = `${m[1]} (${i})${m[2] ?? ""}`;
    }
    used.add(name.toLowerCase());
    zip.addFile(f.path, name, { compress });
  }
  zip.end();
  await new Promise<void>((res, rej) => {
    const ws = fs.createWriteStream(out);
    zip.outputStream.pipe(ws).on("close", () => res()).on("error", rej);
    zip.outputStream.on("error", rej);
  });
}
