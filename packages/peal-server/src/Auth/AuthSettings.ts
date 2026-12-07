import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { publicOriginConfig } from "../PublicUrl.ts";

/** A comma- or space-separated list, without blanks. */
const listOf = (text: string, separator: RegExp) =>
  text
    .split(separator)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");

/** Parses a comma-separated list of origin URLs, producing a typed `ConfigError` on malformed input. */
const originListConfig = (name: string) =>
  Config.String(name).pipe(
    Config.withDefault(""),
    Config.mapEffect((text) =>
      Effect.try({
        try: () => listOf(text, /,/u).map((origin) => new URL(origin).origin),
        catch: (cause) =>
          new Config.ConfigError(
            new ConfigProvider.SourceError({
              message: `Invalid URL in ${name}: ${cause instanceof Error ? cause.message : String(cause)}`,
              cause,
            }),
          ),
      }),
    ),
  );

/** A setting that is set: unset and blank both read as none. */
const optional = (name: string) =>
  Config.option(Config.String(name)).pipe(
    Config.map(Option.map((value) => value.trim())),
    Config.map(Option.filter((value) => value !== "")),
  );

/** An OAuth client the operator registered at a sign-in provider. */
export interface ProviderClient {
  readonly clientId: string;
  readonly clientSecret: Redacted.Redacted<string>;
  /** Where the provider's OpenID Connect discovery is read. */
  readonly discoveryUrl: string;
}

/** The OpenID Connect provider a self-hoster chose. */
export interface OidcClient extends ProviderClient {
  readonly issuer: string;
  /** What the sign-in page's button names it. */
  readonly name: string;
  readonly scopes: ReadonlyArray<string>;
}

/** Cloudflare Turnstile's keys, when the captcha is on. */
export interface Captcha {
  readonly secretKey: Redacted.Redacted<string>;
  /** Where tokens are checked: Cloudflare's siteverify unless `TURNSTILE_VERIFY_URL` names another (a fake in tests). */
  readonly verifyUrl: Option.Option<string>;
}

/** Who may make an account: anyone, or only someone an invitation went to. */
export type SignUpMode = "open" | "invitation";

/** Google's OpenID Provider: only its client is a setting. */
export const googleIssuer = "https://accounts.google.com";

const discoveryOf = (issuer: string) =>
  `${issuer.replace(/\/+$/u, "")}/.well-known/openid-configuration`;

/** Both settings of a pair, or neither: one without the other stops the server. */
const pair = <A>(
  first: string,
  second: string,
  make: (a: string, b: string) => Config.Config<A>,
): Config.Config<Option.Option<A>> =>
  Config.all([optional(first), optional(second)]).pipe(
    Config.flatMap(([a, b]) => {
      if (Option.isSome(a) && Option.isSome(b))
        return Config.map(make(a.value, b.value), Option.some);
      if (Option.isSome(a))
        return Config.map(Config.NonEmptyString(second), () => Option.none<A>());
      if (Option.isSome(b)) return Config.map(Config.NonEmptyString(first), () => Option.none<A>());
      return Config.succeed(Option.none<A>());
    }),
  );

const google = pair(
  "GOOGLE_SIGN_IN_CLIENT_ID",
  "GOOGLE_SIGN_IN_CLIENT_SECRET",
  (clientId, secret) =>
    // `GOOGLE_SIGN_IN_ISSUER` is the tests' alone: a fake Google on this machine.
    Config.map(optional("GOOGLE_SIGN_IN_ISSUER"), (issuer) => ({
      clientId,
      clientSecret: Redacted.make(secret),
      discoveryUrl: discoveryOf(Option.getOrElse(issuer, () => googleIssuer)),
    })),
);

const oidc = pair("PEAL_OIDC_CLIENT_ID", "PEAL_OIDC_CLIENT_SECRET", (clientId, secret) =>
  Config.all({
    issuer: Config.String("PEAL_OIDC_ISSUER"),
    name: Config.String("PEAL_OIDC_NAME").pipe(Config.withDefault("Single sign-on")),
    scopes: Config.String("PEAL_OIDC_SCOPES").pipe(Config.withDefault("openid email profile")),
  }).pipe(
    Config.map(({ issuer, name, scopes }) => ({
      clientId,
      clientSecret: Redacted.make(secret),
      issuer: issuer.trim(),
      discoveryUrl: discoveryOf(issuer.trim()),
      name: name.trim().slice(0, 40),
      scopes: [...new Set(listOf(scopes, /\s+/u))],
    })),
  ),
);

