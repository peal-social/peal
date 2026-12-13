import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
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
import { getX, isXProblem, notFoundProblem, OnePost, OneUser, PostList } from "./XRest.ts";
import { type XSettings, xSettings } from "./XSettings.ts";

// X's metrics: a post's public metrics (`GET /2/tweets/{id}`) and the
// account's counters (`GET /2/users/me`), with the account's token. X
// bills the server's app for each post and account a read returns: the
// analytics model claims each read from billing's `xApi` meter (or the
// operator's daily allowance) before asking, and the registry has this
// reader only where the operator turned X's reads on (`X_ANALYTICS`).
// From the old server's `x-metrics.ts`. Hand-written: the SDK names the
// fields `post.fields` and `post_count` (see `XRest.ts`).

// What a read needs of the account's token.
const readScopes = ["tweet.read", "users.read"];

const postId = /^\d{1,20}$/u;

/** A count X gave, as Peal keeps counts: whole, never negative, never above a column's. */
const countOf = (value: number | undefined): number | null =>
  value === undefined || !Number.isFinite(value) || value < 0
    ? null
    : Math.min(Math.round(value), maxCount);

export const xMetrics = (settings: XSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;

    /**
     * A read: X's own refusal of the token (a 401 in its JSON) is
     * `TokenRefused`, for the gate to renew; a 401 from something on the
     * way, a 402 (the app unpaid), a 403, a 429, a 5xx or no answer puts
     * the read off.
     */
    const read = (call: ReadCall, path: string, query: Readonly<Record<string, string>>) =>
      Effect.gen(function* () {
        if (!readScopes.every((scope) => call.scopes.includes(scope)))
          return yield* Unreadable.make({ reason: "paused" });
        const answer = yield* getX(http, settings.api, call.secret.accessToken, path, query).pipe(
          Effect.mapError(() => PutOff.make()),
        );
        if (answer.status === 401)
          return yield* isXProblem(answer) ? TokenRefused.make() : PutOff.make();

        return answer;
      });

    const post = (call: ReadCall & { readonly platformPostId: string }) =>
      Effect.gen(function* () {
        if (!postId.test(call.platformPostId)) return { _tag: "Missing" } satisfies PostFound;
        const answer = yield* read(call, `/2/tweets/${call.platformPostId}`, {
          "tweet.fields": "public_metrics",
          expansions: "attachments.media_keys",
          "media.fields": "public_metrics",
        });
        if (answer.status === 404) return { _tag: "Missing" } satisfies PostFound;
        if (answer.status !== 200) {
          return answer.status >= 500 || [402, 403, 429].includes(answer.status)
            ? yield* PutOff.make()
            : ({ _tag: "Failed" } satisfies PostFound);
        }

        const found = bodyAs(OnePost)(answer);
        if (Option.isNone(found)) return { _tag: "Failed" } satisfies PostFound;
        const { data, includes, errors } = found.value;
        // A post X no longer shows is left out of `data`, named in `errors` beside, in a 200.
        if (data === undefined) {
          return (errors ?? []).some(({ type }) => type === notFoundProblem)
            ? ({ _tag: "Missing" } satisfies PostFound)
            : ({ _tag: "Failed" } satisfies PostFound);
        }
        const metrics = data.public_metrics;
        const likes = countOf(metrics?.like_count);
        const comments = countOf(metrics?.reply_count);
        const shares = countOf(metrics?.repost_count ?? metrics?.retweet_count);
        // A like, reply or repost count left out: not counted this time, rather than counted as zero.
        if (likes === null || comments === null || shares === null)
          return { _tag: "Failed" } satisfies PostFound;
        const mediaViews = (includes?.media ?? []).flatMap((item) => {
          const count = countOf(item.public_metrics?.view_count);
          return count === null ? [] : [count];
        });
        const views =
          mediaViews.length > 0
            ? Math.min(
                mediaViews.reduce((sum, value) => sum + value, 0),
                maxCount,
              )
            : null;
        const counted: PostFound = {
          _tag: "Counted",
          metrics: {
            likes,
            comments,
            shares,
            quotes: countOf(metrics?.quote_count),
            impressions: countOf(metrics?.impression_count),
            clicks: null,
            reach: null,
            saves: countOf(metrics?.bookmark_count),
            views,
          },
        };
        return counted;
      });

    const socialAccount = (call: ReadCall) =>
      Effect.gen(function* () {
        const answer = yield* read(call, "/2/users/me", { "user.fields": "public_metrics" });
        if (answer.status !== 200) return yield* PutOff.make();
        const found = bodyAs(OneUser)(answer);
        if (Option.isNone(found)) return yield* PutOff.make();

        const counters = found.value.data.public_metrics;
        return {
          counters: {
            followers: countOf(counters?.followers_count),
            following: countOf(counters?.following_count),
            posts: countOf(counters?.tweet_count ?? counters?.post_count),
          },
          days: [],
        };
      });

    const listPosts = (call: ReadCall & { readonly limit: number }) =>
      Effect.gen(function* () {
        const userId = call.secret.account?.id;
        if (userId === undefined || userId === "")
          return yield* Unreadable.make({ reason: "paused" });
        const answer = yield* read(call, `/2/users/${encodeURIComponent(userId)}/tweets`, {
          "tweet.fields": "created_at,public_metrics,attachments",
          expansions: "attachments.media_keys",
          "media.fields": "public_metrics",
          exclude: "retweets,replies",
          max_results: String(Math.max(5, Math.min(call.limit, 100))),
        });
        if (answer.status !== 200) return yield* PutOff.make();
        const found = bodyAs(PostList)(answer);
        if (Option.isNone(found)) return yield* PutOff.make();

        const mediaByKey = new Map(
          (found.value.includes?.media ?? []).flatMap((item) =>
            item.media_key === undefined
              ? []
              : [[item.media_key, countOf(item.public_metrics?.view_count)]],
          ),
        );
        return (found.value.data ?? []).flatMap((item): ReadonlyArray<ExternalPlatformPost> => {
          const millis = item.created_at === undefined ? Number.NaN : Date.parse(item.created_at);
          if (Number.isNaN(millis)) return [];
          const metrics = item.public_metrics;
          const likes = countOf(metrics?.like_count);
          const comments = countOf(metrics?.reply_count);
          const shares = countOf(metrics?.repost_count ?? metrics?.retweet_count);
          const mediaViews = (item.attachments?.media_keys ?? []).flatMap((key) => {
            const count = mediaByKey.get(key);
            return count === undefined || count === null ? [] : [count];
          });
          const views =
            mediaViews.length > 0
              ? Math.min(
                  mediaViews.reduce((sum, value) => sum + value, 0),
                  maxCount,
                )
              : null;
          return [
            {
              platformPostId: item.id,
              permalink: `https://x.com/i/status/${item.id}`,
              publishedAt: DateTime.makeUnsafe(millis),
              metrics:
                likes === null || comments === null || shares === null
                  ? null
                  : {
                      likes,
                      comments,
                      shares,
                      quotes: countOf(metrics?.quote_count),
                      impressions: countOf(metrics?.impression_count),
                      clicks: null,
                      reach: null,
                      saves: countOf(metrics?.bookmark_count),
                      views,
                    },
            },
          ];
        });
      });

    const adapter: MetricsAdapter = { post, socialAccount, listPosts };
    return adapter;
  });

/**
 * The metrics registry's entry: X's reader where the operator registered
 * an app and turned X's reads on (`X_ANALYTICS`, off unless set: X bills
 * each read); otherwise none, and X's posts are read as `unsupported`.
 */
export const xMetricsEntry = Effect.gen(function* () {
  const settings = yield* xSettings;
  const on = yield* Config.Boolean("X_ANALYTICS").pipe(Config.withDefault(false));

  return settings === null || !on ? {} : { x: yield* xMetrics(settings) };
}).pipe(Effect.orDie);
