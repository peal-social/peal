import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { oauthClientOf } from "../OAuthCode.ts";
import { tiktokHosts, type TikTokSettings } from "./TikTokApi.ts";

/**
 * TikTok's settings, or null when TikTok is not offered:
 *
 * - `TIKTOK_CLIENT_KEY` and `TIKTOK_CLIENT_SECRET`: the app registered on
 *   TikTok for Developers, with Login Kit, the Content Posting API (Direct
 *   Post) and the Display API. Neither: not offered. One alone stops the
 *   server.
 * - `TIKTOK_MEDIA_URL_PREFIX`: the URL prefix verified for the app, under
 *   which the store's download addresses start (`PEAL_S3_PUBLIC_ENDPOINT`):
 *   TikTok then pulls videos and photos. Unset or blank: videos go up in
 *   chunks, photo posts are refused. Anything but an HTTPS URL stops the
 *   server.
 */
export const tiktokSettings: Effect.Effect<TikTokSettings | null, Config.ConfigError> = Effect.gen(
  function* () {
    const client = yield* oauthClientOf("TIKTOK", "CLIENT_KEY");
    if (client === null) return null;
    const configuredPrefix = yield* Config.option(Config.String("TIKTOK_MEDIA_URL_PREFIX"));
    const prefix = Option.filter(configuredPrefix, (value) => value.trim() !== "");
    const pullFrom = Option.map(prefix, (value) => URL.parse(value.trim()));
    if (Option.exists(pullFrom, (url) => url === null || url.protocol !== "https:")) {
      return yield* Effect.die(new Error("TIKTOK_MEDIA_URL_PREFIX is not an HTTPS URL"));
    }

    return {
      clientKey: client.clientId,
      clientSecret: client.clientSecret,
      api: tiktokHosts.api,
      authorization: tiktokHosts.authorization,
      pullFrom: Option.flatMap(pullFrom, Option.fromNullOr),
    };
  },
);
