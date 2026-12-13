import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { InvitationMail } from "./InvitationMail.external.ts";
import { InvitationSent } from "./Invite.command.ts";
import { Invitee } from "./Invitee.ts";

/**
 * Emails each invitation once it is recorded, to the address opened from
 * its seal. The invitation stands whatever the email service answers: a
 * failure is retried with the event, and the invitation can be sent again
 * by inviting the address anew. One that ended before its email went (its
 * key shredded) is not emailed.
 */
export class Inviting extends Domain.Policy("Inviting", {
  from: Workspace,
  on: [InvitationSent],
}) {}

export const InvitingLive = Inviting.toLayer(
  Effect.gen(function* () {
    const mail = yield* InvitationMail;
    const vault = yield* Domain.Vault;

    return Effect.fn(function* ({ source, event }) {
      const email = yield* vault.open(Invitee, event.invitee).pipe(Effect.orDie);
      if (Option.isNone(email)) return;
      yield* mail.send({
        invitationId: event.invitationId,
        workspaceId: WorkspaceId.make(source.id),
        workspaceName: event.workspaceName,
        email: email.value,
        role: event.role,
        invitedBy: event.invitedBy,
      });
    });
  }),
);
