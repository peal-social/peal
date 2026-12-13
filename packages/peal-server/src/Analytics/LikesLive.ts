import type * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { InternalApi as AnalyticsInternalApi } from "peal-domain-analytics/InternalApi.api";
import { Likes } from "peal-domain-publishing/FollowUps/Likes.external";

/**
 * The publishing model's `Likes`, over analytics' `PostLikes` query: the
 * likes analytics last counted of a post, by its social account and its id
 * on the platform, or `NotCounted`. It only reads what the store holds:
 * a follow-up rule never makes a refresh happen. It replaces `NoLikes`
 * (`src/Publishing/RulePorts.ts`) once analytics is hosted.
 */
export const LikesLive = Likes.toLayer(
  Effect.gen(function* () {
    const analytics = yield* AnalyticsInternalApi.Client;
    const context = yield* Effect.context<Domain.Api.ClientKey<"analytics-internal">>();

    return {
      count: ({ socialAccountId, platformPostId }) =>
        analytics.PostLikes({ socialAccountId, platformPostId }).pipe(
          Effect.orDie,
          Effect.map(({ likes }) =>
            likes === null ? { _tag: "NotCounted" as const } : { _tag: "Counted" as const, likes },
          ),
          Effect.provide(context),
        ),
    };
  }),
);
