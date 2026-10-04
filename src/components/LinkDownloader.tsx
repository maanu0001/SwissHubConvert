"use client";
import { useEffect, useState } from "react";
import { Link2, Download } from "lucide-react";
import { LINK_SOURCES } from "@/lib/capabilities";
import { cancelJob, createJob, fetchConfig, retryJob, type PublicConfig } from "@/lib/client";
import { Button, Notice, ProgressBar, inputClass } from "./ui";
import { JobView } from "./JobView";
import { useJobs, type JobRef } from "./useJobs";

export function LinkDownloader() {
  const [url, setUrl] = useState("");
  const [target, setTarget] = useState<"mp4" | "mp3" | "original">("mp4");
  const [error, setError] = useState<string | null>(null);
  const [jobs, setJobs] = useState<JobRef[]>([]);
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [ack, setAck] = useState(false);
  const { track, resolve } = useJobs();

  useEffect(() => {
    fetchConfig().then(setConfig).catch(() => {});
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    let u: URL;
    try {
      u = new URL(url.trim());
    } catch {
      setError("Bitte einen vollständigen Link eingeben (https://…).");
      return;
    }
    if (!ack) {
      setError("Bitte bestätigen, dass Sie zum Herunterladen berechtigt sind.");
      return;
    }
    try {
      const job = await createJob({ tool: "link_download", inputs: [], options: { url: u.toString(), linkTarget: target } });
      track(job);
      setJobs((j) => [job, ...j]);
      setUrl("");
    } catch (err) {
      setError((err as Error).message);
    }
  };

  if (config && !config.linkDownloadsEnabled) {
    return <Notice tone="warn">Link-Downloads sind derzeit deaktiviert.</Notice>;
  }

  return (
    <div className="space-y-5">
      <form onSubmit={submit} className="space-y-4 rounded-2xl border border-line bg-surface p-5">
        <label htmlFor="link-url" className="block text-sm font-medium">
          Link
        </label>
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Link2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
            <input id="link-url" type="url" inputMode="url" required className={`${inputClass} pl-9`} placeholder="https://www.youtube.com/watch?v=… oder https://…/datei.pdf" value={url} onChange={(e) => setUrl(e.target.value)} />
          </div>
          <select aria-label="Ergebnis" className={`${inputClass} sm:w-56`} value={target} onChange={(e) => setTarget(e.target.value as typeof target)}>
            <option value="mp4">MP4 (Video, beste Qualität)</option>
            <option value="mp3">MP3 (nur Ton)</option>
            <option value="original">Originalformat (unverändert)</option>
          </select>
        </div>
        <label className="flex items-start gap-2.5 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--accent)]" checked={ack} onChange={(e) => setAck(e.target.checked)} />
          <span>Ich bin berechtigt, diesen Inhalt herunterzuladen (z. B. eigene oder frei lizenzierte Inhalte) und beachte die Bedingungen der Plattform.</span>
        </label>
        {error && <Notice tone="error">{error}</Notice>}
        <Button type="submit" variant="primary">
          <Download className="h-4 w-4" aria-hidden /> Herunterladen
        </Button>
      </form>

      {jobs.length > 0 && (
        <ul className="space-y-3">
          {jobs.map((j) => {
            const r = resolve(j.id);
            return (
              <li key={j.id} className="rounded-xl border border-line bg-surface p-4">
                {r?.state ? (
                  <JobView
                    job={r.state}
                    onCancel={() => cancelJob(r.ref).catch(() => {})}
                    onRetry={async () => {
                      const n = await retryJob(r.ref).catch((e) => {
                        setError((e as Error).message);
                        return null;
                      });
                      if (n) {
                        track(n);
                        setJobs((list) => list.map((x) => (x.id === j.id ? n : x)));
                      }
                    }}
                  />
                ) : (
                  <ProgressBar value={null} label="Auftrag wird angelegt" />
                )}
              </li>
            );
          })}
        </ul>
      )}

      <section aria-labelledby="quellen" className="space-y-3">
        <h2 id="quellen" className="text-base font-semibold">
          Unterstützte Quellen und Einschränkungen
        </h2>
        <div className="grid gap-3 md:grid-cols-2">
          {LINK_SOURCES.map((s) => (
            <div key={s.id} className="rounded-xl border border-line bg-surface p-4">
              <h3 className="font-medium">{s.label}</h3>
              <p className="mt-1 text-sm text-muted">{s.description}</p>
              <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-muted">
                {s.limitations.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="text-sm text-muted">
          Es wird immer die beste verfügbare Qualität der Quelle verwendet; verlorene Qualität kann nicht wiederhergestellt werden und es wird nicht künstlich hochskaliert. Nach dem Download läuft die Umwandlung über dieselbe geprüfte Verarbeitung wie bei Uploads.
          {config ? ` Maximale Videolänge: ${config.maxVideoMinutes} Minuten.` : ""}
        </p>
      </section>
    </div>
  );
}
