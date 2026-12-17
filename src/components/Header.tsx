import Link from "next/link";
import { LogoLockup } from "./Logo";
import { ThemeToggle } from "./ThemeToggle";
import { CATEGORY_LABELS } from "@/lib/capabilities";
import { CATEGORY_ORDER, categorySlug } from "@/lib/tools";

export function Header() {
  return (
    <header className="sticky top-0 z-40 border-b border-line/70 bg-bg/75 backdrop-blur-md supports-[backdrop-filter]:bg-bg/60">
      <span aria-hidden className="hairline-brand absolute inset-x-0 bottom-0 opacity-60" />
      <div className="shell flex h-16 items-center gap-4">
        <Link href="/" className="group shrink-0 rounded-lg" aria-label="SwissHub Convert – Startseite">
          <LogoLockup />
        </Link>
        <nav aria-label="Kategorien" className="ml-auto hidden md:block">
          <ul className="flex items-center gap-0.5 text-sm">
            {CATEGORY_ORDER.map((c) => (
              <li key={c}>
                <Link href={`/kategorie/${categorySlug(c)}`} className="group relative rounded-md px-3 py-2 font-medium text-muted transition-colors hover:text-fg">
                  {CATEGORY_LABELS[c]}
                  <span aria-hidden className="accent-line absolute inset-x-3 bottom-1 h-px bg-accent-bright" />
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="ml-auto flex items-center gap-2 md:ml-2">
          <Link href="/#werkzeuge" className="rounded-md px-3 py-2 text-sm font-medium text-muted hover:text-fg md:hidden">
            Werkzeuge
          </Link>
          <ThemeToggle />
          <a href="https://swisshub.gg" className="btn-primary hidden h-9 items-center gap-2 rounded-lg px-3.5 text-sm font-semibold sm:inline-flex">
            <span>swisshub.gg</span>
          </a>
        </div>
      </div>
    </header>
  );
}
