import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

interface ProbedMediaMetadata {
  readonly durationMs: number | null;
  readonly height: number | null;
  readonly width: number | null;
}

const EMPTY_METADATA: ProbedMediaMetadata = {
  durationMs: null,
  height: null,
  width: null,
};

const normalizePositiveInt = (value: number | null | undefined): number | null => {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) {
    return null;
  }

  return Math.round(value);
};

const gcd = (first: number, second: number): number => {
  let x = Math.abs(Math.trunc(first));
  let y = Math.abs(Math.trunc(second));

  while (y !== 0) {
    const next = x % y;
    x = y;
    y = next;
  }

  return x || 1;
};

/**
 * Formats probed media pixel dimensions (with compact aspect ratio when clean),
 * or returns `"Original"` when dimensions are unknown — never inventing fake sizes.
 */
export const formatMediaDimensions = (
  width: number | null | undefined,
  height: number | null | undefined,
): string => {
  const pixelWidth = normalizePositiveInt(width);
  const pixelHeight = normalizePositiveInt(height);

  if (pixelWidth === null || pixelHeight === null) {
    return "Original";
  }

  const divisor = gcd(pixelWidth, pixelHeight);
  const ratioWidth = pixelWidth / divisor;
  const ratioHeight = pixelHeight / divisor;

  if (ratioWidth <= 21 && ratioHeight <= 21) {
    return `${String(pixelWidth)}×${String(pixelHeight)} (${String(ratioWidth)}:${String(ratioHeight)})`;
  }

  return `${String(pixelWidth)}×${String(pixelHeight)}`;
};

/**
 * Formats probed video duration in milliseconds (`m:ss`), or returns `null` when unknown —
 * never inventing a fake `"0:30"` placeholder.
 */
export const formatDurationLabel = (durationMs: number | null | undefined): string | null => {
  const normalized = normalizePositiveInt(durationMs);

  if (normalized === null) {
    return null;
  }

  const totalSeconds = Math.max(1, Math.round(normalized / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${String(minutes)}:${String(seconds).padStart(2, "0")}`;
};

const tryCreateObjectUrl = (file: Blob): string | null => {
  try {
    const raw = URL.createObjectURL(file);
    const parsed = new URL(raw);
    if (parsed.protocol !== "blob:" || /["'&<>]/.test(raw)) {
      safeRevokeObjectUrl(raw);

      return null;
    }

    return encodeURI(raw);
  } catch {
    return null;
  }
};

const safeRevokeObjectUrl = (objectUrl: string): void => {
  try {
    URL.revokeObjectURL(objectUrl);
  } catch {
    // Ignore environments without revokeObjectURL support.
  }
};

const probeImageViaElementEffect = (file: Blob): Effect.Effect<ProbedMediaMetadata> => {
  if (!("Image" in globalThis) || !Predicate.isFunction(globalThis.Image)) {
    return Effect.succeed(EMPTY_METADATA);
  }

  const objectUrl = tryCreateObjectUrl(file);
  if (objectUrl === null) {
    return Effect.succeed(EMPTY_METADATA);
  }

  return Effect.callback<ProbedMediaMetadata>((resume) => {
    const img = new globalThis.Image();
    let settled = false;

    const cleanup = () => {
      img.onload = null;
      img.onerror = null;
      safeRevokeObjectUrl(objectUrl);
    };

    const finish = (result: ProbedMediaMetadata) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resume(Effect.succeed(result));
    };

    img.onload = () =>
      finish({
        durationMs: null,
        height: normalizePositiveInt(img.naturalHeight),
        width: normalizePositiveInt(img.naturalWidth),
      });
    img.onerror = () => finish(EMPTY_METADATA);
    img.src = objectUrl;

    return Effect.sync(() => {
      if (!settled) {
        settled = true;
        cleanup();
      }
    });
  }).pipe(Effect.timeoutOption("4 seconds"), Effect.map(Option.getOrElse(() => EMPTY_METADATA)));
};

const probeImageMetadata = async (file: Blob): Promise<ProbedMediaMetadata> => {
  if ("createImageBitmap" in globalThis && Predicate.isFunction(globalThis.createImageBitmap)) {
    try {
      const bitmap = await globalThis.createImageBitmap(file);
      try {
        const width = normalizePositiveInt(bitmap.width);
        const height = normalizePositiveInt(bitmap.height);
        if (width !== null && height !== null) {
          return { durationMs: null, height, width };
        }
      } finally {
        try {
          bitmap.close();
        } catch {
          // Ignore close errors on mocked ImageBitmap instances.
        }
      }
    } catch {
      // Fall through to HTMLImageElement probe.
    }
  }

  return Effect.runPromise(probeImageViaElementEffect(file));
};

const probeVideoMetadataEffect = (file: Blob): Effect.Effect<ProbedMediaMetadata> => {
  if (!("document" in globalThis) || globalThis.document === undefined) {
    return Effect.succeed(EMPTY_METADATA);
  }

  const objectUrl = tryCreateObjectUrl(file);
  if (objectUrl === null) {
    return Effect.succeed(EMPTY_METADATA);
  }

  return Effect.callback<ProbedMediaMetadata>((resume) => {
    let video: HTMLVideoElement;
    try {
      video = globalThis.document.createElement("video");
    } catch {
      safeRevokeObjectUrl(objectUrl);
      resume(Effect.succeed(EMPTY_METADATA));

      return;
    }

    let settled = false;

    const cleanup = () => {
      video.onloadedmetadata = null;
      video.onerror = null;
      try {
        video.removeAttribute("src");
        video.load();
      } catch {
        // Ignore cleanup errors on mocked video elements.
      }
      safeRevokeObjectUrl(objectUrl);
    };

    const finish = (result: ProbedMediaMetadata) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resume(Effect.succeed(result));
    };

    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    video.onloadedmetadata = () => {
      const durationMs =
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.round(video.duration * 1000)
          : null;

      finish({
        durationMs,
        height: normalizePositiveInt(video.videoHeight),
        width: normalizePositiveInt(video.videoWidth),
      });
    };
    video.onerror = () => finish(EMPTY_METADATA);
    video.src = objectUrl;

    return Effect.sync(() => {
      if (!settled) {
        settled = true;
        cleanup();
      }
    });
  }).pipe(Effect.timeoutOption("5 seconds"), Effect.map(Option.getOrElse(() => EMPTY_METADATA)));
};

/**
 * Probes real pixel dimensions and video duration from a browser `File`/`Blob`
 * using `createImageBitmap` / `HTMLImageElement` for images and `HTMLVideoElement`
 * `loadedmetadata` for videos, with safe empty fallback in non-DOM test environments.
 */
export const probeMediaFileMetadata = (
  file: Blob,
  contentType: string,
): Promise<ProbedMediaMetadata> => {
  const normalized = contentType.toLowerCase();

  if (normalized.startsWith("image/")) {
    return probeImageMetadata(file);
  }

  if (normalized.startsWith("video/")) {
    return Effect.runPromise(probeVideoMetadataEffect(file));
  }

  return Promise.resolve(EMPTY_METADATA);
};
