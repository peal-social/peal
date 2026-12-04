import { Match, Option, Schema } from "effect";
import { UploadFailed } from "#media/upload-failed.ts";
import type { UploadFailureReason } from "#media/upload-failed.ts";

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
