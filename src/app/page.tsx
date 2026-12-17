import Link from "next/link";
import { Converter } from "@/components/Converter";
import { ToolGrid } from "@/components/ToolGrid";
import { CategoryIcon } from "@/components/ToolIcon";
import { LogoMark } from "@/components/Logo";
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
    <>
      <section className="relative isolate overflow-hidden">
        <div aria-hidden className="hero-veil absolute inset-0 -z-20" />
        <div aria-hidden className="tech-grid absolute inset-0 -z-10 opacity-70" />
        <div aria-hidden className="glow-orb -left-24 top-10 -z-10 h-80 w-80" />
        <div aria-hidden className="glow-orb glow-orb-tech -right-24 top-40 -z-10 h-96 w-96" />
        <div className="shell pb-14 pt-14 sm:pt-20">
          <div className="mx-auto max-w-3xl text-center">
            <div className="reveal flex justify-center" style={{ ["--d" as string]: "0ms" }}>
              <LogoMark size={54} className="logo-entrance" />
            </div>
            <p className="eyebrow reveal mt-6 justify-center" style={{ ["--d" as string]: "80ms" }}>
              <span className="pulse-dot text-accent-bright" aria-hidden /> SwissHub Convert
            </p>
            <h1 className="display-hero reveal mt-4" style={{ ["--d" as string]: "140ms" }}>
              Dateien umwandeln, <span className="bg-gradient-to-r from-accent-fg to-accent-bright bg-clip-text text-transparent">bearbeiten</span> und verkleinern.
            </h1>
            <p className="reveal mx-auto mt-5 max-w-xl text-base text-muted sm:text-[1.0625rem]" style={{ ["--d" as string]: "220ms" }}>
              Bilder, Audio, Video, Dokumente und PDF – mit Vorschau und Editor direkt im Browser. Ohne Konto, ohne Werbung.
            </p>
          </div>
          <div className="reveal mx-auto mt-10 max-w-4xl" style={{ ["--d" as string]: "300ms" }}>
            <Converter tool={UNIVERSAL} universal />
          </div>
        </div>
      </section>

      <section aria-labelledby="haeufig" className="shell py-12">
        <div data-reveal className="mb-6 flex items-end justify-between gap-4">
          <div>
            <p className="eyebrow">Schnellzugriff</p>
            <h2 id="haeufig" className="heading-lg mt-2">
              Häufige Werkzeuge
            </h2>
          </div>
        </div>
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {quick.map((t, i) => (
            <li key={t.slug} data-reveal style={{ ["--d" as string]: `${i * 40}ms` }}>
              <Link href={`/werkzeug/${t.slug}`} className="card-interactive group flex h-full flex-col gap-4 p-4">
                <span className="flex h-10 w-10 items-center justify-center rounded-lg border border-accent/40 bg-accent-soft text-accent-fg transition-transform duration-300 group-hover:scale-110">
                  <CategoryIcon category={t.category} className="h-5 w-5" />
                </span>
                <span className="text-sm font-semibold leading-snug">{t.title}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section id="werkzeuge" aria-labelledby="alle" className="shell scroll-mt-20 pb-16 pt-6">
        <div data-reveal className="mb-6">
          <p className="eyebrow">Alles an einem Ort</p>
          <h2 id="alle" className="heading-lg mt-2">
            Alle Werkzeuge
          </h2>
        </div>
        <ToolGrid />
      </section>
    </>
  );
}
