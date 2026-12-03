import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * The billing model, as articles need it when one is due: whether the
 * workspace holds more social accounts or members than its plan allows. Articles
 * count in no month's posts. The server implements it with billing's
 * `Limits` query; billing off grants everything (`Within`).
 */
export class Plan extends Domain.ExternalSystem(
  "Plan",
  {
    standing: {
      args: { workspaceId: WorkspaceId },
      success: Schema.Union([Schema.TaggedStruct("Within", {}), Schema.TaggedStruct("Over", {})]),
    },
  },
  {
    description: "Billing's limits: whether a workspace is within its plan when an article is due.",
  },
) {}
