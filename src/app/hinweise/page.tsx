import type { Metadata } from "next";
import { getSettings } from "@/lib/settings";

export const metadata: Metadata = { title: "Datenschutz & Hinweise" };
export const dynamic = "force-dynamic";

export default async function Hinweise() {
  const s = await getSettings().catch(() => null);
  const hours = s?.fileRetentionHours ?? 24;
  const days = s?.historyRetentionDays ?? 90;
  return (
    <article className="mx-auto max-w-3xl space-y-8 px-4 pb-16 pt-10 sm:px-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Datenschutz &amp; Hinweise</h1>
        <p className="mt-2 text-muted">Was mit Ihren Dateien passiert – kurz und ehrlich.</p>
      </header>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Aufbewahrung</h2>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          <li>Hochgeladene Dateien und Ergebnisse werden nach <strong className="text-fg">{hours} Stunden</strong> automatisch gelöscht.</li>
          <li>Über «Löschen» entfernen Sie eine Datei samt Ergebnissen sofort.</li>
          <li>
            Technische Verlaufsdaten (Datum, Dateiname, Formate, Grössen, Dauer, Status, Fehlermeldung) werden {days} Tage aufbewahrt, danach gelöscht. Die IP-Adresse wird nicht gespeichert, nur ein nicht umkehrbarer Kurzwert für Missbrauchsschutz.
          </li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Zugriff durch Administratoren</h2>
        <p className="text-muted">
          Während der Aufbewahrungszeit können Administratoren von SwissHub auf Originale und Ergebnisse zugreifen, z. B. zur Fehleranalyse oder Missbrauchsbekämpfung. Laden Sie keine Dateien hoch, die niemand ausser Ihnen sehen darf.
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Sicherheit</h2>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          <li>Dateitypen werden anhand des Inhalts geprüft, nicht anhand der Endung.</li>
          <li>Die Verarbeitung läuft in isolierten Prozessen ohne Internetzugang. Makros in Office-Dokumenten werden nie ausgeführt, externe Inhalte (z. B. Bilder aus dem Internet in HTML oder SVG) werden nicht geladen.</li>
          <li>Passwörter für geschützte PDFs werden nur für den jeweiligen Auftrag verwendet, nicht gespeichert und nicht protokolliert.</li>
          <li>Download-Links sind zufällig, nicht erratbar und laufen mit der Datei ab.</li>
          <li>Diese Seiten sind für Suchmaschinen gesperrt (noindex). Das ist kein Zugriffsschutz: Die Werkzeuge sind öffentlich.</li>
        </ul>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Qualität und Grenzen</h2>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          <li>Wenn möglich wird ohne Neukodierung umgepackt (kein Qualitätsverlust). Verlustbehaftete Schritte werden im Ergebnis ausgewiesen.</li>
          <li>Eine Umwandlung in ein besseres Format stellt verlorene Qualität nicht wieder her.</li>
          <li>Bei Dokumenten entspricht die Darstellung dem LibreOffice-Rendering. PDF zu Word bildet das Layout nur näherungsweise nach.</li>
          <li>Rastergrafiken werden nie als «echte» Vektorgrafik ausgegeben.</li>
          <li>Link-Downloads nur für öffentlich und rechtmässig zugängliche Inhalte, ohne Umgehung von DRM, Logins oder Bezahlschranken.</li>
        </ul>
      </section>
    </article>
  );
}
