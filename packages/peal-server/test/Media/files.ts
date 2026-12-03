import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";

// Synthetic files for the probe's tests: images drawn by the image library,
// videos and audio encoded by FFmpeg from its own test sources. No file
// here comes from anyone.

/** `size` bytes of a repeating pattern. */
export const syntheticBytes = (size: number): Uint8Array<ArrayBuffer> =>
  Uint8Array.from({ length: size }, (_, index) => index % 251);

const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** `size` bytes that start like a PNG and go on as nothing a PNG holds. */
export const damagedPng = (size: number): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(syntheticBytes(size), (byte, index) => pngSignature[index] ?? byte);

/** An SVG of 4000×3000, which the image library reads but Peal does not take. */
export const syntheticSvg = (): Uint8Array<ArrayBuffer> =>
  new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="3000"/>');

/** A white image of `width`×`height`, encoded by `format`, with an EXIF orientation when given. */
export const syntheticImage = async (
  format: "png" | "jpeg" | "gif" | "webp",
  width = 3,
  height = 2,
  orientation?: number,
): Promise<Uint8Array<ArrayBuffer>> => {
  const image = sharp({ create: { background: "#ffffff", channels: 3, width, height } });
  const encoded = image[format]();
  const withOrientation =
    orientation === undefined ? encoded : encoded.withMetadata({ orientation });
  return new Uint8Array(await withOrientation.toBuffer());
};

/** Whether FFmpeg and its prober are installed: CI runners may lack them. */
export const hasFfmpeg =
  spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;

const encoded = (name: string, args: ReadonlyArray<string>): Uint8Array<ArrayBuffer> => {
  const folder = mkdtempSync(join(tmpdir(), "peal-media-test-"));
  const file = join(folder, name);
  try {
    execFileSync("ffmpeg", ["-v", "error", ...args, file], { stdio: "ignore" });
    return new Uint8Array(readFileSync(file));
  } finally {
    rmSync(folder, { force: true, recursive: true });
  }
};

/** A one-second 320×240 test pattern, with FFmpeg's own MPEG-4 encoder, which every build has. */
export const syntheticVideo = (extension: "mp4" | "mov" = "mp4"): Uint8Array<ArrayBuffer> =>
  encoded(`pattern.${extension}`, [
    "-f",
    "lavfi",
    "-i",
    "testsrc=size=320x240:rate=25",
    "-t",
    "1",
    "-c:v",
    "mpeg4",
  ]);

/** One second of a 440 Hz tone, as each audio type Peal stores. */
export const syntheticAudio = (extension: "wav" | "mp3" | "m4a"): Uint8Array<ArrayBuffer> =>
  encoded(`tone.${extension}`, [
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=1",
    ...(extension === "m4a" ? ["-c:a", "aac"] : []),
  ]);
