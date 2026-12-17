"use client";
/* eslint-disable @next/next/no-img-element */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { markerProps, moveToIndex, staticStrategy, useInsertDrag, type DropSide } from "./useInsertDrag";
import { CSS } from "@dnd-kit/utilities";
import { RotateCcw, RotateCw, Trash2, Undo2, Redo2, Copy, Play, Maximize2, MoreHorizontal, CheckSquare, Square, ArrowDownUp, Loader2, ChevronLeft, ChevronRight, X } from "lucide-react";
import { createJob } from "@/lib/client";
import { serverPreview, zoomedPage, type FileRef, type ServerPreview } from "@/lib/preview";
import { Button, Notice, inputClass } from "./ui";
import type { JobRef } from "./useJobs";

export interface PdfSource {
  key: string;
  name: string;
  ref: FileRef;
}

interface Page {
  uid: string;
  file: string;
  page: number;
  rotate: 0 | 90 | 180 | 270;
}

/** Colours that tell pages of different PDFs apart. */
const FILE_COLORS = ["#c81219", "#3c7fd0", "#2f9e5f", "#d08a1a", "#8b5cf6", "#0ea5a4", "#e0559b", "#94a3b8"];

let uidSeq = 0;
const uid = () => `p${++uidSeq}`;

/**
 * PDF page editor: all pages of one or more PDFs as thumbnails. Reorder by drag-and-drop,
 * select (click, Ctrl/Cmd, Shift), rotate, duplicate and delete, with undo/redo, a context menu
 * and keyboard shortcuts. The result is a new PDF built with qpdf (no re-rendering).
 */
