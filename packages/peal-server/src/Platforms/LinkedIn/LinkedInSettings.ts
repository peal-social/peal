import * as Config from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { type OAuthClient, oauthClientOf } from "../OAuthCode.ts";

/**
 * The version of LinkedIn's API Peal sends (`Linkedin-Version`), `YYYYMM`.
 * LinkedIn releases one a month and keeps each a year at least, then
 * answers 426: a test keeps this default within ten months of the day it
 * runs.
 */
export const defaultLinkedInVersion = "202610";

const Version = Schema.String.check(Schema.isPattern(/^20\d{2}(?:0[1-9]|1[0-2])$/u));

/** What the LinkedIn adapters need: the operator's apps, where LinkedIn is, the version, the inbox's switch. */
export interface LinkedInSettings {
  /** The app with "Share on LinkedIn" and OpenID Connect, for members' profiles; none when not registered. */
  readonly profiles: OAuthClient | null;
  /** The app LinkedIn granted its Community Management API, for company pages; none when not registered. */
  readonly pages: OAuthClient | null;
  /** The versioned REST API's origin: `https://api.linkedin.com`. */
  readonly api: URL;
  /** The sign-in page and the token endpoint. */
  readonly authorization: URL;
  readonly token: URL;
  readonly version: string;
  /** Whether the inbox reads LinkedIn (`PEAL_INBOX_PLATFORMS`): the pages' sign-in then asks the comment scopes. */
  readonly inbox: boolean;
  /** What comment reads may call a UTC day: of the app's calls, and of each member's. */
  readonly dailyCommentCalls: { readonly app: number; readonly perMember: number };
  /** How long between two looks at a video or document LinkedIn processes. */
  readonly processingPoll: Duration.Duration;
  readonly processingPolls: number;
}

const wholeNumber = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/**
 * LinkedIn's settings, or none when the operator registered neither app:
 * `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET` (profiles),
 * `LINKEDIN_PAGES_CLIENT_ID` and `LINKEDIN_PAGES_CLIENT_SECRET` (pages),
 * one half of either alone stops the server; `LINKEDIN_API_VERSION`;
 * `LINKEDIN_DAILY_COMMENT_CALLS` (200) and
 * `LINKEDIN_DAILY_COMMENT_CALLS_PER_MEMBER` (40), what the inbox's reads
 * may spend of the Development tier's 500 and 100 a day.
 */
export const linkedinSettings = Effect.gen(function* () {
  const profiles = yield* oauthClientOf("LINKEDIN");
  const pages = yield* oauthClientOf("LINKEDIN_PAGES");
  if (profiles === null && pages === null) return null;
  const version = yield* Config.schema(Version, "LINKEDIN_API_VERSION").pipe(
    Config.withDefault(defaultLinkedInVersion),
  );
  const inboxPlatforms = yield* Config.String("PEAL_INBOX_PLATFORMS").pipe(Config.withDefault(""));
  const app = yield* Config.schema(wholeNumber, "LINKEDIN_DAILY_COMMENT_CALLS").pipe(
    Config.withDefault(200),
  );
  const perMember = yield* Config.schema(
    wholeNumber,
    "LINKEDIN_DAILY_COMMENT_CALLS_PER_MEMBER",
  ).pipe(Config.withDefault(40));

  const settings: LinkedInSettings = {
    profiles,
    pages,
    api: new URL("https://api.linkedin.com"),
    authorization: new URL("https://www.linkedin.com/oauth/v2/authorization"),
    token: new URL("https://www.linkedin.com/oauth/v2/accessToken"),
    version,
    inbox: inboxPlatforms.split(",").some((name) => name.trim() === "linkedin"),
    dailyCommentCalls: { app, perMember },
    processingPoll: Duration.seconds(5),
    processingPolls: 120,
  };
  return settings;
});
