import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Role } from "peal-domain-shared/Role";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { InvitationId } from "./Invitation.id.ts";

export const InvitationState = Schema.Union([
  Schema.TaggedStruct("Unknown", {}),
  Schema.TaggedStruct("Pending", {
    workspaceId: WorkspaceId,
    email: Schema.String,
    role: Role,
    expiresAt: Schema.DateTimeUtc,
  }),
  Schema.TaggedStruct("Closed", {}),
]);
export type InvitationState = typeof InvitationState.Type;

/**
 * What the server reads of an invitation by its id, the one its link
 * carries: the workspace it is to, the address it went to, the role and
 * until when, or that it was accepted or cancelled. Internal: no
 * middleware, so only the in-process InternalApi serves it; the sign-up
 * gate and the acceptance route read it.
 */
export class Invitations extends Domain.View(
  "Invitations",
  {
    from: [Workspace],
    key: InvitationId,
    keyOf: {
      InvitationSent: ({ event }) => event.invitationId,
      InvitationCancelled: ({ event }) => event.invitationId,
      InvitationAccepted: ({ event }) => event.invitationId,
    },
    state: InvitationState,
    initial: { _tag: "Unknown" },
    evolve: {
      InvitationSent: (_, e, { source }) => ({
        _tag: "Pending" as const,
        workspaceId: WorkspaceId.make(source.id),
        email: e.email,
        role: e.role,
        expiresAt: e.expiresAt,
      }),
      InvitationCancelled: () => ({ _tag: "Closed" as const }),
      InvitationAccepted: () => ({ _tag: "Closed" as const }),
    },
  },
  { description: "One invitation by its id: its workspace, address, role and expiry while pending, or that it closed." },
) {}
