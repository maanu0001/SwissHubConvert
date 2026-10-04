"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Trash2 } from "lucide-react";
import { Badge, Button, Notice } from "../ui";

export interface HistoryItem {
  id: string;
  created: string;
  tool: string;
  category: string;
  source: string | null;
  target: string | null;
  status: string;
  inputName: string;
  inputCount: number;
  inputSize: string;
  outputSize: string;
  duration: string;
  error: string | null;
  warnings: string[];
  lossy: boolean | null;
  filesDeleted: boolean;
  inputId: string | null;
  inputAvailable: boolean;
  inputPreview: boolean;
  outputId: string | null;
  outputName: string | null;
  outputAvailable: boolean;
  outputPreview: boolean;
}

const STATUS: Record<string, { label: string; tone: "ok" | "warn" | "neutral" | "accent" }> = {
  succeeded: { label: "Erfolgreich", tone: "ok" },
  failed: { label: "Fehlgeschlagen", tone: "accent" },
  canceled: { label: "Abgebrochen", tone: "neutral" },
  queued: { label: "Wartend", tone: "warn" },
  running: { label: "Läuft", tone: "warn" },
};

export function HistoryTable({ rows }: { rows: HistoryItem[] }) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const toggle = (id: string) => setSel((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });
  const del = async (mode: "files" | "entries", ids = [...sel]) => {
    if (!ids.length) return;
    const msg = mode === "files" ? `Dateien von ${ids.length} Auftrag/Aufträgen löschen? Der Verlauf bleibt erhalten.` : `${ids.length} Auftrag/Aufträge inklusive Dateien endgültig löschen?`;
    if (!window.confirm(msg)) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/jobs/delete", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids, mode }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error?.message ?? "Löschen fehlgeschlagen.");
      setSel(new Set());
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const all = rows.length > 0 && rows.every((r) => sel.has(r.id));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted">{sel.size} ausgewählt</span>
        <Button size="sm" variant="danger" disabled={!sel.size || busy} onClick={() => del("files")}>
          <Trash2 className="h-4 w-4" aria-hidden /> Dateien löschen
        </Button>
        <Button size="sm" variant="danger" disabled={!sel.size || busy} onClick={() => del("entries")}>
          <Trash2 className="h-4 w-4" aria-hidden /> Einträge löschen
        </Button>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full min-w-[960px] text-left text-sm">
          <thead className="text-xs uppercase text-muted">
            <tr>
              <th className="px-3 py-2">
                <input type="checkbox" aria-label="Alle auswählen" checked={all} onChange={() => setSel(all ? new Set() : new Set(rows.map((r) => r.id)))} />
              </th>
              <th className="px-3 py-2 font-medium">Datum</th>
              <th className="px-3 py-2 font-medium">Datei</th>
              <th className="px-3 py-2 font-medium">Umwandlung</th>
              <th className="px-3 py-2 font-medium">Grösse</th>
              <th className="px-3 py-2 font-medium">Dauer</th>
              <th className="px-3 py-2 font-medium">Status</th>
              <th className="px-3 py-2 font-medium">Dateien</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-line align-top">
                <td className="px-3 py-2.5">
                  <input type="checkbox" aria-label={`${r.inputName} auswählen`} checked={sel.has(r.id)} onChange={() => toggle(r.id)} />
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-muted">{r.created}</td>
                <td className="max-w-64 px-3 py-2.5">
                  <div className="truncate font-medium" title={r.inputName}>
                    {r.inputName}
                  </div>
                  {r.inputCount > 1 && <div className="text-xs text-muted">+ {r.inputCount - 1} weitere</div>}
                  <div className="font-mono text-[11px] text-muted">{r.id.slice(0, 8)}</div>
                </td>
                <td className="whitespace-nowrap px-3 py-2.5">
                  <div>{r.tool}</div>
                  <div className="text-xs uppercase text-muted">
                    {r.source ?? "–"} → {r.target ?? "–"}
                  </div>
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">
                  {r.inputSize} → {r.outputSize}
                  {r.lossy !== null && <div className="text-xs text-muted">{r.lossy ? "verlustbehaftet" : "verlustfrei"}</div>}
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{r.duration}</td>
                <td className="max-w-72 px-3 py-2.5">
                  <Badge tone={STATUS[r.status]?.tone ?? "neutral"}>{STATUS[r.status]?.label ?? r.status}</Badge>
                  {r.error && <div className="mt-1 text-xs text-err">{r.error}</div>}
                  {r.warnings.length > 0 && <div className="mt-1 text-xs text-warn">{r.warnings.length} Hinweis(e)</div>}
                </td>
                <td className="min-w-52 px-3 py-2.5">
                  {r.filesDeleted && !r.inputAvailable && !r.outputAvailable ? (
                    <Badge>Dateien gelöscht</Badge>
                  ) : (
                    <div className="flex flex-wrap items-start gap-3">
                      <FileCell label="Original" id={r.inputId} available={r.inputAvailable} preview={r.inputPreview} />
                      <FileCell label="Ergebnis" id={r.outputId} available={r.outputAvailable} preview={r.outputPreview} />
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-8 text-center text-muted">
                  Keine Aufträge gefunden.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function FileCell({ label, id, available, preview }: { label: string; id: string | null; available: boolean; preview: boolean }) {
  if (!id) return null;
  if (!available) return <span className="text-xs text-muted">{label}: gelöscht</span>;
  return (
    <div className="flex flex-col items-start gap-1">
      {preview && (
        <a href={`/api/admin/files/${id}/download?inline=1`} target="_blank" rel="noopener noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/admin/files/${id}/preview`} alt={`Vorschau ${label}`} className="checker h-14 w-14 rounded border border-line object-contain" loading="lazy" />
        </a>
      )}
      <a href={`/api/admin/files/${id}/download`} className="inline-flex items-center gap-1 text-xs text-accent-fg hover:underline">
        <Download className="h-3.5 w-3.5" aria-hidden /> {label}
      </a>
    </div>
  );
}
