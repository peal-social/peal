import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Role } from "peal-domain-shared/Role";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { AddressDigest } from "./AddressDigest.id.ts";
import { InvitationId } from "./Invitation.id.ts";

export const InvitationState = Schema.Union([
  Schema.TaggedStruct("Unknown", {}),
  Schema.TaggedStruct("Pending", {
    workspaceId: WorkspaceId,
    addressDigest: AddressDigest,
    role: Role,
    expiresAt: Schema.DateTimeUtc,
  }),
  Schema.TaggedStruct("Closed", {}),
]);
export type InvitationState = typeof InvitationState.Type;

/**
 * What the server reads of an invitation by its id, the one its link
 * carries: the workspace it is to, the digest of the address it went to
 * (never the address), the role and until when, or that it ended. Internal:
 * no middleware, so only the in-process InternalApi serves it; the sign-up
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
      InvitationExpired: ({ event }) => event.invitationId,
    },
    state: InvitationState,
    initial: { _tag: "Unknown" },
    evolve: {
      InvitationSent: (_, e, { source }) => ({
        _tag: "Pending" as const,
        workspaceId: WorkspaceId.make(source.id),
        addressDigest: e.addressDigest,
        role: e.role,
        expiresAt: e.expiresAt,
      }),
      InvitationCancelled: () => ({ _tag: "Closed" as const }),
      InvitationAccepted: () => ({ _tag: "Closed" as const }),
      InvitationExpired: () => ({ _tag: "Closed" as const }),
    },
  },
  {
    description:
      "One invitation by its id: its workspace, the digest of its address, its role and expiry while pending, or that it ended.",
  },
) {}
