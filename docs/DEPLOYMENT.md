# Deployment: convert.swisshub.gg

## Voraussetzungen

- Linux-Server (x86_64) mit Docker Engine ≥ 24 und Docker Compose v2
- DNS-Eintrag `convert.swisshub.gg` (A/AAAA) zeigt auf den Server; Ports 80 und 443 offen
- Empfohlen: 4+ vCPU, 8+ GB RAM, 100+ GB freier Speicher für `/var/lib/docker`

## Erstinstallation

```bash
git clone <repo> swisshub-convert && cd swisshub-convert
./scripts/setup-env.sh              # erzeugt .env mit zufälligen Geheimnissen (Rechte 600)
nano .env                           # optional: Limits, Worker-Anzahl, Domain prüfen
docker compose build
docker compose up -d
docker compose ps                   # alle Dienste "healthy"/"running"
```

Beim ersten Start legt der App-Container das Datenbankschema an und erzeugt **genau einen**
Admin-Benutzer `admin` mit einem kryptografisch zufälligen Passwort. Das Passwort wird nur
gehasht (scrypt) in der Datenbank gespeichert und im Klartext ausschliesslich in eine private
Datei (`/secrets/initial-admin-credentials.txt`, Rechte 0600, eigenes Volume) geschrieben –
nie in Logs, Git oder öffentliche Dateien.

### Initiale Zugangsdaten sicher abrufen (einmalig)

```bash
docker compose exec app node dist/admin.mjs show-initial-credentials
```

Der Befehl gibt die Zugangsdaten **einmal** aus und löscht die Datei anschliessend. Danach
unter `https://convert.swisshub.gg/admin` anmelden – das Passwort muss beim ersten Login
geändert werden (mindestens 12 Zeichen). Nach der Änderung wird die Datei ebenfalls gelöscht.

Passwort vergessen / Datei bereits gelöscht:

```bash
docker compose exec app node dist/admin.mjs reset-password admin
```

(gibt ein neues Zufallspasswort aus, beendet alle Sitzungen, hebt Login-Sperren auf; Wechsel beim nächsten Login erzwungen)

## Architektur

| Dienst    | Aufgabe | Netzwerk |
|-----------|---------|----------|
| `caddy`   | TLS (Let's Encrypt), HTTP/2/3, Reverse Proxy, Upload-Limit | frontend |
| `app`     | Next.js UI + API, Streaming-Uploads/-Downloads, Admin, Migrationen | frontend + backend |
| `worker`  | Konvertierungen (FFmpeg, LibreOffice, libvips, Ghostscript, qpdf, poppler, OCRmyPDF/Tesseract, pandoc, libheif, ImageMagick nur BMP/ICO) | **nur backend (kein Internet)** |
| `fetcher` | Link-Downloads (yt-dlp + Deno, direkte HTTPS-Links mit SSRF-Schutz) | backend + egress |
| `db`      | PostgreSQL 17: Aufträge, **dauerhafte Warteschlange**, Einstellungen, Verlauf | backend |

Die Warteschlange liegt bewusst in PostgreSQL (eigene Tabelle, `FOR UPDATE SKIP LOCKED`,
`LISTEN/NOTIFY`, Leases mit Heartbeat). Dadurch ist sie transaktional mit Aufträgen und
Dateien konsistent und übersteht Neustarts ohne zusätzlichen Dienst. Abgestürzte Aufträge werden
nach Ablauf der Lease (90 s) automatisch neu eingereiht (max. 2 Versuche).

Härtung: alle eigenen Container laufen als UID 10001 ohne Root, `read_only`, `cap_drop: ALL`,
`no-new-privileges`, mit Speicher-/CPU-/PID-Limits; jeder Werkzeugaufruf zusätzlich mit
`prlimit` (Dateigrösse, Dateideskriptoren, keine Core-Dumps), Zeitlimit und Abbruch der ganzen
Prozessgruppe. Worker greifen über eine eigene DB-Rolle (`shc_worker`) ohne Zugriff auf
Admin-Tabellen zu.

## Skalierung

```bash
# mehr parallele Konvertierungen
WORKER_REPLICAS=3 docker compose up -d --scale worker=3
```

`WORKER_CONCURRENCY` (Aufträge pro Worker) und `WORKER_MEM_LIMIT`/`WORKER_CPUS` in `.env` anpassen.
Faustregel: 1 gleichzeitiger Auftrag pro 2 vCPU und 2–3 GB RAM (Video/LibreOffice).

## Updates

```bash
git pull
docker compose build
docker compose up -d        # Migrationen laufen beim Start des app-Containers
```

Eine lokale `docker-compose.override.yml` (z. B. eigener Port hinter nginx) ist nicht versioniert und bleibt bei `git pull` erhalten.
Alte Images danach optional aufräumen: `docker image prune -f`.

Laufende Aufträge werden beim Stoppen eines Workers zurück in die Warteschlange gelegt.

**yt-dlp** veraltet schnell (YouTube ändert häufig). Regelmässig neu bauen:

```bash
docker compose build --no-cache fetcher && docker compose up -d fetcher
```

## Betrieb

- Logs: `docker compose logs -f app worker fetcher` (keine Dateiinhalte, keine Passwörter)
- Admin-Übersicht: Speicher, Warteschlange, Worker-Zustand, häufigste Umwandlungen
- Automatische Löschung: Der Worker führt alle 5 Minuten die Bereinigung aus (abgelaufene Dateien,
  abgebrochene Uploads, Verlauf nach Aufbewahrungsfrist, verwaiste Temporärdateien).
- Bei Speicherknappheit (`MIN_FREE_DISK_MB` unterschritten oder `MAX_STORAGE_MB` erreicht)
  werden neue Uploads/Aufträge mit HTTP 503 und verständlicher Meldung abgelehnt; die
  Admin-Übersicht zeigt den Zustand an.
- Backup: nur die Datenbank ist relevant (`docker compose exec db pg_dump -U swisshub swisshub_convert > backup.sql`);
  Dateien sind ohnehin kurzlebig.

## Alternativer Reverse Proxy (nginx)

Wenn statt Caddy ein bestehender nginx verwendet wird, den `caddy`-Dienst entfernen, `app`
nur lokal veröffentlichen (`ports: ["127.0.0.1:3000:3000"]`) und `docs/nginx.conf` verwenden.
Wichtig: `proxy_request_buffering off` (Streaming-Uploads), `X-Forwarded-For $remote_addr`
(überschreiben, nicht anhängen) und `TRUSTED_PROXY_HOPS=1`.

## Hinweise

- Die Seiten senden `X-Robots-Tag: noindex` und `robots.txt` sperrt alles; es gibt keine Sitemap.
  Das ist **kein** Zugriffsschutz.
- Zeitzone für Admin-Datumsfilter: `APP_TIMEZONE` (Standard Europe/Zurich).
