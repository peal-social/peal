import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { InvitationId } from "peal-domain-access/Invitation/Invitation.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InviteeAddresses } from "../Access/InviteeAddresses.ts";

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

/** {@link Memberships} over the access model's internal views, read fresh. */
export const MembershipsLive = Layer.effect(
  Memberships,
  Effect.gen(function* () {
    const access = yield* AccessInternalApi.Client;
    const addresses = yield* InviteeAddresses;

    return {
      isMember: (userId, workspaceId) =>
        access.Standing.get(WorkspaceId.make(workspaceId)).pipe(
          Effect.map((standing) => standing?.members[userId] !== undefined),
          Effect.orElseSucceed(() => false),
        ),
      // The invitation keeps the keyed digest of its address, never the address.
      invited: (email, invitationId) =>
        Effect.gen(function* () {
          const digest = yield* addresses.digestOf(email);
          const invitation = yield* access.Invitations.get(InvitationId.make(invitationId));
          const now = yield* DateTime.now;

          return (
            invitation?._tag === "Pending" &&
            invitation.addressDigest === digest &&
            DateTime.isGreaterThan(invitation.expiresAt, now)
          );
        }).pipe(Effect.orElseSucceed(() => false)),
    };
  }),
);
