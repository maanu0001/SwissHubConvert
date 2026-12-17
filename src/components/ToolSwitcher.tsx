"use client";
/**
 * "What do you want to do with your files?" – every tool that can use the uploaded files, one
 * click away. Switching stays on the same page: only the URL changes (native history, which the
 * Next router follows), so the files, previews and scroll position stay exactly where they are.
 */
import { useMemo, useState } from "react";
import { ArrowLeftRight, ChevronDown, Combine, FileImage, Files, Minimize2, ScanText, Scissors, Split, Wand2, type LucideIcon } from "lucide-react";
import type { FormatId } from "@/lib/capabilities";
import { TOOLS, UNIVERSAL_TOOL, type ToolDef } from "@/lib/tools";

const HOME = { slug: "", short: "Umwandeln (alle Formate)", tool: "convert" } as const;

function iconFor(t: Pick<ToolDef, "tool" | "focus">): LucideIcon {
  if (t.tool === "compress") return Minimize2;
  if (t.tool === "pdf_merge") return Combine;
  if (t.tool === "pdf_split") return Split;
  if (t.tool === "pdf_edit") return Files;
  if (t.tool === "pdf_ocr") return ScanText;
  if (t.tool === "images_to_pdf") return FileImage;
  if (t.tool === "audio_join" || t.focus === "trim") return Scissors;
  if (t.focus === "edit") return Wand2;
  return ArrowLeftRight;
}

export function ToolSwitcher({ formats, current }: { formats: FormatId[]; current: string }) {
  const [open, setOpen] = useState(false);
  const tools = useMemo(() => {
    const fits = TOOLS.filter((t) => t.tool !== "link_download" && formats.some((f) => t.sources.includes(f))).map((t) => ({
      t,
      n: formats.filter((f) => t.sources.includes(f)).length,
    }));
    // tools that fit all files first, then the most used ones
    fits.sort((a, b) => b.n - a.n || Number(!!b.t.quick) - Number(!!a.t.quick));
    return fits.map((x) => x.t);
  }, [formats]);
  if (!formats.length) return null;
  const go = (slug: string) => {
    if (slug === current) return;
    const t = slug ? TOOLS.find((x) => x.slug === slug) : undefined;
    window.history.pushState(null, "", slug ? `/werkzeug/${slug}` : "/");
    document.title = t ? `${t.title} · SwissHub Convert` : "SwissHub Convert";
  };
  const activeTool = (current ? TOOLS.find((x) => x.slug === current) : undefined) ?? UNIVERSAL_TOOL;
  const list: { slug: string; short: string; Icon: LucideIcon }[] = [
    { slug: HOME.slug, short: HOME.short, Icon: ArrowLeftRight },
    ...tools.map((t) => ({ slug: t.slug, short: t.short, Icon: iconFor(t) })),
  ];
  const LIMIT = 7;
  const curIdx = list.findIndex((x) => x.slug === current);
  const visible = open ? list : list.filter((x, i) => i < LIMIT || x.slug === current);
  return (
    <nav aria-label="Werkzeug wechseln" className="rounded-2xl border border-line bg-surface/70 p-3 sm:p-4">
      <p className="mb-2.5 text-sm font-semibold">
        Was möchtest du mit {formats.length > 1 ? "deinen Dateien" : "deiner Datei"} machen?{" "}
        <span className="font-normal text-muted">Werkzeug wechseln – ohne neu hochzuladen.</span>
      </p>
      <ul className="flex flex-wrap gap-2">
        {visible.map(({ slug, short, Icon }) => {
          const active = slug === current;
          return (
            <li key={slug || "home"}>
              <button
                type="button"
                onClick={() => go(slug)}
                aria-current={active ? "page" : undefined}
                className={`inline-flex h-10 items-center gap-2 rounded-full border px-3.5 text-sm font-semibold transition-[background-color,border-color,color,transform] duration-200 active:scale-95 ${active ? "border-accent-bright bg-accent-bright text-white shadow-[0_6px_20px_-8px_var(--accent-bright)]" : "border-line-strong bg-surface hover:border-accent hover:text-accent-fg"}`}
              >
                <Icon className="h-4 w-4" aria-hidden /> {short}
              </button>
            </li>
          );
        })}
        {list.length > LIMIT && (
          <li>
            <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="inline-flex h-10 items-center gap-1.5 rounded-full px-3 text-sm font-semibold text-muted hover:text-fg">
              {open ? "Weniger" : `${list.length - LIMIT + (curIdx >= LIMIT ? -1 : 0)} weitere`}
              <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
            </button>
          </li>
        )}
      </ul>
      <p key={activeTool.slug} className="fade-in mt-3 border-t border-line pt-3 text-sm text-muted" aria-live="polite">
        <span className="font-semibold text-fg">{activeTool.title}:</span> {activeTool.description}
      </p>
    </nav>
  );
}
