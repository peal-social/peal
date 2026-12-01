import { maxCount } from "peal-domain-analytics/Metrics";
import { type PostFound, PutOff, Unreadable } from "peal-domain-analytics/Reader.external";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { MetricsAdapter, ReadCall } from "../../Analytics/MetricsAdapters.ts";
import { bodyAs } from "../Exchange.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { encodedUrn, isLinkedInError, isOrganization, linkedinRest } from "./LinkedInRest.ts";
import { type LinkedInSettings, linkedinSettings } from "./LinkedInSettings.ts";

// A company page's metrics on LinkedIn: a post's lifetime organic
// statistics (`organizationalEntityShareStatistics`, a finder, which the
// Development tier allows where it refuses batch reads) and the page's
// followers (`networkSizes`). Both need `rw_organization_admin` and the
// member's ADMINISTRATOR role. A member's profile has no statistics an app
// like Peal's may read: unsupported. From the old server's
// `linkedin-metrics.ts`.

const statisticsScope = "rw_organization_admin";
const share = /^urn:li:share:\d+$/u;
const ugcPost = /^urn:li:ugcPost:\d+$/u;

const Statistics = Schema.Struct({
  elements: Schema.optional(
    Schema.Array(
      Schema.Struct({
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
      }),
    ),
  ),
});

const NetworkSize = Schema.Struct({ firstDegreeSize: Schema.Number });

/** A count as Peal keeps it: whole and never negative (LinkedIn says a like count "can become negative"); none above a column's. */
const given = (value: number | undefined): number | null => {
  if (value === undefined || !Number.isFinite(value)) return null;
  const count = Math.max(Math.trunc(value), 0);
  return count > maxCount ? null : count;
};

export const linkedinMetrics = (settings: LinkedInSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const rest = linkedinRest(http, settings);

    /** The page a read is for, if the account is one that may read its statistics. */
    const pageOf = (call: ReadCall) =>
      Effect.gen(function* () {
        const page = call.secret.account?.id ?? "";
        if (!isOrganization(page)) return yield* new Unreadable({ reason: "unsupported" });
        if (!call.scopes.includes(statisticsScope)) return yield* new Unreadable({ reason: "paused" });
        return page;
      });

    /** A read's refusal: LinkedIn's own 401 the token's, a 403 the member's role (unsupported), anything else put off. */
    const refused = (answer: { readonly status: number } & Parameters<typeof isLinkedInError>[0]) =>
      answer.status === 401 && isLinkedInError(answer)
        ? Effect.fail(new TokenRefused())
        : answer.status === 403
          ? Effect.fail(new Unreadable({ reason: "unsupported" }))
          : Effect.fail(new PutOff());

    const post = (call: ReadCall & { readonly platformPostId: string }) =>
      Effect.gen(function* () {
        const page = yield* pageOf(call);
        const urn = call.platformPostId;
        const list = share.test(urn) ? "shares" : ugcPost.test(urn) ? "ugcPosts" : null;
        if (list === null) return { _tag: "Missing" } satisfies PostFound;
        const answer = yield* rest
          .get(
            call.secret.accessToken,
            "/rest/organizationalEntityShareStatistics",
            `q=organizationalEntity&organizationalEntity=${encodedUrn(page)}&${list}=List(${encodeURIComponent(urn)})`,
          )
          .pipe(Effect.mapError(() => new PutOff()));
        if (answer.status !== 200) return yield* refused(answer);
        const found = bodyAs(Statistics)(answer);
        if (Option.isNone(found)) return yield* new PutOff();
        const element = (found.value.elements ?? []).find((each) => (each.share ?? each.ugcPost) === urn);
        // "Shares that are not returned can be assumed to have counts of 0 for all statistics."
        const statistics = element?.totalShareStatistics ?? {};
        const likes = given(statistics.likeCount ?? 0);
        const comments = given(statistics.commentCount ?? 0);
        const shares = given(statistics.shareCount ?? 0);
        if (likes === null || comments === null || shares === null) return { _tag: "Failed" } satisfies PostFound;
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
          },
        };
        return counted;
      });

    const socialAccount = (call: ReadCall) =>
      Effect.gen(function* () {
        const page = yield* pageOf(call);
        const answer = yield* rest
          .get(call.secret.accessToken, `/rest/networkSizes/${encodedUrn(page)}`, "edgeType=COMPANY_FOLLOWED_BY_MEMBER")
          .pipe(Effect.mapError(() => new PutOff()));
        if (answer.status !== 200) return yield* refused(answer);
        const found = bodyAs(NetworkSize)(answer);
        if (Option.isNone(found)) return yield* new PutOff();
        return { counters: { followers: given(found.value.firstDegreeSize), following: null, posts: null }, days: [] };
      });

    const adapter: MetricsAdapter = { post, socialAccount };
    return adapter;
  });

/** The metrics registry's entry: LinkedIn's reader where the operator registered an app. */
export const linkedinMetricsEntry = Effect.gen(function* () {
  const settings = yield* linkedinSettings;
  return settings === null ? {} : { linkedin: yield* linkedinMetrics(settings) };
}).pipe(Effect.orDie);
