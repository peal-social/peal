import * as Domain from "@alchemy.run/domain";
import type { Internals as ModelInternals } from "@alchemy.run/domain/Model";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import type { Audited } from "peal-domain-shared/Audit.middleware";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { ConnectLinkId } from "peal-domain-social-accounts/ConnectLink/ConnectLink.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { connectSocialAccounts } from "peal-domain-social-accounts/Permissions";
import type { SocialAccountsClient } from "../../SocialAccounts/Connect.ts";

/**
 * The social accounts model as a connect link's holder reaches it: no
 * session, but the link's token, which the server matched. The client acts
 * as the link: a member of the link's workspace who holds
 * `social-accounts:connect` alone, named after the link, so the attempt it
 * starts is completed by the same holder only, and the audit log names the
 * link rather than a person.
 */
export class LinkClients extends Context.Service<
  LinkClients,
  {
    readonly as: (link: {
      readonly linkId: ConnectLinkId;
      readonly workspaceId: WorkspaceId;
    }) => Effect.Effect<SocialAccountsClient, never, Scope.Scope>;
    /** Acts as a specific starter user inside `workspaceId` with `social-accounts:connect` alone (used for brokered partner handoffs). */
    readonly asActor: (actor: {
      readonly userId: UserId;
      readonly workspaceId: WorkspaceId;
    }) => Effect.Effect<SocialAccountsClient, never, Scope.Scope>;
  }
>()("Peal/Platforms/LinkClients") {}

/**
 * Over the social accounts model hosted in this process (its
 * `Model.Internals`, and the audit log's `Audited`), with a session that
 * trusts the link's actor, as `clientInProcess` documents for callers
 * that authenticated already.
 */
export const LinkClientsLive = Layer.effect(
  LinkClients,
  Effect.gen(function* () {
    const context = yield* Effect.context<ModelInternals | Audited>();

    const clientFor = (userId: UserId, workspaceId: WorkspaceId) =>
      // A protocol made for this client: `clientInProcess` builds the Api's
      // one protocol Layer, which the host built already over the real
      // session, and a build on the host's memo map would reuse it.
      SocialAccountsInternalApi.pipe(
        Domain.protocolInProcess,
        Layer.build,
        Effect.flatMap((protocol) => Effect.provide(SocialAccountsInternalApi.client, protocol)),
        Effect.provideService(Session, (effect) =>
          Effect.provideService(effect, CurrentActor, {
            _tag: "Member",
            userId,
            workspaceId,
            permissions: [connectSocialAccounts],
          }),
        ),
        Effect.provide(context),
      );
    return LinkClients.of({
      as: ({ linkId, workspaceId }) =>
        clientFor(UserId.make(`connect-link:${linkId.slice(0, 32)}`), workspaceId),
      asActor: ({ userId, workspaceId }) => clientFor(userId, workspaceId),
    });
  }),
);
