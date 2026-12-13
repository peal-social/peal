import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CurrentStanding } from "peal-domain-assistant/Generation/CurrentStanding.context";
import { Standing } from "peal-domain-assistant/Generation/Standing.middleware";
import { Allowance } from "peal-domain-assistant/Request/Allowance.external";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { monthOf } from "peal-domain-billing/Period/Period.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { type PayerClients, payerOf } from "../Billing/Payers.ts";

const Named = Schema.Struct({ input: Schema.Struct({ workspaceId: WorkspaceId }) });
const namedOf = Schema.decodeUnknownOption(Named);

/**
 * The assistant's `Standing` middleware: whether the server bills, and
 * whether the workspace's customer has a payment method (any standing but
 * `free`: per-account pricing, a payment failing, or a legacy plan), from
 * billing's `Limits`. A server that does not bill, or a command that names
 * no workspace, is `billed: false`. It never refuses.
 */
export const StandingLive = Layer.effect(
  Standing,
  Effect.gen(function* () {
    const billing = yield* BillingInternalApi.Client;

    return (effect, { payload }) =>
      Option.match(namedOf(payload), {
        onNone: () =>
          Effect.provideService(effect, CurrentStanding, { billed: false, paymentMethod: false }),
        onSome: ({ input }) =>
          Effect.flatMap(
            billing
              .Limits({ workspaceId: input.workspaceId, socialAccounts: 0 })
              .pipe(Effect.orDie),
            (limits) =>
              Effect.provideService(effect, CurrentStanding, {
                billed: limits.customerId !== null || limits.plan !== null,
                paymentMethod: limits.standing !== null && limits.standing !== "free",
              }),
          ),
      });
  }),
);

/**
 * The assistant's `Allowance` external system, over billing's meters: an
 * opened metered request's claim (claimed per attempt by `TermsLive`) given
 * back (`ReturnUsage`) or forgiven (`ForgiveUsage`), each under a command id
 * derived from `request:<id>` (`${args.claimId}:return` /
 * `${args.claimId}:forgive`), so asking twice changes billing once and never
 * collides with a refused attempt's rollback. The customer is the
 * workspace's payer now, and the month this one: a request that opened just
 * before a month ended settles on the next month's book.
 */
export const AllowanceLive = Allowance.toLayer(
  Effect.gen(function* () {
    const billing = yield* BillingInternalApi.Client;
    const context = yield* Effect.context<PayerClients>();

    const book = (args: {
      readonly workspaceId: WorkspaceId;
      readonly meter: "assistantRequests" | "assistantImages";
      readonly units: number;
    }) =>
      Effect.gen(function* () {
        const customerId = yield* payerOf(args.workspaceId);
        const now = yield* DateTime.now;

        return {
          workspaceId: args.workspaceId,
          customerId,
          month: monthOf(now),
          meter: args.meter,
          units: args.units,
        };
      });
    return {
      release: (args) =>
        Effect.flatMap(book(args), (input) =>
          billing
            .ReturnUsage(input, { commandId: `${args.claimId}:return` })
            .pipe(Effect.orDie, Effect.as({})),
        ).pipe(Effect.provide(context)),
      forgive: (args) =>
        Effect.flatMap(book(args), (input) =>
          billing
            .ForgiveUsage(input, { commandId: `${args.claimId}:forgive` })
            .pipe(Effect.orDie, Effect.as({})),
        ).pipe(Effect.provide(context)),
    };
  }),
);
