import * as Config from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { type OAuthClient, oauthClientOf } from "../OAuthCode.ts";

/** What the X adapters need: the operator's app, and where X is. */
export interface XSettings {
  /** The app the operator registered at X (`X_CLIENT_ID`, `X_CLIENT_SECRET`): a confidential OAuth 2 client. */
  readonly client: OAuthClient;
  /** The API's origin, which also exchanges, refreshes and revokes tokens: `https://api.x.com`, or a fake's. */
  readonly api: URL;
  /** The page the account's owner signs in and agrees on. */
  readonly authorization: URL;
  /** How long to wait between two looks at a video X processes, when X does not say. */
  readonly processingPoll: Duration.Duration;
  /** How many looks before the publish gives up as unavailable, nothing posted. */
  readonly processingPolls: number;
}

/**
 * X's settings, or none when the operator registered no app there (X is
 * then not offered): `X_CLIENT_ID` and `X_CLIENT_SECRET`, one alone stops
 * the server; `X_API_URL`, X's API by default, for a fake in tests.
 */
export const xSettings = Effect.gen(function* () {
  const client = yield* oauthClientOf("X");
  if (client === null) return null;
  const api = yield* Config.URL("X_API_URL").pipe(Config.withDefault(new URL("https://api.x.com")));

  const settings: XSettings = {
    client,
    api: new URL(api.origin),
    authorization: new URL("https://x.com/i/oauth2/authorize"),
    processingPoll: Duration.seconds(5),
    processingPolls: 120,
  };
  return settings;
});
