"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlipHorizontal2, FlipVertical2, RotateCcw, RotateCw, Crop, Loader2, Lock, Unlock, Undo2 } from "lucide-react";
import type { FormatId } from "@/lib/capabilities";
import type { JobOptions } from "@/lib/options";
import { nativeImage, serverPreview, type FileRef } from "@/lib/preview";
import { useObjectUrl } from "../preview/FilePreview";
import { Notice } from "../ui";
import { EditorModal } from "./EditorModal";

export type ImageEdits = Pick<JobOptions, "rotate" | "flip" | "flop" | "crop" | "width" | "height" | "fit" | "enlarge">;

type Rot = 0 | 90 | 180 | 270;
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const ASPECTS: { id: string; label: string; r: number | null }[] = [
  { id: "free", label: "Frei", r: null },
  { id: "orig", label: "Original", r: -1 },
  { id: "1:1", label: "1:1", r: 1 },
  { id: "4:3", label: "4:3", r: 4 / 3 },
  { id: "3:2", label: "3:2", r: 3 / 2 },
  { id: "16:9", label: "16:9", r: 16 / 9 },
  { id: "9:16", label: "9:16", r: 9 / 16 },
  { id: "3:4", label: "3:4", r: 3 / 4 },
];

/** Loads the image (local or worker preview) and its real pixel size (after EXIF orientation). */
function useImage(file: File, format: FormatId, fileRef: FileRef) {
  const local = useObjectUrl(file);
  const [state, setState] = useState<{ img: HTMLImageElement; natW: number; natH: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const load = (src: string) =>
      new Promise<HTMLImageElement>((res, rej) => {
        const i = new Image();
        i.decoding = "async";
        i.onload = () => res(i);
        i.onerror = () => rej(new Error("decode"));
        i.src = src;
      });
    (async () => {
      if (local && nativeImage(format)) {
        try {
          const i = await load(local);
          if (live) setState({ img: i, natW: i.naturalWidth, natH: i.naturalHeight });
          return;
        } catch {
          /* fall through to the worker preview */
        }
      }
      const sp = await serverPreview(fileRef);
      const i = await load(sp.page(1));
      if (live) setState({ img: i, natW: Number(sp.info.width) || i.naturalWidth, natH: Number(sp.info.height) || i.naturalHeight });
    })().catch((e: Error) => live && setError(e.message === "decode" ? "Das Bild kann nicht angezeigt werden." : e.message));
    return () => {
      live = false;
    };
  }, [local, format, fileRef]);
  return { state, error };
}

export function ImageEditor({ file, format, fileRef, initial, onApply, onClose }: { file: File; format: FormatId; fileRef: FileRef; initial: ImageEdits; onApply: (e: ImageEdits) => void; onClose: () => void }) {
  const { state, error } = useImage(file, format, fileRef);
  return (
    <EditorModal title="Bild bearbeiten" subtitle={file.name} onClose={onClose}>
      {error ? (
        <div className="p-5">
          <Notice tone="error">{error}</Notice>
        </div>
      ) : !state ? (
        <div className="flex h-80 flex-col items-center justify-center gap-2 text-sm text-muted">
          <Loader2 className="h-6 w-6 animate-spin text-accent-fg" aria-hidden />
          Bild wird geladen …
        </div>
      ) : (
        <ImageBody {...state} initial={initial} onApply={onApply} onClose={onClose} />
      )}
    </EditorModal>
  );
}

