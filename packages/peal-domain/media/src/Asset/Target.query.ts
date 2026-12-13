import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { SignedRequest, Signer } from "../Systems/Signer.ts";
import { Asset } from "./Asset.aggregate.ts";
import { AssetNotFound } from "./AssetNotFound.rejection.ts";
import { AssetExpired } from "./CompleteUpload.command.ts";
import { lastSignature, partsOf, signedUntil } from "./Plan.ts";
import { Status, statusOf } from "./State.ts";

/** The file is not waiting for its bytes: they were sent, checked, or refused. */
export class NotPending extends Domain.Rejection(
  "NotPending",
  { assetId: MediaAssetId, status: Status },
  { httpApiStatus: 409, description: "The file is not waiting for its bytes (`status`)." },
) {}

/** The bucket has not opened the file's multipart upload yet: ask again in a moment. */
export class PartsNotOpen extends Domain.Rejection(
  "PartsNotOpen",
  { assetId: MediaAssetId },
  {
    httpApiStatus: 409,
    description: "The file's parts cannot be signed yet. Ask again in a moment.",
  },
) {}

/** Where the client sends a pending file's bytes: one signed request, or one per part. */
export const UploadTarget = Schema.Union([
  Schema.TaggedStruct("Single", { request: SignedRequest }),
  Schema.TaggedStruct("Multipart", {
    partSize: Schema.Int,
    parts: Schema.Array(
      Schema.Struct({ partNumber: Schema.Int, byteSize: Schema.Int, request: SignedRequest }),
    ),
  }),
]);
export type UploadTarget = typeof UploadTarget.Type;

/**
 * The signed requests that send a pending file's bytes straight to the
 * bucket. Asked again, it signs again: the requests are never kept.
 */
export class Target extends Domain.Query(
  "Target",
  {
    input: { assetId: MediaAssetId },
    success: UploadTarget,
    middleware: [Session],
    rejects: [MissingPermission, AssetNotFound, AssetExpired, NotPending, PartsNotOpen],
  },
  {
    description:
      "Signs the requests that send a pending file's bytes straight to the bucket: one PUT, or one PUT per part, each with its exact size, and until when each can start. Ask again for fresh ones. A large file's parts can be signed a moment after it is declared. Needs media:upload.",
  },
) {}

/**
 * A member with media:upload, for a pending file of their workspace. No
 * request outlives the upload's window less an hour, so nothing reaches the
 * bucket after the window closes.
 */
export const TargetLive = Target.toLayer(
  Effect.gen(function* () {
    const assets = yield* Asset;
    const signer = yield* Signer;

    return Effect.fn(function* ({ assetId }) {
      const actor = yield* memberWith("media:upload");
      const s = yield* assets.get(assetId);
      if (
        s._tag === "Absent" ||
        s._tag === "Deleted" ||
        s.facts.workspaceId !== actor.workspaceId
      ) {
        return yield* AssetNotFound.make({ assetId });
      }
      const now = yield* DateTime.now;
      if (
        s._tag === "Expired" ||
        (s._tag === "Pending" &&
          DateTime.isGreaterThanOrEqualTo(now, lastSignature(s.windowEndsAt)))
      ) {
        return yield* AssetExpired.make({ assetId });
      }
      if (s._tag !== "Pending" || s.checking)
        return yield* NotPending.make({ assetId, status: statusOf(s) });
      const { key, contentType, byteSize } = s.facts;
      const expiresAt = signedUntil(s.plan, now, s.windowEndsAt);
      if (s.plan._tag === "Single") {
        return {
          _tag: "Single" as const,
          request: yield* signer.upload({ key, contentType, byteSize, expiresAt }),
        };
      }
      const { uploadId } = s;
      if (uploadId === null) return yield* PartsNotOpen.make({ assetId });
      const parts = yield* Effect.forEach(
        partsOf(byteSize, s.plan.partSize),
        (part) =>
          signer
            .part({
              key,
              uploadId,
              partNumber: part.partNumber,
              byteSize: part.byteSize,
              expiresAt,
            })
            .pipe(Effect.map((request) => ({ ...part, request }))),
        { concurrency: 1 },
      );

      return { _tag: "Multipart" as const, partSize: s.plan.partSize, parts };
    });
  }),
);
