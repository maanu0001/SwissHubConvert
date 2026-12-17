import Link from "next/link";
import { LogoMark } from "./Logo";

export function Footer() {
  return (
    <footer className="relative mt-8 border-t border-line">
      <span aria-hidden className="hairline-brand absolute inset-x-0 top-0" />
      <div className="shell flex flex-col gap-6 py-10 text-sm text-muted sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <LogoMark size={22} />
          <p>
            <span className="font-semibold text-fg">SwissHub Convert</span> – ohne Konto, ohne Werbung. Dateien werden automatisch gelöscht.
          </p>
        </div>
        <nav aria-label="Fusszeile" className="flex flex-wrap gap-x-5 gap-y-2">
          <Link href="/hinweise" className="transition-colors hover:text-fg">
            Datenschutz &amp; Hinweise
          </Link>
          <Link href="/#werkzeuge" className="transition-colors hover:text-fg">
            Alle Werkzeuge
          </Link>
          <a href="https://swisshub.gg" className="transition-colors hover:text-fg">
            swisshub.gg
          </a>
        </nav>
      </div>
    </footer>
  );
}
