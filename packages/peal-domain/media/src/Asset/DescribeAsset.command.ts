import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AltTextTooLong } from "./AltTextTooLong.rejection.ts";
import { AssetNotFound } from "./AssetNotFound.rejection.ts";
import { AltText } from "./Text.ts";

/** A file's description changed; null when it was cleared. */
export class AssetDescribed extends Domain.Event("AssetDescribed", {
  altText: Schema.NullOr(AltText),
}) {}

/**
 * Write what a file shows, for people who cannot see it: the alternative
 * text platforms attach to it. Empty text clears it. Any time, whatever the
 * file's status.
 */
export class DescribeAsset extends Domain.Command(
  "DescribeAsset",
  {
    middleware: [Session, Audited],
    input: {
      assetId: MediaAssetId,
      workspaceId: WorkspaceId,
      altText: Schema.String.check(Schema.isMaxLength(20_000)),
    },
    events: [AssetDescribed],
    rejects: [MissingPermission, AssetNotFound, AltTextTooLong],
    reply: { altText: Schema.NullOr(AltText) },
  },
  {
    description:
      "Sets what a file shows, for people who cannot see it: the alternative text platforms attach to it, at most 2,000 characters. Empty text clears it. Needs media:upload.",
  },
) {}
