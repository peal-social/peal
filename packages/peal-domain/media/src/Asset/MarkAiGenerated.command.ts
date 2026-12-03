import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AssetNotFound } from "./AssetNotFound.rejection.ts";

/** Whether a file was made or changed by AI changed. */
export class AiGeneratedMarked extends Domain.Event("AiGeneratedMarked", {
  aiGenerated: Schema.Boolean,
}) {}

/**
 * Say whether a file was made or changed by AI: what the platforms' AI
 * labels are offered from when a post shows it. Any time, whatever the
 * file's status; saying what it already says records nothing.
 */
export class MarkAiGenerated extends Domain.Command(
  "MarkAiGenerated",
  {
    middleware: [Session, Audited],
    input: { assetId: MediaAssetId, workspaceId: WorkspaceId, aiGenerated: Schema.Boolean },
    events: [AiGeneratedMarked],
    rejects: [MissingPermission, AssetNotFound],
    reply: { aiGenerated: Schema.Boolean },
  },
  {
    description:
      "Says whether a file was made or changed by AI, which the platforms' AI labels are offered from when a post shows it. Needs media:upload.",
  },
) {}
