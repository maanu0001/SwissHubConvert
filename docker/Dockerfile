# syntax=docker/dockerfile:1.7
# Multi-stage build for SwissHub Convert. Targets: app, worker, fetcher.
# Runtime images use Ubuntu 24.04 LTS – the exact toolset the test suite runs against
# (FFmpeg 6.1, LibreOffice 24.2, pandoc 3.1, OCRmyPDF 15, qpdf 11, libheif 1.17).
# Node.js is copied from the official Node image.
# Optional: build secret "extra_ca" (PEM) for build environments behind a TLS-intercepting proxy.
ARG NODE_IMAGE=node:24-trixie-slim
ARG BASE_IMAGE=ubuntu:24.04

FROM ${NODE_IMAGE} AS node

# ---------------------------------------------------------------- dependencies & build
FROM ${NODE_IMAGE} AS deps
WORKDIR /src
COPY package.json package-lock.json ./
RUN --mount=type=secret,id=extra_ca,required=false sh -c 'if [ -s /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; npm ci --no-audit --no-fund'

FROM deps AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /src
COPY package.json package-lock.json ./
RUN --mount=type=secret,id=extra_ca,required=false sh -c 'if [ -s /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; npm ci --omit=dev --no-audit --no-fund && npm cache clean --force'

# ---------------------------------------------------------------- app (Next.js UI + API)
FROM ${BASE_IMAGE} AS app
COPY --from=node /usr/local/bin/node /usr/local/bin/node
ENV DEBIAN_FRONTEND=noninteractive
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 \
    STORAGE_DIR=/data/storage TMP_DIR=/data/tmp SECRETS_DIR=/secrets MIGRATIONS_DIR=/app/migrations
RUN apt-get update && apt-get install -y --no-install-recommends tini ca-certificates && rm -rf /var/lib/apt/lists/* \
 && groupadd -g 10001 shc && useradd -u 10001 -g shc -M -s /usr/sbin/nologin shc \
 && mkdir -p /data /secrets && chown shc:shc /data /secrets && chmod 700 /secrets
WORKDIR /app
COPY --from=build --chown=shc:shc /src/.next/standalone ./
COPY --from=build --chown=shc:shc /src/.next/static ./.next/static
COPY --from=build --chown=shc:shc /src/public ./public
COPY --from=build --chown=shc:shc /src/dist ./dist
COPY --from=build --chown=shc:shc /src/migrations ./migrations
COPY --chown=shc:shc docker/app-entrypoint.sh /usr/local/bin/app-entrypoint.sh
USER shc
EXPOSE 3000
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/app-entrypoint.sh"]

# ---------------------------------------------------------------- worker (conversions, no internet)
FROM ${BASE_IMAGE} AS worker
COPY --from=node /usr/local/bin/node /usr/local/bin/node
ENV DEBIAN_FRONTEND=noninteractive
ENV NODE_ENV=production STORAGE_DIR=/data/storage TMP_DIR=/data/tmp WORKER_QUEUES=main \
    MAGICK_CONFIGURE_PATH=/etc/swisshub/imagemagick SAL_USE_VCLPLUGIN=svp
RUN apt-get update && apt-get install -y --no-install-recommends \
      tini ca-certificates util-linux \
      ffmpeg \
      libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui libreoffice-draw-nogui \
      pandoc ghostscript qpdf poppler-utils \
      ocrmypdf tesseract-ocr tesseract-ocr-deu tesseract-ocr-eng \
      libheif-examples libheif-plugin-libde265 libheif-plugin-x265 \
      imagemagick librsvg2-bin libjpeg-turbo-progs gifsicle \
      fonts-dejavu fonts-liberation2 fonts-crosextra-carlito fonts-crosextra-caladea fonts-noto-core \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd -g 10001 shc && useradd -u 10001 -g shc -M -s /usr/sbin/nologin shc \
 && mkdir -p /data && chown shc:shc /data
COPY docker/imagemagick-policy.xml /etc/swisshub/imagemagick/policy.xml
WORKDIR /app
COPY --from=prod-deps /src/node_modules ./node_modules
COPY --from=build /src/dist/worker.mjs ./dist/worker.mjs
COPY package.json ./
USER shc
ENTRYPOINT ["/usr/bin/tini", "--", "node", "dist/worker.mjs"]

# ---------------------------------------------------------------- fetcher (link downloads, internet access)
FROM ${BASE_IMAGE} AS fetcher
COPY --from=node /usr/local/bin/node /usr/local/bin/node
ENV DEBIAN_FRONTEND=noninteractive
ENV NODE_ENV=production STORAGE_DIR=/data/storage TMP_DIR=/data/tmp WORKER_QUEUES=fetch \
    PATH=/opt/ytdlp/bin:$PATH YTDLP_BIN=/opt/ytdlp/bin/yt-dlp
RUN --mount=type=secret,id=extra_ca,required=false \
    apt-get update && apt-get install -y --no-install-recommends tini ca-certificates util-linux ffmpeg python3 python3-venv \
 && python3 -m venv /opt/ytdlp \
 && if [ -s /run/secrets/extra_ca ]; then cat /etc/ssl/certs/ca-certificates.crt /run/secrets/extra_ca > /tmp/ca.pem; export PIP_CERT=/tmp/ca.pem; fi \
 && /opt/ytdlp/bin/pip install --no-cache-dir -U "yt-dlp[default,deno]" \
 && rm -f /tmp/ca.pem \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd -g 10001 shc && useradd -u 10001 -g shc -M -s /usr/sbin/nologin shc \
 && mkdir -p /data && chown shc:shc /data
WORKDIR /app
COPY --from=prod-deps /src/node_modules ./node_modules
COPY --from=build /src/dist/worker.mjs ./dist/worker.mjs
COPY package.json ./
USER shc
ENTRYPOINT ["/usr/bin/tini", "--", "node", "dist/worker.mjs"]
