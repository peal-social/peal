import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { TokenLifetime } from "peal-domain-social-accounts/Token/TokenLifetime";
import { bodyAs, form, outage, unanswered } from "../Exchange.ts";
import { randomBase64Url, sha256Base64Url } from "../PlatformCrypto.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { TokenRefused } from "../Refusal/TokenRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";

// Google's OAuth 2.0 for web server applications, which YouTube and
// Business Profile sign in with (and Google Ads, with its own client), over
// `PlatformHttp`: the SDK has no token calls. PKCE (S256) as a confidential
// client, `access_type=offline` for a refresh token, `prompt=select_account
// consent` so Google gives one at every sign-in, with the account chooser
// first. Granular consent lets the owner untick a scope: a sign-in that
// withheld one Peal needs is refused; an optional one connects without it.
// Peal never sends `include_granted_scopes`, so a reconnection records what
// that consent granted. `openid` makes the token endpoint answer an ID
// token, whose `sub` names the Google identity the grant belongs to: one
// revocation ends every token of that identity for the client, so it is
// revoked only while no other account holds a set of it.
//
// Access tokens last an hour. Refresh tokens do not rotate: a refresh
// answers an access token, and rarely a new refresh token, which then
// replaces the old one. A project in testing gets refresh tokens that
// expire after seven days.

/** Google's sign-in, token and revocation endpoints. */
export const googleOAuthEndpoints = {
  authorization: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  revocation: "https://oauth2.googleapis.com/revoke",
} as const;

/** A Google API scope, as Google names it. */
export const googleScope = (name: string) => `https://www.googleapis.com/auth/${name}`;

/** The operator's OAuth client, made in the Google Cloud project with the APIs on. */
export interface GoogleClient {
  readonly clientId: string;
  readonly clientSecret: Redacted.Redacted<string>;
}

// Errors that name Peal's client rather than the account's tokens: the
// operator's settings, which no account is blamed for (RFC 6749, 5.2).
const clientErrors: ReadonlySet<string> = new Set(["invalid_client", "unauthorized_client"]);

const TokenAnswer = Schema.Struct({
  access_token: Schema.NonEmptyString,
  expires_in: Schema.optionalKey(Schema.Finite),
  refresh_token: Schema.optionalKey(Schema.NonEmptyString),
  scope: Schema.optionalKey(Schema.String),
  id_token: Schema.optionalKey(Schema.String),
});
type TokenAnswer = typeof TokenAnswer.Type;

const OAuthError = Schema.Struct({ error: Schema.optionalKey(Schema.String) });
const Claims = Schema.fromJsonString(Schema.Struct({ sub: Schema.NonEmptyString }));
const decodeClaims = Schema.decodeUnknownOption(Claims);

/**
 * The `sub` of the ID token the token endpoint returned, read and not
 * verified again: it came from Google over TLS in answer to Peal's own
 * request (OpenID Connect Core 1.0, 3.1.3.7).
 */
export const subjectOf = (idToken: string | undefined): string | null => {
  const payload = idToken?.split(".")[1];
  if (payload === undefined) return null;
  return Option.getOrNull(
    Option.map(decodeClaims(Buffer.from(payload, "base64url").toString("utf8")), ({ sub }) => sub),
  );
};

/** A sign-in's start: the consent page and the PKCE verifier to keep. */
export const authorization = (options: {
  readonly client: GoogleClient;
  readonly redirectUri: string;
  readonly state: string;
  readonly scopes: ReadonlyArray<string>;
}): Effect.Effect<{ readonly url: string; readonly kept: string }> =>
  Effect.gen(function* () {
    const verifier = randomBase64Url(32);
    const url = new URL(googleOAuthEndpoints.authorization);
    url.search = new URLSearchParams({
      access_type: "offline",
      client_id: options.client.clientId,
      code_challenge: yield* sha256Base64Url(verifier),
      code_challenge_method: "S256",
      prompt: "select_account consent",
      redirect_uri: options.redirectUri,
      response_type: "code",
      scope: options.scopes.join(" "),
      state: options.state,
    }).toString();

    return { url: url.href, kept: verifier };
  });

/** What a code or a refresh token was traded for. */
export interface Issued {
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly lifetime: TokenLifetime;
  readonly scopes: ReadonlyArray<string>;
  /** The Google identity the grant belongs to (`sub`), when Google said. */
  readonly subject: string | null;
}

/**
 * Renewable: the access token for as long as Google said (an hour unless
 * it says), renewed unasked 30 days after, so the refresh token never goes
 * six months unused.
 */
const keepAlive = Duration.days(30);
const lifetimeOf = (answer: TokenAnswer, issuedAt: DateTime.Utc): TokenLifetime => ({
  _tag: "Renewable",
  expiresAt: DateTime.addDuration(
    issuedAt,
    Duration.seconds(
      answer.expires_in !== undefined && answer.expires_in > 0 ? answer.expires_in : 3600,
    ),
  ),
  renewAt: DateTime.addDuration(issuedAt, keepAlive),
});

