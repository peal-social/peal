import type { MediaType } from "@peal/shared/Platforms";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schema from "effect/Schema";
import type { PublicHttpShape } from "../outbound/PublicHttp.ts";
import { tracedByHost } from "../outbound/PublicHttp.ts";
import { makeFairBudget } from "../shared/FairBudget.ts";
import { mediaMemory } from "./MediaMemory.ts";
import { MAX_IMAGE_BYTES } from "./MediaStorage.ts";

/** Files added by URL pass through this process, so they stay below the direct upload limits. */
export const MAX_INGEST_BYTES = 100 * 1024 * 1024;
const INGEST_TIMEOUT_MS = 60_000;
const INGEST_WAIT = Duration.seconds(10);
const ingestSlots = makeFairBudget({ perHolder: 1, total: 16 });

/** Other files that are still arriving take up all the room this workspace could use. */
export class MediaIngestBusyError extends Schema.TaggedError<
  MediaIngestBusyError,
  { readonly brand: unique symbol }
>()("MediaIngestBusyError", {}) {}

/**
 * Bounds how many bytes of files are held in memory while they arrive, before they are stored.
 * `holder` comes from `getShareHolder`: it has one file at a time, so it can't keep the others
 * waiting, and gives up after a few seconds.
 */
export const withIngestSlot = <A, E, R>(
  holder: string,
  ingest: Effect.Effect<A, E, R>,
  maxBytes = MAX_INGEST_BYTES,
): Effect.Effect<A, E | MediaIngestBusyError, R> =>
  Effect.suspend(() => {
    let hasStarted = false;
    const started = Effect.sync(() => {
      hasStarted = true;
    });
    const giveUp = Effect.sleep(INGEST_WAIT).pipe(
      Effect.andThen(
        Effect.suspend(() => (hasStarted ? Effect.never : Effect.fail(new MediaIngestBusyError()))),
      ),
    );

    return Effect.raceFirst(
      Effect.andThen(started, ingest).pipe(
        mediaMemory.withShare(`ingest:${holder}`, maxBytes),
        ingestSlots.withShare(holder, 1),
      ),
      giveUp,
    );
  });

export class MediaIngestError extends Schema.TaggedError<
  MediaIngestError,
  { readonly brand: unique symbol }
>()("MediaIngestError", {
  reason: Schema.String,
}) {}

const asciiAt = (bytes: Uint8Array, start: number, end: number): string =>
  String.fromCharCode(...bytes.subarray(start, end));

const startsWith = (bytes: Uint8Array, signature: readonly number[]): boolean =>
  signature.every((byte, index) => bytes[index] === byte);

/** ISO media files that share the MP4 container but aren't MP4 or QuickTime video. */
const NON_VIDEO_BRAND = /^(?:avi[fs]|he[imv]\w|m[is]f1|M4[ABP] )$/u;

/** Reads a file's type from its first bytes, for the types Peal accepts. */
export const detectMediaType = (bytes: Uint8Array): MediaType | null => {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return "image/jpeg";
  }
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "image/png";
  }
  const head = asciiAt(bytes, 0, 12);
  if (head.startsWith("GIF87a") || head.startsWith("GIF89a")) {
    return "image/gif";
  }
  if (head.startsWith("RIFF") && head.endsWith("WEBP")) {
    return "image/webp";
  }
  if (head.startsWith("%PDF-")) {
    return "application/pdf";
  }

  const box = head.slice(4, 8);
  const brand = head.slice(8, 12);
  if (box === "ftyp") {
    if (NON_VIDEO_BRAND.test(brand)) {
      return null;
    }
    return brand === "qt  " ? "video/quicktime" : "video/mp4";
  }

  // QuickTime files written before `ftyp` existed.
  return box === "moov" || box === "wide" ? "video/quicktime" : null;
};

const familyOf = (mimeType: string): string => mimeType.split("/")[0] ?? "";

/** The largest file of this type that can be added by URL. */
export const maxIngestBytes = (mimeType: string): number =>
  familyOf(mimeType) === "image" ? MAX_IMAGE_BYTES : MAX_INGEST_BYTES;

/**
 * Downloads a file added by URL once, through the guarded outbound client, and answers its bytes
 * with the type they really have.
 */
export const downloadMedia = (input: {
  readonly expectedMimeType: string;
  readonly publicHttp: PublicHttpShape;
  readonly sourceUrl: string;
}): Effect.Effect<
  { readonly bytes: Uint8Array<ArrayBuffer>; readonly mimeType: MediaType },
  MediaIngestError
> =>
  Effect.gen(function* () {
    const maxBytes = maxIngestBytes(input.expectedMimeType);
    const failed = (reason: string) => new MediaIngestError({ reason });
    const request = HttpClientRequest.get(input.sourceUrl);
    const response = yield* tracedByHost(
      request,
      input.publicHttp.executeWithPolicy(request, { maxBytes, timeoutMs: INGEST_TIMEOUT_MS }),
    ).pipe(
      Effect.catchTags({
        HttpClientError: () =>
          Effect.fail(failed("Peal couldn't download the file from sourceUrl.")),
        OutboundResponseTooLargeError: () =>
          Effect.fail(
            failed(
              `The file is larger than ${String(maxBytes / 1024 / 1024)} MB, the limit for this type when it's added by URL.`,
            ),
          ),
        SsrfBlockedError: () => Effect.fail(failed("sourceUrl must be a public HTTPS address.")),
      }),
    );
    if (response.status !== 200) {
      return yield* failed(
        `sourceUrl answered HTTP ${String(response.status)}. Use an address that returns the file itself.`,
      );
    }

    const body = yield* response.arrayBuffer.pipe(
      Effect.mapError(() => failed("Peal couldn't download the file from sourceUrl.")),
    );
    const bytes = new Uint8Array(body);
    const mimeType = detectMediaType(bytes);
    if (mimeType === null) {
      return yield* failed("The file at sourceUrl isn't an image, video or PDF that Peal accepts.");
    }
    if (familyOf(mimeType) !== familyOf(input.expectedMimeType)) {
      return yield* failed(`The file at sourceUrl is ${mimeType}, not ${input.expectedMimeType}.`);
    }

    return { bytes, mimeType };
  });
