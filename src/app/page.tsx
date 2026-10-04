import Link from "next/link";
import { Converter } from "@/components/Converter";
import { ToolGrid } from "@/components/ToolGrid";
import { CategoryIcon } from "@/components/ToolIcon";
import { INPUT_FORMATS } from "@/lib/capabilities";
import { TOOLS, type ToolDef } from "@/lib/tools";

const UNIVERSAL: ToolDef = {
  slug: "universal",
  title: "Datei umwandeln",
  short: "Umwandeln",
  description: "",
  category: "document",
  tool: "convert",
  sources: INPUT_FORMATS,
  keywords: [],
};

export default function Home() {
  const quick = TOOLS.filter((t) => t.quick);
  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6">
      <section className="mx-auto max-w-3xl pb-10 pt-12 sm:pt-16">
        <h1 className="text-center text-3xl font-semibold tracking-tight sm:text-4xl">Dateien umwandeln – einfach und schnell.</h1>
        <p className="mx-auto mt-3 max-w-xl text-center text-muted">
          Bilder, Audio, Video, Dokumente und PDF. Ohne Konto, ohne Werbung, in höchster sinnvoller Qualität.
        </p>
        <div className="mt-8">
          <Converter tool={UNIVERSAL} universal />
        </div>
      </section>

      <section aria-labelledby="haeufig" className="pb-12">
        <h2 id="haeufig" className="mb-4 text-lg font-semibold">
          Häufige Werkzeuge
        </h2>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {quick.map((t) => (
            <li key={t.slug}>
              <Link href={`/werkzeug/${t.slug}`} className="group flex h-full flex-col gap-3 rounded-xl border border-line bg-surface p-4 transition-colors hover:border-muted/40 hover:bg-surface-2">
                <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent-soft text-accent-fg">
                  <CategoryIcon category={t.category} className="h-4.5 w-4.5" />
                </span>
                <span className="text-sm font-medium leading-snug group-hover:text-accent-fg">{t.title}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section id="werkzeuge" aria-labelledby="alle" className="scroll-mt-20 pb-16">
        <h2 id="alle" className="mb-4 text-lg font-semibold">
          Alle Werkzeuge
        </h2>
        <ToolGrid />
      </section>
    </div>
  );
}
