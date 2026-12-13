import type * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { oauthClientOf } from "../OAuthCode.ts";
import { snapchatHosts, type SnapchatSettings } from "./SnapchatApi.ts";

/**
 * Snapchat's settings, or null when Snapchat is not offered:
 * `SNAPCHAT_CLIENT_ID` and `SNAPCHAT_CLIENT_SECRET`, the OAuth app made in
 * Snap's Business Manager, whose client id Snap allowlisted for the Public
 * Profile API. Neither: not offered. One alone stops the server.
 */
export const snapchatSettings: Effect.Effect<SnapchatSettings | null, Config.ConfigError> =
  Effect.gen(function* () {
    const client = yield* oauthClientOf("SNAPCHAT");

    if (client === null) return null;
    return {
      clientId: client.clientId,
      clientSecret: client.clientSecret,
      accounts: snapchatHosts.accounts,
      api: snapchatHosts.api,
    };
  });
