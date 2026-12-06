import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { InvitationId } from "./Invitation.id.ts";
import { InvitationClaimed } from "./Invite.command.ts";

/**
 * One invitation id, and whether any workspace ever used it. Every invitation
 * claims its id here, and nothing removes the claim: once drawn, it is never
 * claimed again — neither by another workspace (which would otherwise
 * overwrite the global `Invitations` view and shred its vault key) nor by the
 * same workspace after cancellation, acceptance or expiry (which would collide
 * with the expiry schedule's id). It holds the id alone, nothing of anyone.
 */
export class InvitationClaim extends Domain.Aggregate(
  "InvitationClaim",
  {
    id: InvitationId,
    state: Schema.Union([Schema.TaggedStruct("Free", {}), Schema.TaggedStruct("Held", {})]),
    initial: { _tag: "Free" },
    events: [InvitationClaimed],
    evolve: {
      InvitationClaimed: () => ({ _tag: "Held" as const }),
    },
  },
  {
    description:
      "One invitation id, and whether any workspace ever used it: never claimed twice, across workspaces or after it ends.",
  },
) {}
