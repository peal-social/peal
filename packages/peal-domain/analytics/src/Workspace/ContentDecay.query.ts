import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { engagementOf, engagementRateOf, PostSource } from "../Metrics.ts";
import { readAnalytics } from "../Permissions.ts";
import { Platform } from "../Platform.ts";
import { PostLedger } from "../Post/PostLedger.projection.ts";
import { checkRange, InvalidRange, maxRangeDays } from "../Range.ts";
import { type PostHistory, Snapshots } from "../Snapshots.ts";

/** Standard elapsed-time buckets (hours since publish) for content decay curves. */
export const decayBuckets = [
  { label: "1h", hoursSincePublish: 1 },
  { label: "2h", hoursSincePublish: 2 },
  { label: "4h", hoursSincePublish: 4 },
  { label: "6h", hoursSincePublish: 6 },
  { label: "12h", hoursSincePublish: 12 },
  { label: "24h", hoursSincePublish: 24 },
  { label: "48h", hoursSincePublish: 48 },
  { label: "72h", hoursSincePublish: 72 },
  { label: "7d", hoursSincePublish: 168 },
  { label: "14d", hoursSincePublish: 336 },
  { label: "30d", hoursSincePublish: 720 },
] as const;

export const ContentDecayBucket = Schema.Struct({
  label: Schema.String,
  hoursSincePublish: Schema.Int,
  sampleSize: Schema.Int,
  averageEngagement: Schema.NullOr(Schema.Finite),
  averagePercentOfFinal: Schema.NullOr(Schema.Finite),
  averageImpressions: Schema.NullOr(Schema.Finite),
  averageViews: Schema.NullOr(Schema.Finite),
  averageEngagementRate: Schema.NullOr(Schema.Finite),
});
export type ContentDecayBucket = typeof ContentDecayBucket.Type;

export const ContentDecayReport = Schema.Struct({
  totalPosts: Schema.Int,
  buckets: Schema.Array(ContentDecayBucket),
});
export type ContentDecayReport = typeof ContentDecayReport.Type;

const round4 = (value: number): number => Math.round(value * 10_000) / 10_000;
const avgOf = (values: ReadonlyArray<number>): number | null =>
  values.length === 0 ? null : round4(values.reduce((sum, each) => sum + each, 0) / values.length);

/**
 * Pure computation of the content performance decay curve across `histories`:
 * for each elapsed-time bucket `(prevHours, hoursSincePublish]`, takes each
 * post's latest snapshot inside that bucket and averages engagement, share of
 * final engagement reached, impressions, views, and engagement rate (preserving
 * `null` where no readings exist — never fabricating `0`).
 */
export const contentDecayOf = (histories: ReadonlyArray<PostHistory>): ContentDecayReport => {
  const withSnapshots = histories.filter((history) => history.snapshots.length > 0);
  const buckets = decayBuckets.map((bucket, index) => {
    const minHours = index === 0 ? 0 : (decayBuckets[index - 1]?.hoursSincePublish ?? 0);
    const maxHours = bucket.hoursSincePublish;
    const engagements: Array<number> = [];
    const percents: Array<number> = [];
    const impressions: Array<number> = [];
    const views: Array<number> = [];
    const rates: Array<number> = [];

    for (const history of withSnapshots) {
      const publishedMs = DateTime.toEpochMillis(history.publishedAt);
      let chosen = null;
      for (const snap of history.snapshots) {
        const elapsedHours = (DateTime.toEpochMillis(snap.at) - publishedMs) / 3_600_000;
        const inLower = index === 0 ? elapsedHours >= 0 : elapsedHours > minHours;
        if (inLower && elapsedHours <= maxHours) {
          chosen = snap;
        }
      }
      if (chosen === null) continue;
      const eng = engagementOf(chosen.metrics);
      engagements.push(eng);
      const finalMetrics = history.latest ?? history.snapshots.at(-1)?.metrics ?? null;
      if (finalMetrics !== null) {
        const finalEng = engagementOf(finalMetrics);
        if (finalEng > 0) {
          percents.push(Math.min(100, (eng / finalEng) * 100));
        }
      }
      if (chosen.metrics.impressions !== null) impressions.push(chosen.metrics.impressions);
      if (chosen.metrics.views !== null) views.push(chosen.metrics.views);
      const rate = engagementRateOf(chosen.metrics);
      if (rate !== null) rates.push(rate);
    }

    return {
      label: bucket.label,
      hoursSincePublish: maxHours,
      sampleSize: engagements.length,
      averageEngagement: avgOf(engagements),
      averagePercentOfFinal: avgOf(percents),
      averageImpressions: avgOf(impressions),
      averageViews: avgOf(views),
      averageEngagementRate: avgOf(rates),
    };
  });

  return {
    totalPosts: withSnapshots.length,
    buckets,
  };
};

/** Average post performance curve by elapsed hours/days since publish. */
export class ContentDecay extends Domain.Query(
  "ContentDecay",
  {
    input: {
      from: CalendarDay,
      to: CalendarDay,
      socialAccountId: SocialAccountId.pipe(Schema.NullOr, Schema.optional),
      platform: Platform.pipe(Schema.NullOr, Schema.optional),
      source: PostSource.pipe(Schema.NullOr, Schema.optional),
    },
    success: ContentDecayReport,
    waitsFor: [PostLedger],
    middleware: [Session],
    rejects: [MissingPermission, InvalidRange],
  },
  {
    description: `Average post performance curve by hours and days since publish (1h through 30d) over \`from\` to \`to\` (at most ${maxRangeDays} UTC days), computed from synced snapshots. Empty buckets or unreported metrics remain null. Needs analytics:read.`,
  },
) {}

export const ContentDecayLive = ContentDecay.toLayer(
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;

    return Effect.fn(function* (input) {
      const actor = yield* memberWith(readAnalytics);
      const range = { from: input.from, to: input.to };
      const invalid = checkRange(range);
      if (invalid !== undefined) return yield* invalid;
      const histories = yield* snapshots.postTimelines(actor.workspaceId, {
        socialAccountId: input.socialAccountId ?? null,
        platform: input.platform ?? null,
        source: input.source ?? null,
        range,
      });

      return contentDecayOf(histories);
    });
  }),
);
