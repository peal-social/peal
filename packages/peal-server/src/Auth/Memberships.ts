import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { InvitationId } from "peal-domain-access/Invitation/Invitation.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/** What sign-in asks of the access model while Better Auth answers a request. */
export class Memberships extends Context.Service<
  Memberships,
  {
    /** Whether someone is a member of a workspace now. */
    readonly isMember: (userId: string, workspaceId: string) => Effect.Effect<boolean>;
    /** Whether the invitation is pending and went to this address. */
    readonly invited: (email: string, invitationId: string) => Effect.Effect<boolean>;
  }
>()("Peal/Auth/Memberships") {}

/** Addresses compared as an inbox reads them: trimmed, in lower case. */
export const sameAddress = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** {@link Memberships} over the access model's internal views, read fresh. */
export const MembershipsLive = Layer.effect(
  Memberships,
  Effect.gen(function* () {
    const access = yield* AccessInternalApi.Client;
    return {
      isMember: (userId, workspaceId) =>
        access.Standing.get(WorkspaceId.make(workspaceId)).pipe(
          Effect.map((standing) => standing?.members[userId] !== undefined),
          Effect.orElseSucceed(() => false),
        ),
      invited: (email, invitationId) =>
        access.Invitations.get(InvitationId.make(invitationId)).pipe(
          Effect.map((invitation) => invitation?._tag === "Pending" && sameAddress(invitation.email, email)),
          Effect.orElseSucceed(() => false),
        ),
    };
  }),
);
