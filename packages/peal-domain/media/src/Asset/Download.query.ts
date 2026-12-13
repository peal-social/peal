import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readMedia } from "../Grants.ts";
import { SignedRequest, Signer } from "../Systems/Signer.ts";
import { Asset } from "./Asset.aggregate.ts";
import { AssetNotFound } from "./AssetNotFound.rejection.ts";
import { ContentType } from "./Format.ts";
import { NotPublishable } from "./HoldAsset.command.ts";
import { statusOf } from "./State.ts";

/** How long a member's address to a file works: long enough for a screen, short enough to stay the member's. */
export const downloadMinutes = 15;

/**
 * Where a member reads a ready file of their workspace: a signed GET to the
 * bucket, working for {@link downloadMinutes}, and its type. What the media
 * screens and the editor show. Never its key, nor an address that outlives
 * the minutes it was signed for.
 */
export class Download extends Domain.Query(
  "Download",
  {
    middleware: [Session],
    input: { assetId: MediaAssetId },
    success: Schema.Struct({
      assetId: MediaAssetId,
      contentType: ContentType,
      download: SignedRequest,
    }),
    rejects: [MissingPermission, AssetNotFound, NotPublishable],
  },
  {
    description: `A ready file's address in the bucket, for ${downloadMinutes} minutes, with its type: what a screen shows it from. Needs media:read.`,
  },
) {}

/** A member of the file's workspace with media:read; a file of another workspace reads as none, one not ready as not publishable. */
export const DownloadLive = Download.toLayer(
  Effect.gen(function* () {
    const assets = yield* Asset;
    const signer = yield* Signer;

    return Effect.fn(function* ({ assetId }) {
      const actor = yield* memberWith(readMedia);
      const s = yield* assets.get(assetId);
      if (
        !(
          s._tag === "Pending" ||
          s._tag === "Uploaded" ||
          s._tag === "Ready" ||
          s._tag === "Rejected"
        ) ||
        s.facts.workspaceId !== actor.workspaceId
      ) {
        return yield* AssetNotFound.make({ assetId });
      }
      if (s._tag !== "Ready")
        return yield* NotPublishable.make({ assetId, reason: "notReady", status: statusOf(s) });
      const expiresAt = DateTime.addDuration(
        yield* DateTime.now,
        Duration.minutes(downloadMinutes),
      );

      return {
        assetId,
        contentType: s.facts.contentType,
        download: yield* signer.download({ key: s.facts.key, expiresAt }),
      };
    });
  }),
);
