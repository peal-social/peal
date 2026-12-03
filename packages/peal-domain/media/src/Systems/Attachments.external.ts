import * as Domain from "@alchemy.run/domain";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * The drafts that show files, kept by other models: posts and articles not
 * on their way yet. They never hold a file, so deleting one does not ask
 * them; they lose it after. The server implements it with the internal Apis
 * of the publishing and articles models. Safe to call twice.
 */
export class Attachments extends Domain.ExternalSystem(
  "Attachments",
  {
    /** Drafts of the workspace stop showing the file. */
    forget: { args: { workspaceId: WorkspaceId, assetId: MediaAssetId } },
  },
  {
    description:
      "The drafts of posts and articles that show a file, which lose it once it is deleted.",
  },
) {}
