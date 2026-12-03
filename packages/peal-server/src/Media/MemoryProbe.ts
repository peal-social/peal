import * as Effect from "effect/Effect";
import { Probe } from "peal-domain-media/Systems/Probe.external";
import { MemoryFiles } from "./MemoryBucket.ts";

const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A PNG's width and height from its header, when the bytes are one. */
const pngSize = (
  bytes: Uint8Array,
): { readonly width: number; readonly height: number } | undefined => {
  if (bytes.byteLength < 24 || png.some((byte, index) => bytes[index] !== byte)) return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  return width > 0 && height > 0 ? { width, height } : undefined;
};

const nothingKnown = { width: null, height: null, durationMs: null, codec: null, pages: null };

/**
 * The media model's `Probe` without the image library and the media
 * prober (they need sharp and ffprobe in the runtime image, which the App
 * stack does not have yet): a PNG's size is read from its header and a file
 * that says it is a PNG and is not one is contradicted; every other fact is
 * unknown. A file the in-memory bucket does not hold is read with nothing
 * known, as on a server whose bucket is S3.
 */
export const MemoryProbe = Probe.toLayer(
  Effect.gen(function* () {
    const files = yield* Effect.serviceOption(MemoryFiles);
    return {
      read: ({ key, contentType }) =>
        Effect.gen(function* () {
          if (files._tag === "None") return { _tag: "Read" as const, metadata: nothingKnown };
          const file = yield* files.value.get(key);
          if (file === undefined || contentType !== "image/png")
            return { _tag: "Read" as const, metadata: nothingKnown };
          const size = pngSize(file.bytes);
          return size === undefined
            ? { _tag: "Contradicted" as const }
            : { _tag: "Read" as const, metadata: { ...nothingKnown, ...size } };
        }),
    };
  }),
);
