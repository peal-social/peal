import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { memberWith } from "peal-domain-shared/Permission";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import { inviteMembers, manageOwners } from "../Grants.ts";
import { type Pending, Workspace } from "../Workspace/Workspace.aggregate.ts";
import { Addressee } from "./Addressee.context.ts";
import { Allowance } from "./Allowance.context.ts";
import { InvitationId } from "./Invitation.id.ts";
import { InvitationClaim } from "./InvitationClaim.aggregate.ts";
import {
  InvitationCancelled,
  InvitationClaimed,
  InvitationSent,
  InvitationTaken,
  Invite,
  invitationDays,
  NoRoom,
  pendingLimit,
  TooManyInvitations,
} from "./Invite.command.ts";
import { inviteeSubject } from "./Invitee.ts";
import { WrongInvitee } from "./WrongInvitee.rejection.ts";

/**
 * Send an invitation and claim its id globally together: all events are
 * recorded, or none, so two workspaces asking for one id cannot both take it
 * (which would overwrite the global `Invitations` view and shred the first's
 * vault key), and a workspace cannot reuse an id once ended.
 */
export class Sending extends Domain.Decision(Invite, {
  reads: { workspace: Workspace, claim: InvitationClaim },
  keyOf: (cmd) => ({ workspace: cmd.workspaceId, claim: cmd.invitationId }),
  decide: Effect.fn(function* ({ workspace, claim }, cmd, { now }) {
    const inviter = yield* memberWith(inviteMembers, cmd.workspaceId);
    if (cmd.role === "owner") yield* memberWith(manageOwners, cmd.workspaceId);
    if (workspace.state._tag !== "Active") return yield* WorkspaceNotFound.make();
    const w = workspace.state;
    if (claim.state._tag !== "Free" || w.invitations[cmd.invitationId] !== undefined)
      return yield* InvitationTaken.make();
    // The address is sealed under this invitation's own key, so its end
    // forgets it; the server gave its digest from the plain address.
    const { digest } = yield* Addressee;
    if (digest === null || cmd.invitee.subject !== inviteeSubject(cmd.invitationId))
      return yield* WrongInvitee.make();
    const pending = Object.entries<Pending>(w.invitations).filter(([, invitation]) =>
      DateTime.isGreaterThan(invitation.expiresAt, now),
    );
    // A newer invitation to the same address replaces the pending one.
    const replaced = pending
      .filter(([, invitation]) => invitation.addressDigest === digest)
      .map(([id]) => id);
    const others = pending.length - replaced.length;
    if (others >= pendingLimit) return yield* TooManyInvitations.make({ limit: pendingLimit });
    const { members: allowed } = yield* Allowance;
    if (allowed !== null && Object.keys(w.members).length + others + 1 > allowed) {
      return yield* NoRoom.make({ allowed });
    }

    return [
      ...replaced.map((id) =>
        workspace.record(InvitationCancelled.make({ invitationId: InvitationId.make(id) })),
      ),
      workspace.record(
        InvitationSent.make({
          invitationId: cmd.invitationId,
          invitee: cmd.invitee,
          addressDigest: digest,
          role: cmd.role,
          invitedBy: inviter.userId,
          expiresAt: DateTime.add(now, { days: invitationDays }),
          workspaceName: w.name,
        }),
      ),
      claim.record(InvitationClaimed.make()),
    ];
  }),
  reply: (_, events) => {
    const sent = events.find((e): e is InvitationSent => e._tag === "InvitationSent");
    return { invitationId: sent!.invitationId, expiresAt: sent!.expiresAt };
  },
}) {}
