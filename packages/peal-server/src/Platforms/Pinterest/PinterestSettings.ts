import * as Config from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { type OAuthClient, oauthClientOf } from "../OAuthCode.ts";

/** What the Pinterest adapters need: the operator's app, and where Pinterest is. */
export interface PinterestSettings {
  readonly client: OAuthClient;
  /** The API's origin, which also issues and renews tokens: Pinterest's, or its Sandbox's. */
  readonly api: URL;
  /** The page the account's owner signs in and agrees on. */
  readonly authorization: URL;
  readonly processingPoll: Duration.Duration;
  readonly processingPolls: number;
}

/** Builds Pinterest settings for an already-resolved OAuth client, applying `PINTEREST_SANDBOX`. */
export const pinterestSettingsFor = (client: OAuthClient) =>
  Config.Boolean("PINTEREST_SANDBOX").pipe(
    Config.withDefault(false),
    Effect.map((sandbox): PinterestSettings => ({
      client,
      api: new URL(sandbox ? "https://api-sandbox.pinterest.com" : "https://api.pinterest.com"),
      authorization: new URL("https://www.pinterest.com/oauth/"),
      processingPoll: Duration.seconds(5),
      processingPolls: 120,
    })),
  );

/**
 * Pinterest's settings, or none when the operator registered no app there:
 * `PINTEREST_APP_ID` and `PINTEREST_APP_SECRET`, one alone stops the
 * server; `PINTEREST_SANDBOX` (false) sends every call to Pinterest's
 * Sandbox, where an app with Trial access makes Pins only their creator
 * sees.
 */
export const pinterestSettings = Effect.gen(function* () {
  const client = yield* oauthClientOf("PINTEREST", "APP_ID", "APP_SECRET");
  if (client === null) return null;
  return yield* pinterestSettingsFor(client);
});
