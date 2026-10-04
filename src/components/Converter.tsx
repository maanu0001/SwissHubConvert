"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileUp, Trash2, X, FileArchive, Play, ShieldCheck } from "lucide-react";
import { conversionTargets, FORMATS, type FormatId, type ToolAvailability } from "@/lib/capabilities";
import { parseOptions, type JobOptions } from "@/lib/options";
import type { ToolDef } from "@/lib/tools";
import { ApiFailure, cancelJob, createJob, deleteUpload, fetchConfig, formatBytes, retryJob, uploadFile, zipUrl, type PublicConfig, type UploadResult } from "@/lib/client";
import { Badge, Button, ButtonLink, Notice, ProgressBar, inputClass } from "./ui";
import { OptionsPanel, CompressPresets } from "./OptionsPanel";
import { JobView, statusLabel } from "./JobView";
import { useJobs, type JobRef } from "./useJobs";
import { SortableFiles } from "./SortableFiles";
import { PdfPageEditor } from "./PdfPageEditor";

interface Item {
  key: string;
  file: File;
  upload: { state: "queued" | "uploading" | "done" | "error" | "canceled"; loaded: number; total: number; error?: string };
  ref?: JobRef;
  format?: FormatId;
  note?: string | null;
  sheets?: string[];
  target?: FormatId | "";
  job?: JobRef;
  error?: string;
}

const MAX_PARALLEL_UPLOADS = 3;

function acceptFor(tool: ToolDef): string | undefined {
  if (!tool.sources.length || tool.sources.length > 30) return undefined;
  return tool.sources.flatMap((f) => FORMATS[f].extensions.map((e) => `.${e}`)).join(",");
}

