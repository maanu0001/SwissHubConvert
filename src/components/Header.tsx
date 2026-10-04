import Link from "next/link";
import { LogoMark } from "./Logo";
import { CATEGORY_LABELS } from "@/lib/capabilities";
import { CATEGORY_ORDER, categorySlug } from "@/lib/tools";

export function Header() {
  return (
    <header className="border-b border-line bg-surface/80 backdrop-blur supports-[backdrop-filter]:bg-surface/70 sticky top-0 z-30">
      <div className="mx-auto flex max-w-6xl items-center gap-6 px-4 py-3 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5 font-semibold tracking-tight" aria-label="SwissHub Convert – Startseite">
          <LogoMark />
          <span className="text-[15px]">
            SwissHub <span className="text-accent-fg">Convert</span>
          </span>
        </Link>
        <nav aria-label="Kategorien" className="ml-auto hidden md:block">
          <ul className="flex items-center gap-1 text-sm">
            {CATEGORY_ORDER.map((c) => (
              <li key={c}>
                <Link href={`/kategorie/${categorySlug(c)}`} className="rounded-md px-3 py-1.5 text-muted hover:bg-surface-2 hover:text-fg">
                  {CATEGORY_LABELS[c]}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <Link href="/#werkzeuge" className="ml-auto rounded-md px-3 py-1.5 text-sm text-muted hover:bg-surface-2 hover:text-fg md:hidden">
          Werkzeuge
        </Link>
      </div>
    </header>
  );
}
