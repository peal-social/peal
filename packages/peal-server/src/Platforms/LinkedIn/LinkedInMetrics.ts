import {
  findOrganizationalEntityShareStatisticsByOrganizationalEntity,
  findPostsByAuthor,
  getNetworkSize,
} from "@distilled.cloud/linkedin/linkedin";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { maxCount } from "peal-domain-analytics/Metrics";
import { type PostFound, PutOff, Unreadable } from "peal-domain-analytics/Reader.external";
import type {
  ExternalPlatformPost,
  MetricsAdapter,
  ReadCall,
} from "../../Analytics/MetricsAdapters.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { answerAs } from "../SdkHttp.ts";
import { type Failed, isOrganization, onLinkedIn, tokenRefused } from "./LinkedInApi.ts";
import { type LinkedInSettings, linkedinSettings } from "./LinkedInSettings.ts";

// A company page's metrics on LinkedIn: a post's lifetime organic
// statistics (`organizationalEntityShareStatistics`, a finder, which the
// Development tier allows where it refuses batch reads) and the page's
// followers (`networkSizes`). Both need `rw_organization_admin` and the
// member's ADMINISTRATOR role. Both `shares` and `ugcPosts` go through
// `@distilled.cloud/linkedin`. A member's profile has no statistics an app
// like Peal's may read: unsupported. From the old server's
// `linkedin-metrics.ts`.

const statisticsScope = "rw_organization_admin";
const share = /^urn:li:share:\d+$/u;
const ugcPost = /^urn:li:ugcPost:\d+$/u;

const Statistics = Schema.Struct({
  elements: Schema.Struct({
    share: Schema.optional(Schema.String),
    ugcPost: Schema.optional(Schema.String),
    totalShareStatistics: Schema.Struct({
      clickCount: Schema.optional(Schema.Finite),
      commentCount: Schema.optional(Schema.Finite),
      impressionCount: Schema.optional(Schema.Finite),
      likeCount: Schema.optional(Schema.Finite),
      shareCount: Schema.optional(Schema.Finite),
      uniqueImpressionsCount: Schema.optional(Schema.Finite),
    }),
  }).pipe(Schema.Array, Schema.optional),
});

const AuthoredPosts = Schema.Struct({
  elements: Schema.Struct({
    id: Schema.String,
    publishedAt: Schema.optional(Schema.Finite),
    createdAt: Schema.optional(Schema.Finite),
  }).pipe(Schema.Array, Schema.optional),
});

/** A count as Peal keeps it: whole and never negative (LinkedIn says a like count "can become negative"); none above a column's. */
const given = (value: number | undefined): number | null => {
  if (value === undefined || !Number.isFinite(value)) return null;
  const count = Math.max(Math.trunc(value), 0);
  return count > maxCount ? null : count;
};

export const linkedinMetrics = (settings: LinkedInSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;

    /** The page a read is for, if the account is one that may read its statistics. */
    const pageOf = (call: ReadCall) =>
      Effect.gen(function* () {
        const page = call.secret.account?.id ?? "";
        if (!isOrganization(page)) return yield* Unreadable.make({ reason: "unsupported" });
        if (!call.scopes.includes(statisticsScope))
          return yield* Unreadable.make({ reason: "paused" });

        return page;
      });

    /** A read's refusal: LinkedIn's own 401 the token's, a 403 the member's role (unsupported), anything else put off. */
    const refused = (failed: Failed): Effect.Effect<never, TokenRefused | Unreadable | PutOff> => {
      if (tokenRefused(failed)) return Effect.fail(TokenRefused.make());
      if (failed._tag === "Answered" && failed.status === 403) {
        return Effect.fail(Unreadable.make({ reason: "unsupported" }));
      }
      return Effect.fail(PutOff.make());
    };

    /** A post's statistics (share or `ugcPost`) through `@distilled.cloud/linkedin`. */
    const statisticsOf = (call: ReadCall, page: string, urn: string, list: "shares" | "ugcPosts") =>
      findOrganizationalEntityShareStatisticsByOrganizationalEntity({
        organizationalEntity: page,
        ...(list === "shares" ? { shares: [urn] } : { ugcPosts: [urn] }),
      }).pipe(
        answerAs(Statistics),
        onLinkedIn(http, settings, call.secret.accessToken),
        Effect.catch(refused),
      );

    const post = (call: ReadCall & { readonly platformPostId: string }) =>
      Effect.gen(function* () {
        const page = yield* pageOf(call);
        const urn = call.platformPostId;
        let list: "shares" | "ugcPosts" | null = null;
        if (share.test(urn)) {
          list = "shares";
        } else if (ugcPost.test(urn)) {
          list = "ugcPosts";
        }
        if (list === null) return { _tag: "Missing" } satisfies PostFound;
        const found = yield* statisticsOf(call, page, urn, list);

        const element = (found.elements ?? []).find((each) => (each.share ?? each.ugcPost) === urn);
        // "Shares that are not returned can be assumed to have counts of 0 for all statistics."
        const statistics = element?.totalShareStatistics ?? {};
        const likes = given(statistics.likeCount ?? 0);
        const comments = given(statistics.commentCount ?? 0);
        const shares = given(statistics.shareCount ?? 0);
        if (likes === null || comments === null || shares === null)
          return { _tag: "Failed" } satisfies PostFound;
        const counted: PostFound = {
          _tag: "Counted",
          metrics: {
            likes,
            comments,
            shares,
            quotes: null,
            impressions: given(statistics.impressionCount ?? 0),
            clicks: given(statistics.clickCount ?? 0),
            reach: given(statistics.uniqueImpressionsCount ?? 0),
            saves: null,
            views: null,
          },
        };
        return counted;
      });

    const socialAccount = (call: ReadCall) =>
      Effect.gen(function* () {
        const page = yield* pageOf(call);
        const { firstDegreeSize } = yield* getNetworkSize({
          networkSizeId: page,
          edgeType: "COMPANY_FOLLOWED_BY_MEMBER",
        }).pipe(onLinkedIn(http, settings, call.secret.accessToken), Effect.catch(refused));
        if (firstDegreeSize === undefined) return yield* PutOff.make();

        return {
          counters: { followers: given(firstDegreeSize), following: null, posts: null },
          days: [],
        };
      });

    const listPosts = (call: ReadCall & { readonly limit: number }) =>
      Effect.gen(function* () {
        const page = yield* pageOf(call);
        const found = yield* findPostsByAuthor({
          author: page,
          count: Math.min(call.limit, 50),
          sortBy: "LAST_MODIFIED",
        }).pipe(
          answerAs(AuthoredPosts),
          onLinkedIn(http, settings, call.secret.accessToken),
          Effect.catch(refused),
        );

        return (found.elements ?? []).flatMap((item): ReadonlyArray<ExternalPlatformPost> => {
          const millis = item.publishedAt ?? item.createdAt;
          if (millis === undefined || !Number.isFinite(millis)) return [];
          return [
            {
              platformPostId: item.id,
              permalink: `https://www.linkedin.com/feed/update/${encodeURIComponent(item.id)}/`,
              publishedAt: DateTime.makeUnsafe(millis),
              metrics: null,
            },
          ];
        });
      });

    const adapter: MetricsAdapter = { post, socialAccount, listPosts };
    return adapter;
  });

/** The metrics registry's entry: LinkedIn's reader where the operator registered an app. */
export const linkedinMetricsEntry = Effect.gen(function* () {
  const settings = yield* linkedinSettings;

  return settings === null ? {} : { linkedin: yield* linkedinMetrics(settings) };
}).pipe(Effect.orDie);
