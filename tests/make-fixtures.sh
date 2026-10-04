#!/usr/bin/env bash
# Generates small but real sample files for every supported input format.
# Requires ffmpeg, ImageMagick (convert or magick), LibreOffice, heif-enc, qpdf.
set -euo pipefail
OUT="$(cd "$(dirname "$0")" && pwd)/fixtures/generated"
mkdir -p "$OUT"
cd "$OUT"
IM=$(command -v magick || command -v convert)
FF="ffmpeg -hide_banner -loglevel error -y"

# --- images (with transparency) ---
$FF -f lavfi -i "color=c=0x83060a@0.6:s=320x200,format=rgba" -vf "drawbox=x=40:y=40:w=120:h=80:color=white@1:t=fill" -frames:v 1 sample.png
$FF -f lavfi -i "testsrc=s=640x480" -frames:v 1 -q:v 3 sample.jpg
$FF -i sample.png -c:v libwebp -lossless 1 sample.webp
$FF -f lavfi -i "testsrc=s=160x120:r=5:d=2" -vf "split[a][b];[a]palettegen[p];[b][p]paletteuse" sample.gif
$FF -f lavfi -i "testsrc=s=160x120:r=5:d=2" -c:v libwebp -loop 0 animated.webp
$IM sample.png sample.tiff
$IM sample.jpg BMP3:sample.bmp
$IM sample.png -define icon:auto-resize=16,32,48 sample.ico
node -e "require('sharp')('sample.png').avif({quality:60}).toFile('sample.avif')"
if command -v heif-enc >/dev/null; then heif-enc -q 80 -o sample.heic sample.jpg >/dev/null; fi
cat > sample.svg <<'SVG'
<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="200" height="120" viewBox="0 0 200 120">
  <script>alert(1)</script>
  <rect width="200" height="120" rx="12" fill="#83060a"/>
  <image xlink:href="http://169.254.169.254/latest/meta-data" width="10" height="10"/>
  <text x="100" y="70" font-family="sans-serif" font-size="28" fill="#fff" text-anchor="middle">SwissHub</text>
</svg>
SVG

# --- audio ---
$FF -f lavfi -i "sine=frequency=440:duration=4" -f lavfi -i "sine=frequency=660:duration=4" -filter_complex amerge=inputs=2 -metadata title="Testton" -metadata artist="SwissHub" -ar 44100 sample.wav
$FF -i sample.wav -c:a libmp3lame -q:a 2 sample.mp3
$FF -i sample.wav -c:a flac sample.flac
$FF -i sample.wav -c:a aac -b:a 192k sample.m4a
$FF -i sample.wav -c:a aac -b:a 192k -f adts sample.aac
$FF -i sample.wav -c:a libvorbis -q:a 5 sample.ogg
$FF -i sample.wav -c:a libopus -b:a 128k sample.opus
$FF -i sample.wav -c:a pcm_s16be sample.aiff
$FF -i sample.wav -c:a wmav2 -b:a 128k sample.wma

# --- video ---
$FF -f lavfi -i "testsrc2=s=640x360:r=25:d=3" -f lavfi -i "sine=frequency=500:duration=3" -c:v libx264 -pix_fmt yuv420p -preset veryfast -c:a aac -shortest sample.mp4
$FF -i sample.mp4 -c copy sample.mov
$FF -i sample.mp4 -c copy sample.mkv
$FF -i sample.mp4 -c copy sample.m4v
$FF -i sample.mp4 -c copy -f mpegts sample.ts
$FF -i sample.mp4 -c:v libvpx-vp9 -b:v 300k -deadline realtime -cpu-used 8 -c:a libopus sample.webm
$FF -i sample.mp4 -c:v mpeg4 -q:v 5 -c:a libmp3lame sample.avi
$FF -i sample.mp4 -c:v mpeg2video -q:v 5 -c:a mp2 -f vob sample.mpeg

# --- documents ---
cat > sample.md <<'MD'
# Bericht Grüezi

