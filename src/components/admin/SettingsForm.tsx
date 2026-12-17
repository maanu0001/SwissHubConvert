"use client";
import { useState } from "react";
import type { RuntimeSettings } from "@/lib/settings";
import { Button, Field, Notice, inputClass } from "../ui";

const FIELDS: { key: keyof RuntimeSettings; label: string; hint?: string; unit?: string }[] = [
  { key: "fileRetentionHours", label: "Aufbewahrung Dateien", unit: "Stunden", hint: "Heruntergeladene Ergebnisse werden sofort gelöscht. Dateien, die nie heruntergeladen werden, löscht das System nach dieser Zeit (1 bis 24 Stunden)." },
  { key: "historyRetentionDays", label: "Aufbewahrung Verlauf", unit: "Tage", hint: "Anonyme Statistik ohne Dateien und ohne Dateinamen." },
  { key: "maxUploadMb", label: "Max. Dateigrösse", unit: "MB" },
  { key: "maxVideoMinutes", label: "Max. Videolänge", unit: "Minuten", hint: "Audio: das Vierfache." },
  { key: "maxActiveJobsPerClient", label: "Gleichzeitige Aufträge pro Nutzer" },
  { key: "uploadsPerHourPerClient", label: "Uploads pro Stunde und Nutzer" },
  { key: "jobsPerHourPerClient", label: "Aufträge pro Stunde und Nutzer" },
  { key: "dailyVolumePerClientMb", label: "Tagesvolumen pro Nutzer", unit: "MB" },
  { key: "dailyVolumeGlobalMb", label: "Tagesvolumen gesamt", unit: "MB" },
  { key: "maxStorageMb", label: "Max. Speicher für Dateien", unit: "MB", hint: "Darüber werden neue Aufträge abgelehnt." },
  { key: "minFreeDiskMb", label: "Mindestens freier Speicherplatz", unit: "MB", hint: "Darunter werden neue Aufträge abgelehnt." },
  { key: "maxQueuedJobs", label: "Max. wartende Aufträge" },
];

export function SettingsForm({ initial, bounds }: { initial: RuntimeSettings; bounds: Partial<Record<keyof RuntimeSettings, [number, number]>> }) {
  const [s, setS] = useState<RuntimeSettings>(initial);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(s) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error?.message ?? "Speichern fehlgeschlagen.");
      setS(body);
      setMsg({ tone: "ok", text: "Gespeichert. Änderungen gelten ab sofort (Löschjob läuft alle 5 Minuten)." });
    } catch (err) {
      setMsg({ tone: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={save} className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {FIELDS.map((f) => {
          const b = bounds[f.key];
          return (
            <Field key={f.key} label={`${f.label}${f.unit ? ` (${f.unit})` : ""}`} hint={[f.hint, b ? `Bereich ${b[0]}–${b[1]}` : ""].filter(Boolean).join(" · ")} htmlFor={f.key}>
              <input id={f.key} type="number" min={b?.[0]} max={b?.[1]} className={inputClass} value={s[f.key] as number} onChange={(e) => setS({ ...s, [f.key]: Number(e.target.value) })} />
            </Field>
          );
        })}
      </div>
      <div className="flex items-start gap-2.5">
        <input id="links" type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--accent)]" checked={s.linkDownloadsEnabled} onChange={(e) => setS({ ...s, linkDownloadsEnabled: e.target.checked })} />
        <label htmlFor="links" className="text-sm">
          Link-Downloads aktiviert (YouTube, Datei-Links)
        </label>
      </div>
      <Field label="Wartungshinweis" htmlFor="mm" hint="Wenn gesetzt, werden keine neuen Uploads/Aufträge angenommen und der Text wird öffentlich angezeigt.">
        <input id="mm" className={inputClass} value={s.maintenanceMessage} onChange={(e) => setS({ ...s, maintenanceMessage: e.target.value })} placeholder="Leer = normaler Betrieb" />
      </Field>
      {msg && <Notice tone={msg.tone === "ok" ? "ok" : "error"}>{msg.text}</Notice>}
      <Button type="submit" variant="primary" disabled={busy}>
        Speichern
      </Button>
    </form>
  );
}
