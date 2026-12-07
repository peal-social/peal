import { DateTime, Duration, Effect, Match, Option, Predicate, Schedule, Schema } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { contentTypeOf, kindOf } from "peal-domain-media/Asset/Format";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { inWorkspace } from "#api/domain.ts";
import type { MediaApi } from "#api/domain.ts";
import { UnknownOutcome } from "#api/unknown-outcome.ts";
import { withDetails } from "#media/media.ts";
import type { Media } from "#media/media.ts";
import { UploadFailed } from "#media/upload-failed.ts";
import type { UploadFailureReason } from "#media/upload-failed.ts";
import type { UploadApi } from "#media/upload-file.ts";

type Client = (typeof MediaApi.Client)["Service"];

const PlainTagSchema = Schema.Literals([
  "AssetExpired",
  "Busy",
  "MissingPermission",
  "NotSignedIn",
  "PersonRequired",
  "RateLimited",
  "RpcClientError",
  "SecondStepRequired",
  "Unauthorized",
  "UnknownOutcome",
  "UnsupportedType",
  "WorkspaceNotFound",
]);

// The refusals that need nothing more than their reason, by tag: the
// media model's, the session's, rate limiting, and a call whose answer was lost.
const reasons = {
  AssetExpired: "linkExpired",
  Busy: "busy",
  MissingPermission: "forbidden",
  NotSignedIn: "signedOut",
  PersonRequired: "forbidden",
  RateLimited: "busy",
  RpcClientError: "network",
  SecondStepRequired: "forbidden",
  Unauthorized: "signedOut",
  UnknownOutcome: "network",
  UnsupportedType: "unsupportedType",
  WorkspaceNotFound: "workspaceNotFound",
} as const satisfies Record<typeof PlainTagSchema.Type, UploadFailureReason>;

const decodePlain = Schema.decodeUnknownOption(Schema.Struct({ _tag: PlainTagSchema }));

// The refusals that carry what the uploader says of them.
const decodeCarrying = Schema.decodeUnknownOption(
  Schema.Union([
    Schema.TaggedStruct("TooLarge", { maxByteSize: Schema.Int }),
    Schema.TaggedStruct("StorageFull", { allowance: Schema.Int }),
    Schema.TaggedStruct("AltTextTooLong", { maxLength: Schema.Int }),
    Schema.TaggedStruct("AssetRejected", { reason: Schema.String }),
  ]),
);

const carried = (refusal: Option.Option.Value<ReturnType<typeof decodeCarrying>>): UploadFailed =>
  Match.valueTags(refusal, {
    AltTextTooLong: ({ maxLength }) =>
      UploadFailed.make({ limit: maxLength, reason: "altTextTooLong" }),
    AssetRejected: ({ reason }) =>
      UploadFailed.make({
        reason: reason === "sizeMismatch" ? "rejectedSize" : "rejectedType",
      }),
    StorageFull: ({ allowance }) => UploadFailed.make({ limit: allowance, reason: "storageFull" }),
    TooLarge: ({ maxByteSize }) => UploadFailed.make({ limit: maxByteSize, reason: "tooLarge" }),
  });

/**
 * What a refusal of the media model means for the person uploading.
 * Anything else, such as a transport or decoding failure, is unexpected.
 */
export const failureOf = (error: { readonly _tag: string }): UploadFailed =>
  Option.match(decodePlain(error), {
    onNone: () =>
      Option.match(decodeCarrying(error), {
        onNone: () => UploadFailed.make({ reason: "unexpected" }),
        onSome: carried,
      }),
    onSome: ({ _tag }) => UploadFailed.make({ reason: reasons[_tag] }),
  });

const sendOnce = <A, E, R>(
  send: (commandId: string) => Effect.Effect<A, E, R>,
  commandId: string = SecureRandom.uuidV4Unsafe(),
): Effect.Effect<A, E | UnknownOutcome, R> =>
  send(commandId).pipe(
    Effect.retry({
      schedule: Schedule.exponential("200 millis"),
      times: 2,
      while: (failure) => Predicate.isTagged(failure, "RpcClientError"),
    }),
    Effect.mapError((failure) =>
      Predicate.isTagged(failure, "RpcClientError") ? new UnknownOutcome({ commandId }) : failure,
    ),
  );

/** A file not waiting for its bytes yet: its parts are signed a moment after it is declared. */
const partsNotOpen = Predicate.isTagged("PartsNotOpen");

