"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { CATEGORY_LABELS, type Category } from "@/lib/capabilities";
import { CATEGORY_ORDER, searchTools, TOOLS, type ToolDef } from "@/lib/tools";
import { CategoryIcon } from "./ToolIcon";

export function ToolCard({ t }: { t: ToolDef }) {
  return (
    <Link href={`/werkzeug/${t.slug}`} className="card-interactive group flex h-full items-start gap-3 p-4">
      <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-accent/40 bg-accent-soft text-accent-fg transition-transform duration-300 group-hover:scale-110">
        <CategoryIcon category={t.category} className="h-4.5 w-4.5" />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{t.title}</span>
        <span className="mt-0.5 line-clamp-2 block text-xs text-muted">{t.description}</span>
      </span>
    </Link>
  );
}

export function ToolGrid() {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<Category | "all">("all");
  const results = useMemo(() => searchTools(q).filter((t) => cat === "all" || t.category === cat), [q, cat]);
  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative sm:w-80">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <input
            type="search"
            aria-label="Werkzeuge durchsuchen"
            placeholder="Suchen, z. B. «heic» oder «pdf verkleinern»"
            className="h-10 w-full rounded-lg border border-line bg-void pl-9 pr-3 text-sm transition-colors placeholder:text-subtle hover:border-line-strong focus:border-accent-fg focus:outline-none"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div role="tablist" aria-label="Kategorie" className="flex flex-wrap gap-1.5">
          {(["all", ...CATEGORY_ORDER] as const).map((c) => (
            <button
              key={c}
              role="tab"
              aria-selected={cat === c}
              onClick={() => setCat(c)}
              className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${cat === c ? "border-accent/60 bg-accent-soft text-accent-fg" : "border-line bg-surface text-muted hover:border-line-strong hover:text-fg"}`}
            >
              {c === "all" ? "Alle" : CATEGORY_LABELS[c]}
            </button>
          ))}
        </div>
      </div>
      {results.length ? (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {results.map((t) => (
            <li key={t.slug} className="pop-in">
              <ToolCard t={t} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">Kein Werkzeug gefunden. Tipp: Laden Sie die Datei oben hoch – passende Zielformate werden automatisch angezeigt.</p>
      )}
      <p className="sr-only" aria-live="polite">
        {results.length} von {TOOLS.length} Werkzeugen
      </p>
    </div>
  );
}
