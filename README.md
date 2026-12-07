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
| `LMSTUDIO_BASE_URL` | `http://localhost:1234` | Default LM Studio OpenAI-compatible endpoint (can also be set in the AI dashboard) |
| `LMSTUDIO_API_KEY`  | *(empty)*                  | Optional bearer token for the endpoint            |
| `LMSTUDIO_MODEL`    | *(empty)*                  | Default model id; otherwise pick one in the dashboard |

## AI Auto-Tagging (LM Studio)

The gallery can tag media automatically with a local vision model served by
[LM Studio](https://lmstudio.ai/). Use a multimodal model (e.g. Qwen VL) and
start LM Studio's local server with "Serve on Local Network" enabled.

1. Open **AI Tagging** in the header (or `/ai`).
2. Set the endpoint (`http://host:1234` or an HTTPS reverse proxy such as a
   Tailscale serve URL), load the model list, and pick the vision model.
3. Click **Test connection** — the dashboard verifies `/v1/models` and asks the
   model to describe a small test image.
4. Review the vocabulary at `/tags`: every AI-enabled tag, its description,
   category and aliases is included in the prompt for every request.
5. Choose a scope (untagged, whole library, one folder, or retry failures),
   optionally set a per-run limit, then **Start**. The worker runs in the Next.js
   server process (one worker per instance); the job state is stored in SQLite so
   Pause/Resume (and even a server restart) keep progress. After a restart an
   interrupted job is marked paused and can be resumed from the dashboard.

How media is prepared:

- **GIFs** are sampled into a numbered frame montage with `sharp`; the montage
  is exactly what the model receives and can be previewed at
  `/api/ai/montage/<mediaId>`.
- **Images** are resized to the configured longest edge.
- **Videos** are sampled with `ffmpeg` (bundled in the Docker image).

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
batch size, montage frame count/columns, image size, max tags, confidence floor,
temperature, timeout, JSON mode, existing-tag context, custom prompt notes,
batch delay, failure aborts, and default scope. Environment variables provide
defaults for new installs only.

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

CI publishes a multi-arch image (`linux/amd64` + `linux/arm64`) suitable for most hosts.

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

## Tech Stack

Next.js 16 · React 19 · TypeScript · better-sqlite3 · sharp