export function Converter({ tool, universal = false }: { tool: ToolDef; universal?: boolean }) {
  const [items, setItems] = useState<Item[]>([]);
  const [options, setOptions] = useState<JobOptions>(tool.tool === "compress" ? { preset: "best" } : {});
  const [password, setPassword] = useState("");
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [batchTarget, setBatchTarget] = useState<FormatId | "">("");
  const [multiJob, setMultiJob] = useState<JobRef | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [announce, setAnnounce] = useState("");
  const aborts = useRef(new Map<string, () => void>());
  const inputRef = useRef<HTMLInputElement>(null);
  const batchId = useRef<string>(typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now()));
  const { states, track, resolve } = useJobs();
  const multi = tool.multi || tool.tool === "images_to_pdf" || tool.tool === "pdf_merge";
  const single = tool.tool === "pdf_edit";

  useEffect(() => {
    fetchConfig().then(setConfig).catch(() => {});
  }, []);

  const tools: ToolAvailability = config?.tools ?? null;

  const update = useCallback((key: string, patch: Partial<Item> | ((it: Item) => Partial<Item>)) => {
    setItems((list) => list.map((it) => (it.key === key ? { ...it, ...(typeof patch === "function" ? patch(it) : patch) } : it)));
  }, []);

  const targetsFor = useCallback(
    (format: FormatId | undefined): FormatId[] => {
      if (!format || tool.tool !== "convert") return [];
      return conversionTargets(format, tools, (c) => (tool.targets ? tool.targets.includes(c.to) : true) && (tool.allowSame ? true : !c.sameFormat)).map((c) => c.to);
    },
    [tool, tools],
  );

  // ---------------------------------------------------------------- uploads
  const startUpload = useCallback(
    (item: Item) => {
      update(item.key, { upload: { state: "uploading", loaded: 0, total: item.file.size } });
      const { promise, abort } = uploadFile(item.file, (loaded, total) => update(item.key, (it) => ({ upload: { ...it.upload, loaded, total } })));
      aborts.current.set(item.key, abort);
      promise
        .then((r: UploadResult) => {
          const okSource = universal || tool.sources.includes(r.format);
          const targets = targetsFor(r.format);
          const preferred = tool.defaultTarget && targets.includes(tool.defaultTarget) ? tool.defaultTarget : batchTarget && targets.includes(batchTarget) ? batchTarget : "";
          update(item.key, {
            upload: { state: "done", loaded: item.file.size, total: item.file.size },
            ref: { id: r.id, token: r.token },
            format: r.format,
            note: r.note,
            sheets: r.meta?.sheets,
            target: tool.tool === "convert" ? preferred || (tool.allowSame && targets.includes(r.format) ? r.format : "") : "",
            error: okSource
              ? tool.tool === "convert" && !targets.length
                ? `Für ${FORMATS[r.format].label} gibt es in diesem Werkzeug kein Zielformat.`
                : undefined
              : `${FORMATS[r.format].label} wird von diesem Werkzeug nicht unterstützt. Erlaubt: ${tool.sources.map((f) => FORMATS[f].label).join(", ")}.`,
          });
          setAnnounce(`${item.file.name} hochgeladen, erkannt als ${FORMATS[r.format].label}.`);
        })
        .catch((e: ApiFailure) => {
          update(item.key, (it) => ({ upload: { ...it.upload, state: e.code === "aborted" ? "canceled" : "error", error: e.message } }));
          setAnnounce(`${item.file.name}: ${e.message}`);
        })
        .finally(() => aborts.current.delete(item.key));
    },
    [batchTarget, targetsFor, tool, universal, update],
  );

  // upload queue: at most N in parallel
  useEffect(() => {
    const uploading = items.filter((i) => i.upload.state === "uploading").length;
    const queued = items.filter((i) => i.upload.state === "queued");
    for (const it of queued.slice(0, Math.max(0, MAX_PARALLEL_UPLOADS - uploading))) startUpload(it);
  }, [items, startUpload]);

  const addFiles = (files: FileList | File[]) => {
    setFormError(null);
    const arr = Array.from(files);
    if (!arr.length) return;
    const limit = (config?.maxUploadMb ?? 2048) * 1024 * 1024;
    const next: Item[] = [];
    for (const f of single ? arr.slice(0, 1) : arr) {
      const key = `${f.name}-${f.size}-${Math.random().toString(36).slice(2, 8)}`;
      if (f.size === 0) next.push({ key, file: f, upload: { state: "error", loaded: 0, total: 0, error: "Die Datei ist leer." } });
      else if (f.size > limit) next.push({ key, file: f, upload: { state: "error", loaded: 0, total: f.size, error: `Zu gross (maximal ${config?.maxUploadMb} MB).` } });
      else next.push({ key, file: f, upload: { state: "queued", loaded: 0, total: f.size } });
    }
    setItems((list) => (single ? next : [...list, ...next].slice(0, 200)));
  };

  // ---------------------------------------------------------------- actions
  const removeItem = async (it: Item) => {
    aborts.current.get(it.key)?.();
    if (it.job) {
      const st = states[it.job.id];
      if (st && (st.status === "queued" || st.status === "running")) await cancelJob(it.job).catch(() => {});
    }
    if (it.ref) await deleteUpload(it.ref).catch(() => {});
    setItems((list) => list.filter((x) => x.key !== it.key));
    setAnnounce(`${it.file.name} gelöscht.`);
  };

  const validate = (): JobOptions | null => {
    const r = parseOptions(options);
    if (!r.ok) {
      setFormError(r.error);
      return null;
    }
    return r.value;
  };

  const runItem = async (it: Item, opts: JobOptions) => {
    if (!it.ref || !it.format) return;
    const target = tool.tool === "convert" ? it.target : tool.tool === "pdf_ocr" ? opts.ocrOutput ?? "pdf" : undefined;
    if (tool.tool === "convert" && !target) return;
    try {
      const job = await createJob({ tool: tool.tool, inputs: [it.ref], target: target || undefined, options: opts, password: password || undefined, batchId: batchId.current });
      track(job);
      update(it.key, { job, error: undefined });
    } catch (e) {
      update(it.key, { error: (e as Error).message });
    }
  };

  const startAll = async () => {
    setFormError(null);
    const opts = validate();
    if (!opts) return;
    if (multi) {
      const ready = items.filter((i) => i.ref && !i.error);
      if (ready.length < (tool.tool === "pdf_merge" ? 2 : 1)) {
        setFormError(tool.tool === "pdf_merge" ? "Bitte mindestens zwei PDF-Dateien hochladen." : "Bitte mindestens ein Bild hochladen.");
        return;
      }
      try {
        const job = await createJob({ tool: tool.tool, inputs: ready.map((i) => i.ref!), options: opts, password: password || undefined, batchId: batchId.current });
        track(job);
        setMultiJob(job);
      } catch (e) {
        setFormError((e as Error).message);
      }
      return;
    }
    const todo = items.filter((i) => i.ref && !i.error && (tool.tool !== "convert" || i.target) && (!i.job || ["failed", "canceled"].includes(states[i.job.id]?.status ?? "")));
    if (!todo.length) {
      setFormError(tool.tool === "convert" ? "Bitte zuerst Dateien hochladen und ein Zielformat wählen." : "Bitte zuerst Dateien hochladen.");
      return;
    }
    for (const it of todo) await runItem(it, opts);
  };

  const retry = async (it: Item, pw?: string) => {
    if (!it.job) return;
    try {
      const r = resolve(it.job.id);
      const job = await retryJob(r?.ref ?? it.job, pw ?? (password || undefined));
      track(job);
      update(it.key, { job });
    } catch (e) {
      update(it.key, { error: (e as Error).message });
    }
  };

  // ---------------------------------------------------------------- derived
  const doneUploads = items.filter((i) => i.ref && !i.error);
  const formats = Array.from(new Set(doneUploads.map((i) => i.format!).filter(Boolean)));
  const commonTargets = useMemo(() => {
    if (tool.tool !== "convert" || !formats.length) return [] as FormatId[];
    const sets = formats.map((f) => new Set(targetsFor(f)));
    return [...sets[0]].filter((t) => sets.every((s) => s.has(t)));
  }, [formats, targetsFor, tool.tool]);
  const chosenTargets = Array.from(new Set(doneUploads.map((i) => i.target).filter(Boolean) as FormatId[]));
  const succeededRefs = items
    .map((i) => (i.job ? resolve(i.job.id) : null))
    .filter((r): r is NonNullable<typeof r> => !!r && r.state?.status === "succeeded" && !!r.state.output)
    .map((r) => r.ref);
  const anyActive = items.some((i) => {
    if (i.upload.state === "uploading" || i.upload.state === "queued") return true;
    if (!i.job) return false;
    const s = resolve(i.job.id)?.state?.status;
    return !s || s === "queued" || s === "running";
  });
  const multiState = multiJob ? resolve(multiJob.id) : null;
  const sheets = doneUploads.find((i) => i.sheets?.length)?.sheets;

  const notes = useMemo(() => {
    const set = new Set<string>();
    for (const it of doneUploads) {
      if (tool.tool !== "convert" || !it.target || !it.format) continue;
      const c = conversionTargets(it.format, tools).find((x) => x.to === it.target);
      c?.notes.forEach((n) => set.add(n));
    }
    return [...set];
  }, [doneUploads, tool.tool, tools]);

  // ---------------------------------------------------------------- render
  const retention = config?.fileRetentionHours ?? 24;
  const accept = acceptFor(tool);

  return (
    <div className="space-y-5">
      {config?.maintenanceMessage && <Notice tone="warn">{config.maintenanceMessage}</Notice>}
      {config?.busy && <Notice tone="warn">Der Dienst ist momentan stark ausgelastet. Neue Aufträge werden eventuell abgelehnt.</Notice>}

      {/* Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          addFiles(e.dataTransfer.files);
        }}
        className={`relative rounded-2xl border-2 border-dashed transition-colors ${dragOver ? "border-accent-fg bg-accent-soft" : "border-line bg-surface hover:border-muted/50"}`}
      >
        <input ref={inputRef} type="file" multiple={!single} accept={accept} className="peer sr-only" id={`file-${tool.slug}`} onChange={(e) => {
          if (e.target.files) addFiles(e.target.files);
          e.target.value = "";
        }} />
        <label htmlFor={`file-${tool.slug}`} className="flex cursor-pointer flex-col items-center gap-3 rounded-2xl px-6 py-10 text-center peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--focus)] sm:py-12">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-accent-soft text-accent-fg">
            <FileUp className="h-6 w-6" aria-hidden />
          </span>
          <span className="text-base font-medium">{single ? "PDF auswählen oder hierher ziehen" : "Dateien auswählen oder hierher ziehen"}</span>
          <span className="text-sm text-muted">
            {universal ? "Bilder, Audio, Video, Dokumente und PDF" : tool.sources.slice(0, 10).map((f) => FORMATS[f].label.split(" ")[0]).join(", ") + (tool.sources.length > 10 ? " …" : "")} · bis {config?.maxUploadMb ?? "…"} MB pro Datei
          </span>
        </label>
      </div>
      <p className="flex items-start gap-2 text-xs text-muted">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <span>
          Dateien und Ergebnisse werden nach {retention} Stunden automatisch gelöscht – oder sofort über «Löschen». Während dieser Zeit können Administratoren von SwissHub auf die Dateien zugreifen. <a href="/hinweise" className="underline hover:text-fg">Mehr erfahren</a>
        </span>
      </p>

      <div aria-live="polite" className="sr-only">
        {announce}
      </div>

      {/* File list */}
      {items.length > 0 && !single && (
        multi ? (
          <SortableFiles
            items={items.map((i) => ({ key: i.key, label: i.file.name }))}
            onReorder={(keys) => setItems((list) => keys.map((k) => list.find((i) => i.key === k)!).filter(Boolean))}
            render={(key) => {
              const it = items.find((i) => i.key === key)!;
              return <UploadLine item={it} onRemove={() => removeItem(it)} />;
            }}
          />
        ) : (
          <ul className="space-y-3">
            {items.map((it) => {
              const r = it.job ? resolve(it.job.id) : null;
              const targets = targetsFor(it.format);
              const locked = !!r && (r.state === null || ["queued", "running", "succeeded"].includes(r.state.status));
              return (
                <li key={it.key} className="rounded-xl border border-line bg-surface p-4">
                  <UploadLine item={it} onRemove={() => removeItem(it)}>
                    {tool.tool === "convert" && it.ref && !it.error && (
                      <select
                        aria-label={`Zielformat für ${it.file.name}`}
                        className={`${inputClass} h-9 w-auto min-w-36`}
                        value={it.target ?? ""}
                        disabled={locked}
                        onChange={(e) => update(it.key, { target: e.target.value as FormatId })}
                      >
                        <option value="">Zielformat wählen …</option>
                        {targets.map((t) => (
                          <option key={t} value={t}>
                            {t === it.format ? `${FORMATS[t].label} (gleiches Format)` : FORMATS[t].label}
                          </option>
                        ))}
                      </select>
                    )}
                  </UploadLine>
                  {it.error && <Notice tone="error" className="mt-3">{it.error}</Notice>}
                  {r && (
                    <div className="mt-3 border-t border-line pt-3">
                      {r.state ? (
                        <JobView
                          job={r.state}
                          onCancel={() => cancelJob(r.ref).catch(() => {})}
                          onRetry={(pw) => retry(it, pw)}
                        />
                      ) : (
                        <ProgressBar value={null} label="Auftrag wird angelegt" />
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )
      )}

      {single && items[0] && (
        <div className="rounded-xl border border-line bg-surface p-4">
          <UploadLine item={items[0]} onRemove={() => removeItem(items[0])} />
          {items[0].error && <Notice tone="error" className="mt-3">{items[0].error}</Notice>}
        </div>
      )}

      {/* Batch target */}
      {tool.tool === "convert" && doneUploads.length > 1 && commonTargets.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-surface-2 px-4 py-3">
          <label htmlFor={`batch-${tool.slug}`} className="text-sm font-medium">
            Alle umwandeln in
          </label>
          <select
            id={`batch-${tool.slug}`}
            className={`${inputClass} h-9 w-auto min-w-36`}
            value={batchTarget}
            onChange={(e) => {
              const t = e.target.value as FormatId;
              setBatchTarget(t);
              setItems((list) => list.map((it) => (it.ref && !it.job && targetsFor(it.format).includes(t) ? { ...it, target: t } : it)));
            }}
          >
            <option value="">Bitte wählen …</option>
            {commonTargets.map((t) => (
              <option key={t} value={t}>
                {FORMATS[t].label}
              </option>
            ))}
          </select>
        </div>
      )}

      {tool.tool === "compress" && (
        <div className="space-y-2">
          <h2 className="text-sm font-medium">Komprimierungsstufe</h2>
          <CompressPresets value={options.preset} onChange={(p) => setOptions((o) => ({ ...o, preset: p }))} />
        </div>
      )}

      {notes.length > 0 && (
        <ul className="space-y-1 text-sm text-muted">
          {notes.map((n) => (
            <li key={n} className="flex gap-2">
              <span aria-hidden>•</span>
              <span>{n}</span>
            </li>
          ))}
        </ul>
      )}

      {single && items[0]?.ref && !items[0].error && (
        <PdfPageEditor file={items[0].ref} password={password} onJob={(job) => {
          track(job);
          setMultiJob(job);
        }} />
      )}

      {items.length > 0 && <OptionsPanel
        ctx={{ tool, sources: formats.length ? formats : [...tool.sources], targets: tool.tool === "convert" ? (chosenTargets.length ? chosenTargets : commonTargets) : [], sheets }}
        options={options}
        set={(p) => setOptions((o) => ({ ...o, ...p }))}
        password={password}
        setPassword={setPassword}
      />}

      {formError && <Notice tone="error">{formError}</Notice>}

      {!single && items.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" onClick={startAll} disabled={!doneUploads.length}>
            <Play className="h-4 w-4" aria-hidden />
            {multi ? (tool.tool === "pdf_merge" ? "PDFs zusammenfügen" : "PDF erstellen") : tool.tool === "compress" ? "Komprimieren" : tool.tool === "pdf_ocr" ? "Text erkennen" : tool.tool === "pdf_split" ? "Aufteilen" : "Konvertieren"}
          </Button>
          {succeededRefs.length > 1 && (
            <ButtonLink href={zipUrl(succeededRefs)}>
              <FileArchive className="h-4 w-4" aria-hidden /> Alle als ZIP ({succeededRefs.length})
            </ButtonLink>
          )}
          {items.length > 0 && (
            <Button
              variant="ghost"
              onClick={async () => {
                for (const it of items) await removeItem(it);
                setMultiJob(null);
              }}
            >
              <Trash2 className="h-4 w-4" aria-hidden /> Alle löschen
            </Button>
          )}
          {anyActive && <span className="text-sm text-muted">Verarbeitung läuft …</span>}
        </div>
      )}

      {multiState && (
        <div className="rounded-xl border border-line bg-surface p-4">
          {multiState.state ? (
            <JobView job={multiState.state} onCancel={() => cancelJob(multiState.ref).catch(() => {})} onRetry={async (pw) => {
              const job = await retryJob(multiState.ref, pw ?? (password || undefined)).catch((e) => {
                setFormError((e as Error).message);
                return null;
              });
              if (job) {
                track(job);
                setMultiJob(job);
              }
            }} />
          ) : (
            <ProgressBar value={null} label="Auftrag wird angelegt" />
          )}
        </div>
      )}
    </div>
  );
}

function UploadLine({ item, onRemove, children }: { item: Item; onRemove: () => void; children?: React.ReactNode }) {
  const u = item.upload;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium" title={item.file.name}>
              {item.file.name}
            </span>
            {item.format && <Badge tone="accent">{FORMATS[item.format].label}</Badge>}
          </div>
          <div className="text-xs text-muted">
            {formatBytes(item.file.size)}
            {u.state === "uploading" && ` · Upload ${Math.round((u.loaded / Math.max(1, u.total)) * 100)} %`}
            {u.state === "queued" && " · wartet auf Upload"}
            {u.state === "done" && " · hochgeladen"}
            {item.note && ` · ${item.note}`}
          </div>
        </div>
        {children}
        <Button size="sm" variant="ghost" onClick={onRemove} aria-label={u.state === "uploading" ? `Upload von ${item.file.name} abbrechen` : `${item.file.name} löschen`}>
          {u.state === "uploading" ? <X className="h-4 w-4" aria-hidden /> : <Trash2 className="h-4 w-4" aria-hidden />}
          <span className="hidden sm:inline">{u.state === "uploading" ? "Abbrechen" : "Löschen"}</span>
        </Button>
      </div>
      {u.state === "uploading" && <ProgressBar value={u.loaded / Math.max(1, u.total)} label={`Upload ${item.file.name}`} />}
      {(u.state === "error" || u.state === "canceled") && <Notice tone={u.state === "error" ? "error" : "info"}>{u.error}</Notice>}
    </div>
  );
}

export { statusLabel };
