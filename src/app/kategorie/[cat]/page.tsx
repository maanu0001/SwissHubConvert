import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ToolCard } from "@/components/ToolGrid";
import { CategoryIcon } from "@/components/ToolIcon";
import { CATEGORY_LABELS, CONVERSIONS, FORMATS } from "@/lib/capabilities";
import { CATEGORY_SLUGS, TOOLS } from "@/lib/tools";

export function generateStaticParams() {
  return Object.keys(CATEGORY_SLUGS).map((cat) => ({ cat }));
}

export async function generateMetadata({ params }: { params: Promise<{ cat: string }> }): Promise<Metadata> {
  const c = CATEGORY_SLUGS[(await params).cat];
  return c ? { title: CATEGORY_LABELS[c] } : {};
}

export default async function CategoryPage({ params }: { params: Promise<{ cat: string }> }) {
  const c = CATEGORY_SLUGS[(await params).cat];
  if (!c) notFound();
  const tools = TOOLS.filter((t) => t.category === c);
  const formatCat = c === "document" ? "document" : c;
  const formats = Object.values(FORMATS).filter((f) => f.category === formatCat);
  return (
    <div className="relative isolate">
      <div aria-hidden className="hero-veil absolute inset-x-0 top-0 -z-20 h-72" />
      <div aria-hidden className="tech-grid absolute inset-x-0 top-0 -z-10 h-72 opacity-60" />
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-12 sm:px-6">
      <div className="reveal flex items-center gap-4">
        <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-accent/40 bg-accent-soft text-accent-fg">
          <CategoryIcon category={c} />
        </span>
        <div>
          <p className="eyebrow">Kategorie</p>
          <h1 className="heading-lg mt-1">{CATEGORY_LABELS[c]}</h1>
        </div>
      </div>
      <ul className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {tools.map((t) => (
          <li key={t.slug} data-reveal>
            <ToolCard t={t} />
          </li>
        ))}
      </ul>
      {formats.length > 0 && (
        <section aria-labelledby="formate" className="mt-12">
          <h2 id="formate" className="mb-3 text-base font-semibold">
            Unterstützte Formate
          </h2>
          <div className="card overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase text-muted">
                <tr>
                  <th className="px-4 py-2 font-medium">Format</th>
                  <th className="px-4 py-2 font-medium">Umwandelbar in</th>
                </tr>
              </thead>
              <tbody>
                {formats.map((f) => {
                  const targets = CONVERSIONS.filter((x) => x.from === f.id && !x.sameFormat).map((x) => FORMATS[x.to].label.split(" ")[0]);
                  return (
                    <tr key={f.id} className="border-t border-line align-top">
                      <td className="whitespace-nowrap px-4 py-2 font-medium">{f.label}</td>
                      <td className="px-4 py-2 text-muted">{targets.length ? targets.join(", ") : "–"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
    </div>
  );
}
