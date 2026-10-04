# Unterstützte Formate (generiert aus `src/lib/capabilities.ts`)

## Bilder

| Quelle | Ziele |
|---|---|
| PNG | JPG, WebP, AVIF, GIF, HEIC/HEIF, TIFF, BMP, ICO, PDF |
| JPG | PNG, WebP, AVIF, GIF, HEIC/HEIF, TIFF, BMP, ICO, PDF |
| WebP | PNG, JPG, AVIF, GIF, HEIC/HEIF, TIFF, BMP, ICO, PDF |
| AVIF | PNG, JPG, WebP, GIF, HEIC/HEIF, TIFF, BMP, ICO, PDF |
| GIF | PNG, JPG, WebP, AVIF, HEIC/HEIF, TIFF, BMP, ICO, PDF |
| HEIC/HEIF | PNG, JPG, WebP, AVIF, GIF, TIFF, BMP, ICO, PDF |
| TIFF | PNG, JPG, WebP, AVIF, GIF, HEIC/HEIF, BMP, ICO, PDF |
| BMP | PNG, JPG, WebP, AVIF, GIF, HEIC/HEIF, TIFF, ICO, PDF |
| ICO | PNG, JPG, WebP, AVIF, GIF, HEIC/HEIF, TIFF, BMP, PDF |
| SVG | PNG, JPG, WebP, AVIF, GIF, HEIC/HEIF, TIFF, BMP, ICO, PDF |

## Audio

| Quelle | Ziele |
|---|---|
| MP3 | WAV, FLAC, AAC, M4A, OGG, OPUS, AIFF, WMA |
| WAV | MP3, FLAC, AAC, M4A, OGG, OPUS, AIFF, WMA |
| FLAC | MP3, WAV, AAC, M4A, OGG, OPUS, AIFF, WMA |
| AAC | MP3, WAV, FLAC, M4A, OGG, OPUS, AIFF, WMA |
| M4A | MP3, WAV, FLAC, AAC, OGG, OPUS, AIFF, WMA |
| OGG (Vorbis) | MP3, WAV, FLAC, AAC, M4A, OPUS, AIFF, WMA |
| OPUS | MP3, WAV, FLAC, AAC, M4A, OGG, AIFF, WMA |
| AIFF | MP3, WAV, FLAC, AAC, M4A, OGG, OPUS, WMA |
| WMA | MP3, WAV, FLAC, AAC, M4A, OGG, OPUS, AIFF |

## Video

| Quelle | Ziele |
|---|---|
| MP4 | MOV, MKV, WebM, AVI, M4V, MPEG, TS, MP3, WAV, FLAC, AAC, M4A, OGG, OPUS, AIFF, WMA, GIF, JPG, PNG |
| MOV | MP4, MKV, WebM, AVI, M4V, MPEG, TS, MP3, WAV, FLAC, AAC, M4A, OGG, OPUS, AIFF, WMA, GIF, JPG, PNG |
| MKV | MP4, MOV, WebM, AVI, M4V, MPEG, TS, MP3, WAV, FLAC, AAC, M4A, OGG, OPUS, AIFF, WMA, GIF, JPG, PNG |
| WebM | MP4, MOV, MKV, AVI, M4V, MPEG, TS, MP3, WAV, FLAC, AAC, M4A, OGG, OPUS, AIFF, WMA, GIF, JPG, PNG |
| AVI | MP4, MOV, MKV, WebM, M4V, MPEG, TS, MP3, WAV, FLAC, AAC, M4A, OGG, OPUS, AIFF, WMA, GIF, JPG, PNG |
| M4V | MP4, MOV, MKV, WebM, AVI, MPEG, TS, MP3, WAV, FLAC, AAC, M4A, OGG, OPUS, AIFF, WMA, GIF, JPG, PNG |
| MPEG | MP4, MOV, MKV, WebM, AVI, M4V, TS, MP3, WAV, FLAC, AAC, M4A, OGG, OPUS, AIFF, WMA, GIF, JPG, PNG |
| TS | MP4, MOV, MKV, WebM, AVI, M4V, MPEG, MP3, WAV, FLAC, AAC, M4A, OGG, OPUS, AIFF, WMA, GIF, JPG, PNG |

## Dokumente

| Quelle | Ziele |
|---|---|
| DOC (Word 97–2003) | DOCX, ODT, RTF, TXT, Markdown, HTML, PDF |
| DOCX (Word) | DOC, ODT, RTF, TXT, Markdown, HTML, PDF |
| ODT | DOC, DOCX, RTF, TXT, Markdown, HTML, PDF |
| RTF | DOC, DOCX, ODT, TXT, Markdown, HTML, PDF |
| TXT | DOC, DOCX, ODT, RTF, Markdown, HTML, PDF |
| Markdown | DOC, DOCX, ODT, RTF, TXT, HTML, PDF |
| HTML | DOC, DOCX, ODT, RTF, TXT, Markdown, PDF |
| XLS (Excel 97–2003) | XLSX, ODS, CSV, PDF |
| XLSX (Excel) | XLS, ODS, CSV, PDF |
| ODS | XLS, XLSX, CSV, PDF |
| CSV | XLS, XLSX, ODS, PDF |
| PPT (PowerPoint 97–2003) | PPTX, ODP, PDF, PNG*, JPG* |
| PPTX (PowerPoint) | PPT, ODP, PDF, PNG*, JPG* |
| ODP | PPT, PPTX, PDF, PNG*, JPG* |

## PDF

| Quelle | Ziele |
|---|---|
| PDF | PNG*, JPG*, TIFF*, TXT, DOCX, ODT, RTF |

