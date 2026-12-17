"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileUp, Trash2, X, FileArchive, Play, ShieldCheck, SlidersHorizontal, Plus, Sparkles } from "lucide-react";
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
import { FilePreview } from "./preview/FilePreview";
import { AudioJoinEditor } from "./editors/AudioJoinEditor";
import { ImageEditor } from "./editors/ImageEditor";
import { AudioEditor } from "./editors/AudioEditor";
import { VideoEditor } from "./editors/VideoEditor";
import { fmtTime } from "./editors/RangeTimeline";
import { previewKind } from "@/lib/preview";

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
  /** Per-file edits from the editor (crop, trim, fades …), merged into the job options. */
  edits?: JobOptions;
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
  const { states, track, resolve, refresh } = useJobs();
  const multi = tool.multi || tool.tool === "images_to_pdf" || tool.tool === "pdf_merge";
  const pageEditor = tool.tool === "pdf_edit";
  const audioEditor = tool.tool === "audio_join";
  const [editing, setEditing] = useState<string | null>(null);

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
    for (const f of arr) {
      const key = `${f.name}-${f.size}-${Math.random().toString(36).slice(2, 8)}`;
      if (f.size === 0) next.push({ key, file: f, upload: { state: "error", loaded: 0, total: 0, error: "Die Datei ist leer." } });
      else if (f.size > limit) next.push({ key, file: f, upload: { state: "error", loaded: 0, total: f.size, error: `Zu gross (maximal ${config?.maxUploadMb} MB).` } });
      else next.push({ key, file: f, upload: { state: "queued", loaded: 0, total: f.size } });
    }
    setItems((list) => [...list, ...next].slice(0, 200));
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
      const merged = parseOptions({ ...opts, ...(it.edits ?? {}) });
      if (!merged.ok) throw new Error(merged.error);
      const job = await createJob({ tool: tool.tool, inputs: [it.ref], target: target || undefined, options: merged.value, password: password || undefined, batchId: batchId.current });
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
  const retention = config?.fileRetentionHours ?? 1;
  const accept = acceptFor(tool);

  const editItem = editing ? items.find((i) => i.key === editing) : null;
  const canEdit = (it: Item) => {
    if (tool.tool !== "convert" || !it.ref || it.error || !it.format) return false;
    const k = previewKind(it.format);
    if (k === "image") return FORMATS[it.target || it.format]?.category === "image" || it.target === "pdf" || !it.target;
    return k === "audio" || k === "video";
  };
  const applyEdits = (key: string, e: JobOptions) => {
    update(key, (it) => ({ edits: Object.fromEntries(Object.entries({ ...e }).filter(([, v]) => v !== undefined)) as JobOptions, job: it.job && ["failed", "canceled"].includes(states[it.job.id]?.status ?? "") ? undefined : it.job }));
    setEditing(null);
    setAnnounce("Änderungen übernommen.");
  };
  const pdfFiles = pageEditor ? items.filter((i) => i.ref && !i.error && i.format === "pdf").map((i) => ({ key: i.key, name: i.file.name, ref: i.ref! })) : [];
  const clipFiles = audioEditor ? items.filter((i) => i.ref && !i.error).map((i) => ({ key: i.key, name: i.file.name, file: i.file, ref: i.ref! })) : [];
  const compact = items.length > 0;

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
        className={`group/drop relative overflow-hidden rounded-2xl border-2 border-dashed transition-[border-color,background-color,transform] duration-300 ${dragOver ? "scale-[1.01] border-accent-bright bg-accent-soft" : "border-line-strong bg-surface/70 hover:border-accent/70 hover:bg-surface"}`}
      >
        <div aria-hidden className={`pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_80%_at_50%_0%,color-mix(in_srgb,var(--accent)_22%,transparent),transparent_70%)] transition-opacity duration-500 ${dragOver ? "opacity-100" : "opacity-40 group-hover/drop:opacity-80"}`} />
        <input ref={inputRef} type="file" multiple accept={accept} className="peer sr-only" id={`file-${tool.slug}`} onChange={(e) => {
          if (e.target.files) addFiles(e.target.files);
          e.target.value = "";
        }} />
        <label htmlFor={`file-${tool.slug}`} className={`relative flex cursor-pointer items-center rounded-2xl text-center peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--focus)] ${compact ? "flex-row justify-center gap-3 px-5 py-4" : "flex-col gap-4 px-6 py-12 sm:py-14"}`}>
          <span className={`flex items-center justify-center rounded-2xl border border-accent/50 bg-accent-soft text-accent-fg shadow-[0_0_40px_-10px_var(--accent-bright)] transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/drop:-translate-y-1 group-hover/drop:scale-105 ${compact ? "h-10 w-10" : "h-14 w-14"} ${dragOver ? "-translate-y-1 scale-110" : ""}`}>
            {compact ? <Plus className="h-5 w-5" aria-hidden /> : <FileUp className="h-7 w-7" aria-hidden />}
          </span>
          {compact ? (
            <span className="text-sm font-semibold">Weitere Dateien hinzufügen <span className="font-normal text-muted">oder hierher ziehen</span></span>
          ) : (
            <>
              <span className="text-lg font-bold">{dragOver ? "Loslassen zum Hochladen" : pageEditor ? "PDFs auswählen oder hierher ziehen" : "Dateien auswählen oder hierher ziehen"}</span>
              <span className="text-sm text-muted">
                {universal ? "Bilder, Audio, Video, Dokumente und PDF" : tool.sources.slice(0, 10).map((f) => FORMATS[f].label.split(" ")[0]).join(", ") + (tool.sources.length > 10 ? " …" : "")} · bis {config?.maxUploadMb ?? "…"} MB pro Datei
              </span>
            </>
          )}
        </label>
      </div>

      {!compact && (
        <ol className="grid gap-2 sm:grid-cols-3" aria-label="So funktioniert's">
          {[
            ["Datei wählen", "Antippen oder hineinziehen – auch mehrere auf einmal."],
            [tool.tool === "convert" ? "Format wählen" : "Einstellungen prüfen", "Bei Bedarf in der Vorschau zuschneiden oder bearbeiten."],
            ["Herunterladen", "Fertig – danach wird alles vom Server gelöscht."],
          ].map(([title, text], i) => (
            <li key={title} className="reveal flex items-start gap-3 rounded-xl border border-line bg-surface/60 px-3.5 py-3" style={{ "--d": `${120 + i * 80}ms` } as React.CSSProperties}>
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent-soft font-mono text-sm font-bold text-accent-fg">{i + 1}</span>
              <span>
                <span className="block text-sm font-semibold">{title}</span>
                <span className="block text-xs text-muted">{text}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
      <div className="flex items-start gap-3 rounded-xl border border-ok/25 bg-ok-soft/60 px-3.5 py-2.5 text-sm">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-ok" aria-hidden />
        <p className="text-muted">
          <strong className="font-semibold text-fg">Nichts wird gespeichert.</strong> Deine Dateien werden nur für die Umwandlung verwendet und direkt nach dem Download gelöscht – niemand sonst kann sie sehen. Was du nicht herunterlädst, wird spätestens nach {retention === 1 ? "einer Stunde" : `${retention} Stunden`} automatisch gelöscht.{" "}
          <a href="/hinweise" className="whitespace-nowrap underline hover:text-fg">
            Mehr erfahren
          </a>
        </p>
      </div>

      <div aria-live="polite" className="sr-only">
        {announce}
      </div>

      {/* Uploads in progress / failed (editors only show finished uploads) */}
      {(pageEditor || audioEditor) && items.some((i) => !i.ref || i.error) && (
        <ul className="space-y-2">
          {items.filter((i) => !i.ref || i.error).map((it) => (
            <li key={it.key} className="card p-3">
              <UploadLine item={it} onRemove={() => removeItem(it)} />
              {it.error && <Notice tone="error" className="mt-2">{it.error}</Notice>}
            </li>
          ))}
        </ul>
      )}

      {/* File list */}
      {items.length > 0 && !pageEditor && !audioEditor && (
        multi ? (
          <SortableFiles
            grid
            items={items.map((i) => ({ key: i.key, label: i.file.name }))}
            onReorder={(keys) => setItems((list) => keys.map((k) => list.find((i) => i.key === k)!).filter(Boolean))}
            render={(key) => {
              const it = items.find((i) => i.key === key)!;
              return (
                <div className="space-y-2">
                  <FilePreview file={it.file} format={it.format} fileRef={it.ref} className="aspect-[4/3] w-full rounded-lg border border-line" />
                  <UploadLine item={it} onRemove={() => removeItem(it)} compact />
                  {it.error && <Notice tone="error">{it.error}</Notice>}
                </div>
              );
            }}
          />
        ) : (
          <ul className="space-y-3">
            {items.map((it) => {
              const r = it.job ? resolve(it.job.id) : null;
              const targets = targetsFor(it.format);
              const locked = !!r && (r.state === null || ["queued", "running", "succeeded"].includes(r.state.status));
              const editable = canEdit(it) && !locked;
              return (
                <li key={it.key} className="card-tech pop-in overflow-hidden">
                  <div className="flex flex-col gap-0 sm:flex-row">
                    <button
                      type="button"
                      disabled={!editable}
                      onClick={() => setEditing(it.key)}
                      className="group/pv relative shrink-0 border-b border-line sm:w-56 sm:border-b-0 sm:border-r disabled:cursor-default"
                      aria-label={editable ? `${it.file.name} im Editor öffnen` : `Vorschau von ${it.file.name}`}
                    >
                      <FilePreview file={it.file} format={it.format} fileRef={it.ref} className="aspect-[16/10] w-full sm:aspect-auto sm:h-full sm:min-h-36" />
                      {editable && (
                        <span className="absolute inset-0 flex items-center justify-center bg-black/0 opacity-0 transition-all duration-300 group-hover/pv:bg-black/45 group-hover/pv:opacity-100">
                          <span className="flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-bold text-black shadow-lg">
                            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden /> Bearbeiten
                          </span>
                        </span>
                      )}
                    </button>
                    <div className="min-w-0 flex-1 space-y-3 p-4">
                      <UploadLine item={it} onRemove={() => removeItem(it)} />
                      {tool.tool === "convert" && it.ref && !it.error && (
                        <TargetPicker name={it.file.name} source={it.format} targets={targets} value={it.target} disabled={locked} onChange={(t) => update(it.key, { target: t })} />
                      )}
                      {(editable || (it.edits && Object.keys(it.edits).length > 0)) && (
                        <div className="flex flex-wrap items-center gap-2">
                          {editable && (
                            <button type="button" onClick={() => setEditing(it.key)} className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${tool.focus ? "btn-primary" : "btn-secondary"}`}>
                              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden /> <span>{previewKind(it.format) === "image" ? "Zuschneiden & drehen" : "Schneiden"}</span>
                            </button>
                          )}
                          {editChips(it.edits).map((c) => (
                            <span key={c} className="inline-flex items-center gap-1 rounded-full border border-accent/40 bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent-fg">
                              <Sparkles className="h-3 w-3" aria-hidden /> {c}
                            </span>
                          ))}
                          {it.edits && Object.keys(it.edits).length > 0 && !locked && (
                            <button type="button" className="text-[11px] font-medium text-subtle underline hover:text-fg" onClick={() => update(it.key, { edits: undefined })}>
                              Änderungen verwerfen
                            </button>
                          )}
                        </div>
                      )}
                      {it.error && <Notice tone="error">{it.error}</Notice>}
                      {r && (
                        <div className="border-t border-line pt-3">
                          {r.state ? (
                            <JobView job={r.state} onCancel={() => cancelJob(r.ref).catch(() => {})} onRetry={(pw) => retry(it, pw)} />
                          ) : (
                            <ProgressBar value={null} label="Auftrag wird angelegt" />
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )
      )}

      {/* Editors */}
      {editItem?.ref && editItem.format && previewKind(editItem.format) === "image" && (
        <ImageEditor file={editItem.file} format={editItem.format} fileRef={editItem.ref} initial={editItem.edits ?? {}} onApply={(e) => applyEdits(editItem.key, e)} onClose={() => setEditing(null)} />
      )}
      {editItem?.ref && editItem.format && previewKind(editItem.format) === "audio" && (
        <AudioEditor file={editItem.file} fileRef={editItem.ref} initial={editItem.edits ?? {}} onApply={(e) => applyEdits(editItem.key, e)} onClose={() => setEditing(null)} />
      )}
      {editItem?.ref && editItem.format && previewKind(editItem.format) === "video" && (
        <VideoEditor
          file={editItem.file}
          fileRef={editItem.ref}
          initial={editItem.edits ?? {}}
          allowMute={!editItem.target || FORMATS[editItem.target].category === "video"}
          onApply={(e) => applyEdits(editItem.key, e)}
          onClose={() => setEditing(null)}
        />
      )}

      {pageEditor && pdfFiles.length > 0 && (
        <PdfPageEditor files={pdfFiles} password={password} onJob={(job) => {
          track(job);
          setMultiJob(job);
        }} />
      )}

      {audioEditor && clipFiles.length > 0 && (
        <AudioJoinEditor
          clips={clipFiles}
          extraOptions={{}}
          onReorder={(keys) => setItems((list) => [...keys.map((k) => list.find((i) => i.key === k)!).filter(Boolean), ...list.filter((i) => !keys.includes(i.key))])}
          onRemove={(key) => {
            const it = items.find((i) => i.key === key);
            if (it) removeItem(it);
          }}
          onJob={(job) => {
            track(job);
            setMultiJob(job);
          }}
        />
      )}

      {/* Batch target */}
      {tool.tool === "convert" && doneUploads.length > 1 && commonTargets.length > 0 && (
        <div className="card flex flex-wrap items-center gap-3 px-4 py-3">
          <label htmlFor={`batch-${tool.slug}`} className="text-sm font-semibold">
            Alle umwandeln in
          </label>
          <select
            id={`batch-${tool.slug}`}
            className={`${inputClass} h-9 !w-auto min-w-36`}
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

      {tool.tool === "compress" && items.length > 0 && (
        <div className="space-y-2">
          <h2 className="meta">Komprimierungsstufe</h2>
          <CompressPresets value={options.preset} onChange={(p) => setOptions((o) => ({ ...o, preset: p }))} />
        </div>
      )}

      {notes.length > 0 && (
        <ul className="space-y-1 text-sm text-muted">
          {notes.map((n) => (
            <li key={n} className="flex gap-2">
              <span aria-hidden className="text-accent-fg">•</span>
              <span>{n}</span>
            </li>
          ))}
        </ul>
      )}

      {items.length > 0 && !pageEditor && !audioEditor && (
        <OptionsPanel
          ctx={{ tool, sources: formats.length ? formats : [...tool.sources], targets: tool.tool === "convert" ? (chosenTargets.length ? chosenTargets : commonTargets) : [], sheets }}
          options={options}
          set={(p) => setOptions((o) => ({ ...o, ...p }))}
          password={password}
          setPassword={setPassword}
        />
      )}

      {formError && <Notice tone="error">{formError}</Notice>}

      {!pageEditor && !audioEditor && items.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" onClick={startAll} disabled={!doneUploads.length}>
            <Play className="h-4 w-4" aria-hidden />
            <span>{multi ? (tool.tool === "pdf_merge" ? "PDFs zusammenfügen" : "PDF erstellen") : tool.tool === "compress" ? "Komprimieren" : tool.tool === "pdf_ocr" ? "Text erkennen" : tool.tool === "pdf_split" ? "Aufteilen" : "Jetzt umwandeln"}</span>
          </Button>
          {succeededRefs.length > 1 && (
            <ButtonLink
              href={zipUrl(succeededRefs)}
              onClick={() => {
                // the server deletes the results after the ZIP download: show that
                setTimeout(() => void refresh(succeededRefs), 4000);
                setTimeout(() => void refresh(succeededRefs), 40_000);
              }}
            >
              <FileArchive className="h-4 w-4" aria-hidden /> Alle als ZIP ({succeededRefs.length})
            </ButtonLink>
          )}
          <Button
            variant="ghost"
            onClick={async () => {
              for (const it of items) await removeItem(it);
              setMultiJob(null);
            }}
          >
            <Trash2 className="h-4 w-4" aria-hidden /> Alle löschen
          </Button>
          {anyActive && (
            <span className="flex items-center gap-2 text-sm text-muted">
              <span className="pulse-dot text-accent-bright" aria-hidden /> Verarbeitung läuft …
            </span>
          )}
        </div>
      )}

      {(pageEditor || audioEditor) && items.length > 0 && (
        <Button
          variant="ghost"
          onClick={async () => {
            for (const it of items) await removeItem(it);
            setMultiJob(null);
          }}
        >
          <Trash2 className="h-4 w-4" aria-hidden /> Alle Dateien löschen
        </Button>
      )}

      {multiState && (
        <div className="card-tech pop-in p-4">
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

/** Short labels for the edits applied to a file. */
function editChips(e: JobOptions | undefined): string[] {
  if (!e) return [];
  const out: string[] = [];
  if (e.crop) out.push(`Zuschnitt ${e.crop.width}×${e.crop.height}`);
  if (e.rotate) out.push(`Gedreht ${e.rotate}°`);
  if (e.flip || e.flop) out.push("Gespiegelt");
  if (e.width || e.height) out.push(`Grösse ${e.width ?? "auto"}×${e.height ?? "auto"}`);
  if (e.trimStart !== undefined || e.trimEnd !== undefined) out.push(`${fmtTime(e.trimStart ?? 0)} – ${e.trimEnd !== undefined ? fmtTime(e.trimEnd) : "Ende"}`);
  if (e.fadeIn || e.fadeOut) out.push("Blenden");
  if (e.volume) out.push(`${e.volume > 0 ? "+" : ""}${e.volume} dB`);
  if (e.normalize) out.push("Normalisiert");
  if (e.mute) out.push("Ohne Ton");
  return out;
}

/** Most-used targets first, shown as big buttons; everything else in a "more" menu. */
const POPULAR: FormatId[] = ["jpg", "png", "pdf", "mp3", "mp4", "docx", "webp", "wav", "m4a", "gif", "xlsx", "txt"];

function TargetPicker({ name, source, targets, value, disabled, onChange }: { name: string; source?: FormatId; targets: FormatId[]; value?: FormatId | ""; disabled: boolean; onChange: (t: FormatId) => void }) {
  if (!targets.length) return null;
  const quick = POPULAR.filter((f) => targets.includes(f) && f !== source).slice(0, 4);
  const rest = targets.filter((t) => !quick.includes(t));
  const restSelected = !!value && rest.includes(value);
  return (
    <div className={`rounded-xl border p-3 transition-colors ${value ? "border-line bg-void/40" : "border-accent/50 bg-accent-soft/40"}`}>
      <p className="mb-2 text-sm font-semibold" id={`tp-${name}`}>
        {value ? "Umwandeln in" : "In welches Format umwandeln?"}
      </p>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-labelledby={`tp-${name}`}>
        {quick.map((t) => (
          <button
            key={t}
            type="button"
            disabled={disabled}
            aria-pressed={value === t}
            onClick={() => onChange(t)}
            className={`h-10 min-w-16 rounded-lg border px-4 text-sm font-bold transition-[background-color,border-color,color,transform] duration-200 active:scale-95 disabled:opacity-60 ${value === t ? "border-accent-bright bg-accent-bright text-white shadow-[0_6px_20px_-8px_var(--accent-bright)]" : "border-line-strong bg-surface hover:border-accent hover:text-accent-fg"}`}
          >
            {FORMATS[t].label}
          </button>
        ))}
        {rest.length > 0 && (
          <select
            aria-label={`Weitere Formate für ${name}`}
            className={`${inputClass} h-10 !w-auto min-w-36 ${restSelected ? "!border-accent-bright font-bold" : ""}`}
            value={restSelected ? value : ""}
            disabled={disabled}
            onChange={(e) => e.target.value && onChange(e.target.value as FormatId)}
          >
            <option value="">{quick.length ? "Weitere Formate …" : "Format wählen …"}</option>
            {rest.map((t) => (
              <option key={t} value={t}>
                {t === source ? `${FORMATS[t].label} (gleiches Format)` : FORMATS[t].label}
              </option>
            ))}
          </select>
        )}
      </div>
    </div>
  );
}

function UploadLine({ item, onRemove, children, compact = false }: { item: Item; onRemove: () => void; children?: React.ReactNode; compact?: boolean }) {
  const u = item.upload;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-semibold" title={item.file.name}>
              {item.file.name}
            </span>
            {item.format && <Badge tone="accent">{FORMATS[item.format].label}</Badge>}
          </div>
          <div className="mt-0.5 text-xs text-subtle">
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
          {!compact && <span className="hidden sm:inline">{u.state === "uploading" ? "Abbrechen" : "Löschen"}</span>}
        </Button>
      </div>
      {u.state === "uploading" && <ProgressBar value={u.loaded / Math.max(1, u.total)} label={`Upload ${item.file.name}`} />}
      {(u.state === "error" || u.state === "canceled") && <Notice tone={u.state === "error" ? "error" : "info"}>{u.error}</Notice>}
    </div>
  );
}

export { statusLabel };
