import type { Metadata } from "next";
import Link from "next/link";
import { listHistory } from "@/lib/admin";
import { CATEGORY_LABELS, FORMAT_IDS, type Category } from "@/lib/capabilities";
import { formatBytesServer, formatDuration } from "@/lib/format";
import { HistoryTable, type HistoryItem } from "@/components/admin/HistoryTable";

export const metadata: Metadata = { title: "Admin – Verlauf" };
export const dynamic = "force-dynamic";

const TOOL_LABELS: Record<string, string> = {
  convert: "Umwandeln", compress: "Komprimieren", images_to_pdf: "Bilder → PDF", pdf_merge: "PDF zusammenfügen", pdf_split: "PDF aufteilen",
  pdf_edit: "PDF-Seiten", pdf_ocr: "OCR", link_download: "Link-Download", audio_join: "Audio-Editor",
};

const sel = "h-9 rounded-lg border border-line bg-surface px-2 text-sm";

export default async function History({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page ?? 1) || 1);
  const { rows, total, pageSize } = await listHistory({ q: sp.q, status: sp.status, category: sp.category, format: sp.format, from: sp.from, to: sp.to, page });
  const items: HistoryItem[] = rows.map((r) => {
    const dur = r.started_at && r.finished_at ? r.finished_at.getTime() - r.started_at.getTime() : null;
    const info = r.result_info ?? {};
    return {
      id: r.id,
      created: r.created_at.toLocaleString("de-CH", { dateStyle: "short", timeStyle: "medium", timeZone: process.env.APP_TIMEZONE ?? "Europe/Zurich" }),
      tool: TOOL_LABELS[r.tool] ?? r.tool,
      category: r.category,
      source: r.source_format,
      target: r.target_format,
      status: r.status,
      inputName: r.input_name ?? "–",
      inputCount: r.input_file_ids.length,
      inputSize: formatBytesServer(r.input_size),
      outputSize: formatBytesServer(r.output_size),
      duration: formatDuration(dur),
      error: r.error_message,
      warnings: r.warnings ?? [],
      lossy: typeof info.lossy === "boolean" ? (info.lossy as boolean) : null,
      filesDeleted: !!r.files_deleted_at,
      downloaded: !!r.downloaded_at,
      expiresInMin: r.expires_at ? Math.max(0, Math.ceil((r.expires_at.getTime() - Date.now()) / 60000)) : null,
    };
  });
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const qs = (p: number) => {
    const u = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]);
    u.set("page", String(p));
    return `?${u}`;
  };
  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold">Verlauf</h1>
      <form className="flex flex-wrap items-end gap-2 rounded-xl border border-line bg-surface p-3" method="get">
        <label className="flex flex-col gap-1 text-xs text-muted">
          Suche
          <input name="q" defaultValue={sp.q ?? ""} placeholder="Auftrags-ID oder Dateiname" className={`${sel} w-56`} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Von
          <input type="date" name="from" defaultValue={sp.from ?? ""} className={sel} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Bis
          <input type="date" name="to" defaultValue={sp.to ?? ""} className={sel} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Status
          <select name="status" defaultValue={sp.status ?? ""} className={sel}>
            <option value="">Alle</option>
            <option value="succeeded">Erfolgreich</option>
            <option value="failed">Fehlgeschlagen</option>
            <option value="canceled">Abgebrochen</option>
            <option value="queued">Wartend</option>
            <option value="running">Läuft</option>
            <option value="downloaded">Nach Download gelöscht</option>
            <option value="files_deleted">Dateien gelöscht</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Kategorie
          <select name="category" defaultValue={sp.category ?? ""} className={sel}>
            <option value="">Alle</option>
            {(Object.keys(CATEGORY_LABELS) as Category[]).map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          Format
          <select name="format" defaultValue={sp.format ?? ""} className={sel}>
            <option value="">Alle</option>
            {FORMAT_IDS.map((f) => (
              <option key={f} value={f}>
                {f.toUpperCase()}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="h-9 rounded-lg bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover">
          Filtern
        </button>
        <Link href="/admin/verlauf" className="h-9 rounded-lg px-3 py-2 text-sm text-muted hover:bg-surface-2">
          Zurücksetzen
        </Link>
      </form>
      <p className="text-sm text-muted">
        {total.toLocaleString("de-CH")} Aufträge · Dateinamen sind nur sichtbar, solange die Dateien noch auf dem Server liegen.
      </p>
      <HistoryTable rows={items} />
      {pages > 1 && (
        <nav aria-label="Seiten" className="flex items-center gap-2 text-sm">
          {page > 1 && (
            <Link className="rounded-md border border-line px-3 py-1.5 hover:bg-surface-2" href={qs(page - 1)}>
              Zurück
            </Link>
          )}
          <span className="text-muted">
            Seite {page} von {pages}
          </span>
          {page < pages && (
            <Link className="rounded-md border border-line px-3 py-1.5 hover:bg-surface-2" href={qs(page + 1)}>
              Weiter
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}
