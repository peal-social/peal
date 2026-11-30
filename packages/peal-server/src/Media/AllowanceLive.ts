import type * as Domain from "@alchemy.run/domain";
import { AccountIndex as SocialAccountIndex } from "peal-domain-social-accounts/Account/AccountIndex";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { AssetIndex } from "peal-domain-media/Asset/AssetIndex";
import { Allowance } from "peal-domain-media/Storage/Allowance.middleware";
import { CurrentAllowance, unlimited } from "peal-domain-media/Storage/CurrentAllowance.context";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { poolOf } from "../Billing/Payers.ts";

const Named = Schema.Struct({ input: Schema.Struct({ workspaceId: WorkspaceId }) });
const workspaceOf = Schema.decodeUnknownOption(Named);

/**
 * The media model's `Allowance` middleware: what the workspace's pool may
 * store, from billing's `Limits` (which grows with the social accounts the pool
 * connects), and what the pool's other workspaces count, from the media
 * index. A server that does not bill, or a command that names no
 * workspace, is unlimited. The other workspaces' count is the index's, a
 * moment behind their commands, as the model's documentation accepts.
 */
export const MediaAllowanceLive = Layer.effect(
  Allowance,
  Effect.gen(function* () {
    const billing = yield* BillingInternalApi.Client;
    const assets = yield* AssetIndex;
    const socialAccounts = yield* SocialAccountIndex;
    const context = yield* Effect.context<Domain.Api.ClientKey<"billing-internal">>();
    const allowanceOf = (workspaceId: WorkspaceId) =>
      Effect.gen(function* () {
        const { workspaces } = yield* poolOf(workspaceId);
        const connected = yield* socialAccounts.connected(workspaces, null);
        const limits = yield* billing.Limits({ workspaceId, socialAccounts: connected }).pipe(Effect.orDie);
        if (limits.limits.mediaStorage === null) return unlimited;
        const pooled = yield* assets.bytes(workspaces.filter((other: WorkspaceId) => other !== workspaceId));
        return { bytes: limits.limits.mediaStorage, pooled };
      }).pipe(Effect.provide(context));
    return (effect, { payload }) =>
      Option.match(workspaceOf(payload), {
        onNone: () => Effect.provideService(effect, CurrentAllowance, unlimited),
        onSome: ({ input }) =>
          Effect.flatMap(allowanceOf(input.workspaceId), (allowance) =>
            Effect.provideService(effect, CurrentAllowance, allowance),
          ),
      });
  }),
);
