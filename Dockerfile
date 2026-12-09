# Build stage. Native addons (better-sqlite3, sharp) are compiled here so they
# link against the same glibc as the trixie runtime.
# Node 24.24.0 LTS includes the December 9, 2026 security release. Node 20 is
# end-of-life and has no patch for that release. The Debian trixie variant is
# unchanged so ffmpeg still comes from trixie-security.
FROM node:24.24.0-trixie AS builder

WORKDIR /app

# Build dependencies for native addons (e.g. better-sqlite3)
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm ci --prefer-offline

COPY . .
RUN npm run build

# Production stage. FFmpeg comes from Debian trixie security updates
# (DSA-6684-1 / CVE-2026-135736). The trixie suite itself is still
# vulnerable; the official image enables trixie-security, and the version
# check below fails the build if that update is missing. The ffmpeg package
# provides ffprobe and pulls libdav1d and libwebp.
FROM node:24.24.0-trixie-slim AS runner

WORKDIR /app

RUN set -eu; \
    if ! grep -Rqs 'trixie-security' /etc/apt/sources.list.d /etc/apt/sources.list; then \
      echo 'trixie-security apt source is not enabled' >&2; \
      exit 1; \
    fi; \
    apt-get update; \
    apt-get install -y --no-install-recommends ffmpeg; \
    rm -rf /var/lib/apt/lists/*; \
    dpkg-query -W ffmpeg | cut -f2 > /tmp/ffmpeg-version.txt; \
    echo "ffmpeg package $(cat /tmp/ffmpeg-version.txt)"; \
    dpkg --compare-versions "$(cat /tmp/ffmpeg-version.txt)" ge '7:7.1.6-0+deb13u1'; \
    rm -f /tmp/ffmpeg-version.txt; \
    ffmpeg -version; \
    ffprobe -version; \
    ffmpeg -decoders > /tmp/ffmpeg-decoders.txt; \
    grep -F libdav1d /tmp/ffmpeg-decoders.txt; \
    ffmpeg -encoders > /tmp/ffmpeg-encoders.txt; \
    grep -F libwebp /tmp/ffmpeg-encoders.txt; \
    rm -f /tmp/ffmpeg-decoders.txt /tmp/ffmpeg-encoders.txt

ENV NODE_ENV=production

COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static

EXPOSE 3000

ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

CMD ["node", "server.js"]
