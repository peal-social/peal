import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { AddressDigest } from "./AddressDigest.id.ts";
import { InvitationId } from "./Invitation.id.ts";

/**
 * The invitations sent to one address, by the address's keyed digest
 * (never the address): their ids and the workspace's name as it was then,
 * newest last. It only grows: whether each is still pending is the
 * `Invitations` view's answer, which the server reads for each before it
 * shows a person what waits for them. Internal: no middleware, so only the
 * in-process InternalApi serves it, to the route that answers a signed-in
 * person with a confirmed address.
 */
export class InvitationsFor extends Domain.View(
  "InvitationsFor",
  {
    from: [Workspace],
    key: AddressDigest,
    keyOf: {
      InvitationSent: ({ event }) => event.addressDigest,
    },
    state: Schema.Struct({
      invitations: Schema.Array(
        Schema.Struct({ invitationId: InvitationId, workspaceName: Schema.String }),
      ),
    }),
    initial: { invitations: [] },
    evolve: {
      InvitationSent: (v, e) => ({
        invitations: [
          ...v.invitations.filter((each) => each.invitationId !== e.invitationId),
          { invitationId: e.invitationId, workspaceName: e.workspaceName },
        ].slice(-100),
      }),
    },
  },
  { description: "The invitations sent to one address, by the address's keyed digest." },
) {}
