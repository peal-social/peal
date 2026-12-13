import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Metric from "effect/Metric";
import { AccountIndex } from "peal-domain-ads/AdAccount/AccountIndex";
import { networkAccountOf, workspaceOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import { InternalApi } from "peal-domain-ads/InternalApi.api";
import { Gate } from "peal-domain-ads/Placement/Gate";
import { Insights, retentionDays } from "peal-domain-ads/Reads/Insights";
import { dateAt } from "../Dates.ts";
import { ManagedAds } from "./ManagedAds.ts";
import { Reaching } from "./NetworkLive.ts";

/** How often an account is read, and how many accounts one run reads at most. */
export const sweepEvery = 6 * 3_600_000;
export const sweepTake = 50;
/** How far back a read asks for days: the network may still correct them. */
export const readDays = 30;

const day = 86_400_000;
const dayOf = (at: number) => DateTime.formatIsoDateUtc(DateTime.makeUnsafe(at));
const empty = { campaigns: [], days: [], complete: false } as const;
/** The statuses of an ad billing counts as managed: delivering, or in review to deliver. */
const running = new Set(["active", "inReview"]);

const sweepRead = Metric.counter("peal.ads.sweep.read", {
  description: "Ad accounts the sweep read whole.",
});
const sweepFailed = Metric.counter("peal.ads.sweep.failed", {
  description: "Ad accounts the sweep could not read: put off to their next turn.",
});
const sweepLeft = Metric.gauge("peal.ads.sweep.left", {
  description: "Ad accounts still due when a sweep ended: more than one run takes.",
});

/**
 * One run of the sweep that reads what the networks hold of each connected
 * ad account (the old `ads.sync` cron): the accounts due from the
 * `Insights` store, earliest first, at most {@link sweepTake}; each read
 * inside its account's `Gate`, so it never overlaps a placement's call,
 * with the token of the connection its own workspace reached it through.
 * What was read is saved with when the account is next due, so where a
 * sweep stopped lives in the store, and the next run takes over, with
 * the spend cap set at the network and what it spent against it. The
 * account's status goes to the model (`RecordAccountFacts`); a refused
 * token marks the connection for its person (`RejectToken`); a network out
 * for now puts the account off to its next turn. Every command carries an
 * id made of the account and the run's time, so a run sent twice records
 * once. Each campaign seen running (active or in review) is counted on
 * billing's managed ads meter once a month (`ManagedAds.count`): the
 * snapshot names campaigns, each with one ad set and one ad when Peal made
 * it. Answers how many were read, failed, and are still due.
 */
export const sweep = Effect.fn("Peal.ads.sweep")(function* (now: Date) {
  const insights = yield* Insights;
  const index = yield* AccountIndex;
  const reaching = yield* Reaching;
  const gate = yield* Gate;
  const ads = yield* InternalApi.Client;
  const managed = yield* ManagedAds;
  const at = now.getTime();
  const due = yield* insights.due(now, sweepTake);
  let read = 0;
  let failed = 0;
  for (const adAccountId of due) {
    const workspaceId = workspaceOf(adAccountId);
    const networkAccountId = networkAccountOf(adAccountId);
    const isConnected = () =>
      Effect.map(index.reaching(networkAccountId), (rows) =>
        rows.find((each) => each.adAccountId === adAccountId),
      );
    const row = yield* isConnected();
    if (row === undefined) {
      // Disconnected or erased: remove the stale sweep row rather than rescheduling indefinitely.
      yield* insights.forget(adAccountId);
      continue;
    }
    const run = `${adAccountId}@${now.toISOString()}`;
    const outcome = yield* gate
      .serial(
        networkAccountId,
        Effect.gen(function* () {
          const { adapter, reach } = yield* reaching.reach(networkAccountId, adAccountId);
          const facts = yield* adapter.describe(reach);
          const snapshot = yield* adapter.read({
            ...reach,
            adAccountId,
            since: dayOf(at - readDays * day),
          });

          return { facts, snapshot };
        }),
      )
      .pipe(Effect.result);
    if ((yield* isConnected()) === undefined) {
      // Disconnected while the read was in flight: drop any lingering state and never resurrect it.
      yield* insights.forget(adAccountId);
      continue;
    }
    if (outcome._tag === "Success") {
      const saved = yield* insights.save(
        workspaceId,
        adAccountId,
        outcome.success.snapshot,
        dateAt(at + sweepEvery),
      );
      if (!saved) continue;
      const { spendCap, amountSpent } = outcome.success.facts;
      yield* insights.describe(adAccountId, {
        spendCap,
        amountSpent,
        readAt: DateTime.makeUnsafe(at),
      });
      yield* managed.count(
        adAccountId,
        outcome.success.snapshot.campaigns
          .filter((each) => running.has(each.status))
          .map((each) => each.campaignId),
        now,
      );
      yield* ads
        .RecordAccountFacts(
          { adAccountId, name: row.name, status: outcome.success.facts.status },
          { commandId: `sweep-facts:${run}` },
        )
        // An id this sweep's earlier run sent, with the facts it read then: those are recorded.
        .pipe(
          Effect.catchTag("CommandIdReused", () => Effect.void),
          Effect.orDie,
        );
      read += 1;
      continue;
    }
    failed += 1;
    if (outcome.failure._tag === "TokenRejected") {
      yield* ads
        .RejectToken({ connectionId: row.connectionId }, { commandId: `sweep-token:${run}` })
        .pipe(Effect.orDie);
    }
    // Put off to its next turn: a reconnection puts it back at once (`Syncing`).
    yield* insights.save(workspaceId, adAccountId, empty, dateAt(at + sweepEvery));
  }
  const left = (yield* insights.due(now, sweepTake)).length;
  yield* Metric.update(sweepRead, read);
  yield* Metric.update(sweepFailed, failed);
  yield* Metric.update(sweepLeft, left);

  return { read, failed, left };
});

/**
 * The retention sweep (the old `ads.retention` cron): a day's numbers go
 * {@link retentionDays} days after it. Campaigns stay while their account is
 * connected (`Forgetting` takes them with it); boosts and the ceiling's
 * commitments are records of money spent, and stay.
 */
export const purge = Effect.fn("Peal.ads.purge")(function* (now: Date) {
  const insights = yield* Insights;
  return yield* insights.purge(dayOf(now.getTime() - retentionDays * day));
});
