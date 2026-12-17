import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { Converter } from "@/components/Converter";
import { LinkDownloader } from "@/components/LinkDownloader";
import { ToolCard } from "@/components/ToolGrid";
import { CATEGORY_LABELS, getCompression } from "@/lib/capabilities";
import { categorySlug, TOOLS, toolBySlug } from "@/lib/tools";

export function generateStaticParams() {
  return TOOLS.map((t) => ({ slug: t.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const t = toolBySlug((await params).slug);
  return t ? { title: t.title, description: t.description } : {};
}

export default async function ToolPage({ params }: { params: Promise<{ slug: string }> }) {
  const tool = toolBySlug((await params).slug);
  if (!tool) notFound();
  const related = TOOLS.filter((t) => t.category === tool.category && t.slug !== tool.slug).slice(0, 6);
  const compressInfo = tool.tool === "compress" ? tool.sources.map((f) => getCompression(f)).filter(Boolean) : [];
  return (
    <div className="relative isolate">
      <div aria-hidden className="hero-veil absolute inset-x-0 top-0 -z-20 h-80" />
      <div aria-hidden className="tech-grid absolute inset-x-0 top-0 -z-10 h-80 opacity-60" />
    <div className="mx-auto max-w-5xl px-4 pb-16 pt-8 sm:px-6">
      <Link href={`/kategorie/${categorySlug(tool.category)}`} className="reveal group inline-flex items-center gap-1 text-sm font-medium text-muted hover:text-fg">
        <ChevronLeft className="h-4 w-4 transition-transform group-hover:-translate-x-0.5" aria-hidden /> {CATEGORY_LABELS[tool.category]}
      </Link>
      <p className="eyebrow reveal mt-5" style={{ ["--d" as string]: "60ms" }}>Werkzeug</p>
      <h1 className="heading-lg reveal mt-2" style={{ ["--d" as string]: "100ms" }}>{tool.title}</h1>
      <p className="reveal mt-3 max-w-2xl text-muted" style={{ ["--d" as string]: "160ms" }}>{tool.description}</p>
      <div className="reveal mt-8" style={{ ["--d" as string]: "220ms" }}>{tool.tool === "link_download" ? <LinkDownloader /> : <Converter tool={tool} />}</div>

      {compressInfo.length > 0 && (
        <details className="card mt-8">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium">So wird komprimiert</summary>
          <dl className="grid gap-3 border-t border-line px-4 py-4 text-sm sm:grid-cols-2">
            {compressInfo.map((c) => (
              <div key={c!.format}>
                <dt className="font-medium uppercase">{c!.format}</dt>
                <dd className="text-muted">Verlustfrei: {c!.losslessStep}</dd>
                <dd className="text-muted">Verlustbehaftet: {c!.lossyStep}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}

      {related.length > 0 && (
        <section aria-labelledby="verwandt" className="mt-14" data-reveal>
          <h2 id="verwandt" className="mb-4 text-lg font-bold">
            Weitere Werkzeuge
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {related.map((t) => (
              <li key={t.slug}>
                <ToolCard t={t} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
    </div>
  );
}
