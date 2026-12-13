import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { CalendarMonth } from "peal-domain-billing/Period/Period.id";
import type { Platform } from "peal-domain-inbox/Platform";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { type PayerClients, payerOf } from "../Billing/Payers.ts";

/** A read the meter let through: whether billing counted it, so a read that returned nothing gives it back. */
export interface Claimed {
  readonly metered: boolean;
}

/**
 * What the inbox's reads of a platform that bills the server per read
 * cost the workspace: X bills the server's app for every post a read
 * returns, so each read of X's comments is claimed on billing's `xApi`
 * meter before X is asked, as analytics claims its reads of X
 * (`Analytics/UsageLive.ts`), one unit a read, under a command id named
 * after the read (`xApi:inbox:<read>`), so a retry counts once; and given
 * back when X returned nothing. A workspace past what it may use
 * (`LimitReached`) is `refused`: nothing is asked of X. The other
 * platforms' reads cost nothing and pass.
 */
export class InboxMeter extends Context.Service<
  InboxMeter,
  {
    readonly claim: (read: {
      readonly workspaceId: WorkspaceId;
      readonly platform: Platform;
      readonly readId: string;
    }) => Effect.Effect<Claimed | "refused">;
    readonly giveBack: (
      read: {
        readonly workspaceId: WorkspaceId;
        readonly platform: Platform;
        readonly readId: string;
      },
      claimed: Claimed,
    ) => Effect.Effect<void>;
  }
>()("Peal/Inbox/InboxMeter") {}

/** The platforms whose reads the inbox claims on a meter, and which meter. */
const metered: Partial<Record<Platform, "xApi">> = { x: "xApi" };

/** Over billing's internal Api, as the system (its internal commands carry no session). */
export const InboxMeterLive = Layer.effect(
  InboxMeter,
  Effect.gen(function* () {
    const billing = yield* BillingInternalApi.Client;
    const context = yield* Effect.context<PayerClients>();

    const book = (workspaceId: WorkspaceId, meter: "xApi") =>
      Effect.gen(function* () {
        const now = yield* DateTime.now;
        const month = CalendarMonth.make(DateTime.formatIsoDateUtc(now).slice(0, 7));

        return { workspaceId, customerId: yield* payerOf(workspaceId), month, meter, units: 1 };
      });
    return InboxMeter.of({
      claim: ({ workspaceId, platform, readId }) => {
        const meter = metered[platform];
        if (meter === undefined) return Effect.succeed({ metered: false });
        return Effect.gen(function* () {
          const entry = yield* book(workspaceId, meter);

          return yield* billing.ClaimUsage(entry, { commandId: `${meter}:inbox:${readId}` }).pipe(
            Effect.map(({ reply }): Claimed | "refused" => ({ metered: reply.metered })),
            Effect.catchTag("LimitReached", () => Effect.succeed("refused" as const)),
            Effect.orDie,
          );
        }).pipe(Effect.provide(context));
      },
      giveBack: ({ workspaceId, platform, readId }, claimed) => {
        const meter = metered[platform];
        if (meter === undefined || !claimed.metered) return Effect.void;
        return Effect.gen(function* () {
          const entry = yield* book(workspaceId, meter);
          yield* billing
            .ReturnUsage(entry, {
              commandId: `${meter}:inbox:${readId}:return`,
            })
            .pipe(Effect.orDie);
        }).pipe(Effect.provide(context));
      },
    });
  }),
);

/** Every read passes, nothing counted: a stand-in for tests that host no billing. */
export const NoInboxMeter = Layer.succeed(
  InboxMeter,
  InboxMeter.of({ claim: () => Effect.succeed({ metered: false }), giveBack: () => Effect.void }),
);
