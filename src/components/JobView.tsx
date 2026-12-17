"use client";
import { useEffect, useState } from "react";
import { Download, RotateCcw, X, AlertTriangle, CheckCircle2, Info, ShieldCheck } from "lucide-react";
import { FORMATS } from "@/lib/capabilities";
import { formatBytes, type PublicJob } from "@/lib/client";
import { Badge, Button, ButtonLink, Notice, ProgressBar, inputClass } from "./ui";

interface Step {
  label: string;
  lossy: boolean;
}

export function statusLabel(j: PublicJob | null): string {
  if (!j) return "";
  switch (j.status) {
    case "queued":
      return j.queuePosition && j.queuePosition > 1 ? `In der Warteschlange (Position ${j.queuePosition})` : "In der Warteschlange";
    case "running":
      return j.stage ?? "Wird verarbeitet";
    case "succeeded":
      return "Fertig";
    case "failed":
      return "Fehlgeschlagen";
    case "canceled":
      return "Abgebrochen";
    default:
      return "Nicht mehr verfügbar";
  }
}

export function JobView({ job, onCancel, onRetry }: { job: PublicJob | null; onCancel?: () => void; onRetry?: (password?: string) => void }) {
  const [pw, setPw] = useState("");
  // the server deletes a result right after its download (short grace period for a second click)
  const [clicked, setClicked] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (clicked === null) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [clicked]);
  if (!job) return null;
  const downloaded = clicked !== null || !!job.downloaded;
  const gone = downloaded && (clicked === null || now - clicked > 25_000);
  const active = job.status === "queued" || job.status === "running";
  const info = job.resultInfo ?? {};
  const steps = (info.steps as Step[] | undefined) ?? [];
  const isCompress = typeof info.originalSize === "number";
  const out = job.output;

  return (
    <div className="space-y-3">
      {active && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-3 text-sm">
            <span className="text-muted">
              {statusLabel(job)}
              {job.status === "running" && job.progress !== null && ` – ${Math.round(job.progress * 100)} %`}
            </span>
            {onCancel && (
              <Button size="sm" variant="ghost" onClick={onCancel} aria-label="Verarbeitung abbrechen">
                <X className="h-4 w-4" aria-hidden /> Abbrechen
              </Button>
            )}
          </div>
          <ProgressBar value={job.status === "running" ? job.progress : null} label="Verarbeitungsfortschritt" />
        </div>
      )}

      {(job.status === "failed" || job.status === "canceled") && (
        <div className="space-y-2">
          <Notice tone={job.status === "failed" ? "error" : "info"}>
            <span className="inline-flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{job.error?.message ?? statusLabel(job)}</span>
            </span>
          </Notice>
          {onRetry && !job.filesDeleted && (
            <div className="flex flex-wrap items-center gap-2">
              {(job.error?.code === "password_required" || job.error?.code === "wrong_password") && (
                <input type="password" autoComplete="off" className={`${inputClass} max-w-60`} placeholder="PDF-Passwort" aria-label="PDF-Passwort" value={pw} onChange={(e) => setPw(e.target.value)} />
              )}
              <Button size="sm" onClick={() => onRetry(pw || undefined)}>
                <RotateCcw className="h-4 w-4" aria-hidden /> Erneut versuchen
              </Button>
            </div>
          )}
        </div>
      )}

      {job.status === "succeeded" && out && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
          {out.previewUrl && out.previewKind === "image" && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={out.previewUrl} alt={`Vorschau von ${out.name}`} className="checker h-28 w-28 shrink-0 rounded-lg border border-line object-contain" loading="lazy" />
          )}
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <CheckCircle2 className="h-4 w-4 text-ok" aria-hidden />
              <span className="truncate font-medium" title={out.name}>
                {out.name}
              </span>
              <span className="text-muted">{formatBytes(out.size)}</span>
              {out.format && <Badge>{FORMATS[out.format]?.label ?? out.format}</Badge>}
            </div>
            {out.previewUrl && out.previewKind === "audio" && <audio controls preload="none" src={out.previewUrl} className="w-full max-w-md" />}
            {out.previewUrl && out.previewKind === "video" && <video controls preload="metadata" src={out.previewUrl} className="max-h-64 w-full max-w-md rounded-lg bg-black" />}
            {isCompress && <CompressionSummary info={info} steps={steps} />}
            {!isCompress && typeof info.note === "string" && (
              <p className="text-sm text-ok">
                <Info className="mr-1 inline h-4 w-4" aria-hidden />
                {info.note}
              </p>
            )}
            {!gone && (
              <div className="flex flex-wrap gap-2">
                <ButtonLink href={out.downloadUrl} variant="primary" download={out.name} onClick={() => setClicked((c) => c ?? Date.now())}>
                  <Download className="h-4 w-4" aria-hidden /> {downloaded ? "Nochmals herunterladen" : "Herunterladen"}
                </ButtonLink>
              </div>
            )}
            {downloaded ? (
              <p className="flex items-center gap-1.5 text-xs text-ok">
                <ShieldCheck className="h-4 w-4" aria-hidden /> Heruntergeladen. Die Datei wird jetzt vom Server gelöscht.
              </p>
            ) : (
              <p className="text-xs text-muted">Wird nach dem Download sofort vom Server gelöscht – sonst automatisch um {new Date(out.expiresAt).toLocaleTimeString("de-CH", { hour: "2-digit", minute: "2-digit" })} Uhr.</p>
            )}
          </div>
        </div>
      )}
      {job.status === "succeeded" && !out && !job.resultInfo?.childJobId && (
        <Notice tone={job.downloaded ? "ok" : "info"}>{job.downloaded ? "Heruntergeladen und vom Server gelöscht." : "Das Ergebnis ist abgelaufen und wurde gelöscht."}</Notice>
      )}

      {job.warnings.length > 0 && (
        <ul className="space-y-1">
          {job.warnings.map((w) => (
            <li key={w}>
              <Notice tone="warn">{w}</Notice>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function CompressionSummary({ info, steps }: { info: Record<string, unknown>; steps: Step[] }) {
  const orig = info.originalSize as number;
  const res = info.resultSize as number;
  const pct = info.savedPercent as number;
  if (info.noGain) {
    return (
      <Notice tone="info">
        <strong className="font-medium">Keine sinnvolle Verkleinerung möglich.</strong> {String(info.message ?? "")} {info.hint ? String(info.hint) : ""}
      </Notice>
    );
  }
  const lossy = !!info.lossy;
  return (
    <div className="space-y-2 rounded-lg border border-line p-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>
          {formatBytes(orig)} → <strong>{formatBytes(res)}</strong>
        </span>
        <Badge tone="ok">−{pct.toLocaleString("de-CH")} %</Badge>
        {lossy ? <Badge tone="warn">Verlustbehaftet</Badge> : <Badge tone="ok">Verlustfrei</Badge>}
      </div>
      <ul className="list-inside list-disc text-muted">
        {steps.map((s) => (
          <li key={s.label} className={s.lossy ? "text-warn" : ""}>
            {s.label}
            {s.lossy ? " (verlustbehaftet)" : ""}
          </li>
        ))}
      </ul>
    </div>
  );
}
