import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { PostHogProductAnalytics } from "./PostHogProductAnalytics.ts";
import { ProductAnalytics } from "./ProductAnalytics.ts";
import { ProductAnalyticsSettings } from "./ProductAnalyticsSettings.ts";

/**
 * Product analytics as the server runs it: to PostHog when
 * `PEAL_POSTHOG_KEY` is set (`ProductAnalyticsSettings` lists the settings), and
 * nowhere otherwise. One per process: what it queued is sent when it is
 * released, so it is released after the HTTP server and the runners'
 * work that capture into it.
 */
export const ProductAnalyticsLive = Layer.unwrap(
  Effect.gen(function* () {
    const settings = yield* ProductAnalyticsSettings;

    return Option.match(settings, {
      onNone: () => ProductAnalytics.none,
      onSome: (on) =>
        PostHogProductAnalytics(on).pipe(
          Layer.provide(FetchHttpClient.layer),
          Layer.tap(() =>
            Option.isSome(on.erasure)
              ? Effect.void
              : Effect.logWarning(
                  "Product analytics is on without PEAL_POSTHOG_PERSONAL_API_KEY: erased persons are not deleted at PostHog, delete them there by hand",
                ),
          ),
        ),
    });
  }),
);