Ein **fetter** Absatz mit *Kursivschrift* und einem [Link](https://swisshub.gg).

- Punkt eins
- Punkt zwei

| Kanton | Hauptort |
|--------|----------|
| Zürich | Zürich   |
| Bern   | Bern     |
MD
printf 'Grüezi mitenand\nZeile zwei mit Umlauten: äöü ÄÖÜ\n' > sample.txt
cat > sample.html <<'HTML'
<!DOCTYPE html><html><head><meta charset="utf-8"><title>Test</title><link rel="stylesheet" href="http://127.0.0.1:9/evil.css"></head>
<body><h1>Titel Grüezi</h1><p>Absatz mit <b>fett</b>.</p><img src="http://127.0.0.1:9/x.png"><table><tr><td>A</td><td>B</td></tr></table></body></html>
HTML
printf 'Name;Ort;Betrag\nMüller;Zürich;12,50\nKeller;Bern;7,00\n' > sample.csv
SOFF="soffice --headless --norestore -env:UserInstallation=file://$OUT/.lo-profile"
$SOFF --infilter="HTML (StarWriter)" --convert-to odt:writer8 sample.html >/dev/null 2>&1
$SOFF --convert-to "docx:MS Word 2007 XML" sample.odt >/dev/null 2>&1
$SOFF --convert-to "doc:MS Word 97" sample.odt >/dev/null 2>&1
$SOFF --convert-to "rtf:Rich Text Format" sample.odt >/dev/null 2>&1
$SOFF --infilter="Text - txt - csv (StarCalc):59,34,76,1" --convert-to xlsx sample.csv >/dev/null 2>&1
$SOFF --infilter="Text - txt - csv (StarCalc):59,34,76,1" --convert-to ods sample.csv >/dev/null 2>&1
$SOFF --infilter="Text - txt - csv (StarCalc):59,34,76,1" --convert-to xls sample.csv >/dev/null 2>&1
# presentation: build a 2-slide ODP via flat XML
cat > slides.fodp <<'FODP'
<?xml version="1.0" encoding="UTF-8"?>
<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:presentation="urn:oasis:names:tc:opendocument:xmlns:presentation:1.0" office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.presentation">
<office:body><office:presentation>
<draw:page draw:name="Folie1"><draw:frame svg:x="2cm" svg:y="2cm" svg:width="20cm" svg:height="3cm"><draw:text-box><text:p>Folie eins – SwissHub</text:p></draw:text-box></draw:frame></draw:page>
<draw:page draw:name="Folie2"><draw:frame svg:x="2cm" svg:y="2cm" svg:width="20cm" svg:height="3cm"><draw:text-box><text:p>Folie zwei</text:p></draw:text-box></draw:frame></draw:page>
</office:presentation></office:body></office:document>
FODP
$SOFF --convert-to odp slides.fodp >/dev/null 2>&1 && mv slides.odp sample.odp
$SOFF --convert-to pptx sample.odp >/dev/null 2>&1
$SOFF --convert-to ppt sample.odp >/dev/null 2>&1
rm -f slides.fodp
# pdf (3 pages) + scanned pdf + encrypted pdf
$IM -size 1240x1754 xc:white -font DejaVu-Sans -pointsize 48 -fill black -annotate +100+200 "Seite 1 Grüezi" p1.png 2>/dev/null || $IM -size 1240x1754 xc:white -pointsize 48 -annotate +100+200 "Seite 1" p1.png
$SOFF --convert-to pdf sample.docx >/dev/null 2>&1 && mv sample.pdf one.pdf
qpdf --empty --pages one.pdf one.pdf one.pdf -- sample.pdf
rm -f one.pdf
$IM -size 1240x1754 xc:white -font DejaVu-Sans -pointsize 60 -fill black -annotate +100+300 "Gescannter Text Hallo Welt" -annotate +100+500 "Zweite Zeile 2026" scan.png 2>/dev/null
$IM scan.png -density 150 -units PixelsPerInch scanned.pdf
qpdf --encrypt geheim geheim 256 -- sample.pdf encrypted.pdf
rm -f scan.png p1.png
rm -rf .lo-profile
# negative samples
printf 'MZ\x90\x00\x03\x00\x00\x00fake executable' > fake.exe
cp fake.exe fake.png
head -c 2000 /dev/urandom > random.bin
ls -la "$OUT"
