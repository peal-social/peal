import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { PutOff, type PostFound } from "peal-domain-analytics/Reader.external";
import type { ExternalPlatformPost, MetricsAdapter } from "../Analytics/MetricsAdapters.ts";
import { publicUrlConfig } from "../PublicUrl.ts";
import type { PlatformAdapter, ReadRefusal } from "./Adapter.ts";
import { blueskyAdapter } from "./Bluesky/BlueskyAdapter.ts";
import { blueskySettings } from "./Bluesky/BlueskySettings.ts";
import { mastodonAdapter } from "./Mastodon/MastodonAdapter.ts";
import { MemoryMastodonApps } from "./Mastodon/MastodonApps.ts";
import { MediaFiles } from "./MediaFiles.ts";
import { MediaRefused } from "./Refusal/MediaRefused.ts";
import type { TokenRefused } from "./Refusal/TokenRefused.ts";

// A platform's metrics from its adapter's reads (`postCounts`,
// `accountCounts`): a post's likes, replies, reposts and quotes, an
// account's followers, follows and posts. No day of views: neither Bluesky
// nor Mastodon dates any. A platform down or slowing the account puts the
// read off; only the platform's own refusal of the token is `TokenRefused`,
// which the gate renews on, and marks the account only after a renewal.

const putOff = (refusal: ReadRefusal): Effect.Effect<never, PutOff | TokenRefused> =>
  refusal._tag === "TokenRefused" ? Effect.fail(refusal) : Effect.fail(PutOff.make());

/** The metrics reader over an adapter that reads counts; none for one that does not. */
export const metricsOf = (adapter: PlatformAdapter): MetricsAdapter | undefined => {
  const { postCounts, accountCounts, recentPosts } = adapter;
  if (postCounts === undefined || accountCounts === undefined) return undefined;
  return {
    post: ({ socialAccountId, secret, platformPostId }) =>
      postCounts({ socialAccountId, secret }, platformPostId).pipe(
        Effect.map((read): PostFound =>
          read._tag === "Missing"
            ? { _tag: "Missing" }
            : {
                _tag: "Counted",
                metrics: { ...read.counts, clicks: null, reach: null, saves: null, views: null },
              },
        ),
        Effect.catch(putOff),
      ),
    socialAccount: ({ socialAccountId, secret }) =>
      accountCounts({ socialAccountId, secret }).pipe(
        Effect.map((counters) => ({ counters, days: [] })),
        Effect.catch(putOff),
      ),
    ...(recentPosts === undefined
      ? {}
      : {
          listPosts: ({ socialAccountId, secret, limit }) =>
            recentPosts({ socialAccountId, secret }, limit).pipe(
              Effect.map((posts): ReadonlyArray<ExternalPlatformPost> =>
                posts.map((post) => ({
                  platformPostId: post.platformPostId,
                  permalink: post.permalink,
                  publishedAt: post.publishedAt,
                  metrics:
                    post.counts === null
                      ? null
                      : { ...post.counts, clicks: null, reach: null, saves: null, views: null },
                })),
              ),
              Effect.catch(putOff),
            ),
        }),
  };
};

/**
 * No file at all: what an adapter built for its reads alone is given (the
 * metrics' registry sends no file). Every file asked for is refused.
 */
export const NoFiles = Layer.succeed(MediaFiles, {
  hold: () => Effect.void,
  deliver: () => Effect.fail(MediaRefused.make({ code: "mediaUnavailable" })),
  bytes: () => Effect.fail(MediaRefused.make({ code: "mediaUnavailable" })),
  slice: () => Effect.fail(MediaRefused.make({ code: "mediaUnavailable" })),
});

/** Bluesky's entry in the real metrics registry, over its adapter's reads. */
export const blueskyMetricsEntry = blueskySettings.pipe(
  Effect.flatMap(blueskyAdapter),
  Effect.map((adapter) =>
    Option.match(Option.fromUndefinedOr(metricsOf(adapter)), {
      onNone: () => ({}),
      onSome: (reader) => ({ bluesky: reader }),
    }),
  ),
  Effect.provide(NoFiles),
  Effect.orDie,
);

/** Mastodon's entry in the real metrics registry, over its adapter's reads (the apps' store is never asked). */
export const mastodonMetricsEntry = publicUrlConfig.pipe(
  Effect.flatMap((website) => mastodonAdapter({ website })),
  Effect.map((adapter) =>
    Option.match(Option.fromUndefinedOr(metricsOf(adapter)), {
      onNone: () => ({}),
      onSome: (reader) => ({ mastodon: reader }),
    }),
  ),
  Effect.provide(Layer.merge(NoFiles, MemoryMastodonApps)),
  Effect.orDie,
);
