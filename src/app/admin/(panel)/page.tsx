import type { Metadata } from "next";
import Link from "next/link";
import { dashboardStats } from "@/lib/admin";
import { FORMATS, type FormatId } from "@/lib/capabilities";
import { formatBytesServer } from "@/lib/format";

export const metadata: Metadata = { title: "Admin – Übersicht" };
export const dynamic = "force-dynamic";

const TOOL_LABELS: Record<string, string> = {
  convert: "Umwandeln", compress: "Komprimieren", images_to_pdf: "Bilder → PDF", pdf_merge: "PDF zusammenfügen", pdf_split: "PDF aufteilen",
  pdf_edit: "PDF-Seiten", pdf_ocr: "OCR", link_download: "Link-Download",
};

function Stat({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "warn" | "err" }) {
  return (
    <div className={`rounded-xl border bg-surface p-4 ${tone === "err" ? "border-err" : tone === "warn" ? "border-warn" : "border-line"}`}>
      <div className="text-xs font-medium uppercase tracking-wide text-muted">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      {sub && <div className="mt-1 text-xs text-muted">{sub}</div>}
    </div>
  );
}

export default async function Dashboard() {
  const s = await dashboardStats();
  const q = (queue: string, status: string) => s.queue.find((r) => r.queue === queue && r.status === status)?.n ?? 0;
  const last = (st: string) => s.last24.find((r) => r.status === st)?.n ?? 0;
  const alive = s.workers.filter((w) => w.alive);
  const mainAlive = alive.filter((w) => w.queues.includes("main"));
  const fetchAlive = alive.filter((w) => w.queues.includes("fetch"));
  const usedPct = Math.round((s.storage.usedBytes / s.storage.maxStorageBytes) * 100);
  const missingTools = new Set<string>();
  for (const w of mainAlive) for (const [k, v] of Object.entries(w.tools)) if (!v && k !== "yt-dlp") missingTools.add(k);

  return (
    <div className="space-y-8">
      <h1 className="text-xl font-semibold">Übersicht</h1>
      {s.storage.full && (
        <div role="alert" className="rounded-xl bg-err-soft px-4 py-3 text-sm text-err">
          <strong>Speicher knapp:</strong> {s.storage.reason}. Neue Uploads und Aufträge werden abgelehnt, bis wieder genug Platz frei ist (Aufbewahrungszeit verkürzen oder Speicher erweitern).
        </div>
      )}
      {!mainAlive.length && (
        <div role="alert" className="rounded-xl bg-err-soft px-4 py-3 text-sm text-err">
          Kein Konvertierungs-Worker aktiv. Aufträge bleiben in der Warteschlange, bis ein Worker läuft.
        </div>
      )}
      {missingTools.size > 0 && (
        <div className="rounded-xl bg-warn-soft px-4 py-3 text-sm text-warn">Fehlende Werkzeuge auf Workern: {[...missingTools].join(", ")}. Betroffene Formate werden öffentlich ausgeblendet.</div>
      )}

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="Speicher (Dateien)"
          value={formatBytesServer(s.storage.usedBytes)}
          sub={`${usedPct} % von ${formatBytesServer(s.storage.maxStorageBytes)} · ${s.storage.fileCount} Dateien`}
          tone={s.storage.full ? "err" : usedPct > 80 ? "warn" : undefined}
        />
        <Stat label="Freier Speicherplatz" value={formatBytesServer(s.storage.diskFreeBytes)} sub={`von ${formatBytesServer(s.storage.diskTotalBytes)} · Minimum ${formatBytesServer(s.storage.minFreeBytes)}`} tone={s.storage.diskFreeBytes < s.storage.minFreeBytes ? "err" : undefined} />
        <Stat label="Warteschlange" value={q("main", "queued") + q("fetch", "queued")} sub={`${q("main", "running") + q("fetch", "running")} in Bearbeitung${s.oldestQueuedSeconds ? ` · älteste wartet ${Math.round(s.oldestQueuedSeconds / 60)} min` : ""}`} tone={(s.oldestQueuedSeconds ?? 0) > 900 ? "warn" : undefined} />
        <Stat label="Letzte 24 Stunden" value={last("succeeded") + last("failed") + last("canceled")} sub={`${last("succeeded")} erfolgreich · ${last("failed")} fehlgeschlagen · ${last("canceled")} abgebrochen`} />
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-line bg-surface">
          <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">Worker</h2>
          <ul className="divide-y divide-line text-sm">
            {s.workers.length === 0 && <li className="px-4 py-3 text-muted">Noch kein Worker gemeldet.</li>}
            {s.workers.map((w) => (
              <li key={w.worker_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
                <span className={`h-2 w-2 rounded-full ${w.alive ? "bg-ok" : "bg-err"}`} aria-hidden />
                <span className="font-mono text-xs">{w.worker_id}</span>
                <span className="text-muted">{w.queues.join(", ")}</span>
                <span className="ml-auto text-muted">
                  {w.alive ? `${w.running_jobs}/${w.concurrency} aktiv` : "nicht erreichbar"} · zuletzt {w.last_seen_at.toLocaleTimeString("de-CH")}
                </span>
              </li>
            ))}
          </ul>
          <p className="border-t border-line px-4 py-2 text-xs text-muted">
            Konvertierung: {mainAlive.length} aktiv · Link-Downloads: {fetchAlive.length} aktiv
            {s.durations?.avg_ms ? ` · Ø Dauer 24 h: ${(s.durations.avg_ms / 1000).toFixed(1)} s (95 %: ${((s.durations.p95_ms ?? 0) / 1000).toFixed(1)} s)` : ""}
          </p>
        </div>

        <div className="rounded-xl border border-line bg-surface">
          <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">Häufigste Umwandlungen (30 Tage)</h2>
          <ol className="divide-y divide-line text-sm">
            {s.top.length === 0 && <li className="px-4 py-3 text-muted">Noch keine Aufträge.</li>}
            {s.top.map((t, i) => (
              <li key={i} className="flex items-center gap-3 px-4 py-2.5">
                <span className="w-5 text-right text-xs text-muted">{i + 1}.</span>
                <span>{TOOL_LABELS[t.tool] ?? t.tool}</span>
                <span className="text-muted">
                  {t.source_format ? FORMATS[t.source_format as FormatId]?.label.split(" ")[0] : "–"} → {t.target_format ? FORMATS[t.target_format as FormatId]?.label.split(" ")[0] : "–"}
                </span>
                <span className="ml-auto tabular-nums">{t.n}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <p className="text-sm">
        <Link href="/admin/verlauf?status=failed" className="text-accent-fg underline">
          Fehlgeschlagene Aufträge ansehen
        </Link>
      </p>
    </div>
  );
}
