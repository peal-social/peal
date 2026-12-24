import type { MediaType } from "@peal/shared/Platforms";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type { PublicHttpShape } from "../outbound/PublicHttp.ts";
import { tracedByHost } from "../outbound/PublicHttp.ts";
import { MAX_IMAGE_BYTES } from "./MediaStorage.ts";

/** Files added by URL pass through this process, so they stay below the direct upload limits. */
export const MAX_INGEST_BYTES = 100 * 1024 * 1024;
const INGEST_TIMEOUT_MS = 60_000;
const MAX_CONCURRENT_INGESTS = 4;
const INGEST_SLOT_WAIT = Schedule.spaced(Duration.millis(250)).pipe(
  Schedule.upTo({ duration: Duration.seconds(10) }),
);
const ingestingWorkspaces = new Set<string>();

/** Every download slot this workspace could use is taken. */
export class MediaIngestBusyError extends Schema.TaggedError<
  MediaIngestBusyError,
  { readonly brand: unique symbol }
>()("MediaIngestBusyError", {}) {}

const isIngestBusy = Schema.is(MediaIngestBusyError);

const claimIngestSlot = (workspaceId: string): Effect.Effect<void, MediaIngestBusyError> =>
  Effect.suspend(() => {
    if (
      ingestingWorkspaces.size >= MAX_CONCURRENT_INGESTS ||
      ingestingWorkspaces.has(workspaceId)
    ) {
      return Effect.fail(new MediaIngestBusyError());
    }
    ingestingWorkspaces.add(workspaceId);

    return Effect.void;
  });

/**
 * Bounds how many files are held in memory between their download and their copy to storage. A
 * workspace has one at a time, so it can't keep the others waiting, and gives up after a few seconds.
 */
export const withIngestSlot = <A, E, R>(
  workspaceId: string,
  ingest: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | MediaIngestBusyError, R> =>
  Effect.acquireUseRelease(
    claimIngestSlot(workspaceId),
    () => ingest,
    () => Effect.sync(() => ingestingWorkspaces.delete(workspaceId)),
  ).pipe(Effect.retry({ schedule: INGEST_SLOT_WAIT, while: isIngestBusy }));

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
    const maxBytes =
      familyOf(input.expectedMimeType) === "image" ? MAX_IMAGE_BYTES : MAX_INGEST_BYTES;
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
