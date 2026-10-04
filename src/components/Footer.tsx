import Link from "next/link";

export function Footer() {
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-8 text-sm text-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p>SwissHub Convert – ohne Konto, ohne Werbung. Dateien werden automatisch gelöscht.</p>
        <nav aria-label="Fusszeile" className="flex gap-4">
          <Link href="/hinweise" className="hover:text-fg">
            Datenschutz &amp; Hinweise
          </Link>
          <Link href="/#werkzeuge" className="hover:text-fg">
            Alle Werkzeuge
          </Link>
        </nav>
      </div>
    </footer>
  );
}
