import type { Metadata } from "next";
import Link from "next/link";
import { dashboardStats } from "@/lib/admin";
import { FORMATS, type FormatId } from "@/lib/capabilities";
import { formatBytesServer } from "@/lib/format";
import { CATEGORY_LABELS, type Category } from "@/lib/capabilities";
import { PurgeButton } from "@/components/admin/PurgeButton";
import { ShieldCheck } from "lucide-react";

export const metadata: Metadata = { title: "Admin – Übersicht" };
export const dynamic = "force-dynamic";

const TOOL_LABELS: Record<string, string> = {
  convert: "Umwandeln", compress: "Komprimieren", images_to_pdf: "Bilder → PDF", pdf_merge: "PDF zusammenfügen", pdf_split: "PDF aufteilen",
  pdf_edit: "PDF-Seiten", pdf_ocr: "OCR", link_download: "Link-Download", audio_join: "Audio-Editor",
};

function ago(sec: number | null): string {
  if (sec === null) return "–";
  if (sec < 90) return `${sec} s`;
  if (sec < 5400) return `${Math.round(sec / 60)} min`;
  return `${(sec / 3600).toFixed(1)} h`;
}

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

      {/* privacy: nothing is kept */}
      <section className="card-tech p-4 sm:p-5">
        <div className="flex flex-wrap items-start gap-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-ok-soft text-ok">
            <ShieldCheck className="h-6 w-6" aria-hidden />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold">Datenschutz: Dateien auf dem Server</h2>
            <p className="mt-0.5 text-sm text-muted">
              Ergebnisse werden direkt nach dem Download gelöscht, Originale sobald sie nicht mehr gebraucht werden. Was nie heruntergeladen wird, löscht das System nach {s.retentionHours} {s.retentionHours === 1 ? "Stunde" : "Stunden"}. Admins haben keinen Zugriff auf Dateiinhalte, und nach dem Löschen verschwinden auch die Dateinamen aus dem Verlauf.
            </p>
          </div>
          <PurgeButton files={s.present.files} />
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Jetzt gespeichert" value={s.present.files} sub={s.present.files ? `${formatBytesServer(s.present.bytes)} · älteste seit ${ago(s.present.oldestSeconds)}` : "Keine Dateien auf dem Server"} />
          <Stat label="Nächste Löschung" value={s.present.files ? `in ${ago(s.present.nextDeleteSeconds)}` : "–"} sub="automatisch, ohne Zutun" />
          <Stat label="Nach Download gelöscht" value={s.gone.downloaded} sub="Ergebnisse, letzte 24 Stunden" />
          <Stat label="Ohne Download gelöscht" value={s.gone.expired} sub="abgelaufen, letzte 24 Stunden" />
        </div>
      </section>

      <section className="grid gap-6 lg:grid-cols-3">
        <div className="rounded-xl border border-line bg-surface lg:col-span-2">
          <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">Aufträge pro Tag (14 Tage)</h2>
          <DailyChart days={s.daily} />
          <p className="border-t border-line px-4 py-2 text-xs text-muted">
            Letzte 24 h: {formatBytesServer(s.volume.input)} verarbeitet → {formatBytesServer(s.volume.output)} ausgeliefert
          </p>
        </div>
        <div className="rounded-xl border border-line bg-surface">
          <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">Nach Bereich (30 Tage)</h2>
          <ul className="space-y-2.5 px-4 py-3 text-sm">
            {s.categories.length === 0 && <li className="text-muted">Noch keine Aufträge.</li>}
            {s.categories.map((c) => {
              const max = Math.max(...s.categories.map((x) => x.n));
              return (
                <li key={c.category}>
                  <div className="flex justify-between">
                    <span>{CATEGORY_LABELS[c.category as Category] ?? c.category}</span>
                    <span className="tabular-nums text-muted">{c.n}</span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-void">
                    <div className="h-full rounded-full bg-gradient-to-r from-accent to-accent-bright" style={{ width: `${(c.n / max) * 100}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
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

      <section className="rounded-xl border border-line bg-surface">
        <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">Häufigste Fehler (7 Tage)</h2>
        <ul className="divide-y divide-line text-sm">
          {s.errors.length === 0 && <li className="px-4 py-3 text-muted">Keine Fehler in den letzten 7 Tagen.</li>}
          {s.errors.map((e) => (
            <li key={e.code ?? "x"} className="flex items-start gap-3 px-4 py-2.5">
              <span className="mt-0.5 rounded bg-err-soft px-1.5 py-0.5 font-mono text-[11px] text-err">{e.code ?? "–"}</span>
              <span className="min-w-0 flex-1 text-muted">{e.message}</span>
              <span className="tabular-nums">{e.n}</span>
            </li>
          ))}
        </ul>
        <p className="border-t border-line px-4 py-2 text-xs">
          <Link href="/admin/verlauf?status=failed" className="text-accent-fg underline">
            Alle fehlgeschlagenen Aufträge ansehen
          </Link>
        </p>
      </section>
    </div>
  );
}

function DailyChart({ days }: { days: { d: string; ok: number; failed: number }[] }) {
  // fill gaps so every one of the last 14 days has a bar
  const map = new Map(days.map((x) => [x.d, x]));
  const list: { d: string; ok: number; failed: number }[] = [];
  const tz = process.env.APP_TIMEZONE ?? "Europe/Zurich";
  for (let i = 13; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400_000).toLocaleDateString("sv-SE", { timeZone: tz });
    list.push(map.get(d) ?? { d, ok: 0, failed: 0 });
  }
  const max = Math.max(1, ...list.map((x) => x.ok + x.failed));
  return (
    <div className="px-4 pb-2 pt-4">
      <div className="flex h-36 items-end gap-1.5" role="img" aria-label={`Aufträge pro Tag: ${list.map((x) => `${x.d}: ${x.ok + x.failed}`).join(", ")}`}>
        {list.map((x) => (
          <div key={x.d} className="group relative flex h-full flex-1 flex-col justify-end" title={`${x.d}: ${x.ok} erfolgreich, ${x.failed} fehlgeschlagen`}>
            <div className="w-full rounded-t-sm bg-err/80" style={{ height: `${(x.failed / max) * 100}%` }} />
            <div className={`w-full bg-gradient-to-t from-accent to-accent-bright ${x.failed ? "" : "rounded-t-sm"}`} style={{ height: `${(x.ok / max) * 100}%`, minHeight: x.ok ? 2 : 0 }} />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between font-mono text-[10px] text-subtle">
        <span>{list[0].d.slice(5).split("-").reverse().join(".")}</span>
        <span>heute</span>
      </div>
      <div className="mt-2 flex gap-4 text-xs text-muted">
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-accent-bright" /> erfolgreich</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-err/80" /> fehlgeschlagen</span>
      </div>
    </div>
  );
}
