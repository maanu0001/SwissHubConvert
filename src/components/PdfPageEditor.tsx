"use client";
import { useEffect, useState } from "react";
import { DndContext, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { RotateCcw, RotateCw, Trash2, Undo2, Play } from "lucide-react";
import { createJob, fetchJobs, requestThumbs, type PublicJob } from "@/lib/client";
import { Button, Notice, ProgressBar, inputClass } from "./ui";
import type { JobRef } from "./useJobs";

interface Page {
  page: number;
  rotate: 0 | 90 | 180 | 270;
  deleted: boolean;
}

export function PdfPageEditor({ file, password, onJob }: { file: JobRef; password: string; onJob: (job: JobRef) => void }) {
  const [thumbJob, setThumbJob] = useState<JobRef | null>(null);
  const [state, setState] = useState<PublicJob | null>(null);
  const [pages, setPages] = useState<Page[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pw, setPw] = useState(password);
  const [msg, setMsg] = useState("");
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const start = (p?: string) => {
    setError(null);
    setState(null);
    requestThumbs(file, p || undefined).then(setThumbJob).catch((e) => setError((e as Error).message));
  };

  useEffect(() => {
    start(password);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.id]);

  useEffect(() => {
    if (!thumbJob) return;
    let stop = false;
    const tick = async () => {
      try {
        const { jobs } = await fetchJobs([thumbJob]);
        const j = jobs[0];
        if (stop) return;
        setState(j);
        if (j.status === "succeeded") {
          const n = Number(j.resultInfo?.pages ?? 0);
          setPages(Array.from({ length: n }, (_, i) => ({ page: i + 1, rotate: 0, deleted: false })));
          return;
        }
        if (j.status === "failed" || j.status === "canceled") return;
      } catch {
        /* retry */
      }
      if (!stop) setTimeout(tick, 800);
    };
    tick();
    return () => {
      stop = true;
    };
  }, [thumbJob]);

  const thumbs = Number(state?.resultInfo?.thumbs ?? 0);
  const keys = pages.map((p) => String(p.page));
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const from = keys.indexOf(String(e.active.id));
    const to = keys.indexOf(String(e.over.id));
    setPages((ps) => arrayMove(ps, from, to));
    setMsg(`Seite ${e.active.id} an Position ${to + 1} verschoben.`);
  };
  const patch = (page: number, p: Partial<Page>) => setPages((ps) => ps.map((x) => (x.page === page ? { ...x, ...p } : x)));
  const rotateAll = (d: 90 | 270) => setPages((ps) => ps.map((x) => ({ ...x, rotate: (((x.rotate + d) % 360) as Page["rotate"]) })));
  const kept = pages.filter((p) => !p.deleted);

  const submit = async () => {
    setError(null);
    if (!kept.length) {
      setError("Mindestens eine Seite muss erhalten bleiben.");
      return;
    }
    try {
      const job = await createJob({ tool: "pdf_edit", inputs: [file], options: { pageOps: kept.map((p) => ({ page: p.page, rotate: p.rotate || undefined })) }, password: pw || undefined });
      onJob(job);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (error && !state) return <Notice tone="error">{error}</Notice>;
  if (!state || state.status === "queued" || state.status === "running") {
    return (
      <div className="space-y-2 rounded-xl border border-line bg-surface p-4">
        <p className="text-sm text-muted">Seitenvorschau wird erstellt …</p>
        <ProgressBar value={null} label="Seitenvorschau" />
      </div>
    );
  }
  if (state.status !== "succeeded") {
    const needsPw = state.error?.code === "password_required" || state.error?.code === "wrong_password";
    return (
      <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
        <Notice tone="error">{state.error?.message ?? "Die Seitenvorschau konnte nicht erstellt werden."}</Notice>
        {needsPw && (
          <div className="flex flex-wrap gap-2">
            <input type="password" autoComplete="off" className={`${inputClass} max-w-64`} placeholder="PDF-Passwort" aria-label="PDF-Passwort" value={pw} onChange={(e) => setPw(e.target.value)} />
            <Button onClick={() => start(pw)}>Entsperren</Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4 rounded-xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto text-sm text-muted">
          {kept.length} von {pages.length} Seiten · Reihenfolge per Drag-and-drop ändern
        </p>
        <Button size="sm" onClick={() => rotateAll(270)}>
          <RotateCcw className="h-4 w-4" aria-hidden /> Alle links
        </Button>
        <Button size="sm" onClick={() => rotateAll(90)}>
          <RotateCw className="h-4 w-4" aria-hidden /> Alle rechts
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setPages((ps) => [...ps].sort((a, b) => a.page - b.page).map((p) => ({ ...p, rotate: 0, deleted: false })))}>
          <Undo2 className="h-4 w-4" aria-hidden /> Zurücksetzen
        </Button>
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={keys} strategy={rectSortingStrategy}>
          <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {pages.map((p, idx) => (
              <PageCard key={p.page} p={p} index={idx} thumb={p.page <= thumbs && thumbJob ? `/api/jobs/${thumbJob.id}/thumb/${p.page}?token=${encodeURIComponent(thumbJob.token)}` : null} onPatch={(x) => patch(p.page, x)} />
            ))}
          </ol>
        </SortableContext>
      </DndContext>
      <div aria-live="polite" className="sr-only">
        {msg}
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <Button variant="primary" onClick={submit}>
        <Play className="h-4 w-4" aria-hidden /> Neue PDF erstellen
      </Button>
    </div>
  );
}

function PageCard({ p, index, thumb, onPatch }: { p: Page; index: number; thumb: string | null; onPatch: (x: Partial<Page>) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: String(p.page) });
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={`rounded-lg border p-2 ${p.deleted ? "border-dashed border-line opacity-50" : "border-line"} ${isDragging ? "z-10 bg-surface shadow-lg" : ""}`}>
      <button type="button" className="flex aspect-[3/4] w-full cursor-grab touch-none items-center justify-center overflow-hidden rounded bg-surface-2 active:cursor-grabbing" aria-label={`Seite ${p.page} verschieben (Position ${index + 1})`} {...attributes} {...listeners}>
        {thumb ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={thumb} alt="" className="max-h-full max-w-full bg-white shadow-sm transition-transform" style={{ transform: `rotate(${p.rotate}deg)` }} draggable={false} loading="lazy" />
        ) : (
          <span className="text-sm text-muted">Seite {p.page}</span>
        )}
      </button>
      <div className="mt-2 flex items-center justify-between gap-1">
        <span className="text-xs text-muted">S. {p.page}</span>
        <div className="flex">
          <button type="button" className="rounded p-1 text-muted hover:bg-surface-2" aria-label={`Seite ${p.page} nach links drehen`} onClick={() => onPatch({ rotate: (((p.rotate + 270) % 360) as Page["rotate"]) })}>
            <RotateCcw className="h-4 w-4" aria-hidden />
          </button>
          <button type="button" className="rounded p-1 text-muted hover:bg-surface-2" aria-label={`Seite ${p.page} nach rechts drehen`} onClick={() => onPatch({ rotate: (((p.rotate + 90) % 360) as Page["rotate"]) })}>
            <RotateCw className="h-4 w-4" aria-hidden />
          </button>
          <button type="button" className={`rounded p-1 hover:bg-surface-2 ${p.deleted ? "text-accent-fg" : "text-muted"}`} aria-pressed={p.deleted} aria-label={p.deleted ? `Seite ${p.page} wiederherstellen` : `Seite ${p.page} entfernen`} onClick={() => onPatch({ deleted: !p.deleted })}>
            {p.deleted ? <Undo2 className="h-4 w-4" aria-hidden /> : <Trash2 className="h-4 w-4" aria-hidden />}
          </button>
        </div>
      </div>
    </li>
  );
}
