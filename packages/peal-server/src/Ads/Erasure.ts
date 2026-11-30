import { AccountIndex } from "peal-domain-ads/AdAccount/AccountIndex";
import { BoostIndex } from "peal-domain-ads/Boost/BoostIndex";
import { Insights } from "peal-domain-ads/Reads/Insights";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ConnectionTokens } from "./ConnectionTokens.ts";

/** A boost of the workspace is requested, running, paused or unconfirmed: it may still spend. */
export class BoostsMayRun extends Schema.TaggedError<BoostsMayRun>()("BoostsMayRun", {}) {}

const mayRun = new Set(["Requested", "Active", "Paused", "Unconfirmed"]);

/**
 * What a workspace's erasure removes from the ads stores, as the old
 * `purge-ad-data` did, after the same refusal: nothing goes while one of
 * its boosts may still spend (a person stops it first). Then, for each
 * account it connected: what was read of it (campaigns, days, its place on
 * the sweep), the token of its connection, and its row in the accounts'
 * index. What stays: the boosts' rows and the ceilings' commitments,
 * records of money spent with no personal field.
 *
 * The model's own history is not rewritten here: `BoostRequested` keeps
 * `requestedBy`, `beneficiary` and `payer`, and `SignedIn` its `userId`,
 * until the model has the rewrite an erasure saga runs (see the report).
 */
export const eraseWorkspace = (workspaceId: WorkspaceId) =>
  Effect.gen(function* () {
    const index = yield* AccountIndex;
    const boosts = yield* BoostIndex;
    const insights = yield* Insights;
    const tokens = yield* ConnectionTokens;
    let after = Option.none<{ readonly requestedAt: number; readonly id: string }>();
    for (;;) {
      const page = yield* boosts.page(workspaceId, Option.none(), { after, take: 100 });
      if (page.entries.some((row) => mayRun.has(row.status))) return yield* new BoostsMayRun();
      const last = page.entries.at(-1);
      if (page.cursor === null || last === undefined) break;
      after = Option.some({ requestedAt: last.requestedAt.epochMilliseconds, id: last.boostId });
    }
    // Every step forgets what is already gone without failing, so an erasure cut short runs again whole.
    const rows = yield* index.ofWorkspace(workspaceId);
    for (const row of rows) yield* insights.forget(row.adAccountId);
    for (const connectionId of new Set(rows.map((row) => row.connectionId))) yield* tokens.discard(connectionId);
    yield* index.removeWorkspace(workspaceId);
  }).pipe(Effect.withSpan("Peal.ads.eraseWorkspace"));
