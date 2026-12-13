import * as Effect from "effect/Effect";
import type * as PlatformError from "effect/PlatformError";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { ContentType } from "peal-domain-media/Asset/Format";
import type { Metadata } from "peal-domain-media/Asset/Metadata";
import type { Address } from "./StoredFiles.ts";

// What `ffprobe -print_format json` prints for the entries asked for below.
const FfprobeStream = Schema.Struct({
  codec_name: Schema.optionalKey(Schema.String),
  codec_type: Schema.optionalKey(Schema.String),
  height: Schema.optionalKey(Schema.Int),
  width: Schema.optionalKey(Schema.Int),
  side_data_list: Schema.Struct({ rotation: Schema.optionalKey(Schema.Finite) }).pipe(
    Schema.Array,
    Schema.optionalKey,
  ),
});

export const FfprobeOutput = Schema.Struct({
  format: Schema.optionalKey(
    Schema.Struct({ duration: Schema.optionalKey(Schema.FiniteFromString) }),
  ),
  streams: FfprobeStream.pipe(Schema.Array, Schema.optionalKey),
});
export type FfprobeOutput = typeof FfprobeOutput.Type;

export const decodeOutput = Schema.decodeUnknownEffect(Schema.fromJsonString(FfprobeOutput));

/** The longest duration Peal records, in milliseconds: a day. A container can claim any duration. */
const maxDurationMs = 86_400_000;

const positive = (value: number | undefined): number | null =>
  value !== undefined && Number.isInteger(value) && value > 0 ? value : null;

// A codec's name is text the file wrote: kept as one short word.
const codecOf = (name: string | undefined): string | null => {
  const cleaned = (name ?? "").replaceAll(/[^\w.-]/gu, "").slice(0, 64);
  return cleaned.length > 0 ? cleaned : null;
};

/**
 * The metadata of a video's first video stream, or an audio file's
 * duration. A rotation of a quarter turn, which phones record instead of
 * turning the pixels, swaps the displayed width and height. A duration
 * longer than a day, or none, is left unknown.
 */
export const metadataFromFfprobe = (output: FfprobeOutput, kind: "video" | "audio"): Metadata => {
  const seconds = output.format?.duration;
  const millis = seconds === undefined || seconds < 0 ? null : Math.round(seconds * 1000);
  const durationMs = millis !== null && millis > 0 && millis <= maxDurationMs ? millis : null;
  if (kind === "audio") return { width: null, height: null, durationMs, codec: null, pages: null };
  const video = output.streams?.find((stream) => stream.codec_type === "video");
  const rotation =
    video?.side_data_list?.find((data) => data.rotation !== undefined)?.rotation ?? 0;
  const quarterTurn = Math.abs(rotation) % 180 === 90;
  const width = positive(video?.width);
  const height = positive(video?.height);
  const known = width !== null && height !== null;
  let displayWidth: number | null = null;
  let displayHeight: number | null = null;
  if (known) {
    displayWidth = quarterTurn ? height : width;
    displayHeight = quarterTurn ? width : height;
  }
  return {
    width: displayWidth,
    height: displayHeight,
    durationMs,
    codec: codecOf(video?.codec_name),
    pages: null,
  };
};

/**
 * The demuxer each type is read with: the prober never guesses the format,
 * so a file posing as a playlist or another container cannot make it fetch
 * anything else.
 */
const demuxers: Readonly<Partial<Record<ContentType, string>>> = {
  "video/mp4": "mov",
  "video/quicktime": "mov",
  "audio/mp4": "mov",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
};

/** Whether the media prober reads this type. */
export const isProbedByFfprobe = (contentType: ContentType): boolean =>
  demuxers[contentType] !== undefined;

/**
 * The prober's arguments: only the protocols the address needs (HTTP(S) for
 * the bucket, a file for the in-memory one), the type's own demuxer, and
 * only the entries Peal reads.
 */
export const ffprobeArguments = (
  address: Address,
  contentType: ContentType,
): ReadonlyArray<string> => [
  "-v",
  "error",
  "-protocol_whitelist",
  address.protocols,
  "-f",
  demuxers[contentType] ?? "mov",
  "-print_format",
  "json",
  "-show_entries",
  "stream=codec_type,codec_name,width,height:stream_side_data=rotation:format=duration",
  address.input,
];

const collect = (output: Stream.Stream<Uint8Array, PlatformError.PlatformError>) =>
  output.pipe(Stream.decodeText(), Stream.mkString);

/** What the prober did: its exit code and what it printed. */
export interface Ran {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Runs the prober on an address. Undefined when the program is not
 * installed; a failure to start it otherwise is the `PlatformError`. The
 * process is killed when the scope closes, as on a timeout.
 */
export const runFfprobe = (program: string, args: ReadonlyArray<string>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const handle = yield* spawner.spawn(ChildProcess.make(program, args));
      const ran = yield* Effect.all(
        {
          exitCode: handle.exitCode,
          stdout: collect(handle.stdout),
          stderr: collect(handle.stderr),
        },
        { concurrency: "unbounded" },
      );

      return { exitCode: Number(ran.exitCode), stdout: ran.stdout, stderr: ran.stderr } as
        | Ran
        | undefined;
    }),
  ).pipe(
    Effect.catchIf(
      (failure) => failure.reason._tag === "NotFound",
      () => Effect.undefined,
    ),
  );
