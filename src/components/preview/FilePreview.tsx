"use client";
/* eslint-disable @next/next/no-img-element */
import { useEffect, useMemo, useState } from "react";
import { FileText, Film, Music, FileQuestion, Loader2 } from "lucide-react";
import type { FormatId } from "@/lib/capabilities";
import { formatSeconds } from "@/lib/client";
import { nativeImage, peaksFor, previewKind, readTextHead, serverPreview, type FileRef, type Peaks, type ServerPreview } from "@/lib/preview";
import { Waveform } from "./Waveform";

/** Object URL for a local file, revoked on unmount. */
export function useObjectUrl(file: File | null | undefined): string | null {
  const url = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);
  return url;
}

/** Server preview for a file (null while loading or not needed). */
export function useServerPreview(ref: FileRef | undefined, enabled: boolean): { sp: ServerPreview | null; error: string | null } {
  const [sp, setSp] = useState<ServerPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!ref || !enabled) return;
    let live = true;
    setError(null);
    serverPreview(ref)
      .then((r) => live && setSp(r))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [ref?.id, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return { sp, error };
}

function Pending({ label }: { label: string }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-xs text-subtle">
      <Loader2 className="h-5 w-5 animate-spin text-accent-fg" aria-hidden />
      <span>{label}</span>
    </div>
  );
}

function Fallback({ icon: Icon, label }: { icon: typeof FileText; label: string }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-3 text-center text-xs text-subtle">
      <Icon className="h-7 w-7 text-muted" aria-hidden />
      <span className="line-clamp-2">{label}</span>
    </div>
  );
}

/**
 * Thumbnail of an uploaded (or uploading) file: the real content – image, first page, video frame,
 * waveform or the first lines of text – never just the file name.
 */
export function FilePreview({ file, format, fileRef, className = "" }: { file: File; format?: FormatId; fileRef?: FileRef; className?: string }) {
  const kind = previewKind(format);
  return (
    <div className={`relative overflow-hidden bg-void ${className}`}>
      {!format ? (
        <Pending label="Wird erkannt …" />
      ) : kind === "image" ? (
        <ImageThumb file={file} format={format} fileRef={fileRef} />
      ) : kind === "pages" ? (
        <PageThumb fileRef={fileRef} />
      ) : kind === "video" ? (
        <VideoThumb file={file} fileRef={fileRef} />
      ) : kind === "audio" ? (
        <AudioThumb file={file} fileRef={fileRef} />
      ) : kind === "text" ? (
        <TextThumb file={file} />
      ) : (
        <Fallback icon={FileQuestion} label="Keine Vorschau" />
      )}
    </div>
  );
}

function ImageThumb({ file, format, fileRef }: { file: File; format: FormatId; fileRef?: FileRef }) {
  const url = useObjectUrl(file);
  const [failed, setFailed] = useState(!nativeImage(format));
  const { sp, error } = useServerPreview(fileRef, failed);
  const src = !failed ? url : sp ? sp.page(1) : null;
  if (!src) return error ? <Fallback icon={FileQuestion} label={error} /> : <Pending label="Vorschau wird erstellt …" />;
  return (
    <div className="checker-dark flex h-full w-full items-center justify-center">
      <img src={src} alt="" className="fade-in max-h-full max-w-full object-contain" draggable={false} onError={() => setFailed(true)} />
    </div>
  );
}

function PageThumb({ fileRef }: { fileRef?: FileRef }) {
  const { sp, error } = useServerPreview(fileRef, true);
  if (error) return <Fallback icon={FileText} label={error} />;
  if (!sp) return <Pending label={fileRef ? "Seiten werden gerendert …" : "Wird hochgeladen …"} />;
  const pages = Number(sp.info.pages ?? 0);
  return (
    <div className="flex h-full w-full items-center justify-center bg-surface-3/40 p-3">
      <img src={sp.page(1)} alt="" className="fade-in max-h-full max-w-full rounded-sm bg-white object-contain shadow-[0_6px_18px_-8px_rgb(0_0_0/0.6)]" draggable={false} />
      {pages > 0 && <span className="absolute bottom-2 right-2 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-semibold text-white">{pages === 1 ? "1 Seite" : `${pages} Seiten`}</span>}
    </div>
  );
}

function VideoThumb({ file, fileRef }: { file: File; fileRef?: FileRef }) {
  const url = useObjectUrl(file);
  const [failed, setFailed] = useState(false);
  const [dur, setDur] = useState<number | null>(null);
  const { sp, error } = useServerPreview(fileRef, failed);
  if (!failed && url) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-black">
        <video src={`${url}#t=0.5`} muted playsInline preload="metadata" className="max-h-full max-w-full" onError={() => setFailed(true)} onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (!v.videoWidth) setFailed(true);
          else setDur(v.duration);
        }} />
        {dur !== null && Number.isFinite(dur) && <span className="absolute bottom-2 right-2 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-semibold text-white">{formatSeconds(dur)}</span>}
      </div>
    );
  }
  if (error) return <Fallback icon={Film} label={error} />;
  if (!sp) return <Pending label="Bilder werden gelesen …" />;
  const d = Number(sp.info.duration ?? 0);
  return (
    <div className="flex h-full w-full items-center justify-center bg-black">
      <img src={sp.page(Math.ceil(Number(sp.info.thumbs ?? 1) / 2))} alt="" className="fade-in max-h-full max-w-full object-contain" draggable={false} />
      {d > 0 && <span className="absolute bottom-2 right-2 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-semibold text-white">{formatSeconds(d)}</span>}
    </div>
  );
}

function AudioThumb({ file, fileRef }: { file: File; fileRef?: FileRef }) {
  const [peaks, setPeaks] = useState<Peaks | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!fileRef) return;
    let live = true;
    peaksFor(file, fileRef)
      .then((r) => live && setPeaks(r.peaks))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [file, fileRef?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <Fallback icon={Music} label={error} />;
  if (!peaks) return <Pending label={fileRef ? "Wellenform wird berechnet …" : "Wird hochgeladen …"} />;
  return (
    <div className="flex h-full w-full flex-col justify-center bg-gradient-to-b from-surface-2 to-void px-3">
      <Waveform peaks={peaks} height={64} className="fade-in" />
      <span className="absolute bottom-2 right-2 rounded-full bg-black/70 px-2 py-0.5 text-[10px] font-semibold text-white">{formatSeconds(peaks.duration)}</span>
    </div>
  );
}

function TextThumb({ file }: { file: File }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    readTextHead(file, 4096).then((r) => live && setText(r.text));
    return () => {
      live = false;
    };
  }, [file]);
  if (text === null) return <Pending label="Wird gelesen …" />;
  return (
    <pre className="fade-in h-full w-full overflow-hidden whitespace-pre-wrap break-words bg-surface p-3 font-mono text-[9.5px] leading-[1.45] text-muted [mask-image:linear-gradient(180deg,#000_70%,transparent)]">
      {text.slice(0, 1200)}
    </pre>
  );
}