/** How long completing an upload follows the file before it gives up waiting. */
const followFor = Duration.minutes(2);

const settled = (details: {
  readonly status: Media["status"] | null;
  readonly probe: string | null;
  readonly probeFinal: boolean;
}) =>
  details.status === "ready" ||
  details.status === "rejected" ||
  details.status === null ||
  (details.status === "uploaded" && details.probe !== "pending" && details.probeFinal);

/** The media model's commands and reads, in one workspace, as an upload uses them. */
export const uploadApiOf = (client: Client, workspaceId: string): UploadApi => {
  const options = inWorkspace(workspaceId);
  const workspace = WorkspaceId.make(workspaceId);
  const completeCommandIds = new Map<string, string>();

  const read = (assetId: MediaAssetId) =>
    client.Details.get(assetId, options).pipe(Effect.mapError(failureOf));

  return {
    complete: (mediaId) =>
      Effect.gen(function* complete() {
        const assetId = MediaAssetId.make(mediaId);
        const commandId = completeCommandIds.get(mediaId) ?? SecureRandom.uuidV4Unsafe();

        completeCommandIds.set(mediaId, commandId);

        yield* sendOnce(
          (id) =>
            client.CompleteUpload(
              { assetId, workspaceId: workspace },
              { ...options, commandId: id },
            ),
          commandId,
        ).pipe(Effect.mapError(failureOf));

        const details = yield* read(assetId).pipe(
          Effect.repeat({
            schedule: Schedule.spaced(Duration.seconds(1)).pipe(
              Schedule.upTo({ duration: followFor }),
            ),
            until: (state) => state !== null && settled(state),
          }),
        );

        if (details?.status === "rejected") {
          completeCommandIds.delete(mediaId);

          return yield* UploadFailed.make({
            reason: details.rejection === "sizeMismatch" ? "rejectedSize" : "rejectedType",
          });
        }

        if (
          details === null ||
          details.status === null ||
          details.contentType === null ||
          details.kind === null ||
          details.createdAt === null
        ) {
          completeCommandIds.delete(mediaId);

          return yield* UploadFailed.make({ reason: "unexpected" });
        }

        completeCommandIds.delete(mediaId);

        return withDetails(
          {
            aiGenerated: false,
            altText: null,
            byteSize: details.byteSize,
            contentType: details.contentType,
            createdAt: details.createdAt,
            dimensions: null,
            durationMs: null,
            fileName: null,
            id: mediaId,
            kind: details.kind,
            pageCount: null,
            status: details.status,
            url: null,
          },
          details,
        );
      }),
    create: (upload) =>
      Effect.gen(function* create() {
        const contentType = contentTypeOf(upload.contentType);

        if (contentType === undefined) {
          return yield* UploadFailed.make({ reason: "unsupportedType" });
        }

        const assetId = MediaAssetId.make(SecureRandom.uuidV4Unsafe());

        const declared = {
          assetId,
          byteSize: upload.byteSize,
          contentType: upload.contentType,
          workspaceId: workspace,
        };

        const named =
          upload.fileName === null ? declared : { ...declared, fileName: upload.fileName };

        const input = upload.altText === null ? named : { ...named, altText: upload.altText };

        yield* sendOnce((commandId) =>
          client.CreateUpload(input, {
            ...options,
            commandId,
            consistency: "strong",
          }),
        ).pipe(Effect.mapError(failureOf));

        const target = yield* client.Target({ assetId }, options).pipe(
          Effect.retry({
            schedule: Schedule.spaced(Duration.seconds(1)),
            times: 10,
            while: partsNotOpen,
          }),
          Effect.mapError(failureOf),
        );

        return {
          media: {
            aiGenerated: false,
            altText: upload.altText,
            byteSize: upload.byteSize,
            contentType,
            createdAt: yield* DateTime.now,
            dimensions: null,
            durationMs: null,
            fileName: upload.fileName,
            id: assetId,
            kind: kindOf(contentType),
            pageCount: null,
            status: "pending",
            url: null,
          },
          upload: target,
        };
      }),
    discard: (mediaId) => {
      completeCommandIds.delete(mediaId);

      return sendOnce((commandId) =>
        client.DeleteAsset(
          { assetId: MediaAssetId.make(mediaId), workspaceId: workspace },
          { ...options, commandId },
        ),
      ).pipe(Effect.ignore);
    },
  };
};