const issuedOf = (
  answer: TokenAnswer,
  issuedAt: DateTime.Utc,
  scopesBefore: ReadonlyArray<string>,
): Issued => ({
  accessToken: answer.access_token,
  refreshToken: answer.refresh_token ?? null,
  lifetime: lifetimeOf(answer, issuedAt),
  scopes:
    answer.scope === undefined
      ? scopesBefore
      : answer.scope.split(" ").filter((scope) => scope !== ""),
  subject: subjectOf(answer.id_token),
});

/** The OAuth calls of one client, over `PlatformHttp`. */
export const googleOAuth = (client: GoogleClient) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const token = (fields: Readonly<Record<string, string>>, override?: GoogleClient | null) => {
      const effective = override ?? client;
      return http.send({
        url: new URL(googleOAuthEndpoints.token),
        method: "POST",
        ...form({
          ...fields,
          client_id: effective.clientId,
          client_secret: Redacted.value(effective.clientSecret),
        }),
      });
    };
    const errorName = (body: Parameters<ReturnType<typeof bodyAs>>[0]) =>
      Option.getOrElse(
        Option.flatMap(bodyAs(OAuthError)(body), ({ error }) => Option.fromUndefinedOr(error)),
        () => "",
      );

    /**
     * Trades the callback's code: refused when the owner withheld a scope
     * Peal needs (`needed`: each entry any one of its scopes), failed
     * without a refresh token.
     */
    const exchange = (request: {
      readonly code: string;
      readonly verifier: string;
      readonly redirectUri: string;
      readonly needed: ReadonlyArray<ReadonlyArray<string>>;
      readonly client?: GoogleClient | null;
    }) =>
      Effect.gen(function* () {
        const issuedAt = yield* DateTime.now;
        const answer = yield* token(
          {
            code: request.code,
            code_verifier: request.verifier,
            grant_type: "authorization_code",
            redirect_uri: request.redirectUri,
          },
          request.client,
        ).pipe(Effect.mapError(unanswered));
        if (answer.status !== 200) {
          const now = yield* Clock.currentTimeMillis;
          const down = outage(answer, now);
          if (down !== null)
            return yield* Unavailable.make({
              code: down._tag === "Unavailable" ? down.code : "http429",
            });
          const name = errorName(answer);
          if (clientErrors.has(name)) return yield* Unavailable.make({ code: "clientRefused" });
          return yield* SignInRefused.make({
            reason: name === "invalid_grant" ? "denied" : "failed",
          });
        }
        const read = bodyAs(TokenAnswer)(answer);
        if (Option.isNone(read)) return yield* SignInRefused.make({ reason: "failed" });
        const issued = issuedOf(read.value, issuedAt, []);
        if (!request.needed.every((any) => any.some((scope) => issued.scopes.includes(scope)))) {
          return yield* SignInRefused.make({ reason: "denied" });
        }
        if (issued.refreshToken === null) return yield* SignInRefused.make({ reason: "failed" });

        return issued;
      });

    /**
     * Trades the refresh token for an access token. `invalid_grant` (revoked,
     * unused six months, past a testing project's seven days) refuses it,
     * which only a reconnection replaces; Peal's client refused, an outage
     * or an answer it cannot read is unavailable, and marks nothing.
     */
    const refresh = (
      refreshToken: string | null,
      scopesBefore: ReadonlyArray<string>,
      override?: GoogleClient | null,
    ) =>
      Effect.gen(function* () {
        if (refreshToken === null) return yield* TokenRefused.make();
        const issuedAt = yield* DateTime.now;
        const answer = yield* token(
          {
            grant_type: "refresh_token",
            refresh_token: refreshToken,
          },
          override,
        ).pipe(Effect.mapError(unanswered));
        if (answer.status !== 200) {
          if (answer.status >= 500 || answer.status === 429)
            return yield* Unavailable.make({ code: `http${answer.status}` });
          const name = errorName(answer);
          if (name === "invalid_grant") return yield* TokenRefused.make();
          return yield* Unavailable.make({
            code: clientErrors.has(name) ? "clientRefused" : `http${answer.status}`,
          });
        }
        const read = bodyAs(TokenAnswer)(answer);
        if (Option.isNone(read)) return yield* Unavailable.make({ code: "unreadableAnswer" });

        const issued = issuedOf(read.value, issuedAt, scopesBefore);
        // A refresh rarely answers a new refresh token: the old one still works otherwise.
        return { ...issued, refreshToken: issued.refreshToken ?? refreshToken };
      });

    /**
     * Revokes the grant: the refresh token, which ends its access tokens
     * too. Google answers 400 to a token it no longer knows: done.
     */
    const revoke = (secret: {
      readonly accessToken: string;
      readonly refreshToken: string | null;
    }) =>
      http
        .send({
          url: new URL(googleOAuthEndpoints.revocation),
          method: "POST",
          ...form({ token: secret.refreshToken ?? secret.accessToken }),
          timeout: Duration.seconds(10),
        })
        .pipe(
          Effect.mapError(unanswered),
          Effect.flatMap((answer) =>
            answer.status === 200 || answer.status === 400
              ? Effect.void
              : Effect.fail(Unavailable.make({ code: `http${answer.status}` })),
          ),
        );

    return { exchange, refresh, revoke };
  });
