import {
  DateTime,
  Duration,
  Effect,
  Match,
  Option,
  Predicate,
  Schedule,
  Schema,
} from "effect";
import { contentTypeOf, kindOf } from "peal-domain-media/Asset/Format";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { sendOnce } from "#api/atoms.ts";
import { inWorkspace } from "#api/domain.ts";
import type { MediaApi } from "#api/domain.ts";
import { withDetails } from "#media/media.ts";
import type { Media } from "#media/media.ts";
import { UploadFailed } from "#media/upload-failed.ts";
import type { UploadFailureReason } from "#media/upload-failed.ts";
import type { UploadApi } from "#media/upload-file.ts";

type Client = (typeof MediaApi.Client)["Service"];

const PlainTagSchema = Schema.Literals([
  "AssetExpired",
  "MissingPermission",
  "NotSignedIn",
  "PersonRequired",
  "SecondStepRequired",
  "Unauthorized",
  "UnknownOutcome",
  "UnsupportedType",
  "WorkspaceNotFound",
]);

// The refusals that need nothing more than their reason, by tag: the
// media model's, the session's, and a call whose answer was lost.
const reasons = {
  AssetExpired: "linkExpired",
  MissingPermission: "forbidden",
  NotSignedIn: "signedOut",
  PersonRequired: "forbidden",
  SecondStepRequired: "forbidden",
  Unauthorized: "signedOut",
  UnknownOutcome: "network",
  UnsupportedType: "unsupportedType",
  WorkspaceNotFound: "workspaceNotFound",
} as const satisfies Record<typeof PlainTagSchema.Type, UploadFailureReason>;

const decodePlain = Schema.decodeUnknownOption(
  Schema.Struct({ _tag: PlainTagSchema })
);

// The refusals that carry what the uploader says of them.
const decodeCarrying = Schema.decodeUnknownOption(
  Schema.Union([
    Schema.TaggedStruct("TooLarge", { maxByteSize: Schema.Int }),
    Schema.TaggedStruct("StorageFull", { allowance: Schema.Int }),
    Schema.TaggedStruct("AltTextTooLong", { maxLength: Schema.Int }),
    Schema.TaggedStruct("AssetRejected", { reason: Schema.String }),
  ])
);

const carried = (
  refusal: Option.Option.Value<ReturnType<typeof decodeCarrying>>
): UploadFailed =>
  Match.valueTags(refusal, {
    AltTextTooLong: ({ maxLength }) =>
      new UploadFailed({ limit: maxLength, reason: "altTextTooLong" }),
    AssetRejected: ({ reason }) =>
      new UploadFailed({
        reason: reason === "sizeMismatch" ? "rejectedSize" : "rejectedType",
      }),
    StorageFull: ({ allowance }) =>
      new UploadFailed({ limit: allowance, reason: "storageFull" }),
    TooLarge: ({ maxByteSize }) =>
      new UploadFailed({ limit: maxByteSize, reason: "tooLarge" }),
  });

/**
 * What a refusal of the media model means for the person uploading.
 * Anything else, such as a transport or decoding failure, is unexpected.
 */
export const failureOf = (error: { readonly _tag: string }): UploadFailed =>
  Option.match(decodePlain(error), {
    onNone: () =>
      Option.match(decodeCarrying(error), {
        onNone: () => new UploadFailed({ reason: "unexpected" }),
        onSome: carried,
      }),
    onSome: ({ _tag }) => new UploadFailed({ reason: reasons[_tag] }),
  });

/** A file not waiting for its bytes yet: its parts are signed a moment after it is declared. */
const partsNotOpen = Predicate.isTagged("PartsNotOpen");

/** How long completing an upload follows the file before it gives up waiting. */
const followFor = Duration.minutes(2);

/**
 * The file once checked: ready, or stored with a probe that cannot read
 * it (it stays in the library, uploaded); refused when what arrived was
 * not what was declared.
 */
const settled = (details: {
  readonly status: Media["status"] | null;
  readonly probe: string | null;
  readonly probeFinal: boolean;
}) =>
  details.status === "ready" ||
  details.status === "rejected" ||
  details.status === null ||
  (details.status === "uploaded" &&
    details.probe !== "pending" &&
    details.probeFinal);

/** The media model's commands and reads, in one workspace, as an upload uses them. */
const ignoreReceipt = (): void => {
  // A caller with no list to keep current.
};

/** What a declaration answered: the receipt a read of the list waits for. */
export type DeclaredReceipt = Effect.Success<
  ReturnType<Client["CreateUpload"]>
>;

export const uploadApiOf = (
  client: Client,
  workspaceId: string,
  /** Told the declaration's receipt, so the library lists the file at once. */
  onDeclared: (receipt: DeclaredReceipt) => void = ignoreReceipt
): UploadApi => {
  const options = inWorkspace(workspaceId);
  const workspace = WorkspaceId.make(workspaceId);

  const read = (assetId: MediaAssetId) =>
    client.Details.get(assetId, options).pipe(Effect.mapError(failureOf));

  return {
    complete: (mediaId) =>
      Effect.gen(function* complete() {
        const assetId = MediaAssetId.make(mediaId);

        yield* sendOnce((commandId) =>
          client.CompleteUpload(
            { assetId, workspaceId: workspace },
            { ...options, commandId }
          )
        ).pipe(Effect.mapError(failureOf));

        // The bucket is checked and the file probed outside the command:
        // the file's details follow it there.
        const details = yield* read(assetId).pipe(
          Effect.repeat({
            schedule: Schedule.spaced(Duration.seconds(1)).pipe(
              Schedule.upTo({ duration: followFor })
            ),
            until: (state) => state !== null && settled(state),
          })
        );

        if (details?.status === "rejected") {
          return yield* new UploadFailed({
            reason:
              details.rejection === "sizeMismatch"
                ? "rejectedSize"
                : "rejectedType",
          });
        }

        if (
          details === null ||
          details.status === null ||
          details.contentType === null ||
          details.kind === null ||
          details.createdAt === null
        ) {
          return yield* new UploadFailed({ reason: "unexpected" });
        }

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
          details
        );
      }),
    create: (upload) =>
      Effect.gen(function* create() {
        const contentType = contentTypeOf(upload.contentType);

        if (contentType === undefined) {
          return yield* new UploadFailed({ reason: "unsupportedType" });
        }

        // The client draws the file's id; a retry sends the same one.
        const assetId = MediaAssetId.make(globalThis.crypto.randomUUID());

        // The name and the description go only where there is one.
        const declared = {
          assetId,
          byteSize: upload.byteSize,
          contentType: upload.contentType,
          workspaceId: workspace,
        };

        const named =
          upload.fileName === null
            ? declared
            : { ...declared, fileName: upload.fileName };

        const input =
          upload.altText === null
            ? named
            : { ...named, altText: upload.altText };

        const receipt = yield* sendOnce((commandId) =>
          client.CreateUpload(input, {
            ...options,
            commandId,
            consistency: "strong",
          })
        ).pipe(Effect.mapError(failureOf));

        onDeclared(receipt);

        const target = yield* client.Target({ assetId }, options).pipe(
          Effect.retry({
            schedule: Schedule.spaced(Duration.seconds(1)),
            times: 10,
            while: partsNotOpen,
          }),
          Effect.mapError(failureOf)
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
    discard: (mediaId) =>
      sendOnce((commandId) =>
        client.DeleteAsset(
          { assetId: MediaAssetId.make(mediaId), workspaceId: workspace },
          { ...options, commandId }
        )
      ).pipe(Effect.ignore),
  };
};
