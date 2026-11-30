import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * The access model, as publishing needs it when a rule acts for whoever
 * started it (a recycling rule, a feed, a follow-up): what that member may
 * do in the workspace now. `Gone` when they left it or their social account was
 * closed: the rule stops. The server implements it with the access model's
 * internal Api. It only reads, so it is safe to ask twice.
 */
export class Members extends Domain.ExternalSystem(
  "Members",
  {
    now: {
      args: { workspaceId: WorkspaceId, userId: UserId },
      success: Schema.Union([
        Schema.TaggedStruct("Member", { permissions: Schema.Array(Schema.String) }),
        Schema.TaggedStruct("Gone", {}),
      ]),
    },
  },
  { description: "What a member may do in a workspace now, for a rule that acts for them." },
) {}
