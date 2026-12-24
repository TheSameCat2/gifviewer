# GIF Viewer

A self-hosted media gallery for browsing mounted image and GIF collections via a web UI backed by SQLite.

## Features

- **Library scanning** — walks the media root and caches folder/file metadata in SQLite, tracking additions, removals, and renames.
- **Folder/subfolder browsing** — sidebar tree navigation and breadcrumb trail to explore any depth.
- **Thumbnail previews** — generated on demand and cached on disk; grid view shows them instantly.
- **Fullscreen viewer** — click any thumbnail to open it; navigate with on-screen controls.
- **Star ratings and tags** — rate media 1–5 stars, add/remove text tags; changes persist in the DB.
- **Tag vocabulary editor** — manage tag descriptions, categories, aliases, and AI eligibility; descriptions are sent to the model to keep tagging consistent.
- **AI auto-tagging** — sends GIFs (as frame montages), images, and videos to a local LM Studio vision model, applies only allowed vocabulary tags, and runs as a resumable batch job with a start/pause/resume/stop dashboard.
- **Move & reorder** — from the viewer, move media between folders and change order using the viewer controls.
- **Docker/Unraid ready** — single image, health-checked, configurable via env vars.

## Environment Variables

| Variable    | Default                       | Description                                      |
|-------------|-------------------------------|--------------------------------------------------|
| `APP_NAME`  | `GIF Viewer`                  | Application display name in the header            |
| `MEDIA_ROOT`| `/media` (Docker) / `./media` (local) | Root folder containing all media files |
| `DATA_ROOT` | `/data` (Docker) / `./data` (local) | Root for DB and thumbnails          |
| `DB_PATH`   | `{DATA_ROOT}/gifviewer.db`     | Path to the SQLite database                       |
| `THUMB_ROOT`| `{DATA_ROOT}/thumbnails`      | Path to the thumbnail cache                      |
| `LMSTUDIO_BASE_URL` | `http://localhost:1234` | Default OpenAI-compatible endpoint. `http://host:1234`, `http://host:1234/v1`, or a prefixed root such as `https://api.fireworks.ai/inference/v1` (a trailing `/v1` is stripped and the prefix is kept). Must be http or https with a safe path prefix and no query string. The dashboard can override it |
| `LMSTUDIO_API_KEY`  | *(empty)*                  | Optional bearer token. LM Studio usually accepts a blank key |
| `LMSTUDIO_MODEL`    | *(empty)*                  | Default model id; otherwise pick one in the dashboard |
| `LMSTUDIO_CONCURRENCY` | `1`                    | Model requests in flight at once (1–8). Leave at 1 for a single local model |
| `LMSTUDIO_TIMEOUT_SECS` | `300`                 | Per-request timeout in seconds (10–900). Montage building is not included |

## AI Auto-Tagging (LM Studio)

The gallery can tag media automatically with a local vision model served by
[LM Studio](https://lmstudio.ai/). Use a multimodal model (e.g. Qwen VL) and
start LM Studio's local server with "Serve on Local Network" enabled.

1. Open **AI Tagging** in the header (or `/ai`).
2. Set the endpoint (`http://host:1234`, an HTTPS reverse proxy such as a
   Tailscale serve URL, or a hosted OpenAI-compatible endpoint such as
   `https://api.fireworks.ai/inference/v1` with its API key), load the model
   list, and pick the vision model.
3. Click **Test connection** — the dashboard verifies `/v1/models` and asks the
   model to describe a small test image.
4. Review the vocabulary at `/tags`: every AI-enabled tag, its description,
   category and aliases is included in the prompt for every request.
5. Choose a scope (not yet tagged by AI, whole library, one folder, or retry
   failures), optionally set a per-run limit, then **Start**. Nothing is sent
   until you press Start, Resume, or Retry — a scan and a server boot never
   start a job. The worker runs in the Next.js server process; job state is
   stored in SQLite so Pause/Resume survive a restart. After a restart an
   interrupted job is marked paused and stays paused until you resume it.

How media is prepared:

- **GIFs** are sampled into a numbered JPEG contact sheet with `sharp` (frames
  are composited; the animated file itself is never uploaded). The sheet is
  exactly what the model receives and can be previewed at
  `/api/ai/montage/<mediaId>`.
- **Images** are resized to the configured longest edge and re-encoded as JPEG.
- **Videos** are sampled with Debian's `ffmpeg` (the Docker image installs it
  from trixie security updates and refuses to build unless the package is at
  least `7:7.1.6-0+deb13u1`). If the duration is unknown, one frame at the
  start is sent instead of seeking past the end of the file.

The model must return JSON using only the allowed vocabulary. Aliases are
resolved to canonical tag names; unknown names and low-confidence suggestions are
ignored. Applied tags are recorded with `source = 'ai'` and a confidence value;
manual tags are never overwritten.

Batch size controls how many queue items are fetched at a time and the delay
between batches. Each media item is sent as its own request so every returned tag
can be attributed to exactly one file; the full vocabulary travels with every
request. For Qwen-style thinking models set **Reasoning effort** to `none` in the
dashboard — otherwise the model can spend its whole token budget thinking and
return no final JSON (the worker falls back to parsing the reasoning text, but it
is much slower).

