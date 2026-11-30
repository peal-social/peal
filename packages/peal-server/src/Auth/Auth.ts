import { BetterAuth } from "@alchemy.run/better-auth";
import type { Database } from "@alchemy.run/better-auth/Database";
import type { BetterAuthOptions } from "better-auth";
import { admin } from "better-auth/plugins/admin";
import { twoFactor } from "better-auth/plugins/two-factor";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

/** Where Better Auth's routes are served. */
export const authBasePath = "/api/auth";

/** How long staff may act as someone: one hour. */
const impersonationSeconds = 60 * 60;

/**
 * Better Auth's options, but the database and the secret, which the
 * platform supplies. Every plugin that shapes tables is always on, so every
 * deployment has the same tables. The organization and API key plugins are
 * not: workspaces, members, roles and keys are the access model's.
 *
 * - `admin`: staff are users with its `admin` role; bans; staff acting as
 *   someone for an hour.
 * - `twoFactor`: an authenticator app's codes and recovery codes, `Peal` as
 *   the issuer; no emailed or text codes.
 * - Sessions last 30 days, renewed daily, cached in a cookie five minutes.
 *   A command reads its session fresh (`disableCookieCache`), so a session
 *   signed out, revoked or banned a moment ago changes nothing.
 */
export const authOptions = {
  basePath: authBasePath,
  emailAndPassword: { enabled: true },
  session: {
    expiresIn: 30 * 24 * 60 * 60,
    updateAge: 24 * 60 * 60,
    cookieCache: { enabled: true, maxAge: 5 * 60 },
  },
  advanced: { disableOriginCheck: false },
  plugins: [admin({ impersonationSessionDuration: impersonationSeconds }), twoFactor({ issuer: "Peal" })],
} satisfies BetterAuthOptions;

const makeAuth = (secret: Option.Option<Redacted.Redacted<string>>, baseURL: Option.Option<string>, trustedOrigins: ReadonlyArray<string>) =>
  BetterAuth({
    ...authOptions,
    // Applied when each process starts (AuthDatabase.ts), not at deploy.
    migrate: false,
    trustedOrigins: [...trustedOrigins],
    ...(Option.isSome(baseURL) ? { baseURL: baseURL.value } : {}),
    ...(Option.isSome(secret) ? { secret: secret.value } : {}),
  });

/** Better Auth, as the server reaches it: its routes, its API, and the session behind a request. */
export class Auth extends Context.Service<Auth, Effect.Success<ReturnType<typeof makeAuth>>>()("Peal/Auth") {}

/** The origins a cookie request may come from: `PUBLIC_URL`, then `TRUSTED_ORIGINS` (comma-separated). */
export const trustedOriginsConfig = Config.all({
  publicUrl: Config.String("PUBLIC_URL").pipe(Config.withDefault("http://localhost:8787")),
  others: Config.String("TRUSTED_ORIGINS").pipe(Config.withDefault("")),
}).pipe(
  Config.map(({ publicUrl, others }) =>
    [publicUrl, ...others.split(",")]
      .map((origin) => origin.trim())
      .filter((origin) => origin !== "")
      .map((origin) => new URL(origin).origin),
  ),
);

/**
 * Better Auth over the database the platform gives (`Memory` in process,
 * `Postgres` on the cluster). The signing secret is `BETTER_AUTH_SECRET`
 * where it is set, else `options.secret` (the in-memory entry's); on a
 * deployed stack with neither, Alchemy makes one once and keeps it in the
 * stack's state. Config is read here, while the service is
 * built, so a deploy binds it.
 */
export const AuthLive = (database: Layer.Layer<Database>, options: { readonly secret?: Redacted.Redacted<string> } = {}) =>
  Layer.effect(
    Auth,
    Effect.gen(function* () {
      const configured = yield* Config.option(Config.Redacted("BETTER_AUTH_SECRET"));
      const secret = Option.orElse(configured, () => Option.fromUndefinedOr(options.secret));
      const baseURL = yield* Config.option(Config.String("PUBLIC_URL"));
      const origins = yield* trustedOriginsConfig;
      return yield* makeAuth(secret, baseURL, origins);
    }),
  ).pipe(Layer.provide(database));

/**
 * The secret the in-memory entry signs with when `BETTER_AUTH_SECRET` is
 * unset: made up, public, and good for nothing but a process whose accounts
 * vanish when it stops.
 */
export const inMemorySecret = Redacted.make("synthetic-in-memory-secret-not-for-any-server");
