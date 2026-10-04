"use client";
import { useEffect, useId, useState } from "react";
import { COMPRESS_PRESETS, FORMATS, type FormatId } from "@/lib/capabilities";
import { CSV_ENCODINGS, parseTime, type JobOptions } from "@/lib/options";
import type { ToolDef } from "@/lib/tools";
import { Field, inputClass } from "./ui";
import { formatSeconds } from "@/lib/client";

export interface OptionsContext {
  tool: ToolDef;
  sources: FormatId[];
  targets: FormatId[];
  sheets?: string[];
}

type Set = (patch: Partial<JobOptions>) => void;

function num(v: string): number | undefined {
  if (v.trim() === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : undefined;
}

function TimeInput({ id, value, onChange, placeholder }: { id: string; value: number | undefined; onChange: (v: number | undefined) => void; placeholder: string }) {
  const [text, setText] = useState(value === undefined ? "" : formatSeconds(value));
  const [bad, setBad] = useState(false);
  useEffect(() => {
    if (value === undefined && text !== "" && !bad) setText("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input
      id={id}
      className={`${inputClass} ${bad ? "border-err" : ""}`}
      inputMode="decimal"
      placeholder={placeholder}
      value={text}
      aria-invalid={bad}
      onChange={(e) => {
        setText(e.target.value);
        if (!e.target.value.trim()) {
          setBad(false);
          onChange(undefined);
          return;
        }
        const t = parseTime(e.target.value);
        setBad(t === null);
        if (t !== null) onChange(t);
      }}
    />
  );
}

function Check({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  const id = useId();
  return (
    <div className="flex items-start gap-2.5">
      <input id={id} type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <label htmlFor={id} className="text-sm">
        {label}
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </label>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-3">
      <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{title}</legend>
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

export function CompressPresets({ value, onChange }: { value: JobOptions["preset"]; onChange: (v: NonNullable<JobOptions["preset"]>) => void }) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label="Komprimierungsstufe" className="grid gap-2 sm:grid-cols-3">
      {COMPRESS_PRESETS.map((p) => {
        const active = (value ?? "best") === p.id;
        return (
          <label
            key={p.id}
            className={`cursor-pointer rounded-xl border p-3 text-sm transition-colors ${active ? "border-accent-fg bg-accent-soft" : "border-line bg-surface hover:bg-surface-2"}`}
          >
            <input type="radio" name={name} className="sr-only" checked={active} onChange={() => onChange(p.id)} />
            <span className="block font-medium">{p.label}</span>
            <span className="mt-1 block text-xs text-muted">{p.description}</span>
          </label>
        );
      })}
    </div>
  );
}

export function OptionsPanel({ ctx, options, set, password, setPassword }: { ctx: OptionsContext; options: JobOptions; set: Set; password: string; setPassword: (s: string) => void }) {
  const id = useId();
  const { tool, sources, targets } = ctx;
  const cat = (f: FormatId) => FORMATS[f].category;
  const srcImage = sources.some((f) => cat(f) === "image");
  const srcAudio = sources.some((f) => cat(f) === "audio");
  const srcVideo = sources.some((f) => cat(f) === "video");
  const srcPdf = sources.includes("pdf");
  const tImage = targets.some((f) => cat(f) === "image");
  const tAudio = targets.some((f) => cat(f) === "audio");
  const tVideo = targets.some((f) => cat(f) === "video");
  const isConvert = tool.tool === "convert";
  const isCompress = tool.tool === "compress";

  const imageEdit = (isConvert && srcImage && (tImage || targets.includes("pdf"))) || tool.tool === "images_to_pdf";
  const lossyImageTarget = targets.some((f) => ["jpg", "webp", "avif", "heic"].includes(f));
  const alphaLoss = targets.some((f) => f === "jpg" || f === "bmp");
  const audioOpts = isConvert && (srcAudio || srcVideo) && tAudio;
  const lossyAudio = targets.some((f) => ["mp3", "aac", "m4a", "ogg", "opus", "wma"].includes(f));
  const gif = isConvert && srcVideo && targets.includes("gif");
  const frames = isConvert && srcVideo && targets.some((f) => f === "jpg" || f === "png");
  const videoOpts = isConvert && srcVideo && tVideo;
  const csv = isConvert && (sources.includes("csv") || targets.includes("csv"));
  const sheetPick = isConvert && targets.includes("csv") && sources.some((f) => f !== "csv");
  const renderDpi = isConvert && ((srcPdf && targets.some((f) => ["png", "jpg", "tiff"].includes(f))) || (sources.some((f) => FORMATS[f].family === "slides") && tImage));
  const pdfOffice = isConvert && srcPdf && targets.some((f) => ["docx", "odt", "rtf"].includes(f));
  const needsPassword = srcPdf || tool.tool === "pdf_merge" || tool.tool === "pdf_split" || tool.tool === "pdf_edit";

  const sections: React.ReactNode[] = [];

  if (imageEdit) {
    sections.push(
      <Section key="img" title="Bild bearbeiten">
        <Field label="Breite (px)" htmlFor={`${id}-w`}>
          <input id={`${id}-w`} className={inputClass} inputMode="numeric" placeholder="Original" value={options.width ?? ""} onChange={(e) => set({ width: num(e.target.value) })} />
        </Field>
        <Field label="Höhe (px)" htmlFor={`${id}-h`}>
          <input id={`${id}-h`} className={inputClass} inputMode="numeric" placeholder="Original" value={options.height ?? ""} onChange={(e) => set({ height: num(e.target.value) })} />
        </Field>
        <Field label="Einpassen" htmlFor={`${id}-fit`} hint="Bei Breite und Höhe: wie das Bild eingepasst wird.">
          <select id={`${id}-fit`} className={inputClass} value={options.fit ?? "inside"} onChange={(e) => set({ fit: e.target.value as JobOptions["fit"] })}>
            <option value="inside">Seitenverhältnis behalten</option>
            <option value="cover">Füllen und zuschneiden</option>
            <option value="fill">Strecken</option>
          </select>
        </Field>
        <Field label="Zuschneiden auf Seitenverhältnis" htmlFor={`${id}-asp`}>
          <select id={`${id}-asp`} className={inputClass} value={options.aspect ?? ""} onChange={(e) => set({ aspect: (e.target.value || undefined) as JobOptions["aspect"], crop: undefined })}>
            <option value="">Nicht zuschneiden</option>
            {["1:1", "4:3", "3:2", "16:9", "9:16", "3:4", "2:3"].map((a) => (
              <option key={a} value={a}>
                {a} (zentriert)
              </option>
            ))}
          </select>
        </Field>
        <Field label="Drehen" htmlFor={`${id}-rot`}>
          <select id={`${id}-rot`} className={inputClass} value={options.rotate ?? 0} onChange={(e) => set({ rotate: Number(e.target.value) as JobOptions["rotate"] })}>
            <option value={0}>Nicht drehen</option>
            <option value={90}>90° im Uhrzeigersinn</option>
            <option value={180}>180°</option>
            <option value={270}>90° gegen den Uhrzeigersinn</option>
          </select>
        </Field>
        <div className="flex flex-col justify-end gap-2">
          <Check label="Horizontal spiegeln" checked={!!options.flop} onChange={(v) => set({ flop: v || undefined })} />
          <Check label="Vertikal spiegeln" checked={!!options.flip} onChange={(v) => set({ flip: v || undefined })} />
        </div>
        <Check label="Kleine Bilder vergrössern erlauben" checked={!!options.enlarge} onChange={(v) => set({ enlarge: v || undefined })} hint="Hochskalieren erzeugt keine zusätzlichen Details." />
        {tool.tool !== "images_to_pdf" && <Check label="Metadaten (EXIF, Farbprofil) behalten" checked={options.keepMetadata !== false} onChange={(v) => set({ keepMetadata: v ? undefined : false })} hint="Ausschalten entfernt z. B. GPS-Standortdaten." />}
        {alphaLoss && (
          <Field label="Hintergrundfarbe für transparente Bereiche" htmlFor={`${id}-bg`}>
            <div className="flex items-center gap-2">
              <input id={`${id}-bg`} type="color" className="h-10 w-14 cursor-pointer rounded-lg border border-line bg-surface" value={options.background ?? "#ffffff"} onChange={(e) => set({ background: e.target.value })} />
              <span className="text-sm text-muted">{options.background ?? "#ffffff"}</span>
            </div>
          </Field>
        )}
        {isConvert && lossyImageTarget && (
          <Field label={`Qualität: ${options.quality ?? "automatisch (hoch)"}`} htmlFor={`${id}-q`} hint="Standard: JPG 92, WebP 90, AVIF 70, HEIC 90.">
            <input id={`${id}-q`} type="range" min={40} max={100} value={options.quality ?? 90} onChange={(e) => set({ quality: Number(e.target.value) })} className="accent-[var(--accent)]" />
          </Field>
        )}
        {isConvert && targets.some((f) => f === "webp" || f === "avif") && (
          <Check label="Verlustfrei speichern (WebP/AVIF)" checked={!!options.lossless} onChange={(v) => set({ lossless: v || undefined })} hint="WebP wird bei verlustfreien Quellen automatisch verlustfrei gespeichert." />
        )}
      </Section>,
    );
  }

  if (tool.tool === "images_to_pdf" || (isConvert && srcImage && targets.includes("pdf"))) {
    sections.push(
      <Section key="pdfpage" title="PDF-Seiten">
        <Field label="Seitengrösse" htmlFor={`${id}-ps`}>
          <select id={`${id}-ps`} className={inputClass} value={options.pageSize ?? "image"} onChange={(e) => set({ pageSize: e.target.value as JobOptions["pageSize"] })}>
            <option value="image">Wie das Bild</option>
            <option value="a4">A4</option>
            <option value="letter">US Letter</option>
          </select>
        </Field>
        {(options.pageSize ?? "image") !== "image" && (
          <>
            <Field label="Ausrichtung" htmlFor={`${id}-or`}>
              <select id={`${id}-or`} className={inputClass} value={options.orientation ?? "auto"} onChange={(e) => set({ orientation: e.target.value as JobOptions["orientation"] })}>
                <option value="auto">Automatisch je Bild</option>
                <option value="portrait">Hochformat</option>
                <option value="landscape">Querformat</option>
              </select>
            </Field>
            <Field label="Rand (mm)" htmlFor={`${id}-mg`}>
              <input id={`${id}-mg`} className={inputClass} inputMode="numeric" value={options.margin ?? 10} onChange={(e) => set({ margin: num(e.target.value) })} />
            </Field>
          </>
        )}
      </Section>,
    );
  }

  const trimFields = (
    <>
      <Field label="Start" htmlFor={`${id}-ts`} hint="z. B. 0:30 oder 1:02:03">
        <TimeInput id={`${id}-ts`} value={options.trimStart} onChange={(v) => set({ trimStart: v })} placeholder="Anfang" />
      </Field>
      <Field label="Ende" htmlFor={`${id}-te`}>
        <TimeInput id={`${id}-te`} value={options.trimEnd} onChange={(v) => set({ trimEnd: v })} placeholder="Ende" />
      </Field>
    </>
  );

  if (audioOpts) {
    sections.push(
      <Section key="audio" title="Audio">
        {lossyAudio && (
          <Field label="Bitrate" htmlFor={`${id}-br`} hint="Standard: höchste sinnvolle Qualität.">
            <select id={`${id}-br`} className={inputClass} value={options.bitrate ?? ""} onChange={(e) => set({ bitrate: num(e.target.value) })}>
              <option value="">Automatisch (beste Qualität)</option>
              {[320, 256, 192, 160, 128, 96, 64].map((b) => (
                <option key={b} value={b}>
                  {b} kbit/s
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Abtastrate" htmlFor={`${id}-sr`}>
          <select id={`${id}-sr`} className={inputClass} value={options.sampleRate ?? ""} onChange={(e) => set({ sampleRate: num(e.target.value) as JobOptions["sampleRate"] })}>
            <option value="">Wie Original</option>
            {[48000, 44100, 32000, 22050, 16000].map((r) => (
              <option key={r} value={r}>
                {(r / 1000).toLocaleString("de-CH")} kHz
              </option>
            ))}
          </select>
        </Field>
        <Field label="Kanäle" htmlFor={`${id}-ch`}>
          <select id={`${id}-ch`} className={inputClass} value={options.channels ?? ""} onChange={(e) => set({ channels: num(e.target.value) as JobOptions["channels"] })}>
            <option value="">Wie Original</option>
            <option value={2}>Stereo</option>
            <option value={1}>Mono</option>
          </select>
        </Field>
        {targets.includes("m4a") && <Check label="M4A verlustfrei (ALAC)" checked={!!options.alac} onChange={(v) => set({ alac: v || undefined })} />}
        {trimFields}
      </Section>,
    );
  }

  if (videoOpts) {
    sections.push(
      <Section key="video" title="Video">
        {trimFields}
        <Field label="Auflösung" htmlFor={`${id}-vh`} hint="Nur verkleinern; erfordert Neukodierung.">
          <select id={`${id}-vh`} className={inputClass} value={options.videoHeight ?? ""} onChange={(e) => set({ videoHeight: num(e.target.value) as JobOptions["videoHeight"] })}>
            <option value="">Wie Original</option>
            {[2160, 1440, 1080, 720, 480, 360].map((h) => (
              <option key={h} value={h}>
                {h}p
              </option>
            ))}
          </select>
        </Field>
        <div className="flex flex-col justify-end gap-2">
          <Check label="Neu kodieren (exakter Schnitt)" checked={!!options.reencode} onChange={(v) => set({ reencode: v || undefined })} hint="Standard: ohne Neukodierung umpacken, wenn möglich." />
          <Check label="Ton entfernen" checked={!!options.mute} onChange={(v) => set({ mute: v || undefined })} />
        </div>
      </Section>,
    );
  }

  if (gif) {
    sections.push(
      <Section key="gif" title="GIF">
        {trimFields}
        <Field label="Bilder pro Sekunde" htmlFor={`${id}-fps`}>
          <select id={`${id}-fps`} className={inputClass} value={options.gifFps ?? 12} onChange={(e) => set({ gifFps: Number(e.target.value) })}>
            {[8, 10, 12, 15, 20, 25].map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Breite (px)" htmlFor={`${id}-gw`}>
          <select id={`${id}-gw`} className={inputClass} value={options.gifWidth ?? 480} onChange={(e) => set({ gifWidth: Number(e.target.value) })}>
            {[320, 480, 640, 800, 1024].map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>
        </Field>
      </Section>,
    );
  }

  if (frames) {
    sections.push(
      <Section key="frames" title="Einzelbilder">
        <Field label="Modus" htmlFor={`${id}-fm`}>
          <select id={`${id}-fm`} className={inputClass} value={options.frameMode ?? "single"} onChange={(e) => set({ frameMode: e.target.value as JobOptions["frameMode"] })}>
            <option value="single">Ein Bild zu einem Zeitpunkt</option>
            <option value="interval">Bildserie im Intervall (ZIP)</option>
          </select>
        </Field>
        {(options.frameMode ?? "single") === "single" ? (
          <Field label="Zeitpunkt" htmlFor={`${id}-ft`} hint="Standard: nach 1 Sekunde">
            <TimeInput id={`${id}-ft`} value={options.frameTime} onChange={(v) => set({ frameTime: v })} placeholder="0:01" />
          </Field>
        ) : (
          <>
            <Field label="Intervall (Sekunden)" htmlFor={`${id}-fi`}>
              <input id={`${id}-fi`} className={inputClass} inputMode="decimal" value={options.frameInterval ?? 1} onChange={(e) => set({ frameInterval: Number(e.target.value.replace(",", ".")) || undefined })} />
            </Field>
            {trimFields}
          </>
        )}
      </Section>,
    );
  }

  if (csv) {
    sections.push(
      <Section key="csv" title="CSV">
        <Field label="Trennzeichen" htmlFor={`${id}-del`} hint={sources.includes("csv") ? "Automatisch erkannt, falls nicht gewählt." : undefined}>
          <select id={`${id}-del`} className={inputClass} value={options.csvDelimiter ?? ""} onChange={(e) => set({ csvDelimiter: (e.target.value || undefined) as JobOptions["csvDelimiter"] })}>
            <option value="">{sources.includes("csv") ? "Automatisch" : "Komma (,)"}</option>
            <option value=",">Komma (,)</option>
            <option value=";">Semikolon (;)</option>
            <option value={"\t"}>Tabulator</option>
            <option value="|">Senkrechter Strich (|)</option>
          </select>
        </Field>
        <Field label="Zeichencodierung" htmlFor={`${id}-enc`} hint="Für Excel unter Windows ist oft Windows-1252 nötig.">
          <select id={`${id}-enc`} className={inputClass} value={options.csvEncoding ?? ""} onChange={(e) => set({ csvEncoding: (e.target.value || undefined) as JobOptions["csvEncoding"] })}>
            <option value="">{sources.includes("csv") ? "Automatisch" : "UTF-8"}</option>
            {Object.entries(CSV_ENCODINGS).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </Field>
        {sheetPick && (
          <Field label="Tabellenblatt" htmlFor={`${id}-sh`}>
            <select id={`${id}-sh`} className={inputClass} value={options.sheet ?? 1} onChange={(e) => set({ sheet: Number(e.target.value) })}>
              {(ctx.sheets?.length ? ctx.sheets : ["1", "2", "3", "4", "5"]).map((s, i) => (
                <option key={i} value={i + 1}>
                  {ctx.sheets?.length ? `${i + 1}: ${s}` : `Blatt ${s}`}
                </option>
              ))}
              <option value={0}>Alle Blätter (ZIP)</option>
            </select>
          </Field>
        )}
      </Section>,
    );
  }

  if (renderDpi) {
    sections.push(
      <Section key="dpi" title="Bildausgabe">
        <Field label="Auflösung" htmlFor={`${id}-dpi`}>
          <select id={`${id}-dpi`} className={inputClass} value={options.dpi ?? 150} onChange={(e) => set({ dpi: Number(e.target.value) })}>
            {[72, 100, 150, 200, 300, 600].map((d) => (
              <option key={d} value={d}>
                {d} dpi{d === 150 ? " (Standard)" : d === 300 ? " (Druck)" : ""}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Seiten" htmlFor={`${id}-pg`} hint="Leer = alle. Beispiel: 1-3, 5, 8-">
          <input id={`${id}-pg`} className={inputClass} placeholder="Alle Seiten" value={options.pages ?? ""} onChange={(e) => set({ pages: e.target.value || undefined })} />
        </Field>
      </Section>,
    );
  }

  if (pdfOffice) {
    sections.push(
      <Section key="pdfoffice" title="PDF zu Dokument">
        <Field label="Modus" htmlFor={`${id}-pm`}>
          <select id={`${id}-pm`} className={inputClass} value={options.pdfMode ?? "layout"} onChange={(e) => set({ pdfMode: e.target.value as JobOptions["pdfMode"] })}>
            <option value="layout">Layout nachbilden (Textrahmen)</option>
            <option value="text">Fliesstext (gut bearbeitbar)</option>
          </select>
        </Field>
        <div className="flex items-end">
          <Check label="Texterkennung (OCR) für gescannte Seiten" checked={!!options.ocr} onChange={(v) => set({ ocr: v || undefined })} hint="Deutsch und Englisch. Dauert länger." />
        </div>
      </Section>,
    );
  }

  if (tool.tool === "pdf_split") {
    sections.push(
      <Section key="split" title="Aufteilen">
        <Field label="Modus" htmlFor={`${id}-sm`}>
          <select id={`${id}-sm`} className={inputClass} value={options.splitMode ?? "each"} onChange={(e) => set({ splitMode: e.target.value as JobOptions["splitMode"] })}>
            <option value="each">Jede Seite einzeln</option>
            <option value="ranges">Nach Seitenbereichen</option>
          </select>
        </Field>
        {options.splitMode === "ranges" && (
          <Field label="Bereiche" htmlFor={`${id}-rg`} hint="Je Bereich eine PDF, getrennt mit Semikolon. Beispiel: 1-3; 4-6; 7-">
            <input id={`${id}-rg`} className={inputClass} placeholder="1-3; 4-" value={options.ranges ?? ""} onChange={(e) => set({ ranges: e.target.value || undefined })} />
          </Field>
        )}
      </Section>,
    );
  }

  if (tool.tool === "pdf_ocr") {
    const langs = options.ocrLanguages ?? ["deu", "eng"];
    const toggle = (l: "deu" | "eng", on: boolean) => {
      const next = on ? Array.from(new Set([...langs, l])) : langs.filter((x) => x !== l);
      if (next.length) set({ ocrLanguages: next as JobOptions["ocrLanguages"] });
    };
    sections.push(
      <Section key="ocr" title="Texterkennung">
        <Field label="Ergebnis" htmlFor={`${id}-oo`}>
          <select id={`${id}-oo`} className={inputClass} value={options.ocrOutput ?? "pdf"} onChange={(e) => set({ ocrOutput: e.target.value as JobOptions["ocrOutput"] })}>
            <option value="pdf">Durchsuchbare PDF</option>
            <option value="txt">Text (TXT)</option>
            <option value="docx">Word (DOCX, Fliesstext)</option>
          </select>
        </Field>
        <div className="flex flex-col justify-end gap-2">
          <Check label="Deutsch" checked={langs.includes("deu")} onChange={(v) => toggle("deu", v)} />
          <Check label="Englisch" checked={langs.includes("eng")} onChange={(v) => toggle("eng", v)} />
        </div>
        <Check label="Erkennung erzwingen" checked={!!options.ocrForce} onChange={(v) => set({ ocrForce: v || undefined })} hint="Auch Seiten, die bereits Text enthalten, werden neu gerastert und erkannt." />
      </Section>,
    );
  }

  if (isCompress) {
    const wav = sources.some((f) => f === "wav" || f === "aiff");
    sections.push(
      <Section key="cmp" title="Komprimierung">
        <Check label="Nur verlustfrei optimieren" checked={!!options.losslessOnly} onChange={(v) => set({ losslessOnly: v || undefined })} hint="Keine verlustbehafteten Schritte, auch wenn die Ersparnis gering ist." />
        {wav && <Check label="WAV/AIFF verlustfrei in FLAC umwandeln" checked={!!options.toFlac} onChange={(v) => set({ toFlac: v || undefined })} hint="Spart meist 40–60 % ohne Qualitätsverlust." />}
        {sources.some((f) => cat(f) === "video") && (
          <Field label="Maximale Auflösung" htmlFor={`${id}-cvh`} hint="Standard je Stufe: Original / 1080p / 720p">
            <select id={`${id}-cvh`} className={inputClass} value={options.videoHeight ?? ""} onChange={(e) => set({ videoHeight: num(e.target.value) as JobOptions["videoHeight"] })}>
              <option value="">Automatisch</option>
              {[1080, 720, 480, 360].map((h) => (
                <option key={h} value={h}>
                  {h}p
                </option>
              ))}
            </select>
          </Field>
        )}
      </Section>,
    );
  }

  if (needsPassword) {
    sections.push(
      <Section key="pw" title="Passwortgeschützte PDF">
        <Field label="PDF-Passwort (falls nötig)" htmlFor={`${id}-pw`} hint="Wird nur für diesen Auftrag verwendet, nie gespeichert oder protokolliert.">
          <input id={`${id}-pw`} type="password" autoComplete="off" className={inputClass} value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
      </Section>,
    );
  }

  if (!sections.length) return null;
  const openByDefault = !!tool.focus || isCompress || tool.tool === "pdf_ocr" || tool.tool === "pdf_split";
  return (
    <details className="group rounded-xl border border-line bg-surface" open={openByDefault}>
      <summary className="flex cursor-pointer list-none items-center justify-between rounded-xl px-4 py-3 text-sm font-medium hover:bg-surface-2">
        Erweiterte Einstellungen
        <span aria-hidden className="text-muted transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="space-y-6 border-t border-line px-4 py-4">{sections}</div>
    </details>
  );
}
