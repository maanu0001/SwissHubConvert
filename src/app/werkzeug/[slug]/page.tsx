import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ForPageTool, ToolHeader } from "@/components/ToolHeader";
import { Converter } from "@/components/Converter";
import { LinkDownloader } from "@/components/LinkDownloader";
import { ToolCard } from "@/components/ToolGrid";
import { getCompression } from "@/lib/capabilities";
import { TOOLS, toolBySlug } from "@/lib/tools";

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
      <ToolHeader slug={tool.slug} />
      <div className="reveal mt-8" style={{ ["--d" as string]: "220ms" }}>{tool.tool === "link_download" ? <LinkDownloader /> : <Converter tool={tool} />}</div>

      <ForPageTool slug={tool.slug}>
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
      </ForPageTool>
    </div>
    </div>
  );
}
