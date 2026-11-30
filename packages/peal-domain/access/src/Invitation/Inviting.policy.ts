import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { InvitationMail } from "./InvitationMail.external.ts";
import { InvitationSent } from "./Invite.command.ts";

/**
 * Emails each invitation once it is recorded. The invitation stands
 * whatever the email service answers: a failure is retried with the
 * event, and the invitation can be sent again by inviting the address anew.
 */
export class Inviting extends Domain.Policy("Inviting", { from: Workspace, on: [InvitationSent] }) {}

export const InvitingLive = Inviting.toLayer(
  Effect.gen(function* () {
    const mail = yield* InvitationMail;
    return Effect.fn(function* ({ source, event }) {
      yield* mail.send({
        invitationId: event.invitationId,
        workspaceId: WorkspaceId.make(source.id),
        workspaceName: event.workspaceName,
        email: event.email,
        role: event.role,
        invitedBy: event.invitedBy,
      });
    });
  }),
);
