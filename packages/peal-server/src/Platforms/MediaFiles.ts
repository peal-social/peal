import { InternalApi as MediaInternalApi } from "peal-domain-media/InternalApi.api";
import type { Delivered } from "peal-domain-media/Asset/Delivery.query";
import type { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { MemoryFiles } from "../Media/MemoryBucket.ts";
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
    }) => Effect.Effect<Delivered, MediaRefused | Unavailable>;
    readonly bytes: (file: Delivered) => Effect.Effect<Uint8Array, MediaRefused | Unavailable>;
  }
>()("Peal/Platforms/MediaFiles") {}

/** How the bytes are read: from the bucket through the signed URL, or from the in-memory bucket. */
export class FileBytes extends Context.Service<
  FileBytes,
  { readonly read: (file: Delivered) => Effect.Effect<Uint8Array, MediaRefused | Unavailable> }
>()("Peal/Platforms/FileBytes") {}

/** Through the signed download the media model gave, from the bucket itself (S3's API, R2). */
export const BucketBytes = Layer.effect(
  FileBytes,
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient;
    return FileBytes.of({
      read: (file) =>
        Effect.gen(function* () {
          const response = yield* http
            .execute(HttpClientRequest.get(file.download.url).pipe(HttpClientRequest.setHeaders(file.download.headers)))
            .pipe(Effect.mapError(() => new Unavailable({ code: "mediaStore" })));
          if (response.status === 404) return yield* new MediaRefused({ code: "mediaUnavailable" });
          if (response.status !== 200) return yield* new Unavailable({ code: "mediaStore" });
          const buffer = yield* response.arrayBuffer.pipe(Effect.mapError(() => new Unavailable({ code: "mediaStore" })));
          return new Uint8Array(buffer);
          // The URL is a credential until it expires: no span carries it.
        }).pipe(Effect.withTracerEnabled(false)),
    });
  }),
);

/** From the in-memory bucket, by the file's key: tests and the local entry. */
export const MemoryBytes = Layer.effect(
  FileBytes,
  Effect.gen(function* () {
    const files = yield* MemoryFiles;
    return FileBytes.of({
      read: (file) =>
        files
          .get(file.key)
          .pipe(
            Effect.flatMap((stored) =>
              stored === undefined ? Effect.fail(new MediaRefused({ code: "mediaUnavailable" })) : Effect.succeed(stored.bytes),
            ),
          ),
    });
  }),
);

/** The media model's client, handed over once that model is hosted. */
export class MediaClientSlot extends Context.Service<MediaClientSlot, Deferred.Deferred<MediaClient>>()(
  "Peal/Platforms/MediaClientSlot",
) {}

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
    const files = MediaFiles.of({
      deliver: ({ workspaceId, assetId }) =>
        Deferred.await(slot).pipe(
          Effect.flatMap((media) => media.Delivery({ workspaceId, assetId }, { atLeast: [] })),
          Effect.catchTag(["AssetNotFound", "NotPublishable"], () => Effect.fail(new MediaRefused({ code: "mediaUnavailable" }))),
          Effect.catchTag("RpcClientError", () => Effect.fail(new Unavailable({ code: "mediaStore" }))),
        ),
      bytes: bytes.read,
    });
    return Context.make(MediaClientSlot, slot).pipe(Context.add(MediaFiles, files));
  }),
);

/** Hands the media model's client to the files' slot, once media is hosted. */
export const fillMediaFiles = Layer.effectDiscard(
  Effect.gen(function* () {
    const slot = yield* MediaClientSlot;
    yield* Deferred.succeed(slot, yield* MediaInternalApiClient);
  }),
);
