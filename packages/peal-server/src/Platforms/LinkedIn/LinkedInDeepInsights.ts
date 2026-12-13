import {
  findOrganizationalEntityFollowerStatisticsByOrganizationalEntity,
  findOrganizationalEntityShareStatisticsByOrganizationalEntity,
  findOrganizationPageStatisticsByOrganization,
  getSocialMetadata,
} from "@distilled.cloud/linkedin/linkedin";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import { maxCount } from "peal-domain-analytics/Metrics";
import type { Range } from "peal-domain-analytics/Range";
import { instantOf } from "peal-domain-shared/CalendarDay";
import type { LiveReadError } from "../../Analytics/LiveInsights.ts";
import type { ReadCall } from "../../Analytics/MetricsAdapters.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { type Failed, isOrganization, onLinkedIn, postUrn } from "./LinkedInApi.ts";
import type { LinkedInSettings } from "./LinkedInSettings.ts";

// Live LinkedIn Organization deep-insight & demographic readers over
// `@distilled.cloud/linkedin` (including `getSocialMetadata` reaction summaries
// from `@distilled.cloud/linkedin` pr:2294:3a117ab).

const statisticsScope = "rw_organization_admin";

const countOf = (value: number | null | undefined): number | null =>
  Predicate.isNumber(value) && Number.isFinite(value) && value >= 0
    ? Math.min(Math.round(value), maxCount)
    : null;

const numOf = (value: number | null | undefined): number | null =>
  Predicate.isNumber(value) && Number.isFinite(value) ? Math.round(value * 10_000) / 10_000 : null;

const mapLinkedinFailure = (failed: Failed): LiveReadError => {
  if (failed._tag !== "Answered") return { _tag: "LiveUnavailable" };
  if (failed.status === 401 && failed.own) return TokenRefused.make();
  if (failed.status === 403) return { _tag: "LiveAuthOrScope" };
  if (failed.status === 404) return { _tag: "LiveNotFound" };
  if (failed.status === 429) {
    return {
      _tag: "LiveRateLimited",
      ...(failed.retryAfterMillis === null
        ? {}
        : { retryAfterSeconds: Math.max(1, Math.ceil(failed.retryAfterMillis / 1000)) }),
    };
  }
  return { _tag: "LiveUnavailable" };
};

export interface LinkedInDemographicSegment {
  readonly urn: string;
  readonly organic: number;
  readonly paid: number;
  readonly total: number;
}

export interface LinkedInOrganizationInsightsData {
  readonly impressions: number | null;
  readonly uniqueImpressions: number | null;
  readonly clicks: number | null;
  readonly likes: number | null;
  readonly comments: number | null;
  readonly shares: number | null;
  readonly engagementRate: number | null;
  readonly pageViews: number | null;
  readonly uniquePageViews: number | null;
}

export interface LinkedInFollowerDemographicsData {
  readonly seniority: ReadonlyArray<LinkedInDemographicSegment>;
  readonly industry: ReadonlyArray<LinkedInDemographicSegment>;
  readonly function: ReadonlyArray<LinkedInDemographicSegment>;
  readonly country: ReadonlyArray<LinkedInDemographicSegment>;
  readonly staffCountRange: ReadonlyArray<LinkedInDemographicSegment>;
}

export interface LinkedInPostReactionsData {
  readonly total: number | null;
  readonly commentsCount: number | null;
  readonly reactions: {
    readonly like: number | null;
    readonly celebrate: number | null;
    readonly love: number | null;
    readonly insightful: number | null;
    readonly support: number | null;
    readonly funny: number | null;
  };
}

export interface LinkedInDeepInsightsReader {
  readonly organizationInsights: (
    call: ReadCall,
    range: Range,
  ) => Effect.Effect<LinkedInOrganizationInsightsData, LiveReadError>;
  readonly followerDemographics: (
    call: ReadCall,
  ) => Effect.Effect<LinkedInFollowerDemographicsData, LiveReadError>;
  readonly postReactions: (
    call: ReadCall,
    urn: string,
  ) => Effect.Effect<LinkedInPostReactionsData, LiveReadError>;
}