\* mehrere Seiten/Folien als ZIP

Gesamt: 402 Formatkombinationen + 26 Bearbeitungen im gleichen Format.

## Komprimierung

| Format | Verlustfrei | Verlustbehaftet |
|---|---|---|
| PNG | Verlustfreie Neukomprimierung (maximale Kompression). | Farbreduktion auf eine optimierte Palette (Quantisierung). |
| JPG | Verlustfreie Huffman-Optimierung (jpegtran), Metadaten bleiben. | Neukodierung mit mozjpeg in geringerer Qualität. |
| WebP | Verlustfreie Neukodierung, falls die Quelle verlustfrei ist. | Neukodierung mit geringerer Qualität. |
| AVIF | Keine verlustfreie Optimierung möglich. | Neukodierung mit geringerer Qualität. |
| GIF | Verlustfreie Optimierung (gifsicle -O3), Animation bleibt. | Farbreduktion und verlustbehaftete LZW-Optimierung. |
| TIFF | Verlustfreie Kompression (Deflate). | JPEG-Kompression innerhalb der TIFF-Datei. |
| HEIC/HEIF | Keine verlustfreie Optimierung möglich. | Neukodierung mit geringerer Qualität. |
| BMP | BMP kann nicht sinnvoll komprimiert werden (verlustfreie RLE nur für 8 bit). | – |
| MP3 | Entfernen eingebetteter Bild-Duplikate nicht nötig – Audio bleibt unverändert. | Neukodierung mit geringerer Bitrate. |
| WAV | WAV ist unkomprimiert und lässt sich verlustfrei nur als FLAC verkleinern (Option). | Reduktion auf 16 bit / 44,1 kHz. |
| FLAC | Neukodierung mit höchster FLAC-Kompressionsstufe (verlustfrei). | Reduktion auf 16 bit / 44,1 kHz (bleibt FLAC). |
| AAC | Keine verlustfreie Optimierung möglich. | Neukodierung mit geringerer Bitrate. |
| M4A | Umpacken mit optimierter Struktur. | Neukodierung mit geringerer Bitrate. |
| OGG (Vorbis) | Keine verlustfreie Optimierung möglich. | Neukodierung mit geringerer Qualität. |
| OPUS | Keine verlustfreie Optimierung möglich. | Neukodierung mit geringerer Bitrate. |
| AIFF | AIFF ist unkomprimiert; verlustfrei nur als FLAC verkleinerbar (Option). | Reduktion auf 16 bit / 44,1 kHz. |
| WMA | Keine verlustfreie Optimierung möglich. | Neukodierung mit geringerer Bitrate. |
| MP4 | Umpacken ohne Neukodierung (entfernt Overhead, Faststart). | Neukodierung (H.264/VP9) mit höherem CRF-Wert, optional geringerer Auflösung. |
| MOV | Umpacken ohne Neukodierung (entfernt Overhead, Faststart). | Neukodierung (H.264/VP9) mit höherem CRF-Wert, optional geringerer Auflösung. |
| MKV | Umpacken ohne Neukodierung (entfernt Overhead, Faststart). | Neukodierung (H.264/VP9) mit höherem CRF-Wert, optional geringerer Auflösung. |
| WebM | Umpacken ohne Neukodierung (entfernt Overhead, Faststart). | Neukodierung (H.264/VP9) mit höherem CRF-Wert, optional geringerer Auflösung. |
| AVI | Umpacken ohne Neukodierung (entfernt Overhead, Faststart). | Neukodierung (H.264/VP9) mit höherem CRF-Wert, optional geringerer Auflösung. |
| M4V | Umpacken ohne Neukodierung (entfernt Overhead, Faststart). | Neukodierung (H.264/VP9) mit höherem CRF-Wert, optional geringerer Auflösung. |
| MPEG | Umpacken ohne Neukodierung (entfernt Overhead, Faststart). | Neukodierung (H.264/VP9) mit höherem CRF-Wert, optional geringerer Auflösung. |
| TS | Umpacken ohne Neukodierung (entfernt Overhead, Faststart). | Neukodierung (H.264/VP9) mit höherem CRF-Wert, optional geringerer Auflösung. |
| PDF | Verlustfreie Struktur-Optimierung (Objekt-Streams, Neukomprimierung). | Bilder werden neu abgetastet und als JPEG komprimiert (Ghostscript). |
| DOCX (Word) | ZIP-Container und PNG-Bilder werden verlustfrei neu komprimiert. | Eingebettete Bilder werden verkleinert/neu kodiert – Text, Formeln und Struktur bleiben unverändert. |
| XLSX (Excel) | ZIP-Container und PNG-Bilder werden verlustfrei neu komprimiert. | Eingebettete Bilder werden verkleinert/neu kodiert – Zellen, Formeln und Struktur bleiben unverändert. |
| PPTX (PowerPoint) | ZIP-Container und PNG-Bilder werden verlustfrei neu komprimiert. | Eingebettete Bilder werden verkleinert/neu kodiert – Folien und Struktur bleiben unverändert. |
| ODT | ZIP-Container und PNG-Bilder werden verlustfrei neu komprimiert. | Eingebettete Bilder werden verkleinert/neu kodiert – Inhalt bleibt unverändert. |
| ODS | ZIP-Container und PNG-Bilder werden verlustfrei neu komprimiert. | Eingebettete Bilder werden verkleinert/neu kodiert – Inhalt bleibt unverändert. |
| ODP | ZIP-Container und PNG-Bilder werden verlustfrei neu komprimiert. | Eingebettete Bilder werden verkleinert/neu kodiert – Inhalt bleibt unverändert. |
