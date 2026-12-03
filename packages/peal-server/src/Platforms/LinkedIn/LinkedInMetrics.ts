import {
  findOrganizationalEntityShareStatisticsByOrganizationalEntity,
  findPostsByAuthor,
  getNetworkSize,
} from "@distilled.cloud/linkedin/linkedin";
import * as Clock from "effect/Clock";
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
import { bodyAs } from "../Exchange.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { answerAs } from "../SdkHttp.ts";
import {
  type Failed,
  failedOfAnswer,
  isOrganization,
  onLinkedIn,
  tokenRefused,
  ugcPostStatistics,
} from "./LinkedInApi.ts";
import { type LinkedInSettings, linkedinSettings } from "./LinkedInSettings.ts";

// A company page's metrics on LinkedIn: a post's lifetime organic
// statistics (`organizationalEntityShareStatistics`, a finder, which the
// Development tier allows where it refuses batch reads) and the page's
// followers (`networkSizes`). Both need `rw_organization_admin` and the
// member's ADMINISTRATOR role. Through LinkedIn's SDK, but a `ugcPost`'s
// statistics, which it cannot read (`LinkedInApi.ts`, alchemy-run/distilled#2146). A member's profile has no statistics an app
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
      clickCount: Schema.optional(Schema.Number),
      commentCount: Schema.optional(Schema.Number),
      impressionCount: Schema.optional(Schema.Number),
      likeCount: Schema.optional(Schema.Number),
      shareCount: Schema.optional(Schema.Number),
      uniqueImpressionsCount: Schema.optional(Schema.Number),
    }),
  }).pipe(Schema.Array, Schema.optional),
});

const AuthoredPosts = Schema.Struct({
  elements: Schema.Struct({
    id: Schema.String,
    publishedAt: Schema.optional(Schema.Number),
    createdAt: Schema.optional(Schema.Number),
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
    const refused = (failed: Failed): Effect.Effect<never, TokenRefused | Unreadable | PutOff> =>
      tokenRefused(failed)
        ? Effect.fail(TokenRefused.make())
        : failed._tag === "Answered" && failed.status === 403
          ? Effect.fail(Unreadable.make({ reason: "unsupported" }))
          : Effect.fail(PutOff.make());

    /** A post's statistics: a share's through the SDK, a `ugcPost`'s by hand. */
    const statisticsOf = (
      call: ReadCall,
      page: string,
      urn: string,
      list: "shares" | "ugcPosts",
    ) =>
      list === "shares"
        ? findOrganizationalEntityShareStatisticsByOrganizationalEntity({
            organizationalEntity: page,
            shares: [urn],
          }).pipe(
            answerAs(Statistics),
            onLinkedIn(http, settings, call.secret.accessToken),
            Effect.catch(refused),
          )
        : Effect.gen(function* () {
            const answer = yield* ugcPostStatistics(
              http,
              settings,
              call.secret.accessToken,
              page,
              urn,
            ).pipe(Effect.mapError(() => PutOff.make()));
            if (answer.status !== 200)
              return yield* refused(failedOfAnswer(answer, yield* Clock.currentTimeMillis));
            return yield* Effect.fromOption(bodyAs(Statistics)(answer), () => PutOff.make());
          });

    const post = (call: ReadCall & { readonly platformPostId: string }) =>
      Effect.gen(function* () {
        const page = yield* pageOf(call);
        const urn = call.platformPostId;
        const list = share.test(urn) ? "shares" : ugcPost.test(urn) ? "ugcPosts" : null;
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
