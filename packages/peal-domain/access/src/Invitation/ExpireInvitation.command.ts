import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InvitationId } from "./Invitation.id.ts";

/** An invitation reached the end of its seven days unanswered: its link stops working. */
export class InvitationExpired extends Domain.Event("InvitationExpired", {
  invitationId: InvitationId,
}) {}

/**
 * End an invitation at the end of its seven days, when it is still pending
 * then; one accepted, cancelled or replaced before records nothing.
 * Scheduled when it is sent; never refused.
 */
export class ExpireInvitation extends Domain.Command(
  "ExpireInvitation",
  {
    input: { workspaceId: WorkspaceId, invitationId: InvitationId },
    events: [InvitationExpired],
  },
  { description: "Ends an invitation still pending at the end of its seven days. Never refused." },
) {}
