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
    <div className="mx-auto max-w-4xl px-4 pb-16 pt-8 sm:px-6">
      <Link href={`/kategorie/${categorySlug(tool.category)}`} className="inline-flex items-center gap-1 text-sm text-muted hover:text-fg">
        <ChevronLeft className="h-4 w-4" aria-hidden /> {CATEGORY_LABELS[tool.category]}
      </Link>
      <h1 className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">{tool.title}</h1>
      <p className="mt-2 max-w-2xl text-muted">{tool.description}</p>
      <div className="mt-8">{tool.tool === "link_download" ? <LinkDownloader /> : <Converter tool={tool} />}</div>

      {compressInfo.length > 0 && (
        <details className="mt-8 rounded-xl border border-line bg-surface">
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
        <section aria-labelledby="verwandt" className="mt-12">
          <h2 id="verwandt" className="mb-3 text-base font-semibold">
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
  );
}
