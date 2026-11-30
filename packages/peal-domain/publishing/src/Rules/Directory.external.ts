import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Facts } from "./Known.context.ts";

/**
 * The accounts and media models, as publishing reads them before it gives a
 * post its time: of the accounts and files named, those of the workspace
 * that take posts or are ready, with what the platforms' rules read of each.
 * The server implements it with the two models' internal Apis, and the
 * `LookUp` middleware with it; a policy that sends a post on someone's
 * behalf (a recycling rule, a feed) asks it itself. It only reads, so it is
 * safe to ask twice.
 */
export class Directory extends Domain.ExternalSystem(
  "Directory",
  {
    lookUp: {
      args: { workspaceId: WorkspaceId, accountIds: Schema.Array(ChannelId), assetIds: Schema.Array(MediaAssetId) },
      success: Facts,
    },
  },
  { description: "The workspace's accounts and files, as the platforms' rules read them." },
) {}