export function PdfPageEditor({ files, password, onJob }: { files: PdfSource[]; password: string; onJob: (job: JobRef) => void }) {
  const [previews, setPreviews] = useState<Record<string, ServerPreview | { error: string; code: string }>>({});
  const [pages, setPagesRaw] = useState<Page[]>([]);
  const [past, setPast] = useState<Page[][]>([]);
  const [future, setFuture] = useState<Page[][]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [anchor, setAnchor] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; uid: string } | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pw, setPw] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const loaded = useRef(new Set<string>());
  const filesRef = useRef(files);
  filesRef.current = files;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const setPages = useCallback((next: Page[] | ((p: Page[]) => Page[]), record = true) => {
    setPagesRaw((cur) => {
      const n = typeof next === "function" ? next(cur) : next;
      if (record && n !== cur) {
        setPast((p) => [...p.slice(-49), cur]);
        setFuture([]);
      }
      return n;
    });
  }, []);

  // load previews of new files, drop pages of removed files
  const load = useCallback(
    (f: PdfSource, p?: string) => {
      serverPreview(f.ref, p || undefined)
        .then((sp) => {
          setPreviews((x) => ({ ...x, [f.key]: sp }));
          const n = Number(sp.info.pages ?? 0);
          setPagesRaw((cur) => {
            if (cur.some((pg) => pg.file === f.key)) return cur;
            const fresh = Array.from({ length: n }, (_, i) => ({ uid: uid(), file: f.key, page: i + 1, rotate: 0 as const }));
            // keep the upload order: insert after the pages of files uploaded earlier
            const order = filesRef.current.map((x) => x.key);
            const mine = order.indexOf(f.key);
            let at = 0;
            cur.forEach((pg, i) => {
              if (order.indexOf(pg.file) < mine) at = i + 1;
            });
            return [...cur.slice(0, at), ...fresh, ...cur.slice(at)];
          });
        })
        .catch((e: Error & { code?: string }) => setPreviews((x) => ({ ...x, [f.key]: { error: e.message, code: e.code ?? "" } })));
    },
    [],
  );
  useEffect(() => {
    for (const f of files) {
      if (loaded.current.has(f.key)) continue;
      loaded.current.add(f.key);
      load(f, password);
    }
    const keys = new Set(files.map((f) => f.key));
    setPagesRaw((cur) => (cur.every((p) => keys.has(p.file)) ? cur : cur.filter((p) => keys.has(p.file))));
  }, [files, load, password]);

  const colorOf = useMemo(() => {
    const m: Record<string, string> = {};
    files.forEach((f, i) => (m[f.key] = FILE_COLORS[i % FILE_COLORS.length]));
    return m;
  }, [files]);
  const thumb = (p: Page) => {
    const sp = previews[p.file];
    return sp && "page" in sp && p.page <= Number(sp.info.thumbs ?? 0) ? sp.page(p.page) : null;
  };

  // ------------------------------------------------------------ actions
  const targets = (id?: string) => (id && !sel.has(id) ? new Set([id]) : sel.size ? sel : new Set<string>());
  const rotate = (d: 90 | 270, id?: string) => {
    const t = targets(id);
    if (!t.size) return;
    setPages((ps) => ps.map((p) => (t.has(p.uid) ? { ...p, rotate: (((p.rotate + d) % 360) as Page["rotate"]) } : p)));
    setMsg(`${t.size} Seite(n) gedreht.`);
  };
  const remove = (id?: string) => {
    const t = targets(id);
    if (!t.size) return;
    setPages((ps) => ps.filter((p) => !t.has(p.uid)));
    setSel(new Set());
    setMsg(`${t.size} Seite(n) entfernt. Rückgängig mit Strg+Z.`);
  };
  const duplicate = (id?: string) => {
    const t = targets(id);
    if (!t.size) return;
    setPages((ps) => ps.flatMap((p) => (t.has(p.uid) ? [p, { ...p, uid: uid() }] : [p])));
    setMsg(`${t.size} Seite(n) dupliziert.`);
  };
  const undo = () => {
    if (!past.length) return;
    setFuture((f) => [pages, ...f]);
    setPagesRaw(past[past.length - 1]);
    setPast((p) => p.slice(0, -1));
  };
  const redo = () => {
    if (!future.length) return;
    setPast((p) => [...p, pages]);
    setPagesRaw(future[0]);
    setFuture((f) => f.slice(1));
  };
  const reverse = () => setPages((ps) => [...ps].reverse());
  const resetOrder = () => {
    const order = files.map((f) => f.key);
    setPages((ps) => [...ps].sort((a, b) => order.indexOf(a.file) - order.indexOf(b.file) || a.page - b.page || a.uid.localeCompare(b.uid)));
  };

  const click = (e: React.MouseEvent, id: string) => {
    if (e.shiftKey && anchor) {
      const ids = pages.map((p) => p.uid);
      const [a, b] = [ids.indexOf(anchor), ids.indexOf(id)].sort((x, y) => x - y);
      setSel(new Set(ids.slice(a, b + 1)));
      return;
    }
    if (e.metaKey || e.ctrlKey) {
      setSel((s) => {
        const n = new Set(s);
        if (n.has(id)) n.delete(id);
        else n.add(id);
        return n;
      });
    } else setSel((s) => (s.size === 1 && s.has(id) ? new Set() : new Set([id])));
    setAnchor(id);
  };

  // keyboard shortcuts while the editor has focus
  const root = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input,textarea,select")) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if (mod && e.key.toLowerCase() === "y") {
      e.preventDefault();
      redo();
    } else if (mod && e.key.toLowerCase() === "a") {
      e.preventDefault();
      setSel(new Set(pages.map((p) => p.uid)));
    } else if (mod && e.key.toLowerCase() === "d") {
      e.preventDefault();
      duplicate();
    } else if ((e.key === "Delete" || e.key === "Backspace") && sel.size) {
      e.preventDefault();
      remove();
    } else if (e.key.toLowerCase() === "r" && !mod && sel.size) {
      rotate(e.shiftKey ? 270 : 90);
    } else if (e.key === "Escape") {
      setSel(new Set());
      setMenu(null);
    }
  };

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("pointerdown", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu]);

  // dragging a selected page moves the whole selection
  const dnd = useInsertDrag(
    pages.map((p) => p.uid),
    "x",
    (id) => (sel.has(id) && sel.size > 1 ? new Set(sel) : new Set([id])),
  );
  const dragId = dnd.activeId;
  const dragCount = dragId && sel.has(dragId) ? sel.size : 1;
  const onDragEnd = (e: DragEndEvent) => {
    const id = String(e.active.id);
    const group = sel.has(id) && sel.size > 1 ? new Set(sel) : new Set([id]);
    const at = dnd.finish(e);
    if (at === null) return;
    setPages((ps) => moveToIndex(ps, (p) => p.uid, group, at));
    setMsg(group.size > 1 ? `${group.size} Seiten verschoben.` : "Seite verschoben.");
  };

  const submit = async () => {
    setError(null);
    if (!pages.length) {
      setError("Mindestens eine Seite muss erhalten bleiben.");
      return;
    }
    const used = files.filter((f) => pages.some((p) => p.file === f.key));
    const idx = Object.fromEntries(used.map((f, i) => [f.key, i]));
    setBusy(true);
    try {
      const job = await createJob({
        tool: "pdf_edit",
        inputs: used.map((f) => f.ref),
        options: { pageOps: pages.map((p) => ({ page: p.page, rotate: p.rotate || undefined, file: idx[p.file] || undefined })) },
        password: Object.values(pw).find(Boolean) || password || undefined,
      });
      onJob(job);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const pending = files.filter((f) => !previews[f.key]);
  const failed = files.filter((f) => previews[f.key] && "error" in previews[f.key]);
  const zoomIdx = zoom ? pages.findIndex((p) => p.uid === zoom) : -1;
  const dragPage = dragId ? pages.find((p) => p.uid === dragId) : null;
  const menuPage = menu ? pages.find((p) => p.uid === menu.uid) : null;

  return (
    <div ref={root} className="card-tech space-y-4 p-3 outline-none sm:p-4" tabIndex={-1} onKeyDown={onKeyDown}>
      {/* toolbar */}
      <div className="sticky top-16 z-20 -mx-3 -mt-3 flex flex-wrap items-center gap-1 border-b border-line bg-surface/90 px-3 py-2 backdrop-blur sm:-mx-4 sm:-mt-4 sm:px-4" role="toolbar" aria-label="Seiten bearbeiten">
        <span className="mr-2 text-sm font-semibold">
          {pages.length} {pages.length === 1 ? "Seite" : "Seiten"}
          {sel.size > 0 && <span className="ml-1.5 font-normal text-accent-fg">· {sel.size} ausgewählt</span>}
        </span>
        <span className="mx-1 hidden h-5 w-px bg-line sm:block" aria-hidden />
        <button type="button" className="tool-btn" onClick={() => setSel(sel.size === pages.length ? new Set() : new Set(pages.map((p) => p.uid)))} title="Alle auswählen (Strg+A)">
          {sel.size === pages.length && pages.length ? <CheckSquare className="h-4 w-4" aria-hidden /> : <Square className="h-4 w-4" aria-hidden />}
          <span className="hidden sm:inline">Alle</span>
        </button>
        <button type="button" className="tool-btn" disabled={!sel.size} onClick={() => rotate(270)} title="Links drehen (Umschalt+R)">
          <RotateCcw className="h-4 w-4" aria-hidden />
        </button>
        <button type="button" className="tool-btn" disabled={!sel.size} onClick={() => rotate(90)} title="Rechts drehen (R)">
          <RotateCw className="h-4 w-4" aria-hidden />
        </button>
        <button type="button" className="tool-btn" disabled={!sel.size} onClick={() => duplicate()} title="Duplizieren (Strg+D)">
          <Copy className="h-4 w-4" aria-hidden /> <span className="hidden sm:inline">Duplizieren</span>
        </button>
        <button type="button" className="tool-btn hover:!text-err" disabled={!sel.size} onClick={() => remove()} title="Löschen (Entf)">
          <Trash2 className="h-4 w-4" aria-hidden /> <span className="hidden sm:inline">Löschen</span>
        </button>
        <span className="mx-1 h-5 w-px bg-line" aria-hidden />
        <button type="button" className="tool-btn" onClick={reverse} title="Reihenfolge umkehren">
          <ArrowDownUp className="h-4 w-4" aria-hidden />
        </button>
        <button type="button" className="tool-btn" onClick={resetOrder} title="Ursprüngliche Reihenfolge">
          1-2-3
        </button>
        <span className="ml-auto" />
        <button type="button" className="tool-btn" disabled={!past.length} onClick={undo} title="Rückgängig (Strg+Z)">
          <Undo2 className="h-4 w-4" aria-hidden />
        </button>
        <button type="button" className="tool-btn" disabled={!future.length} onClick={redo} title="Wiederholen (Strg+Umschalt+Z)">
          <Redo2 className="h-4 w-4" aria-hidden />
        </button>
      </div>

      {files.length > 1 && (
        <ul className="flex flex-wrap gap-2 text-xs" aria-label="Dateien">
          {files.map((f) => (
            <li key={f.key} className="flex items-center gap-1.5 rounded-full border border-line bg-surface-2 px-2.5 py-1">
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: colorOf[f.key] }} aria-hidden />
              <span className="max-w-48 truncate">{f.name}</span>
            </li>
          ))}
        </ul>
      )}

      {failed.map((f) => {
        const st = previews[f.key] as { error: string; code: string };
        const needsPw = st.code === "password_required" || st.code === "wrong_password";
        return (
          <div key={f.key} className="space-y-2">
            <Notice tone="error">
              {f.name}: {st.error}
            </Notice>
            {needsPw && (
              <div className="flex flex-wrap gap-2">
                <input type="password" autoComplete="off" className={`${inputClass} max-w-64`} placeholder="PDF-Passwort" aria-label={`Passwort für ${f.name}`} value={pw[f.key] ?? ""} onChange={(e) => setPw((x) => ({ ...x, [f.key]: e.target.value }))} />
                <Button
                  onClick={() => {
                    setPreviews((x) => {
                      const n = { ...x };
                      delete n[f.key];
                      return n;
                    });
                    load(f, pw[f.key]);
                  }}
                >
                  Entsperren
                </Button>
              </div>
            )}
          </div>
        );
      })}

      {pending.length > 0 && (
        <div className="flex items-center gap-2 text-sm text-muted">
          <Loader2 className="h-4 w-4 animate-spin text-accent-fg" aria-hidden /> Seiten werden gerendert …
        </div>
      )}

      <DndContext sensors={sensors} collisionDetection={closestCenter} {...dnd.handlers} onDragEnd={onDragEnd}>
        <SortableContext items={pages.map((p) => p.uid)} strategy={staticStrategy}>
          <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5" onClick={(e) => e.target === e.currentTarget && setSel(new Set())}>
            {pages.map((p, i) => (
              <PageCard
                key={p.uid}
                p={p}
                index={i}
                thumb={thumb(p)}
                color={files.length > 1 ? colorOf[p.file] : null}
                selected={sel.has(p.uid)}
                onClick={(e) => click(e, p.uid)}
                onMenu={(x, y) => setMenu({ x, y, uid: p.uid })}
                onRotate={(d) => rotate(d, p.uid)}
                onDelete={() => remove(p.uid)}
                onZoom={() => setZoom(p.uid)}
                marker={dnd.markerFor(p.uid)}
                dimmed={!!dragId && dragId !== p.uid && dragCount > 1 && sel.has(p.uid)}
              />
            ))}
          </ol>
        </SortableContext>
        {/* portaled: an animated (transformed) ancestor would otherwise offset the fixed overlay */}
        {typeof document !== "undefined" &&
          createPortal(
            <DragOverlay zIndex={60}>
              {dragPage ? (
                <div className="relative h-full w-full scale-95 cursor-grabbing rounded-xl border-2 border-accent-bright bg-surface-2 p-2 opacity-80 shadow-[var(--shadow-lift)]">
                  <PageImage src={thumb(dragPage)} rotate={dragPage.rotate} label={dragPage.page} />
                  {dragCount > 1 && <span className="absolute -right-2 -top-2 flex h-7 min-w-7 items-center justify-center rounded-full bg-accent-bright px-2 text-xs font-bold text-white shadow-lg">{dragCount}</span>}
                </div>
              ) : null}
            </DragOverlay>,
            document.body,
          )}
      </DndContext>

      {menu && menuPage && createPortal(
        <div role="menu" className="pop-in fixed z-50 min-w-48 overflow-hidden rounded-xl border border-line bg-surface p-1 shadow-[var(--shadow-lift)]" style={{ left: Math.min(menu.x, window.innerWidth - 210), top: Math.min(menu.y, window.innerHeight - 260) }} onPointerDown={(e) => e.stopPropagation()}>
          {[
            { icon: Maximize2, label: "Vergrössern", run: () => setZoom(menu.uid) },
            { icon: RotateCcw, label: "Links drehen", run: () => rotate(270, menu.uid) },
            { icon: RotateCw, label: "Rechts drehen", run: () => rotate(90, menu.uid) },
            { icon: Copy, label: "Duplizieren", run: () => duplicate(menu.uid) },
            { icon: Trash2, label: "Löschen", run: () => remove(menu.uid), danger: true },
          ].map((m) => (
            <button key={m.label} role="menuitem" type="button" className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-surface-3 ${m.danger ? "text-err" : ""}`} onClick={() => { m.run(); setMenu(null); }}>
              <m.icon className="h-4 w-4" aria-hidden /> {m.label}
              {sel.size > 1 && sel.has(menu.uid) && m.label !== "Vergrössern" && <span className="ml-auto text-xs text-subtle">{sel.size}×</span>}
            </button>
          ))}
        </div>,
        document.body,
      )}

      {zoom && zoomIdx >= 0 && createPortal(
        <div className="fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm" onClick={() => setZoom(null)} role="dialog" aria-modal="true" aria-label="Seitenansicht">
          <button type="button" className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20" aria-label="Schliessen" onClick={() => setZoom(null)}>
            <X className="h-5 w-5" aria-hidden />
          </button>
          <button type="button" disabled={zoomIdx === 0} className="absolute left-3 flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 disabled:opacity-30" aria-label="Vorherige Seite" onClick={(e) => { e.stopPropagation(); setZoom(pages[zoomIdx - 1].uid); }}>
            <ChevronLeft className="h-6 w-6" aria-hidden />
          </button>
          <div className="pop-in flex max-h-full flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
            <ZoomImage
              key={pages[zoomIdx].uid}
              low={thumb(pages[zoomIdx])}
              source={files.find((f) => f.key === pages[zoomIdx].file)?.ref ?? null}
              page={pages[zoomIdx].page}
              password={pw[pages[zoomIdx].file] || password || undefined}
              rotate={pages[zoomIdx].rotate}
              alt={`Seite ${zoomIdx + 1}`}
            />
            <span className="text-sm text-white/80">Position {zoomIdx + 1} von {pages.length} · Originalseite {pages[zoomIdx].page}</span>
          </div>
          <button type="button" disabled={zoomIdx === pages.length - 1} className="absolute right-3 flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20 disabled:opacity-30" aria-label="Nächste Seite" onClick={(e) => { e.stopPropagation(); setZoom(pages[zoomIdx + 1].uid); }}>
            <ChevronRight className="h-6 w-6" aria-hidden />
          </button>
        </div>,
        document.body,
      )}

      <div aria-live="polite" className="sr-only">
        {msg}
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <Button variant="primary" onClick={submit} disabled={busy || !pages.length || pending.length > 0}>
          <Play className="h-4 w-4" aria-hidden /> <span>Neue PDF erstellen</span>
        </Button>
        <p className="text-xs text-subtle">
          Tastatur: <span className="kbd">Strg</span>+<span className="kbd">Z</span> rückgängig · <span className="kbd">Entf</span> löschen · <span className="kbd">R</span> drehen · <span className="kbd">Strg</span>+<span className="kbd">D</span> duplizieren · Rechtsklick für Menü
        </p>
      </div>
    </div>
  );
}

function PageImage({ src, rotate, label }: { src: string | null; rotate: number; label: number }) {
  return (
    <div className="flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded-md bg-surface-3/50">
      {src ? (
        <img src={src} alt="" className="max-h-[92%] max-w-[92%] bg-white shadow-[0_4px_14px_-6px_rgb(0_0_0/0.6)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]" style={{ transform: `rotate(${rotate}deg)` }} draggable={false} loading="lazy" />
      ) : (
        <span className="text-sm text-subtle">Seite {label}</span>
      )}
    </div>
  );
}

function PageCard({ p, index, thumb, color, selected, onClick, onMenu, onRotate, onDelete, onZoom, marker, dimmed }: {
  p: Page; index: number; thumb: string | null; color: string | null; selected: boolean; marker: DropSide | null; dimmed: boolean;
  onClick: (e: React.MouseEvent) => void; onMenu: (x: number, y: number) => void; onRotate: (d: 90 | 270) => void; onDelete: () => void; onZoom: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: p.uid });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`group pop-in relative rounded-xl border bg-surface-2 p-2 transition-[border-color,box-shadow,opacity] ${isDragging || dimmed ? "opacity-30" : ""} ${selected ? "border-accent-bright shadow-[0_0_0_1px_var(--accent-bright),0_10px_30px_-12px_var(--accent-bright)]" : "border-line hover:border-line-strong"}`}
      onContextMenu={(e) => {
        e.preventDefault();
        onMenu(e.clientX, e.clientY);
      }}
    >
      <button
        type="button"
        className="block w-full cursor-grab touch-none rounded-md active:cursor-grabbing"
        aria-label={`Seite ${p.page}, Position ${index + 1}${selected ? ", ausgewählt" : ""}. Leertaste zum Verschieben.`}
        onClick={onClick}
        onDoubleClick={onZoom}
        {...attributes}
        {...listeners}
      >
        <PageImage src={thumb} rotate={p.rotate} label={p.page} />
      </button>
      <div className="mt-2 flex items-center gap-1.5">
        {color && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} aria-hidden />}
        <span className="font-mono text-[11px] font-semibold tabular-nums text-muted">{index + 1}</span>
        {p.page !== index + 1 && <span className="text-[10px] text-subtle">(S. {p.page})</span>}
        <div className="ml-auto flex opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
          <button type="button" className="rounded p-1 text-muted hover:bg-surface-3 hover:text-fg" aria-label={`Seite ${index + 1} nach links drehen`} onClick={() => onRotate(270)}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden />
          </button>
          <button type="button" className="rounded p-1 text-muted hover:bg-surface-3 hover:text-fg" aria-label={`Seite ${index + 1} nach rechts drehen`} onClick={() => onRotate(90)}>
            <RotateCw className="h-3.5 w-3.5" aria-hidden />
          </button>
          <button type="button" className="rounded p-1 text-muted hover:bg-surface-3 hover:text-err" aria-label={`Seite ${index + 1} löschen`} onClick={onDelete}>
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
          </button>
          <button type="button" className="rounded p-1 text-muted hover:bg-surface-3 hover:text-fg" aria-label={`Weitere Aktionen für Seite ${index + 1}`} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onMenu(r.left, r.bottom + 4); }}>
            <MoreHorizontal className="h-3.5 w-3.5" aria-hidden />
          </button>
        </div>
      </div>
      {marker && <span {...markerProps(marker, "x")} />}
      {selected && <span className="pointer-events-none absolute left-3 top-3 flex h-5 w-5 items-center justify-center rounded-full bg-accent-bright text-[10px] font-bold text-white">✓</span>}
      <button type="button" className="absolute right-3 top-3 hidden h-7 w-7 items-center justify-center rounded-md bg-black/60 text-white opacity-0 transition-opacity group-hover:opacity-100 sm:flex" aria-label={`Seite ${index + 1} vergrössern`} onClick={onZoom}>
        <Maximize2 className="h-3.5 w-3.5" aria-hidden />
      </button>
    </li>
  );
}

/**
 * Zoom view: shows the thumbnail at once and swaps in a high-resolution render of the page
 * (rendered by the worker on demand) as soon as it is ready.
 */
function ZoomImage({ low, source, page, password, rotate, alt }: { low: string | null; source: FileRef | null; page: number; password?: string; rotate: number; alt: string }) {
  const [hi, setHi] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!source) return;
    let alive = true;
    zoomedPage(source, page, password)
      .then((url) => alive && setHi(url))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [source, page, password]);
  const [ratio, setRatio] = useState(1 / Math.SQRT2); // width / height, A4 until known
  const sideways = rotate === 90 || rotate === 270;
  // fill the viewport (84 % height, 86 % width); a page turned sideways swaps its visual box
  const width = sideways ? `min(84dvh, calc(86vw * ${ratio}))` : `min(86vw, calc(84dvh * ${ratio}))`;
  const style = { width, aspectRatio: String(ratio), transform: `rotate(${rotate}deg)` };
  const measure = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const i = e.currentTarget;
    if (i.naturalWidth && i.naturalHeight) setRatio(i.naturalWidth / i.naturalHeight);
  };
  const cls = "bg-white object-contain shadow-2xl transition-[opacity,transform] duration-300 [grid-area:1/1]";
  return (
    <div className="relative grid place-items-center">
      {!ready && low && <img src={low} alt={alt} onLoad={measure} className={cls} style={style} />}
      {hi && (
        <img
          src={hi}
          alt={alt}
          decoding="async"
          onLoad={(e) => {
            measure(e);
            setReady(true);
          }}
          className={`${cls} ${ready ? "opacity-100" : "opacity-0"}`}
          style={style}
        />
      )}
      {!ready && !failed && (
        <span className="absolute bottom-3 rounded-full bg-black/60 px-3 py-1 text-xs text-white/90 backdrop-blur [grid-area:1/1]">Hohe Auflösung wird geladen …</span>
      )}
    </div>
  );
}
