import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** A workspace's member, with the permissions asked about that their role holds now. */
export const Holder = Schema.Struct({ userId: UserId, permissions: Schema.Array(Schema.String) });

/**
 * The workspace's members as the access model knows them now, as a request
 * of theirs would be decided: banned accounts and members whose account
 * lacks the second step the workspace requires hold nothing. The server
 * implements it with the access model's internal Api. Ids and permissions
 * only: never a name nor an address.
 */
export class Members extends Domain.ExternalSystem(
  "Members",
  {
    /** Every member holding at least one of `permissions`, each with those of them they hold. */
    list: {
      args: { workspaceId: WorkspaceId, permissions: Schema.Array(Schema.String) },
      success: { members: Schema.Array(Holder) },
    },
    /** One person's permissions in the workspace now; null once they are no longer a member. */
    member: {
      args: { workspaceId: WorkspaceId, userId: UserId },
      success: { permissions: Schema.String.pipe(Schema.Array, Schema.NullOr) },
    },
  },
  { description: "The workspaces' members and what their roles hold now." },
) {}
