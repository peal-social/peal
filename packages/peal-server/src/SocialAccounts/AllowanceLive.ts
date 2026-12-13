import * as Effect from "effect/Effect";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import {
  Allowance,
  LimitReached,
  PaymentRequired,
} from "peal-domain-social-accounts/Allowance.external";
import { type PayerClients, payerOf } from "../Billing/Payers.ts";

/**
 * The social accounts model's places, over billing's: each connected social account
 * holds one of its customer's places (`ReservePlace`), pooled across the
 * workspaces the customer pays for, under its reservation (`social-account:<id>`),
 * so asking again holds the same one. The customer decides each place
 * alone, so two accounts asking for the last one at once cannot both have
 * it. X's accounts are the ones whose platform bills each call. A server
 * that does not bill holds and refuses nothing.
 */
export const SocialAccountsAllowanceLive = Allowance.toLayer(
  Effect.gen(function* () {
    const billing = yield* BillingInternalApi.Client;
    const context = yield* Effect.context<PayerClients>();

    return {
      reserve: ({ reservation, workspaceId, platform }) =>
        Effect.gen(function* () {
          const customerId = yield* payerOf(workspaceId);
          return yield* billing
            .ReservePlace(
              { customerId, reservation, billedPerUse: platform === "x" },
              { commandId: `reserve:${reservation}` },
            )
            .pipe(
              Effect.as({}),
              Effect.catchTags({
                NoPlace: ({ limit }) => Effect.fail(LimitReached.make({ limit })),
                PaymentRequired: () => Effect.fail(PaymentRequired.make()),
              }),
              // One reservation per account id with identical input, so never reused.
              Effect.catchTag(
                ["RpcClientError", "ConsistencyTimeout", "CommandIdReused"],
                Effect.die,
              ),
            );
        }).pipe(Effect.provide(context)),
      transfer: ({ from, to, workspaceId }) =>
        Effect.gen(function* () {
          const customerId = yield* payerOf(workspaceId);
          yield* billing.TransferPlace({ customerId, from, to }).pipe(Effect.orDie);

          return {};
        }).pipe(Effect.provide(context)),
      release: ({ reservation, workspaceId }) =>
        Effect.gen(function* () {
          const customerId = yield* payerOf(workspaceId);
          yield* billing.ReleasePlace({ customerId, reservation }).pipe(Effect.orDie);

          return {};
        }).pipe(Effect.provide(context)),
    };
  }),
);
