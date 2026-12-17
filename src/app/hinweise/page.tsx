import type { Metadata } from "next";
import { getSettings } from "@/lib/settings";

export const metadata: Metadata = { title: "Datenschutz & Hinweise" };
export const dynamic = "force-dynamic";

export default async function Hinweise() {
  const s = await getSettings().catch(() => null);
  const hours = s?.fileRetentionHours ?? 1;
  const days = s?.historyRetentionDays ?? 90;
  return (
    <article className="mx-auto max-w-3xl space-y-8 px-4 pb-16 pt-10 sm:px-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Datenschutz &amp; Hinweise</h1>
        <p className="mt-2 text-muted">Was mit deinen Dateien passiert – kurz und ehrlich.</p>
      </header>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Nichts wird gespeichert</h2>
        <ul className="list-disc space-y-1 pl-5 text-muted">
          <li>Deine Dateien werden nur für die Umwandlung verwendet. Das Ergebnis wird <strong className="text-fg">direkt nach dem Download gelöscht</strong>, das Original ebenfalls, sobald es nicht mehr für eine andere Umwandlung gebraucht wird.</li>
          <li>Was nicht heruntergeladen wird, löscht das System spätestens nach <strong className="text-fg">{hours === 1 ? "einer Stunde" : `${hours} Stunden`}</strong> automatisch.</li>
          <li>Über «Löschen» entfernst du eine Datei samt Ergebnissen jederzeit sofort.</li>
          <li>Administratoren von SwissHub haben keinen Zugriff auf deine Dateien und sehen keine Inhalte.</li>
          <li>
            Für die Betriebsstatistik bleiben anonyme Angaben (Datum, Formate, Grössen, Dauer, Status, Fehlercode) {days} Tage erhalten – ohne Dateinamen und ohne Inhalte. Die IP-Adresse wird nicht gespeichert, nur ein nicht umkehrbarer Kurzwert für den Missbrauchsschutz.
          </li>
        </ul>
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
