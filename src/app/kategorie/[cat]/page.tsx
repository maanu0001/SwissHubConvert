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
    <div className="mx-auto max-w-6xl px-4 pb-16 pt-10 sm:px-6">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-soft text-accent-fg">
          <CategoryIcon category={c} />
        </span>
        <h1 className="text-2xl font-semibold tracking-tight">{CATEGORY_LABELS[c]}</h1>
      </div>
      <ul className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {tools.map((t) => (
          <li key={t.slug}>
            <ToolCard t={t} />
          </li>
        ))}
      </ul>
      {formats.length > 0 && (
        <section aria-labelledby="formate" className="mt-12">
          <h2 id="formate" className="mb-3 text-base font-semibold">
            Unterstützte Formate
          </h2>
          <div className="overflow-x-auto rounded-xl border border-line bg-surface">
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
  );
}