function ImageBody({ img, natW, natH, initial, onApply, onClose }: { img: HTMLImageElement; natW: number; natH: number; initial: ImageEdits; onApply: (e: ImageEdits) => void; onClose: () => void }) {
  const [rot, setRot] = useState<Rot>((initial.rotate ?? 0) as Rot);
  const [flip, setFlip] = useState(!!initial.flip);
  const [flop, setFlop] = useState(!!initial.flop);
  const outW = rot % 180 ? natH : natW;
  const outH = rot % 180 ? natW : natH;
  const [crop, setCrop] = useState<Rect | null>(initial.crop ? { x: initial.crop.left, y: initial.crop.top, w: initial.crop.width, h: initial.crop.height } : null);
  const [aspect, setAspect] = useState("free");
  const [resizeW, setResizeW] = useState<number | "">(initial.width ?? "");
  const [resizeH, setResizeH] = useState<number | "">(initial.height ?? "");
  const [lockRatio, setLockRatio] = useState(true);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [disp, setDisp] = useState({ w: 0, h: 0 });

  const ratio = (): number | null => {
    const a = ASPECTS.find((x) => x.id === aspect)!;
    return a.r === -1 ? outW / outH : a.r;
  };

  // draw rotated/flipped image scaled into the stage
  const draw = useCallback(() => {
    const c = canvas.current;
    const s = stage.current;
    if (!c || !s) return;
    const maxW = s.clientWidth;
    const maxH = Math.max(220, Math.min(window.innerHeight * 0.55, 620));
    const k = Math.min(maxW / outW, maxH / outH, 1.5);
    const w = Math.max(1, Math.round(outW * k));
    const h = Math.max(1, Math.round(outH * k));
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    c.style.width = `${w}px`;
    c.style.height = `${h}px`;
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    g.translate(w / 2, h / 2);
    g.scale(flop ? -1 : 1, flip ? -1 : 1);
    g.rotate((rot * Math.PI) / 180);
    const dw = rot % 180 ? h : w;
    const dh = rot % 180 ? w : h;
    g.imageSmoothingQuality = "high";
    g.drawImage(img, -dw / 2, -dh / 2, dw, dh);
    setDisp({ w, h });
  }, [img, rot, flip, flop, outW, outH]);

  useEffect(() => {
    draw();
    const ro = new ResizeObserver(draw);
    if (stage.current) ro.observe(stage.current);
    return () => ro.disconnect();
  }, [draw]);

  const k = disp.w ? disp.w / outW : 1;
  const clampRect = (r: Rect): Rect => {
    const w = Math.max(1, Math.min(outW, r.w));
    const h = Math.max(1, Math.min(outH, r.h));
    return { x: Math.max(0, Math.min(outW - w, r.x)), y: Math.max(0, Math.min(outH - h, r.y)), w, h };
  };

  const applyAspect = (id: string) => {
    setAspect(id);
    const a = ASPECTS.find((x) => x.id === id)!;
    const r = a.r === -1 ? outW / outH : a.r;
    if (!r) return;
    let w = outW;
    let h = w / r;
    if (h > outH) {
      h = outH;
      w = h * r;
    }
    setCrop(clampRect({ x: (outW - w) / 2, y: (outH - h) / 2, w, h }));
  };

  const transform = (fn: () => void) => {
    fn();
    setCrop(null);
    setAspect("free");
  };

  // pointer interaction on the crop overlay (coordinates in output pixels)
  const pointer = (mode: string, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const el = stage.current!.querySelector("canvas")!.getBoundingClientRect();
    const toPx = (cx: number, cy: number) => ({ x: Math.min(outW, Math.max(0, (cx - el.left) / k)), y: Math.min(outH, Math.max(0, (cy - el.top) / k)) });
    const p0 = toPx(e.clientX, e.clientY);
    const r0 = crop ?? { x: p0.x, y: p0.y, w: 0, h: 0 };
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    const ar = ratio();
    const move = (ev: PointerEvent) => {
      const p = toPx(ev.clientX, ev.clientY);
      const dx = p.x - p0.x;
      const dy = p.y - p0.y;
      let r: Rect;
      if (mode === "move") r = { ...r0, x: r0.x + dx, y: r0.y + dy };
      else if (mode === "new") {
        let w = Math.abs(dx);
        let h = Math.abs(dy);
        if (ar) h = w / ar;
        r = { x: dx < 0 ? p0.x - w : p0.x, y: dy < 0 ? p0.y - h : p0.y, w, h };
      } else {
        let { x, y, w, h } = r0;
        if (mode.includes("e")) w = r0.w + dx;
        if (mode.includes("s")) h = r0.h + dy;
        if (mode.includes("w")) {
          w = r0.w - dx;
          x = r0.x + dx;
        }
        if (mode.includes("n")) {
          h = r0.h - dy;
          y = r0.y + dy;
        }
        if (ar) {
          if (mode === "n" || mode === "s") w = h * ar;
          else h = w / ar;
          if (mode.includes("n")) y = r0.y + r0.h - h;
          if (mode.includes("w")) x = r0.x + r0.w - w;
        }
        r = { x, y, w: Math.max(4, w), h: Math.max(4, h) };
      }
      setCrop(clampRect(r));
    };
    const up = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      setCrop((c) => (c && (c.w < 4 || c.h < 4) ? null : c));
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (!crop) return;
    const d = e.shiftKey ? 10 : 1;
    const m: Record<string, [number, number]> = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] };
    const v = m[e.key];
    if (!v) return;
    e.preventDefault();
    setCrop(clampRect({ ...crop, x: crop.x + v[0], y: crop.y + v[1] }));
  };

  const cr = crop ? { left: Math.round(crop.x), top: Math.round(crop.y), width: Math.round(crop.w), height: Math.round(crop.h) } : null;
  const baseW = cr?.width ?? outW;
  const baseH = cr?.height ?? outH;
  const setW = (v: number | "") => {
    setResizeW(v);
    if (lockRatio) setResizeH(v === "" ? "" : Math.max(1, Math.round((v * baseH) / baseW)));
  };
  const setH = (v: number | "") => {
    setResizeH(v);
    if (lockRatio) setResizeW(v === "" ? "" : Math.max(1, Math.round((v * baseW) / baseH)));
  };
  const finalW = resizeW || baseW;
  const finalH = resizeH || (resizeW ? Math.round((Number(resizeW) * baseH) / baseW) : baseH);

  const handles = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];
  const hpos: Record<string, string> = {
    n: "left-1/2 top-0 -translate-x-1/2 -translate-y-1/2 cursor-ns-resize",
    s: "left-1/2 bottom-0 -translate-x-1/2 translate-y-1/2 cursor-ns-resize",
    e: "right-0 top-1/2 translate-x-1/2 -translate-y-1/2 cursor-ew-resize",
    w: "left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize",
    ne: "right-0 top-0 translate-x-1/2 -translate-y-1/2 cursor-nesw-resize",
    nw: "left-0 top-0 -translate-x-1/2 -translate-y-1/2 cursor-nwse-resize",
    se: "right-0 bottom-0 translate-x-1/2 translate-y-1/2 cursor-nwse-resize",
    sw: "left-0 bottom-0 -translate-x-1/2 translate-y-1/2 cursor-nesw-resize",
  };

  return (
    <>
      <div className="grid gap-0 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="border-b border-line p-4 lg:border-b-0 lg:border-r sm:p-5">
          <div className="mb-3 flex flex-wrap items-center gap-1">
            <button type="button" className="tool-btn" onClick={() => transform(() => setRot((((rot + 270) % 360) as Rot)))} title="Nach links drehen">
              <RotateCcw className="h-4 w-4" aria-hidden /> 90°
            </button>
            <button type="button" className="tool-btn" onClick={() => transform(() => setRot((((rot + 90) % 360) as Rot)))} title="Nach rechts drehen">
              <RotateCw className="h-4 w-4" aria-hidden /> 90°
            </button>
            <button type="button" className="tool-btn" aria-pressed={flop} onClick={() => transform(() => setFlop(!flop))} title="Horizontal spiegeln">
              <FlipHorizontal2 className="h-4 w-4" aria-hidden /> Spiegeln
            </button>
            <button type="button" className="tool-btn" aria-pressed={flip} onClick={() => transform(() => setFlip(!flip))} title="Vertikal spiegeln">
              <FlipVertical2 className="h-4 w-4" aria-hidden /> Kippen
            </button>
            <span className="mx-1 h-5 w-px bg-line" aria-hidden />
            <button type="button" className="tool-btn" disabled={!crop} onClick={() => { setCrop(null); setAspect("free"); }}>
              <Undo2 className="h-4 w-4" aria-hidden /> Zuschnitt entfernen
            </button>
          </div>
          <div ref={stage} className="checker-dark relative flex min-h-56 items-center justify-center overflow-hidden rounded-xl border border-line p-3" tabIndex={0} onKeyDown={onKey} aria-label="Bildfläche. Ziehen, um einen Zuschnitt aufzuziehen; Pfeiltasten verschieben den Zuschnitt.">
            <div className="relative touch-none" style={{ width: disp.w, height: disp.h }} onPointerDown={(e) => pointer("new", e)}>
              <canvas ref={canvas} className="block cursor-crosshair" />
              {crop && (
                <div
                  className="absolute cursor-move border-2 border-white shadow-[0_0_0_9999px_rgb(0_0_0/0.55)]"
                  style={{ left: crop.x * k, top: crop.y * k, width: crop.w * k, height: crop.h * k }}
                  onPointerDown={(e) => pointer("move", e)}
                >
                  <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
                    {Array.from({ length: 9 }, (_, i) => (
                      <span key={i} className="border border-white/25" />
                    ))}
                  </div>
                  {handles.map((h) => (
                    <span key={h} onPointerDown={(e) => pointer(h, e)} className={`absolute h-3.5 w-3.5 rounded-sm border-2 border-white bg-accent-bright ${hpos[h]}`} />
                  ))}
                  <span className="pointer-events-none absolute -top-7 left-0 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[10px] text-white">
                    {Math.round(crop.w)}×{Math.round(crop.h)}
                  </span>
                </div>
              )}
            </div>
          </div>
          <p className="mt-2 text-xs text-subtle">Auf dem Bild ziehen, um einen Ausschnitt zu wählen. Ecken und Kanten ziehen zum Anpassen, Pfeiltasten zum Verschieben.</p>
        </div>

        <div className="space-y-5 p-4 sm:p-5">
          <div>
            <h3 className="meta mb-2 flex items-center gap-1.5">
              <Crop className="h-3.5 w-3.5" aria-hidden /> Seitenverhältnis
            </h3>
            <div className="grid grid-cols-4 gap-1.5">
              {ASPECTS.map((a) => (
                <button key={a.id} type="button" onClick={() => (a.r ? applyAspect(a.id) : setAspect("free"))} aria-pressed={aspect === a.id} className={`rounded-md border px-1 py-1.5 text-xs font-semibold transition-colors ${aspect === a.id ? "border-accent/60 bg-accent-soft text-accent-fg" : "border-line text-muted hover:border-line-strong hover:text-fg"}`}>
                  {a.label}
                </button>
              ))}
            </div>
          </div>
          <div>
            <h3 className="meta mb-2">Grösse (Pixel)</h3>
            <div className="flex items-center gap-2">
              <input aria-label="Breite" inputMode="numeric" placeholder={String(baseW)} value={resizeW} onChange={(e) => setW(e.target.value ? Math.min(20000, Math.max(1, Number(e.target.value.replace(/\D/g, "")) || 1)) : "")} className="h-9 w-full rounded-lg border border-line bg-void px-2.5 text-sm tabular-nums focus:border-accent-fg focus:outline-none" />
              <button type="button" className="tool-btn shrink-0" aria-pressed={lockRatio} onClick={() => setLockRatio(!lockRatio)} title="Seitenverhältnis beibehalten">
                {lockRatio ? <Lock className="h-4 w-4" aria-hidden /> : <Unlock className="h-4 w-4" aria-hidden />}
              </button>
              <input aria-label="Höhe" inputMode="numeric" placeholder={String(baseH)} value={resizeH} onChange={(e) => setH(e.target.value ? Math.min(20000, Math.max(1, Number(e.target.value.replace(/\D/g, "")) || 1)) : "")} className="h-9 w-full rounded-lg border border-line bg-void px-2.5 text-sm tabular-nums focus:border-accent-fg focus:outline-none" />
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[25, 50, 75].map((p) => (
                <button key={p} type="button" className="tool-btn border border-line" onClick={() => { setResizeW(Math.max(1, Math.round((baseW * p) / 100))); setResizeH(Math.max(1, Math.round((baseH * p) / 100))); }}>
                  {p} %
                </button>
              ))}
              <button type="button" className="tool-btn border border-line" onClick={() => { setResizeW(""); setResizeH(""); }}>
                Original
              </button>
            </div>
          </div>
          <dl className="space-y-1 rounded-lg border border-line bg-void p-3 text-xs">
            <div className="flex justify-between"><dt className="text-subtle">Original</dt><dd className="font-mono tabular-nums">{natW}×{natH}</dd></div>
            {cr && <div className="flex justify-between"><dt className="text-subtle">Zuschnitt</dt><dd className="font-mono tabular-nums">{cr.width}×{cr.height}</dd></div>}
            <div className="flex justify-between font-semibold"><dt className="text-subtle">Ergebnis</dt><dd className="font-mono tabular-nums text-fg">{finalW}×{finalH}</dd></div>
          </dl>
        </div>
      </div>
      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface-2/80 px-4 py-3 backdrop-blur sm:px-5">
        <button type="button" className="tool-btn mr-auto" onClick={() => { setRot(0); setFlip(false); setFlop(false); setCrop(null); setAspect("free"); setResizeW(""); setResizeH(""); }}>
          <Undo2 className="h-4 w-4" aria-hidden /> Alles zurücksetzen
        </button>
        <button type="button" className="btn-secondary h-10 rounded-lg px-4 text-sm font-semibold" onClick={onClose}>
          Abbrechen
        </button>
        <button
          type="button"
          className="btn-primary h-10 rounded-lg px-4 text-sm font-semibold"
          onClick={() =>
            onApply({
              rotate: rot || undefined,
              flip: flip || undefined,
              flop: flop || undefined,
              crop: cr && (cr.width < outW || cr.height < outH) ? cr : undefined,
              width: resizeW ? Number(resizeW) : undefined,
              height: resizeH ? Number(resizeH) : undefined,
              fit: resizeW && resizeH && !lockRatio ? "fill" : undefined,
              enlarge: finalW > baseW || finalH > baseH || undefined,
            })
          }
        >
          <span>Übernehmen</span>
        </button>
      </div>
    </>
  );
}
