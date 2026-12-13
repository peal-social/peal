import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Schedule from "effect/Schedule";
import {
  AltTextTooLong,
  IdempotencyKeyReused,
  ImportFailed,
  MediaNotFound,
  MediaRejected,
  MediaTooLarge,
  StorageFull,
  UnsupportedMediaType,
  UploadExpired,
} from "peal-contract/Errors";
import type { MediaSchema } from "peal-contract/MediaGroup";
import { keyOf } from "peal-domain-media/Asset/Key";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { fetchForImport } from "../Media/Import.ts";
import { StoredFiles } from "../Media/StoredFiles.ts";
import { PublicHttp } from "../Outbound/PublicHttp.ts";
import { MediaAnswers } from "./Answering.ts";
import { answer, atSurface } from "./Domain.ts";

export type PublicMedia = typeof MediaSchema.Type;

export const mediaNotFound = (rejection: { readonly assetId: string }) =>
  MediaNotFound.make({ mediaId: rejection.assetId });

/** Reads a workspace media asset in the contract's shape. */
export const readPublicMedia = Effect.fn(function* (
  id: string,
  headers: Headers.Headers,
  from: (typeof MediaApi.Client)["Service"],
) {
  const file = yield* from.Details.get(MediaAssetId.make(id), {
    headers: atSurface("api", headers),
  }).pipe(answer({ AssetNotFound: mediaNotFound }));
  if (
    file === null ||
    file.status === null ||
    file.contentType === null ||
    file.kind === null ||
    file.createdAt === null
  ) {
    return yield* MediaNotFound.make({ mediaId: id });
  }

  const failure = file.probe === null || file.probe === "pending" ? null : file.probe;
  return {
    id,
    status: file.status,
    contentType: file.contentType,
    kind: file.kind,
    byteSize: file.byteSize,
    fileName: file.fileName,
    altText: file.altText,
    createdAt: file.createdAt,
    metadata: file.metadata === null ? null : { ...file.metadata },
    probeFailure: failure,
    rejection: file.rejection,
    usedBy: file.holders.map((holder) => ({ ...holder })),
  } satisfies PublicMedia;
});

/** Polls until a file finishes probing (`ready` or `rejected`) or the bounded wait expires. */
export const waitForProbe = Effect.fn(function* (
  id: string,
  headers: Headers.Headers,
  from: (typeof MediaApi.Client)["Service"],
) {
  let latest = yield* readPublicMedia(id, headers, from);
  if (latest.status === "ready" || latest.status === "rejected" || latest.status === "pending") {
    return latest;
  }
  const settled = yield* readPublicMedia(id, headers, from).pipe(
    Effect.repeat({
      schedule: Schedule.spaced("50 millis"),
      times: 200,
      until: (current) => current.status === "ready" || current.status === "rejected",
    }),
  );

  latest = settled;
  return latest;
});

/**
 * Imports a public HTTPS file into the workspace media library via `PublicHttp`,
 * `StoredFiles`, and `MediaApi`, reusing an already-imported asset under the same
 * idempotency-derived `assetId`. When `waitForReady` is true, waits for probing
 * to finish and fails with `MediaRejected` if the file fails probing.
 */
export const importMediaFromUrl = Effect.fn(function* (input: {
  readonly workspaceId: WorkspaceId;
  readonly assetId: MediaAssetId;
  readonly url: string;
  readonly fileName?: string;
  readonly altText?: string;
  readonly commandId?: string;
  readonly headers: Headers.Headers;
  readonly waitForReady?: boolean;
}) {
  const media = yield* MediaApi.Client;
  const answers = yield* MediaAnswers;
  const files = yield* StoredFiles;
  const http = yield* PublicHttp;

  const before = yield* readPublicMedia(input.assetId, input.headers, answers).pipe(Effect.option);
  if (before._tag === "Some") {
    const existing = input.waitForReady
      ? yield* waitForProbe(input.assetId, input.headers, answers).pipe(
          Effect.catchTag("MediaNotFound", Effect.die),
        )
      : before.value;
    if (input.waitForReady && existing.status === "rejected") {
      return yield* MediaRejected.make(
        existing.rejection === null ? {} : { reason: existing.rejection },
      );
    }
    return existing;
  }

  const fetched = yield* fetchForImport(input.url).pipe(
    Effect.provideService(PublicHttp, http),
    Effect.catchTag(
      "ImportRefused",
      (refused): Effect.Effect<never, ImportFailed | UnsupportedMediaType> =>
        refused.reason === "unsupportedType"
          ? Effect.fail(
              UnsupportedMediaType.make(
                refused.contentType === undefined ? {} : { contentType: refused.contentType },
              ),
            )
          : Effect.fail(ImportFailed.make({ reason: refused.reason })),
    ),
  );

  const options = {
    headers: atSurface("api", input.headers),
    consistency: "strong" as const,
  };
  yield* media
    .CreateUpload(
      {
        assetId: input.assetId,
        workspaceId: input.workspaceId,
        contentType: fetched.contentType,
        byteSize: fetched.bytes.byteLength,
        ...(input.fileName === undefined ? {} : { fileName: input.fileName }),
        ...(input.altText === undefined ? {} : { altText: input.altText }),
      },
      {
        ...options,
        ...(input.commandId === undefined ? {} : { commandId: input.commandId }),
      },
    )
    .pipe(
      answer({
        AssetExists: IdempotencyKeyReused,
        UnsupportedType: UnsupportedMediaType,
        TooLarge: MediaTooLarge,
        AltTextTooLong,
        StorageFull,
      }),
    );

  yield* files.write(
    keyOf(input.workspaceId, input.assetId, fetched.contentType),
    fetched.contentType,
    fetched.bytes,
  );
  yield* media
    .CompleteUpload({ assetId: input.assetId, workspaceId: input.workspaceId }, options)
    .pipe(
      answer({
        AssetNotFound: mediaNotFound,
        AssetExpired: UploadExpired,
        AssetRejected: MediaRejected,
      }),
      Effect.orDie,
    );

  const current = input.waitForReady
    ? yield* waitForProbe(input.assetId, input.headers, answers).pipe(Effect.orDie)
    : yield* readPublicMedia(input.assetId, input.headers, answers).pipe(Effect.orDie);
  if (input.waitForReady && current.status === "rejected") {
    return yield* MediaRejected.make(
      current.rejection === null ? {} : { reason: current.rejection },
    );
  }

  return current;
});
