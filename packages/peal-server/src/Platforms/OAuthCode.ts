import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { randomBase64Url } from "./PlatformCrypto.ts";

// What the hand-written OAuth 2 sign-ins (authorization code, a client
// registered by the operator) share: the client's settings, the token
// endpoint's answer and error, Basic credentials. From the old server's
// `oauth-client.ts` and `oauth-exchange.ts`.

/** The app the operator registered at a platform. */
export interface OAuthClient {
  readonly clientId: string;
  readonly clientSecret: Redacted.Redacted<string>;
}

/**
 * The client named `<prefix>_<id>` and `<prefix>_<secret>`: none when both
 * are unset or blank (the platform is not offered); one alone stops the
 * server, naming the setting that is missing, never a value.
 */
export const oauthClientOf = (prefix: string, id = "CLIENT_ID", secret = "CLIENT_SECRET") =>
  Effect.gen(function* () {
    const idName = `${prefix}_${id}`;
    const secretName = `${prefix}_${secret}`;
    const rawClientId = yield* Config.option(Config.String(idName));
    const clientId = Option.filter(rawClientId, (value) => value.trim() !== "");
    const rawClientSecret = yield* Config.option(Config.Redacted(secretName));
    const clientSecret = Option.filter(
      rawClientSecret,
      (value) => Redacted.value(value).trim() !== "",
    );
    if (Option.isSome(clientId) && Option.isSome(clientSecret)) {
      const client: OAuthClient = {
        clientId: clientId.value.trim(),
        clientSecret: clientSecret.value,
      };
      return client;
    }
    if (Option.isNone(clientId) && Option.isNone(clientSecret)) return null;
    return yield* Effect.die(
      new Error(
        `${Option.isNone(clientId) ? idName : secretName} is missing: set both ${idName} and ${secretName}, or neither`,
      ),
    );
  });

/** The `Authorization` header of a confidential client at a token endpoint. */
export const basicOf = (client: OAuthClient): string =>
  `Basic ${Buffer.from(`${encodeURIComponent(client.clientId)}:${client.clientSecret.pipe(Redacted.value, encodeURIComponent)}`).toString("base64")}`;

/** A token endpoint's answer (RFC 6749, 5.1). */
export const TokenAnswer = Schema.Struct({
  access_token: Schema.NonEmptyString,
  refresh_token: Schema.optional(Schema.String),
  expires_in: Schema.optional(Schema.Finite),
  refresh_token_expires_in: Schema.optional(Schema.Finite),
  scope: Schema.optional(Schema.String),
});
export type TokenAnswer = typeof TokenAnswer.Type;

/** A token endpoint's error (RFC 6749, 5.2): its name only. */
export const TokenError = Schema.Struct({ error: Schema.String });

/** The errors that name the operator's client rather than the account's grant: never the account's to fix. */
export const clientErrors: ReadonlySet<string> = new Set(["invalid_client", "unauthorized_client"]);

/** The scopes a token answer granted, split on spaces or commas; what was asked when it lists none. */
export const scopesOf = (
  answer: TokenAnswer,
  asked: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const listed = (answer.scope ?? "").split(/[\s,]+/u).filter((scope) => scope !== "");
  return listed.length === 0 ? asked : listed;
};

/** A random, URL-safe secret: a state, a PKCE verifier. */
export const randomText = (): string => randomBase64Url(32);
