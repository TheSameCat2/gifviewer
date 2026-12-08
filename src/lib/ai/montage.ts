/**
 * Builds the image payload sent to the vision model.
 *
 * - Animated GIFs are sampled into a grid montage (the model cannot read GIFs).
 * - Static images are resized to the configured maximum edge.
 * - WebM videos are sampled with ffmpeg (present in the Docker image) and
 *   composed into a montage too.
 *
 * Montages are cached on disk under DATA_ROOT/ai/montages and reused until the
 * source file or relevant settings change.
 */
import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import sharp from "sharp";
import { getConfig } from "@/lib/config";
import { getExtension, resolveMediaPath } from "@/lib/media/pathing";
import type { MediaRow } from "@/lib/db/media";
import type { AiSettings } from "./types";

const execFileAsync = promisify(execFile);

export class MontageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MontageError";
  }
}

export interface MediaImagePayload {
  dataUrl: string;
  buffer: Buffer;
  cachePath: string;
  width: number;
  height: number;
  frameCount: number;
  kind: "image" | "montage" | "video-montage";
}

function cacheRoot(): string {
  return path.join(getConfig().dataRoot, "ai", "montages");
}

function ensureCacheRoot(): void {
  const dir = cacheRoot();
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function mediaMtimeMs(media: MediaRow): number {
  const abs = resolveMediaPath(media.relative_path);
  if (!abs) return 0;
  try {
    return Math.floor(fs.statSync(abs).mtimeMs);
  } catch {
    return 0;
  }
}

/** Stable cache filename covering source mtime and montage-affecting settings. */
function cachePathFor(media: MediaRow, settings: AiSettings, kind: string): string {
  const mtime = mediaMtimeMs(media);
  const signature = `${settings.montageFrames}x${settings.montageColumns}-${settings.imageMaxDim}-${kind}`;
  return path.join(cacheRoot(), `${media.id}-${mtime}-${signature}.jpg`);
}

function round(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? Math.round(value) : fallback;
}

/** Pick `count` frame indexes spread across a page range. */
function sampleIndexes(pages: number, count: number): number[] {
  const n = Math.max(1, Math.min(pages, count));
  if (pages <= n) return Array.from({ length: pages }, (_, i) => i);
  if (n === 1) return [Math.floor((pages - 1) / 2)];
  const indexes = new Set<number>();
  for (let i = 0; i < n; i++) {
    indexes.add(Math.round((i * (pages - 1)) / (n - 1)));
  }
  return Array.from(indexes).sort((a, b) => a - b);
}

function labelSvg(width: number, height: number, label: string): Buffer {
  const text = String(label).replace(/[<>&]/g, "");
  const boxWidth = Math.max(22, 10 + text.length * 7);
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
       <rect x="4" y="4" width="${boxWidth}" height="17" rx="3" fill="#000" fill-opacity="0.65"/>
       <text x="9" y="17" font-family="Helvetica, Arial, sans-serif" font-size="12"
             font-weight="600" fill="#fff">${text}</text>
     </svg>`
  );
}

interface MontageFrame {
  input: Buffer;
  label: string;
  aspect: number;
}

/** Compose already-decoded frames into a single JPEG montage. */
async function composeMontage(
  frames: MontageFrame[],
  columns: number,
  maxDim: number
): Promise<{ buffer: Buffer; width: number; height: number }> {
  if (frames.length === 0) throw new MontageError("No frames to compose");
  const cols = Math.max(1, Math.min(columns, frames.length));
  const rows = Math.ceil(frames.length / cols);
  const gap = 4;
  const padding = 6;

  const aspect = frames[0].aspect || 1;
  const availWidth = maxDim - padding * 2 - gap * (cols - 1);
  let tileWidth = Math.max(48, Math.floor(availWidth / cols));
  let tileHeight = Math.max(48, Math.round(tileWidth * aspect));
  let canvasHeight = rows * tileHeight + gap * (rows - 1) + padding * 2;
  if (canvasHeight > maxDim) {
    const scale = maxDim / canvasHeight;
    tileWidth = Math.max(48, Math.floor(tileWidth * scale));
    tileHeight = Math.max(48, Math.floor(tileHeight * scale));
    canvasHeight = rows * tileHeight + gap * (rows - 1) + padding * 2;
  }
  const canvasWidth = cols * tileWidth + gap * (cols - 1) + padding * 2;

  const tiles = await Promise.all(
    frames.map(async (frame, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const left = padding + col * (tileWidth + gap);
      const top = padding + row * (tileHeight + gap);
      const { data, info } = await sharp(frame.input, { animated: false })
        .resize(tileWidth, tileHeight, {
          fit: "contain",
          background: { r: 11, g: 11, b: 13 },
        })
        .raw()
        .toBuffer({ resolveWithObject: true });
      return {
        tile: {
          input: data,
          raw: {
            width: info.width,
            height: info.height,
            channels: info.channels,
          },
          left,
          top,
        } as sharp.OverlayOptions,
        label: {
          input: labelSvg(tileWidth, tileHeight, frame.label),
          left,
          top,
        } as sharp.OverlayOptions,
      };
    })
  );

  const composites: sharp.OverlayOptions[] = [];
  for (const entry of tiles) {
    composites.push(entry.tile, entry.label);
  }

  const buffer = await sharp({
    create: {
      width: canvasWidth,
      height: canvasHeight,
      channels: 3,
      background: { r: 11, g: 11, b: 13 },
    },
  })
    .composite(composites)
    .jpeg({ quality: 82, chromaSubsampling: "4:2:0" })
    .toBuffer();

  return { buffer, width: canvasWidth, height: canvasHeight };
}

/** Sample frames from a GIF into a montage buffer. */
async function buildGifMontage(
  srcPath: string,
  settings: AiSettings
): Promise<{ buffer: Buffer; width: number; height: number; frameCount: number }> {
  const meta = await sharp(srcPath, { animated: true }).metadata();
  const pages = meta.pages ?? 1;
  const pageHeight = meta.pageHeight ?? meta.height ?? 0;
  const width = meta.width ?? 0;
  if (!pages || !pageHeight || !width) {
    throw new MontageError("Could not read GIF dimensions");
  }
  const indexes = sampleIndexes(pages, settings.montageFrames);
  const aspect = pageHeight / width;

  const frames: MontageFrame[] = await Promise.all(
    indexes.map(async (page, i) => {
      const input = await sharp(srcPath, {
        animated: true,
        page,
        pages: 1,
      })
        .png({ compressionLevel: 1 })
        .toBuffer();
      return { input, label: `${i + 1}/${indexes.length}`, aspect };
    })
  );

  const composed = await composeMontage(
    frames,
    settings.montageColumns,
    settings.imageMaxDim
  );
  return { ...composed, frameCount: indexes.length };
}

/** Resize a static image into a JPEG buffer. */
async function buildImagePayload(
  srcPath: string,
  settings: AiSettings
): Promise<{ buffer: Buffer; width: number; height: number }> {
  const pipeline = sharp(srcPath, { animated: false }).rotate();
  const meta = await pipeline.metadata();
  const maxDim = settings.imageMaxDim;
  const width = meta.width ?? maxDim;
  const height = meta.height ?? maxDim;
  const buffer = await pipeline
    .resize({
      width: maxDim,
      height: maxDim,
      fit: "inside",
      withoutEnlargement: true,
    })
    .jpeg({ quality: 85 })
    .toBuffer();
  const info = await sharp(buffer).metadata();
  return {
    buffer,
    width: round(info.width ?? width, width),
    height: round(info.height ?? height, height),
  };
}

/** Extract one JPEG frame from a video at the given timestamp. */
async function extractVideoFrame(
  srcPath: string,
  timestampSecs: number,
  maxDim: number
): Promise<Buffer> {
  try {
    const { stdout } = await execFileAsync(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        timestampSecs.toFixed(3),
        "-i",
        srcPath,
        "-frames:v",
        "1",
        "-vf",
        `scale='min(${maxDim},iw)':'min(${maxDim},ih)':force_original_aspect_ratio=decrease`,
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-q:v",
        "3",
        "-",
      ],
      { encoding: "buffer", maxBuffer: 32 * 1024 * 1024 }
    );
    const buffer = stdout as unknown as Buffer;
    if (!buffer || buffer.length === 0) {
      throw new MontageError("ffmpeg returned an empty frame");
    }
    return buffer;
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { stderr?: Buffer | string };
    if (err.code === "ENOENT") {
      throw new MontageError(
        "ffmpeg is not installed on this host; video montages are unavailable (GIFs and images still work)."
      );
    }
    const stderr =
      typeof err.stderr === "string"
        ? err.stderr
        : err.stderr
          ? err.stderr.toString()
          : "";
    throw new MontageError(
      `ffmpeg frame extraction failed: ${stderr.slice(0, 300) || err.message}`
    );
  }
}

/** Duration in seconds, or null when ffprobe cannot read it. */
async function probeDurationSeconds(srcPath: string): Promise<number | null> {
  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        srcPath,
      ],
      { timeout: 20_000, maxBuffer: 1024 * 1024 }
    );
    const value = parseFloat(String(stdout).trim());
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/** Sample frames from a WebM video into a montage buffer. */
async function buildVideoMontage(
  srcPath: string,
  settings: AiSettings,
  durationSecs: number | null
): Promise<{ buffer: Buffer; width: number; height: number; frameCount: number }> {
  // Do not invent a duration. Seeking past the end fails the whole item, so an
  // unknown length becomes a single frame at t=0 instead of a guessed 5s.
  const known =
    durationSecs && durationSecs > 0
      ? durationSecs
      : await probeDurationSeconds(srcPath);
  const count = known ? settings.montageFrames : 1;
  const timestamps = Array.from({ length: count }, (_, i) =>
    known
      ? Math.min(known * ((i + 0.5) / count), Math.max(0, known - 0.05))
      : 0
  );
  const extracted: Array<MontageFrame | null> = new Array(count).fill(null);
  let firstError: unknown = null;
  let nextIdx = 0;
  const extractWorkers = Array.from(
    { length: Math.min(4, count) },
    async () => {
      while (true) {
        const i = nextIdx;
        nextIdx += 1;
        if (i >= count) return;
        const t = timestamps[i];
        try {
          const input = await extractVideoFrame(srcPath, t, settings.imageMaxDim);
          const meta = await sharp(input).metadata();
          const width = meta.width ?? 1;
          const height = meta.height ?? 1;
          extracted[i] = {
            input,
            label: known ? `${t.toFixed(1)}s` : "0.0s",
            aspect: height / width,
          };
        } catch (error) {
          if (firstError === null) firstError = error;
        }
      }
    }
  );
  await Promise.all(extractWorkers);
  const frames = extracted.filter((f): f is MontageFrame => f !== null);
  if (frames.length === 0) {
    if (firstError) throw firstError;
    throw new MontageError("No video frames extracted");
  }
  const composed = await composeMontage(
    frames,
    settings.montageColumns,
    settings.imageMaxDim
  );
  return { ...composed, frameCount: frames.length };
}

function readIfFresh(cachePath: string): Buffer | null {
  try {
    if (fs.existsSync(cachePath)) return fs.readFileSync(cachePath);
  } catch {
    // Ignore cache read errors and regenerate.
  }
  return null;
}

/**
 * Build (or load from cache) the image payload for one media item.
 * `force` bypasses the on-disk cache.
 */
export async function buildMediaImagePayload(
  media: MediaRow,
  settings: AiSettings,
  options: { force?: boolean } = {}
): Promise<MediaImagePayload> {
  const srcPath = resolveMediaPath(media.relative_path);
  if (!srcPath) throw new MontageError("Media file not found");

  const mediaType = media.media_type ?? "image";
  const ext = getExtension(media.relative_path || media.filename);
  // Extension wins over a missing or stale media_type so a GIF is never sent
  // as one still frame and a WebM is never handed to the still-image path.
  const kind =
    mediaType === "animated" || ext === ".gif"
      ? "montage"
      : mediaType === "video" || ext === ".webm"
        ? "video-montage"
        : "image";
  ensureCacheRoot();
  const cachePath = cachePathFor(media, settings, kind);

  if (!options.force) {
    const cached = readIfFresh(cachePath);
    if (cached) {
      try {
        const meta = await sharp(cached).metadata();
        return {
          dataUrl: `data:image/jpeg;base64,${cached.toString("base64")}`,
          buffer: cached,
          cachePath,
          width: meta.width ?? 0,
          height: meta.height ?? 0,
          frameCount: 0,
          kind,
        };
      } catch {
        // Corrupt cache; regenerate.
      }
    }
  }

  let result: {
    buffer: Buffer;
    width: number;
    height: number;
    frameCount: number;
  };

  if (kind === "montage") {
    result = await buildGifMontage(srcPath, settings);
  } else if (kind === "video-montage") {
    result = await buildVideoMontage(
      srcPath,
      settings,
      media.duration_secs
    );
  } else {
    const image = await buildImagePayload(srcPath, settings);
    result = { ...image, frameCount: 1 };
  }

  try {
    fs.writeFileSync(cachePath, result.buffer);
  } catch {
    // Cache is an optimization; ignore write failures (read-only data dir, etc.)
  }

  return {
    dataUrl: `data:image/jpeg;base64,${result.buffer.toString("base64")}`,
    buffer: result.buffer,
    cachePath,
    width: result.width,
    height: result.height,
    frameCount: result.frameCount,
    kind,
  };
}

/** Return the montage/preview JPEG for a media item, generating if needed. */
export async function getMediaPreview(
  media: MediaRow,
  settings: AiSettings,
  options: { force?: boolean } = {}
): Promise<{ buffer: Buffer; width: number; height: number }> {
  const payload = await buildMediaImagePayload(media, settings, options);
  return { buffer: payload.buffer, width: payload.width, height: payload.height };
}
