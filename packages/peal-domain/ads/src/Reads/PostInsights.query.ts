import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { AdAccountId } from "../AdAccount/AdAccount.id.ts";
import { Boost } from "../Boost/Boost.aggregate.ts";
import { BoostId } from "../Boost/Boost.id.ts";
import { BoostIndex, type BoostRow, type PageEnd, parseCursor } from "../Boost/BoostIndex.ts";
import { BoostLedger } from "../Boost/BoostLedger.projection.ts";
import { StatusName } from "../Boost/BoostState.ts";
import { Currency } from "../Money.ts";
import { readAds } from "../Permissions.ts";
import { Insights } from "./Insights.ts";
import { InsightTotals, noTotals, totalsOf } from "./Totals.ts";

/** One boost of a post with what its campaign added up to, as last read from its network. */
export const BoostTotals = Schema.Struct({
  boostId: BoostId,
  adAccountId: AdAccountId,
  status: StatusName,
  currency: Currency,
  /** The campaign the boost made at its network; null until it is made, and its numbers zero. */
  campaignId: Schema.NullOr(Schema.String),
  ...InsightTotals.fields,
});
export type BoostTotals = typeof BoostTotals.Type;

/** The most boosts of one post an answer names, newest first. */
export const maxBoosts = 100;

/** The days a boost's campaign was ever read: every one kept. */
const always = { since: "0000-01-01", until: "9999-12-31" } as const;

/**
 * A post's paid numbers: each boost of it in the caller's workspace, with
 * what its campaign spent, showed, was clicked and the results counted over
 * its whole run, as last read from the network.
 */
export class PostInsights extends Domain.Query(
  "PostInsights",
  {
    input: { postId: PostId },
    success: Schema.Array(BoostTotals),
    waitsFor: [BoostLedger],
    middleware: [Session],
    rejects: [MissingPermission],
  },
  {
    description: `A post's paid numbers: each boost of it in the caller's workspace, newest first (${maxBoosts} at most), with its status and what its campaign spent (minor units of its account's currency), showed, was clicked and the results counted, as last read from its network. Needs ads:read.`,
  },
) {}

/** A member with ads:read reads their own workspace's boosts of the post, and no other's. */
export const PostInsightsLive = PostInsights.toLayer(
  Effect.gen(function* () {
    const index = yield* BoostIndex;
    const boosts = yield* Boost;
    const insights = yield* Insights;
    return Effect.fn(function* ({ postId }) {
      const actor = yield* memberWith(readAds);
      const rows: Array<BoostRow> = [];
      let after: Option.Option<PageEnd> = Option.none();
      while (rows.length < maxBoosts) {
        const page = yield* index.page(
          actor.workspaceId,
          Option.none(),
          { after, take: maxBoosts - rows.length },
          Option.some(postId),
        );
        rows.push(...page.entries);
        if (page.cursor === null) break;
        after = parseCursor(page.cursor);
      }
      return yield* Effect.forEach(rows, (row) =>
        Effect.gen(function* () {
          const s = yield* boosts.get(row.boostId);
          const campaignId = s._tag === "Asked" ? s.objects.campaignId : null;
          const totals =
            campaignId === null
              ? noTotals
              : totalsOf(
                  yield* insights.days(row.adAccountId, always, {
                    _tag: "Objects",
                    objectIds: [campaignId],
                  }),
                );
          return {
            boostId: row.boostId,
            adAccountId: row.adAccountId,
            status: row.status,
            currency: row.currency,
            campaignId,
            ...totals,
          };
        }),
      );
    });
  }),
);
