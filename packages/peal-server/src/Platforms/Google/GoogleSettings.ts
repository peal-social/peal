import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { GoogleClient } from "./GoogleOAuth.ts";

// The operator's Google settings, under the old server's names: an OAuth
// client per product (each its Google Cloud project's, with its own access,
// quotas and review), YouTube's daily allowances, and Google Ads' developer
// token. A product whose client is unset is not offered; one half of a
// client without the other stops the server.

const nonBlank = (name: string) =>
  Config.option(Config.String(name)).pipe(
    Config.map(Option.filter((value) => value.trim() !== "")),
    Config.map(Option.map((value) => value.trim())),
  );
const nonBlankRedacted = (name: string) =>
  Config.option(Config.Redacted(name)).pipe(
    Config.map(Option.filter((value) => Redacted.value(value).trim() !== "")),
  );

/** `<PREFIX>_CLIENT_ID` and `<PREFIX>_CLIENT_SECRET`: the client, none when both are unset. */
const clientOf = (prefix: string) =>
  Effect.gen(function* () {
    const clientId = yield* nonBlank(`${prefix}_CLIENT_ID`);
    const clientSecret = yield* nonBlankRedacted(`${prefix}_CLIENT_SECRET`);
    if (Option.isNone(clientId) && Option.isNone(clientSecret)) return null;
    if (Option.isNone(clientId) || Option.isNone(clientSecret)) {
      return yield* Effect.die(
        new Error(`${prefix}_CLIENT_ID and ${prefix}_CLIENT_SECRET go together`),
      );
    }

    const client: GoogleClient = { clientId: clientId.value, clientSecret: clientSecret.value };
    return client;
  });

/** A whole number of units a day, 0 or more; anything else stops the server. */
const daily = (name: string, fallback: number) =>
  Config.schema(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)), name).pipe(
    Config.withDefault(fallback),
  );

/** Whether `PEAL_INBOX_PLATFORMS` names `platform`: its sign-in then asks for the comment scope, as optional. */
const inboxReads = (platform: string) =>
  Config.String("PEAL_INBOX_PLATFORMS").pipe(
    Config.withDefault(""),
    Config.map((value) => value.split(",").some((each) => each.trim() === platform)),
  );

/**
 * YouTube: `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET`, a web
 * application client of a project with the YouTube Data API v3 on;
 * `YOUTUBE_DAILY_UPLOADS` (100), `YOUTUBE_DAILY_THUMBNAILS` (80) and
 * `YOUTUBE_DAILY_COMMENT_UNITS` (3,000), by Pacific day across the server.
 */
export const youtubeSettings = Effect.gen(function* () {
  const client = yield* clientOf("YOUTUBE");

  if (client === null) return null;
  return {
    client,
    comments: yield* inboxReads("youtube"),
    dailyUploads: yield* daily("YOUTUBE_DAILY_UPLOADS", 100),
    dailyThumbnails: yield* daily("YOUTUBE_DAILY_THUMBNAILS", 80),
    dailyCommentUnits: yield* daily("YOUTUBE_DAILY_COMMENT_UNITS", 3000),
  };
});

/**
 * Google Business Profile: `GOOGLE_BUSINESS_CLIENT_ID` and
 * `GOOGLE_BUSINESS_CLIENT_SECRET`, the client of the project Google gave
 * access to the Business Profile APIs.
 */
export const googleBusinessSettings = Effect.map(clientOf("GOOGLE_BUSINESS"), (client) =>
  client === null ? null : { client },
);

/**
 * Google Ads: `GOOGLE_ADS_CLIENT_ID` and `GOOGLE_ADS_CLIENT_SECRET`,
 * `GOOGLE_ADS_DEVELOPER_TOKEN` sent as `developer-token` where set, and
 * `PEAL_ADS_GOOGLE_WRITE=on` to lift the read-only guard on write mutations.
 */
export const googleAdsSettings = Effect.gen(function* () {
  const client = yield* clientOf("GOOGLE_ADS");
  if (client === null) return null;
  const developerToken = yield* nonBlankRedacted("GOOGLE_ADS_DEVELOPER_TOKEN");
  const writeSetting = yield* Config.option(Config.String("PEAL_ADS_GOOGLE_WRITE"));
  const writeRaw = Option.getOrElse(writeSetting, () => "")
    .trim()
    .toLowerCase();

  return {
    client,
    developerToken: Option.getOrNull(developerToken),
    writeEnabled: writeRaw === "on" || writeRaw === "true",
  };
});
