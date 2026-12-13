import { totalmem } from "node:os";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import type { Delivered } from "peal-domain-media/Asset/Delivery.query";
import { InternalApi as MediaInternalApi } from "peal-domain-media/InternalApi.api";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemoryFiles } from "../Media/MemoryBucket.ts";
import type { Upload } from "./PlatformHttp.ts";
import { MediaRefused } from "./Refusal/MediaRefused.ts";
import { Unavailable } from "./Refusal/Unavailable.ts";

type MediaClient = typeof MediaInternalApi.Client.Service;
const MediaInternalApiClient = MediaInternalApi.Client;

/**
 * The files an adapter sends: a post's file as the media model delivers it
 * (`Delivery`: ready, the workspace's own, never audio, with a signed URL
 * a platform that fetches files is given), and its bytes, for a platform
 * that takes an upload. A file media will not deliver, or the store no
 * longer has, is refused; a store that does not answer is unavailable.
 */
export class MediaFiles extends Context.Service<
  MediaFiles,
  {
    readonly deliver: (file: {
      readonly workspaceId: WorkspaceId;
      readonly assetId: MediaAssetId;
      /** How long `download.url` works, for a platform that fetches the file later (an hour unless said). */
      readonly minutes?: number;
    }) => Effect.Effect<Delivered, MediaRefused | Unavailable>;
    readonly bytes: (file: Delivered) => Effect.Effect<Uint8Array, MediaRefused | Unavailable>;
    /**
     * A slice of the file, `start` included and `end` excluded: for a
     * chunked upload, which reads one chunk, sends it and drops it, never
     * the whole of a large video at once. A range past the file's end is
     * cut at its end.
     */
    readonly slice: (
      file: Delivered,
      range: { readonly start: number; readonly end: number },
    ) => Effect.Effect<Uint8Array, MediaRefused | Unavailable>;
    /**
     * One of the process's upload slots for a large file (a video), held
     * until the scope closes: taken before the request that sends it is
     * opened, never inside it (a platform drops a request left waiting).
     * A small file passes at once.
     */
    readonly hold: (file: Delivered) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("Peal/Platforms/MediaFiles") {}

const mebibyte = 1024 * 1024;
const gibibyte = 1024 * mebibyte;

/** From this size on a file takes an upload slot: above any image (16 MiB at most), so videos do, and pictures never wait. */
export const largeUpload = 16 * mebibyte + 1;

/**
 * How much of a file a streamed upload reads at once: one chunk in memory,
 * the next read once it left. Eight mebibytes (a whole number of AES
 * blocks); a test sets less to see a file read in several chunks.
 */
export const UploadChunk = Context.Reference<number>("Peal/Platforms/UploadChunk", {
  defaultValue: () => 8 * mebibyte,
});

/**
 * A file as a streamed body (`PlatformRequest.stream`), read a chunk at a
 * time through `slice`: what a platform that takes a whole file in one
 * request (a form, a raw body) is sent, never the file in one piece. A
 * store that answers fewer bytes than asked is unavailable, so the body
 * is never shorter than its length said.
 */
export const streamOf = (
  files: MediaFiles["Service"],
  file: Delivered,
): Upload<MediaRefused | Unavailable> => ({
  length: file.byteSize,
  chunks: chunksOf(files, file, { start: 0, end: file.byteSize }),
});

/** The bytes of `range` of the file, a chunk (`UploadChunk`) at a time. */
export const chunksOf = (files: MediaFiles["Service"], file: Delivered, range: Range) =>
  UploadChunk.pipe(
    Effect.service,
    Effect.map((chunk) =>
      Stream.paginate(range.start, (start: number) => {
        if (start >= range.end) return Effect.succeed([[], Option.none<number>()] as const);
        const end = Math.min(start + chunk, range.end);
        return files
          .slice(file, { start, end })
          .pipe(
            Effect.flatMap((bytes) =>
              bytes.byteLength === end - start
                ? Effect.succeed([
                    [bytes],
                    end < range.end ? Option.some(end) : Option.none<number>(),
                  ] as const)
                : Effect.fail(Unavailable.make({ code: "mediaStore" })),
            ),
          );
      }),
    ),
    Stream.unwrap,
  );

/**
 * How many large files a process with `memory` bytes sends at once when
 * `PEAL_MAX_CONCURRENT_UPLOADS` is not set: one per gibibyte, 2 at least
 * and 8 at most. An upload holds one chunk of its file at a time, so this
 * bounds the memory of the busiest minute, and the bandwidth and the
 * store's connections they share.
 */
export const defaultUploadSlots = (memory: number): number =>
  Math.min(8, Math.max(2, Math.floor(memory / gibibyte)));

const memoryLimit = Schema.decodeUnknownOption(
  Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThan(0)),
);

/** The memory this process may use: its container's limit (cgroup v2) when it has one, else the machine's. */
const availableMemory = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const machine = totalmem();
  return yield* fs.readFileString("/sys/fs/cgroup/memory.max").pipe(
    Effect.map((text) => {
      const limit = memoryLimit(text.trim());
      return limit._tag === "Some" ? Math.min(limit.value, machine) : machine;
    }),
    // No cgroup file, as outside Linux: the machine's memory stands.
    Effect.orElseSucceed(() => machine),
  );
}).pipe(Effect.provide(NodeServices.layer));

/** `PEAL_MAX_CONCURRENT_UPLOADS`: the large files one process sends to platforms at once; unset, from its memory. */
export const uploadSlotsConfig = Effect.gen(function* () {
  const memory = yield* availableMemory;
  return yield* Config.schema(
    Schema.Int.check(Schema.isGreaterThan(0)),
    "PEAL_MAX_CONCURRENT_UPLOADS",
  ).pipe(Config.withDefault(defaultUploadSlots(memory)));
});

