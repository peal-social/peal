import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { NoRoom, ReadsOff, Usage } from "peal-domain-analytics/Usage.external";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { CalendarMonth } from "peal-domain-billing/Period/Period.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { type PayerClients, payerOf } from "../Billing/Payers.ts";
import { ReadClaims } from "./ReadClaims.ts";

/** What a workspace reads on X a UTC day where the server does not bill, unless the operator says. */
export const defaultDailyReads = 500;

/**
 * The operator's settings for X's reads: `X_ANALYTICS` turns them on (off
 * unless set: X bills the server's app for each read), and
 * `X_ANALYTICS_DAILY_READS` bounds what each workspace reads a UTC day
 * where the server does not bill (500 unless set; 0 reads nothing).
 */
export const XReadSettings = Config.all({
  on: Config.Boolean("X_ANALYTICS").pipe(Config.withDefault(false)),
  daily: Config.schema(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    "X_ANALYTICS_DAILY_READS",
  ).pipe(Config.withDefault(defaultDailyReads)),
});

/** The UTC day a claim names: its name ends with `@YYYY-MM-DD` (`claimOf`). */
const dayOfClaim = (claim: string): string => claim.slice(claim.lastIndexOf("@") + 1);

/**
 * The analytics model's `Usage`, over billing's `xApi` meter: a read is
 * claimed with `ClaimUsage` before X is asked, and given back with
 * `ReturnUsage` when X returned nothing, each named after the claim and its
 * round (`xApi:<claim>#<round>`), so a retry counts once. The
 * {@link ReadClaims} ledger says which claims are held: one held already
 * that day is granted again without spending (`fresh: false`).
 *
 * - With `X_ANALYTICS` off, every read is `ReadsOff`: nothing is claimed.
 * - Billing refusing (`LimitReached`: no payment method, the spend cap) is
 *   `NoRoom`.
 * - Where the server does not bill (`ClaimUsage` answers `metered: false`),
 *   the operator's daily allowance counts instead, and a give-back leaves
 *   it counted, as X counted the call. Two first reads of a workspace at
 *   the same moment may both pass the allowance's last unit: it bounds a
 *   cost, not a contract.
 *
 * Billing's internal commands carry no session: the port acts as the
 * system.
 */
export const makeXUsage = Effect.gen(function* () {
  const settings = yield* XReadSettings;
  const billing = yield* BillingInternalApi.Client;
  const ledger = yield* ReadClaims;
  const context = yield* Effect.context<PayerClients>();
  const book = (workspaceId: WorkspaceId, month: string) =>
    Effect.map(payerOf(workspaceId), (customerId) => ({
      workspaceId,
      customerId,
      month: CalendarMonth.make(month),
      meter: "xApi" as const,
      units: 1,
    }));

  return {
    claim: ({
      claim,
      workspaceId,
    }: {
      readonly claim: string;
      readonly workspaceId: WorkspaceId;
    }) =>
      Effect.gen(function* () {
        if (!settings.on) return yield* ReadsOff.make();
        const row = yield* ledger.get(claim);
        if (Option.isSome(row) && row.value.held) return { fresh: false };
        const round = Option.match(row, { onNone: () => 1, onSome: (held) => held.round + 1 });
        const day = dayOfClaim(claim);
        const now = yield* DateTime.now;
        const month = DateTime.formatIsoDateUtc(now).slice(0, 7);
        const claimInput = yield* book(workspaceId, month);
        const answer = yield* billing
          .ClaimUsage(claimInput, { commandId: `xApi:${claim}#${round}` })
          .pipe(
            Effect.map(({ reply }) =>
              reply.metered ? ("metered" as const) : ("unmetered" as const),
            ),
            Effect.catchTag("LimitReached", () => Effect.succeed("refused" as const)),
            Effect.orDie,
          );
        if (answer === "refused") return yield* NoRoom.make();
        if (
          answer === "unmetered" &&
          (yield* ledger.allowanceUsed(workspaceId, day)) >= settings.daily
        ) {
          return yield* NoRoom.make();
        }
        yield* ledger.put({
          claim,
          workspaceId,
          day,
          month,
          round,
          held: true,
          metered: answer === "metered",
        });

        return { fresh: true };
      }).pipe(Effect.provide(context)),
    giveBack: ({
      claim,
      workspaceId,
    }: {
      readonly claim: string;
      readonly workspaceId: WorkspaceId;
    }) =>
      Effect.gen(function* () {
        const row = yield* ledger.get(claim);
        if (Option.isNone(row) || !row.value.held || !row.value.metered) return {};
        const returnInput = yield* book(workspaceId, row.value.month);
        yield* billing
          .ReturnUsage(returnInput, {
            commandId: `xApi:${claim}#${row.value.round}:return`,
          })
          .pipe(Effect.orDie);
        yield* ledger.put({ ...row.value, held: false });

        return {};
      }).pipe(Effect.provide(context)),
  };
});

export const UsageLive = Usage.toLayer(makeXUsage);