> Privacy: all requests go directly to the endpoint you configure. No media or
> prompts leave your network unless you point the endpoint at a remote service.

### AI configuration

Most settings live in the dashboard and are stored in the `app_settings` table:
concurrency, batch size, montage frame count/columns, image size, max tags,
confidence floor, temperature, timeout, JSON mode, existing-tag context, custom
prompt notes, batch delay, failure aborts, and default scope. Environment
variables are the defaults until you save the dashboard; after that the saved
values win, including concurrency (`LMSTUDIO_CONCURRENCY`) and the request
timeout (`LMSTUDIO_TIMEOUT_SECS`).

"Not yet tagged by AI" means `ai_tagged_at` is empty. Files that already have
manual tags are included; those tags are kept and are not overwritten.
On an existing library, tags created before this feature are left **disabled
for AI** so names you typed by hand are not suddenly sent to the model. Enable
the ones you want in the tag editor, or load the starter vocabulary (only
missing names are inserted, and those start enabled). Ratings are not modified.

If the endpoint is down, refuses the connection, or exceeds the timeout, that
item is recorded as a failure and the job keeps going. After the configured
number of failures in a row (default 5) the job stops and the error is shown
on the dashboard. An unreachable host does not crash the server. A 429 rate
limit is retried up to five times, waiting for the endpoint's `Retry-After`
header (or its body hint) before counting the item as a failure.

The server will not call a non-http(s) URL, a URL with a path other than
`/v1`, or a link-local / cloud-metadata address, and it will not follow a
redirect off the configured host. Loopback, LAN, and Tailscale addresses are
allowed. Media is sent only to that endpoint, as a JPEG contact sheet or a
resized JPEG, never as the original file.

## Testing AI Auto-Tagging

The AI pipeline has an end-to-end test that runs against a mock LM Studio
server (no model required):

```bash
# terminal 1: dev server + scanned library (media/ must contain files)
npm run dev

# terminal 2
npm run test:ai
```

The test starts a job, pauses/resumes it, verifies tag application and alias
resolution, checks the montage endpoint, exercises the tag CRUD API, stops a
job, and confirms failures fail the job. It resets AI-generated tags/jobs in the
local dev database before and after running.

## Local Development

```bash
npm install
npm run dev
```

Place media in `media/` (or point `MEDIA_ROOT` elsewhere). Database and thumbnails land in `data/`.

## Docker / Unraid

The image is automatically published to GHCR on pushes to `master` and version tags (`v*`). Default image:

```
ghcr.io/thesamecat2/gifviewer:latest
```

Because this repo is private, hosts pulling the image must authenticate to GHCR first:

```bash
# Create a token with read:packages scope at https://github.com/settings/tokens
docker login ghcr.io -u <your-github-username> --password-stdin <<< "${GHCR_TOKEN}"
docker compose up -d
```

To use a local build instead, first build the image, then override the image via `GIFVIEWER_IMAGE`:

```bash
docker build -t localhost/gifviewer:latest .
GIFVIEWER_IMAGE=localhost/gifviewer:latest docker compose up
```

CI publishes a `linux/amd64` image for the x86 Unraid host. It is not built for arm64. On Unraid, use the default x86_64 template.

FFmpeg and ffprobe come from Debian trixie security updates, not a from-source build. The image is based on `node:24.24.0-trixie` (runtime stage `node:24.24.0-trixie-slim`), `apt-get update` runs before install, and the build fails unless the installed `ffmpeg` package is at least `7:7.1.6-0+deb13u1` (DSA-6684-1, the fix for CVE-2026-135736) and the libdav1d decoder and libwebp encoder are present. Node 24.24.0 is the December 9, 2026 LTS security release; Node 20 is end-of-life and has no build for that release.

### Volumes

| Mount           | Purpose                                         |
|-----------------|-------------------------------------------------|
| `/media`        | Media library — **must be read-write** to enable move support |
| `gifviewer-data` | Named volume for DB + thumbnails (persists)   |

### Example Unraid docker run

```yaml
volumes:
  - /mnt/user/media:/media:rw
  - gifviewer-data:/data
```

> **Note:** If the media root is mounted read-only, move and reorder operations will fail. Always use `rw` if you plan to move media through the UI.

### AI tagging on Unraid

Point the container at LM Studio on the host (or at a Tailscale HTTPS URL).
These are the defaults the image ships with; the AI dashboard can change them
later, and the saved values are kept in the `/data` volume.

| Variable | Default in `docker-compose.yml` |
| --- | --- |
| `LMSTUDIO_BASE_URL` | `http://host.docker.internal:1234` |
| `LMSTUDIO_API_KEY` | empty |
| `LMSTUDIO_MODEL` | empty (pick a vision model in the dashboard) |
| `LMSTUDIO_CONCURRENCY` | `1` |
| `LMSTUDIO_TIMEOUT_SECS` | `300` |

`host.docker.internal` is mapped to the host gateway in `docker-compose.yml`.
On Unraid's docker UI, add the same variables and an extra host entry of
`host.docker.internal:host-gateway` if you use that name. Jobs start only when
you press Start on the AI page.

## Tech Stack

Next.js 16 · React 19 · TypeScript · better-sqlite3 · sharp
