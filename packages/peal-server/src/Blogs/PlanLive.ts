import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { Plan } from "peal-domain-blogs/Send/Plan.external";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AccountIndex as SocialAccountIndex } from "peal-domain-social-accounts/Account/AccountIndex";
import { type PayerClients, poolOf } from "../Billing/Payers.ts";

/**
 * Whether a workspace holds more than its plan allows, as articles ask it
 * before one is sent: the social accounts connected across the workspaces
 * its customer pays for (the social accounts' index) against billing's
 * `Limits`, and the workspace's members (the access model's `Standing`)
 * against the plan's members. A limit billing leaves null, or a server
 * that does not bill, is never over. It reads only, as the system.
 */
export class PlanStanding extends Context.Service<
  PlanStanding,
  { readonly over: (workspaceId: WorkspaceId) => Effect.Effect<boolean> }
>()("Peal/Blogs/PlanStanding") {}

export const PlanStandingLive = Layer.effect(
  PlanStanding,
  Effect.gen(function* () {
    const billing = yield* BillingInternalApi.Client;
    const access = yield* AccessInternalApi.Client;
    const socialAccounts = yield* SocialAccountIndex;
    const context = yield* Effect.context<PayerClients>();

    return PlanStanding.of({
      over: (workspaceId) =>
        Effect.gen(function* () {
          const { workspaces } = yield* poolOf(workspaceId);
          const connected = yield* socialAccounts.connected(workspaces, null);
          const { limits } = yield* billing
            .Limits({ workspaceId, socialAccounts: connected })
            .pipe(Effect.orDie);
          if (limits.socialAccounts !== null && connected > limits.socialAccounts) return true;
          if (limits.members === null) return false;
          const standing = yield* access.Standing.get(workspaceId, { atLeast: [] }).pipe(
            Effect.orDie,
          );

          return Object.keys(standing?.members ?? {}).length > limits.members;
        }).pipe(Effect.provide(context)),
    });
  }),
);

/** The blogs model's `Plan`, over {@link PlanStanding}. */
export const PlanLive = Plan.toLayer(
  Effect.gen(function* () {
    const plan = yield* PlanStanding;

    return {
      standing: ({ workspaceId }) =>
        Effect.map(plan.over(workspaceId), (over) =>
          over ? { _tag: "Over" as const } : { _tag: "Within" as const },
        ),
    };
  }),
);
