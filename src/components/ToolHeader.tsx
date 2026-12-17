"use client";
/**
 * Heading of a tool page. Switching tools only rewrites the URL, so the heading follows the path
 * and always names the tool that is shown below it.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { CATEGORY_LABELS } from "@/lib/capabilities";
import { categorySlug, toolBySlug, toolFromPath } from "@/lib/tools";

function useShownTool(pageSlug: string) {
  const page = toolBySlug(pageSlug)!;
  const fromPath = toolFromPath(usePathname());
  return { page, tool: fromPath?.tool ?? page, universal: !!fromPath?.universal };
}

export function ToolHeader({ slug }: { slug: string }) {
  const { tool, universal } = useShownTool(slug);
  return (
    <>
      {universal ? (
        <Link href="/" className="reveal group inline-flex items-center gap-1 text-sm font-medium text-muted hover:text-fg">
          <ChevronLeft className="h-4 w-4 transition-transform group-hover:-translate-x-0.5" aria-hidden /> Startseite
        </Link>
      ) : (
        <Link href={`/kategorie/${categorySlug(tool.category)}`} className="reveal group inline-flex items-center gap-1 text-sm font-medium text-muted hover:text-fg">
          <ChevronLeft className="h-4 w-4 transition-transform group-hover:-translate-x-0.5" aria-hidden /> {CATEGORY_LABELS[tool.category]}
        </Link>
      )}
      <p className="eyebrow reveal mt-5" style={{ ["--d" as string]: "60ms" }}>Werkzeug</p>
      <div key={tool.slug} className="fade-in">
        <h1 className="heading-lg mt-2">{tool.title}</h1>
        <p className="mt-3 max-w-2xl text-muted">{tool.description}</p>
      </div>
    </>
  );
}

/** Shows its content only while the page's own tool is the one in use. */
export function ForPageTool({ slug, children }: { slug: string; children: React.ReactNode }) {
  const { page, tool } = useShownTool(slug);
  return tool.slug === page.slug ? <>{children}</> : null;
}