const captcha = Config.map(optional("TURNSTILE_SECRET_KEY"), (secret) => secret).pipe(
  Config.flatMap((secret) =>
    Option.isNone(secret)
      ? Config.succeed(Option.none<Captcha>())
      : Config.map(optional("TURNSTILE_VERIFY_URL"), (verifyUrl) =>
          Option.some<Captcha>({ secretKey: Redacted.make(secret.value), verifyUrl }),
        ),
  ),
);

/**
 * How sign-in runs, read from the environment. Every outside provider is
 * off until its settings are present.
 *
 * | Variable | Default |
 * | --- | --- |
 * | `PUBLIC_URL` | `http://localhost:8787` |
 * | `TRUSTED_ORIGINS` | none: only `PUBLIC_URL` |
 * | `AUTH_IP_HEADERS` | `x-forwarded-for` |
 * | `AUTH_TRUSTED_PROXIES` | none |
 * | `AUTH_REQUIRE_EMAIL_VERIFICATION` | `true` |
 * | `AUTH_RATE_LIMIT` | `true`: the sign-in routes' limits count, per client address |
 * | `PEAL_SIGN_UP` | `open`; `invitation` lets in only someone an invitation went to, and the first account |
 * | `PEAL_STAFF_TWO_STEP` | `false`; `true` refuses staff whose account has no second step |
 * | `MCP_DYNAMIC_REGISTRATION` | `false`; `true` lets MCP clients register themselves |
 * | `MCP_ALLOWED_ORIGINS` | none; comma-separated browser origins allowed to call `/api/mcp` |
 * | `OPENAI_APPS_CHALLENGE` | none; plain-text token served at `/.well-known/openai-apps-challenge` |
 * | `TURNSTILE_SECRET_KEY`, `TURNSTILE_VERIFY_URL` | none: no captcha |
 * | `GOOGLE_SIGN_IN_CLIENT_ID`, `GOOGLE_SIGN_IN_CLIENT_SECRET` | none: no Google |
 * | `PEAL_OIDC_CLIENT_ID`, `PEAL_OIDC_CLIENT_SECRET`, `PEAL_OIDC_ISSUER`, `PEAL_OIDC_NAME`, `PEAL_OIDC_SCOPES` | none: no OpenID Connect provider |
 */
export const authSettingsConfig = Config.all({
  publicUrl: publicOriginConfig,
  trustedOrigins: Config.String("TRUSTED_ORIGINS").pipe(
    Config.withDefault(""),
    Config.map((text) => listOf(text, /,/u).map((origin) => new URL(origin).origin)),
  ),
  // The headers that carry the client's address, which the sign-in routes'
  // limits count by. Name only headers the edge in front of Peal sets,
  // replacing what the client sent; a header listing several addresses
  // names no client unless AUTH_TRUSTED_PROXIES lists the proxies.
  ipAddressHeaders: Config.String("AUTH_IP_HEADERS").pipe(
    Config.withDefault("x-forwarded-for"),
    Config.map((text) => listOf(text, /,/u)),
  ),
  trustedProxies: Config.String("AUTH_TRUSTED_PROXIES").pipe(
    Config.withDefault(""),
    Config.map((text) => listOf(text, /,/u)),
  ),
  requireEmailVerification: Config.Boolean("AUTH_REQUIRE_EMAIL_VERIFICATION").pipe(
    Config.withDefault(true),
  ),
  rateLimit: Config.Boolean("AUTH_RATE_LIMIT").pipe(Config.withDefault(true)),
  signUp: Config.Literals(["open", "invitation"], "PEAL_SIGN_UP").pipe(
    Config.withDefault<SignUpMode>("open"),
  ),
  staffTwoStep: Config.Boolean("PEAL_STAFF_TWO_STEP").pipe(Config.withDefault(false)),
  dynamicClientRegistration: Config.Boolean("MCP_DYNAMIC_REGISTRATION").pipe(
    Config.withDefault(false),
  ),
  mcpAllowedOrigins: originListConfig("MCP_ALLOWED_ORIGINS"),
  openaiAppsChallenge: optional("OPENAI_APPS_CHALLENGE"),
  captcha,
  google,
  oidc,
});

export type AuthSettings = Config.Success<typeof authSettingsConfig>;

/** Every origin a cookie request may come from: `PUBLIC_URL`, then `TRUSTED_ORIGINS`. */
export const trustedOriginsOf = (
  settings: Pick<AuthSettings, "publicUrl" | "trustedOrigins">,
): ReadonlyArray<string> => [settings.publicUrl, ...settings.trustedOrigins];
