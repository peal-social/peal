import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Role } from "peal-domain-shared/Role";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { inviteMembers } from "../Grants.ts";
import { Workspace } from "../Workspace/Workspace.aggregate.ts";
import { InvitationId } from "./Invitation.id.ts";
import { Invitee } from "./Invitee.ts";

/** One invitation still waiting for an answer, with the address it went to opened. */
export const PendingInvitation = Schema.Struct({
  invitationId: InvitationId,
  /** The address it went to; null once its key is shredded. */
  email: Schema.NullOr(Schema.String),
  role: Role,
  invitedBy: UserId,
  expiresAt: Schema.DateTimeUtc,
});
export type PendingInvitation = typeof PendingInvitation.Type;

/**
 * The workspace's invitations still waiting for an answer, each with the
 * address it went to, the soonest to expire first. Needs invitation:create:
 * whoever may invite sees whom the workspace invited; the other members see
 * only that invitations wait.
 */
export class PendingInvitations extends Domain.Query(
  "PendingInvitations",
  {
    input: { workspaceId: WorkspaceId },
    success: Schema.Struct({ invitations: Schema.Array(PendingInvitation) }),
    middleware: [Session],
    rejects: [MissingPermission],
  },
  {
    description:
      "The workspace's invitations still waiting for an answer: each one's address, role, who sent it and until when, the soonest to expire first. Needs invitation:create, which owners and admins hold.",
  },
) {}

export const PendingInvitationsLive = PendingInvitations.toLayer(
  Effect.gen(function* () {
    const workspaces = yield* Workspace;
    const vault = yield* Domain.Vault;

    return Effect.fn(function* ({ workspaceId }) {
      yield* memberWith(inviteMembers, workspaceId);
      const state = yield* workspaces.get(Workspace.ref(workspaceId));
      if (state._tag !== "Active") return { invitations: [] };
      const now = yield* DateTime.now;
      const waiting = Object.entries(state.invitations)
        .filter(([, invitation]) => DateTime.isGreaterThan(invitation.expiresAt, now))
        .toSorted(
          ([, a], [, b]) =>
            DateTime.toEpochMillis(a.expiresAt) - DateTime.toEpochMillis(b.expiresAt),
        );
      const invitations = yield* Effect.forEach(
        waiting,
        ([invitationId, invitation]) =>
          Effect.map(vault.open(Invitee, invitation.invitee).pipe(Effect.orDie), (email) => ({
            invitationId: InvitationId.make(invitationId),
            email: Option.getOrNull(email),
            role: invitation.role,
            invitedBy: invitation.invitedBy,
            expiresAt: invitation.expiresAt,
          })),
        { concurrency: 1 },
      );

      return { invitations };
    });
  }),
);
