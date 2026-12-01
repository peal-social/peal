import type * as Domain from "@alchemy.run/domain";
import { AdAccountId, workspaceOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import { type Allowance, CurrentAllowance } from "peal-domain-ads/Boost/CurrentAllowance.context";
import { Metering } from "peal-domain-ads/Boost/Metering.middleware";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { monthOf } from "peal-domain-billing/Period/Period.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { payerOf } from "../Billing/Payers.ts";

const refusedAds = Metric.counter("peal.ads.managed.refused", {
  description: "Running ads billing's managed ads meter counted no more of this month: their workspace's ads are paused.",
});

/**
 * Billing's `managedAds` meter, as the ads reach it:
 *
 * - `allowance` asks billing's `Room`, without claiming, whether the
 *   workspace's customer has room for one more managed ad this month (the
 *   old server's `pausedOf`): a boost asked while it has none is refused
 *   (`Metering`, then `Booking`).
 * - `count` claims one unit for each ad running on an account this month
 *   (UTC), seen delivering or in review by the sweep, under a command id
 *   named after the account, the ad and the month
 *   (`managedAds:<adAccountId>:<ad>@<YYYY-MM>`): billing counts each one
 *   once a month however many sweeps see it, and a claim refused while
 *   the meter is paused is asked again by the next sweep. Answers how many
 *   it could not count.
 *
 * Billing's internal commands carry no session: the port acts as the
 * system. A server that does not bill answers room, and counts nothing.
 */
export class ManagedAds extends Context.Service<
  ManagedAds,
  {
    readonly allowance: (workspaceId: WorkspaceId) => Effect.Effect<Allowance>;
    readonly count: (adAccountId: AdAccountId, running: ReadonlyArray<string>, now: Date) => Effect.Effect<number>;
  }
>()("Peal/Ads/ManagedAds") {}

/** Over billing's in-process internal client. */
export const ManagedAdsLive = Layer.effect(
  ManagedAds,
  Effect.gen(function* () {
    const billing = yield* BillingInternalApi.Client;
    const context = yield* Effect.context<Domain.Api.ClientKey<"billing-internal">>();
    return ManagedAds.of({
      allowance: (workspaceId) =>
        Effect.gen(function* () {
          const month = monthOf(yield* DateTime.now);
          const { paused } = yield* billing.Room({ workspaceId, meter: "managedAds", month }).pipe(Effect.orDie);
          return { paused: paused === null ? null : { reason: paused.reason, resetsAt: paused.resetsAt } };
        }).pipe(Effect.provide(context)),
      count: (adAccountId, running, now) =>
        Effect.gen(function* () {
          if (running.length === 0) return 0;
          const workspaceId = workspaceOf(adAccountId);
          const month = monthOf(DateTime.makeUnsafe(now));
          const customerId = yield* payerOf(workspaceId);
          let refused = 0;
          for (const ad of running) {
            const granted = yield* billing
              .ClaimUsage(
                { workspaceId, customerId, month, meter: "managedAds", units: 1 },
                { commandId: `managedAds:${adAccountId}:${ad}@${month}` },
              )
              .pipe(
                Effect.as(true),
                Effect.catchTag("LimitReached", () => Effect.succeed(false)),
                Effect.orDie,
              );
            if (!granted) refused += 1;
          }
          if (refused > 0) {
            yield* Metric.update(refusedAds, refused);
            yield* Effect.logInfo("A workspace's managed ads are paused: running ads past the month's allowance are not counted").pipe(
              Effect.annotateLogs({ adAccountId, refused }),
            );
          }
          return refused;
        }).pipe(Effect.provide(context), Effect.withSpan("Peal.ads.countManagedAds")),
    });
  }),
);

/** Room always, nothing counted: a server, or a test, that hosts no billing. */
export const NoManagedAds = Layer.succeed(
  ManagedAds,
  ManagedAds.of({ allowance: () => Effect.succeed({ paused: null }), count: () => Effect.succeed(0) }),
);

const Asked = Schema.Struct({ input: Schema.Struct({ adAccountId: AdAccountId }) });
const askedOf = Schema.decodeUnknownOption(Asked);

/**
 * The model's `Metering` middleware: the `CurrentAllowance` of the
 * workspace of the command's `adAccountId`, as {@link ManagedAds} answers
 * it. It never refuses; `Booking` does.
 */
export const MeteringLive = Layer.effect(
  Metering,
  Effect.gen(function* () {
    const managed = yield* ManagedAds;
    return (effect, { payload }) =>
      Effect.gen(function* () {
        const asked = askedOf(payload);
        if (Option.isNone(asked)) return yield* Effect.die(new Error("Metering needs the boost's ad account"));
        const allowance = yield* managed.allowance(workspaceOf(asked.value.input.adAccountId));
        return yield* Effect.provideService(effect, CurrentAllowance, allowance);
      });
  }),
);
