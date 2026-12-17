# SwissHub Convert

Öffentlicher Datei-Converter für **convert.swisshub.gg**: Bilder, Audio, Video, Dokumente und PDF
umwandeln und komprimieren – ohne Konto, ohne Werbung, ohne Paywall.

- **Capability-Matrix** (`src/lib/capabilities.ts`): einzige Quelle für UI, API-Validierung und Tests.
  402 Formatkombinationen + 26 Bearbeitungen im gleichen Format, jede durch eine echte Pipeline
  gedeckt; fehlt einem Worker ein Werkzeug, werden betroffene Ziele automatisch ausgeblendet.
  Übersicht: [`docs/FORMATE.md`](docs/FORMATE.md) (`npm run matrix`).
- **Architektur**: Next.js 16 / React 19 / TypeScript, PostgreSQL (Aufträge, dauerhafte Queue,
  Einstellungen, Verlauf), isolierte Worker (FFmpeg, LibreOffice, libvips/sharp, libheif, pandoc,
  Ghostscript, qpdf, poppler, OCRmyPDF/Tesseract deu+eng, yt-dlp), Docker Compose, Caddy.
- **Deployment**: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)

## Funktionen

| Bereich | Umfang |
|---|---|
| Datenschutz | Ergebnisse werden direkt nach dem Download gelöscht, Originale sobald sie nicht mehr gebraucht werden; nie heruntergeladene Dateien nach 1 Stunde (einstellbar bis 24 h). Nach dem Löschen bleiben nur anonyme Statistikdaten ohne Dateinamen. |
| Vorschau & Editoren | Jede Datei wird direkt als Vorschau angezeigt (Bild, PDF-/Dokumentseiten, Video-Filmstreifen, Audio-Wellenform, Textauszug). Editoren per Drag-and-drop: Bild (Zuschnitt mit Griffen, Seitenverhältnis, drehen, spiegeln, Grösse), Video (Zuschnitt an der Zeitleiste, Ton entfernen), Audio (Wellenform mit Trimm, Ein-/Ausblenden, Lautstärke, Normalisieren), Audio-Editor (Clips am Cursor schneiden, Teile trimmen, duplizieren und per Drag-and-drop anordnen, Crossfade), PDF-Seiten (Seiten aus mehreren PDFs verschieben, drehen, duplizieren, löschen, Rückgängig, Kontextmenü) |
| Bilder | PNG, JPG, WebP, AVIF, GIF, HEIC/HEIF, TIFF, BMP, ICO, SVG (sicher gerastert, SVG→PDF als Vektor); skalieren, zuschneiden (Seitenverhältnis/Pixel), drehen, spiegeln, Qualität, Metadaten; Animation (GIF/WebP) und Transparenz erhalten wo möglich, sonst Hintergrundfarbe wählbar; Bilder→PDF mit Drag-and-drop-Reihenfolge |
| Audio | MP3, WAV, FLAC, AAC, M4A (AAC/ALAC), OGG, OPUS, AIFF, WMA; Bitrate, Abtastrate, Kanäle, Zuschnitt; Metadaten/Cover übernommen; ohne Neukodierung, wenn der Codec passt |
| Video | MP4, MOV, MKV, WebM, AVI, M4V, MPEG, TS; Container/Codec-Regeln mit Umpacken ohne Neukodierung, sonst H.264/AAC, VP9/Opus, Xvid/MP3, MPEG-2/MP2; Zuschnitt, Auflösung, Ton entfernen, Audio extrahieren, GIF, Einzelbild/Bildserie |
| Dokumente | DOC/DOCX/ODT/RTF/TXT/Markdown/HTML, XLS/XLSX/ODS/CSV (Trennzeichen, Codierung, Tabellenblatt), PPT/PPTX/ODP; PDF-Export, Folien als Bilder; Makros nie ausgeführt, keine externen Ressourcen |
| PDF | Zusammenfügen, Aufteilen (Seiten/Bereiche), Seiten auswählen/löschen/drehen/umsortieren (mit Vorschau), Komprimieren, PDF↔Bilder, Text, PDF→DOCX/ODT/RTF (Layout- oder Fliesstext-Modus), OCR Deutsch/Englisch (durchsuchbare PDF, TXT, DOCX); Passwort-PDFs nur mit Passwort, nie gespeichert |
| Komprimierung | Bilder, Audio, Video, PDF, DOCX/XLSX/PPTX/ODT/ODS/ODP; Presets «Beste Qualität» (Standard), «Ausgewogen», «Kleinste Datei»; verlustfrei zuerst, verlustbehaftete Schritte ausgewiesen; ehrliche Meldung ohne Ersparnis |
| Links | YouTube → MP4/MP3 (öffentliche Einzelvideos, beste Quellqualität), direkte HTTPS-Datei-Links mit SSRF-Schutz; eigener Worker-Container |
| Admin | `/admin`: Login, erzwungener Passwortwechsel, Rate-Limits, Übersicht (Speicher, Queue, Worker, Top-Umwandlungen), Datenschutz-Übersicht (Dateien auf dem Server, Löschungen, Notfall-Löschknopf), Aktivität pro Tag, häufigste Fehler, anonymer Verlauf ohne Zugriff auf Dateiinhalte, Löschen, Einstellungen (Aufbewahrung, Limits, Link-Downloads, Wartung) |

## Entwicklung

```bash
npm ci
cp .env.example .env.dev   # DATABASE_URL, APP_SECRET, STORAGE_DIR=./data/storage, TMP_DIR=./data/tmp, WORKER_QUEUES=main,fetch
set -a; . ./.env.dev; set +a
npm run migrate            # Schema + initialer Admin (Datei in SECRETS_DIR)
npm run dev                # UI/API auf :3000
npm run worker             # Worker (benötigt die Werkzeuge lokal)
```

## Tests

```bash
npm run fixtures                       # echte Beispieldateien aller Eingabeformate erzeugen
npm test                               # Vitest: repräsentative Konvertierungen + Funktionstests (Queue + Worker)
FULL_MATRIX=1 npx vitest run tests/conversions.test.ts   # jede Kombination der Matrix real konvertieren
npm run test:e2e                       # Playwright gegen laufende Instanz (BASE_URL)
```