const mapSegments = (
  items: ReadonlyArray<{
    readonly key: string | undefined;
    readonly counts:
      | {
          readonly organicFollowerCount?: number | undefined;
          readonly paidFollowerCount?: number | undefined;
        }
      | undefined;
  }>,
): ReadonlyArray<LinkedInDemographicSegment> =>
  items
    .flatMap((item): ReadonlyArray<LinkedInDemographicSegment> => {
      if (item.key === undefined || item.key === "") return [];
      const organic = countOf(item.counts?.organicFollowerCount) ?? 0;
      const paid = countOf(item.counts?.paidFollowerCount) ?? 0;
      return [{ urn: item.key, organic, paid, total: organic + paid }];
    })
    .toSorted((a, b) => b.total - a.total || a.urn.localeCompare(b.urn));

export const linkedinDeepInsights = (
  settings: LinkedInSettings,
): Effect.Effect<LinkedInDeepInsightsReader, never, PlatformHttp> =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;

    const requireOrg = (call: ReadCall): Effect.Effect<string, LiveReadError> => {
      const org = call.secret.account?.id ?? "";
      if (!isOrganization(org) || !call.scopes.includes(statisticsScope)) {
        return Effect.fail({ _tag: "LiveAuthOrScope" });
      }
      return Effect.succeed(org);
    };

    return {
      organizationInsights: (call, range) =>
        Effect.gen(function* () {
          const org = yield* requireOrg(call);
          const startMs = DateTime.toEpochMillis(instantOf(range.from));
          const endMs = DateTime.toEpochMillis(instantOf(range.to)) + 86_400_000;

          const [shareStats, pageStats] = yield* Effect.all(
            [
              findOrganizationalEntityShareStatisticsByOrganizationalEntity({
                organizationalEntity: org,
                timeIntervals_timeGranularityType: "DAY",
                timeIntervals_timeRange_start: startMs,
                timeIntervals_timeRange_end: endMs,
              }).pipe(
                onLinkedIn(http, settings, call.secret.accessToken),
                Effect.mapError(mapLinkedinFailure),
              ),
              findOrganizationPageStatisticsByOrganization({
                organization: org,
                timeIntervals_timeGranularityType: "DAY",
                timeIntervals_timeRange_start: startMs,
                timeIntervals_timeRange_end: endMs,
              }).pipe(
                onLinkedIn(http, settings, call.secret.accessToken),
                Effect.catch((failed): Effect.Effect<null, LiveReadError> => {
                  const mapped = mapLinkedinFailure(failed);
                  return mapped._tag === "TokenRefused" || mapped._tag === "LiveRateLimited"
                    ? Effect.fail(mapped)
                    : Effect.succeed(null);
                }),
              ),
            ],
            { concurrency: 1 },
          );

          const shareRows = (shareStats.elements ?? []).flatMap((el) =>
            el.totalShareStatistics === undefined ? [] : [el.totalShareStatistics],
          );
          const sumShare = (pick: (row: (typeof shareRows)[number]) => number | undefined) => {
            const values = shareRows.map((row) => countOf(pick(row)));
            return values.some((v) => v !== null)
              ? values.reduce<number>((sum, v) => sum + (v ?? 0), 0)
              : null;
          };

          const impressions = sumShare((r) => r.impressionCount);
          const uniqueImpressions = sumShare((r) => r.uniqueImpressionsCount);
          const clicks = sumShare((r) => r.clickCount);
          const likes = sumShare((r) => r.likeCount);
          const comments = sumShare((r) => r.commentCount);
          const shares = sumShare((r) => r.shareCount);
          const rawRates = shareRows.flatMap((r) => {
            const rate = numOf(r.engagement);
            return rate === null ? [] : [rate * 100];
          });
          const engagementRate =
            rawRates.length === 0
              ? null
              : Math.round((rawRates.reduce((a, b) => a + b, 0) / rawRates.length) * 10_000) /
                10_000;

          const pageRows = (pageStats?.elements ?? []).flatMap((el) =>
            el.totalPageStatistics?.views?.allPageViews === undefined
              ? []
              : [el.totalPageStatistics.views.allPageViews],
          );
          const pageViewsValues = pageRows.map((v) => countOf(v.pageViews));
          const uniquePageViewsValues = pageRows.map((v) => countOf(v.uniquePageViews));
          const pageViews = pageViewsValues.some((v) => v !== null)
            ? pageViewsValues.reduce<number>((sum, v) => sum + (v ?? 0), 0)
            : null;
          const uniquePageViews = uniquePageViewsValues.some((v) => v !== null)
            ? uniquePageViewsValues.reduce<number>((sum, v) => sum + (v ?? 0), 0)
            : null;

          return {
            impressions,
            uniqueImpressions,
            clicks,
            likes,
            comments,
            shares,
            engagementRate,
            pageViews,
            uniquePageViews,
          };
        }),

      followerDemographics: (call) =>
        Effect.gen(function* () {
          const org = yield* requireOrg(call);
          const response = yield* findOrganizationalEntityFollowerStatisticsByOrganizationalEntity({
            organizationalEntity: org,
          }).pipe(
            onLinkedIn(http, settings, call.secret.accessToken),
            Effect.mapError(mapLinkedinFailure),
          );

          const first = response.elements?.[0];
          return {
            seniority: mapSegments(
              (first?.followerCountsBySeniority ?? []).map((item) => ({
                key: item.seniority,
                counts: item.followerCounts,
              })),
            ),
            industry: mapSegments(
              (first?.followerCountsByIndustry ?? []).map((item) => ({
                key: item.industry,
                counts: item.followerCounts,
              })),
            ),
            function: mapSegments(
              (first?.followerCountsByFunction ?? []).map((item) => ({
                key: item.function,
                counts: item.followerCounts,
              })),
            ),
            country: mapSegments(
              (first?.followerCountsByGeoCountry ?? []).map((item) => ({
                key: item.geo,
                counts: item.followerCounts,
              })),
            ),
            staffCountRange: mapSegments(
              (first?.followerCountsByStaffCountRange ?? []).map((item) => ({
                key: item.staffCountRange,
                counts: item.followerCounts,
              })),
            ),
          };
        }),

      postReactions: (call, urn) =>
        Effect.gen(function* () {
          yield* requireOrg(call);
          if (!postUrn.test(urn))
            return yield* Effect.fail<LiveReadError>({ _tag: "LiveNotFound" });
          const metadata = yield* getSocialMetadata({ socialMetadataId: urn }).pipe(
            onLinkedIn(http, settings, call.secret.accessToken),
            Effect.mapError(mapLinkedinFailure),
          );

          const summaries = metadata.reactionSummaries;
          const commentsCount = countOf(metadata.commentSummary?.count);
          if (summaries === undefined) {
            return {
              total: null,
              commentsCount,
              reactions: {
                like: null,
                celebrate: null,
                love: null,
                insightful: null,
                support: null,
                funny: null,
              },
            };
          }
          const reactions = {
            like: countOf(summaries.LIKE?.count) ?? 0,
            celebrate: countOf(summaries.PRAISE?.count) ?? 0,
            love: countOf(summaries.EMPATHY?.count) ?? 0,
            insightful: countOf(summaries.INTEREST?.count) ?? 0,
            support: countOf(summaries.APPRECIATION?.count) ?? 0,
            funny: countOf(summaries.ENTERTAINMENT?.count) ?? 0,
          };
          const total =
            reactions.like +
            reactions.celebrate +
            reactions.love +
            reactions.insightful +
            reactions.support +
            reactions.funny;
          return { total, commentsCount, reactions };
        }),
    };
  });
