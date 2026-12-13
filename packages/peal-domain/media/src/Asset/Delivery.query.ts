import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { SignedRequest, Signer } from "../Systems/Signer.ts";
import { Asset } from "./Asset.aggregate.ts";
import { AssetNotFound } from "./AssetNotFound.rejection.ts";
import { ByteSize, ContentType, Kind, formats, kindOf } from "./Format.ts";
import { NotPublishable } from "./HoldAsset.command.ts";
import { Key } from "./Key.ts";
import { Metadata } from "./Metadata.ts";
import { statusOf } from "./State.ts";
import { AltText } from "./Text.ts";

/** How long a download URL works unless asked otherwise, and at most. */
export const defaultDownloadMinutes = 60;
export const maxDownloadMinutes = 24 * 60;

/** A ready file as a platform takes it. */
export const Delivered = Schema.Struct({
  assetId: MediaAssetId,
  contentType: ContentType,
  kind: Kind,
  byteSize: ByteSize,
  metadata: Metadata,
  altText: Schema.NullOr(AltText),
  /** What to call the file on the platform: its id and the extension of its format, never the name it came with. */
  fileName: Schema.String,
  /** Where the server's adapters read its bytes from, to upload them to a platform. */
  key: Key,
  /** A GET a platform that fetches files is given, working until its `expiresAt`. */
  download: SignedRequest,
});
export type Delivered = typeof Delivered.Type;

/**
 * A ready file of a workspace, for the publishing jobs that send it to a
 * platform: what it is, its key to read the bytes from, and a URL a
 * platform can fetch it from for `minutes`. No permission is checked: the
 * jobs act for the workspace once a post is scheduled. Only a ready file of
 * that workspace ever leaves, and never audio.
 */
export class Delivery extends Domain.Query(
  "Delivery",
  {
    input: {
      workspaceId: WorkspaceId,
      assetId: MediaAssetId,
      minutes: Schema.optionalKey(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxDownloadMinutes })),
      ),
    },
    success: Delivered,
    rejects: [AssetNotFound, NotPublishable],
  },
  {
    description:
      "A ready file of the workspace as a platform takes it: its type, size, metadata, description, key, and a URL to fetch it from for `minutes` (60 by default, at most a day).",
  },
) {}

export const DeliveryLive = Delivery.toLayer(
  Effect.gen(function* () {
    const assets = yield* Asset;
    const signer = yield* Signer;

    return Effect.fn(function* ({ workspaceId, assetId, minutes }) {
      const s = yield* assets.get(assetId);
      if (
        !(
          s._tag === "Pending" ||
          s._tag === "Uploaded" ||
          s._tag === "Ready" ||
          s._tag === "Rejected"
        ) ||
        s.facts.workspaceId !== workspaceId
      ) {
        return yield* AssetNotFound.make({ assetId });
      }
      if (s._tag !== "Ready")
        return yield* NotPublishable.make({ assetId, reason: "notReady", status: statusOf(s) });
      const { facts } = s;
      const kind = kindOf(facts.contentType);
      if (kind === "audio")
        return yield* NotPublishable.make({ assetId, reason: "audio", status: "ready" });
      const now = yield* DateTime.now;
      const expiresAt = DateTime.addDuration(
        now,
        Duration.minutes(minutes ?? defaultDownloadMinutes),
      );

      return {
        assetId,
        contentType: facts.contentType,
        kind,
        byteSize: facts.byteSize,
        metadata: s.metadata,
        altText: facts.altText,
        fileName: `${assetId}.${formats[facts.contentType].extension}`,
        key: facts.key,
        download: yield* signer.download({ key: facts.key, expiresAt }),
      };
    });
  }),
);
