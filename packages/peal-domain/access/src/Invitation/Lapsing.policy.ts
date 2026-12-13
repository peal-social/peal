import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { InvitationAccepted } from "./AcceptInvitation.command.ts";
import { ExpireInvitation, InvitationExpired } from "./ExpireInvitation.command.ts";
import { InvitationCancelled, InvitationSent } from "./Invite.command.ts";
import { inviteeSubject } from "./Invitee.ts";

/**
 * Whenever an invitation is sent, arm its end at its expiry; whenever one
 * ends (accepted, cancelled, replaced, expired, or with its workspace),
 * shred its key, so the address it went to opens nowhere again, its copies
 * in views and backups included.
 */
export class Lapsing extends Domain.Policy(
  "Lapsing",
  {
    from: Workspace,
    on: [InvitationSent, InvitationAccepted, InvitationCancelled, InvitationExpired],
  },
  {
    description:
      "Ends each invitation at its expiry, and forgets its address once it ends by shredding its key.",
  },
) {}

export const LapsingLive = Lapsing.toLayer(
  Effect.gen(function* () {
    const workspaces = yield* Workspace;
    const vault = yield* Domain.Vault;

    return Effect.fn(function* ({ source, event }) {
      if (event._tag === "InvitationSent") {
        yield* workspaces.schedule(
          ExpireInvitation.make({
            workspaceId: WorkspaceId.make(source.id),
            invitationId: event.invitationId,
          }),
          { at: event.expiresAt, commandId: `expire:${source.id}:${event.invitationId}` },
        );
        return;
      }
      yield* vault.shred(inviteeSubject(event.invitationId)).pipe(Effect.orDie);
    });
  }),
);