/** Takes one of `slots` for a large file until the scope closes; waiting can be given up (a shutdown). */
export const holdOn = (slots: Semaphore.Semaphore) => (file: Delivered) =>
  file.byteSize < largeUpload ? Effect.void : slots.takeScoped(1);

/** A file's byte range, `end` excluded. */
export interface Range {
  readonly start: number;
  readonly end: number;
}

/** How the bytes are read: from the bucket through the signed URL, or from the in-memory bucket. */
export class FileBytes extends Context.Service<
  FileBytes,
  {
    readonly read: (file: Delivered) => Effect.Effect<Uint8Array, MediaRefused | Unavailable>;
    readonly slice: (
      file: Delivered,
      range: Range,
    ) => Effect.Effect<Uint8Array, MediaRefused | Unavailable>;
  }
>()("Peal/Platforms/FileBytes") {}

/** A range no file has: refused before anything is read. */
const badRange = (range: Range) =>
  !Number.isSafeInteger(range.start) ||
  !Number.isSafeInteger(range.end) ||
  range.start < 0 ||
  range.end <= range.start;

/** Through the signed download the media model gave, from the bucket itself (S3's API, R2). */
export const BucketBytes = Layer.effect(
  FileBytes,
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient;

    /** The file, or the range of it, through the signed download: the URL is a credential until it expires, no span carries it. */
    const fetched = (file: Delivered, range: Range | null) =>
      Effect.gen(function* () {
        const headers =
          range === null
            ? file.download.headers
            : { ...file.download.headers, range: `bytes=${range.start}-${range.end - 1}` };
        const response = yield* http
          .execute(
            HttpClientRequest.get(file.download.url).pipe(HttpClientRequest.setHeaders(headers)),
          )
          .pipe(Effect.mapError(() => Unavailable.make({ code: "mediaStore" })));
        if (response.status === 404) return yield* MediaRefused.make({ code: "mediaUnavailable" });
        // A range past the end: nothing there.
        if (response.status === 416) return new Uint8Array();
        if (response.status !== 200 && !(range !== null && response.status === 206)) {
          return yield* Unavailable.make({ code: "mediaStore" });
        }
        const buffer = yield* response.arrayBuffer.pipe(
          Effect.mapError(() => Unavailable.make({ code: "mediaStore" })),
        );
        const bytes = new Uint8Array(buffer);

        // A store that ignored the range answered the whole file: cut it here.
        return range !== null && response.status === 200
          ? bytes.subarray(range.start, range.end)
          : bytes;
      }).pipe(Effect.withTracerEnabled(false));
    return FileBytes.of({
      read: (file) => fetched(file, null),
      slice: (file, range) =>
        badRange(range)
          ? Effect.fail(MediaRefused.make({ code: "badRange" }))
          : fetched(file, range),
    });
  }),
);

/** From the in-memory bucket, by the file's key: tests and the local entry. */
export const MemoryBytes = Layer.effect(
  FileBytes,
  Effect.gen(function* () {
    const files = yield* MemoryFiles;

    const read = (file: Delivered) =>
      files
        .get(file.key)
        .pipe(
          Effect.flatMap((stored) =>
            stored === undefined
              ? Effect.fail(MediaRefused.make({ code: "mediaUnavailable" }))
              : Effect.succeed(stored.bytes),
          ),
        );
    return FileBytes.of({
      read,
      slice: (file, range) =>
        badRange(range)
          ? Effect.fail(MediaRefused.make({ code: "badRange" }))
          : Effect.map(read(file), (bytes) => bytes.subarray(range.start, range.end)),
    });
  }),
);

/** The media model's client, handed over once that model is hosted. */
export class MediaClientSlot extends Context.Service<
  MediaClientSlot,
  Deferred.Deferred<MediaClient>
>()("Peal/Platforms/MediaClientSlot") {}

/**
 * The adapters are built with the outside services, below every model,
 * and the media model's client after it: the files wait for that client,
 * which {@link fillMediaFiles} hands over once media is up, in the same
 * build (as the publishing ports' `OutgoingReader`). One slot per build.
 */
export const MediaFilesSlot = Layer.effectContext(
  Effect.gen(function* () {
    const slot = yield* Deferred.make<MediaClient>();
    const bytes = yield* FileBytes;
    const uploadSlots = yield* uploadSlotsConfig.pipe(Effect.orDie);
    const uploads = yield* Semaphore.make(uploadSlots);

    const files = MediaFiles.of({
      deliver: ({ workspaceId, assetId, minutes }) =>
        Deferred.await(slot).pipe(
          Effect.flatMap((media) =>
            media.Delivery(
              { workspaceId, assetId, ...(minutes === undefined ? {} : { minutes }) },
              { atLeast: [] },
            ),
          ),
          Effect.catchTag(["AssetNotFound", "NotPublishable"], () =>
            Effect.fail(MediaRefused.make({ code: "mediaUnavailable" })),
          ),
          Effect.catchTag("RpcClientError", () =>
            Effect.fail(Unavailable.make({ code: "mediaStore" })),
          ),
        ),
      bytes: bytes.read,
      slice: bytes.slice,
      hold: holdOn(uploads),
    });
    return Context.make(MediaClientSlot, slot).pipe(Context.add(MediaFiles, files));
  }),
);

/** Hands the media model's client to the files' slot, once media is hosted. */
export const fillMediaFiles = Layer.effectDiscard(
  Effect.gen(function* () {
    const slot = yield* MediaClientSlot;
    const media = yield* MediaInternalApiClient;
    yield* Deferred.succeed(slot, media);
  }),
);
