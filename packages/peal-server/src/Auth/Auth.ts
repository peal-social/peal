import { BetterAuth } from "@alchemy.run/better-auth";
import type { Database } from "@alchemy.run/better-auth/Database";
import type { SecondaryStorage } from "@alchemy.run/better-auth/SecondaryStorage";
import { Stack } from "alchemy/Stack";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { secretOrStandIn } from "../DeployStandIns.ts";
import { NewAccounts } from "../Notifications/NewAccounts.ts";
import { AuthHandle } from "./AuthHandle.ts";
import { AuthMail, type AuthMessage, UnsentAuthMail } from "./AuthMail.ts";
import { authOptions, type AuthHooks } from "./AuthOptions.ts";
import { type AuthSettings, authSettingsConfig } from "./AuthSettings.ts";
import { MemoryAuthStorage } from "./AuthStorage.ts";
import { registerCliClient } from "./CliClient.ts";
import { Memberships } from "./Memberships.ts";

export { authBasePath } from "./AuthOptions.ts";

const makeAuth = (
  settings: AuthSettings,
  hooks: AuthHooks,
  secret: Option.Option<Redacted.Redacted<string>>,
) =>
  BetterAuth({
    ...authOptions(settings, hooks),
    // Drizzle owns the tables: the server's migration chain makes them.
    migrate: false,
    ...(Option.isSome(secret) ? { secret: secret.value } : {}),
  });

/** Better Auth, as the server reaches it: its routes, its API, and the session behind a request. */
export class Auth extends Context.Service<
  Auth,
  Effect.Success<ReturnType<typeof makeAuth>> & {
    readonly settings: AuthSettings;
    /** Hands a message to the email service, never failing: a failure is logged without the address. */
    readonly send: (message: AuthMessage) => Effect.Effect<void>;
  }
>()("Peal/Auth") {}

/** What {@link AuthLive} may be given besides its database. */
export interface AuthLiveOptions {
  /** The secret to sign with where `BETTER_AUTH_SECRET` is unset: the in-memory entry's. */
  readonly secret?: Redacted.Redacted<string>;
  /** Where sign-in's emails go: none is sent by default, and each is logged as unsent. */
  readonly mail?: Layer.Layer<AuthMail>;
  /**
   * Whether a new account confirms its address before its first sign-in
   * when `AUTH_REQUIRE_EMAIL_VERIFICATION` is unset: yes, but in the
   * in-memory entry, which has no email service to confirm with.
   */
  readonly requireEmailVerification?: boolean;
  /**
   * Whether the sign-in routes' rate limits count when `AUTH_RATE_LIMIT` is
   * unset: yes, but in the in-memory entry, where every request comes from
   * one machine.
   */
  readonly rateLimit?: boolean;
}

/**
 * Better Auth over the database the platform gives (`MemoryAuthDatabase`
 * in process, `PostgresAuthDatabase` on the cluster), each with its
 * secondary storage (sessions, rate limits); a database layer that brings
 * none gets one in memory. Settings are read here, while the service is
 * built, so a deploy binds them (`AuthSettings.ts`). The signing secret is
 * `BETTER_AUTH_SECRET` where it is set, else `options.secret`; on a deployed
 * stack with neither, Alchemy makes one once and keeps it in the stack's
 * state. It asks the access model, through {@link Memberships}, who is a
 * member and who was invited.
 */
export const AuthLive = <E>(
  database: Layer.Layer<Database | SecondaryStorage, E> | Layer.Layer<Database, E>,
  options: AuthLiveOptions = {},
) =>
  Layer.effect(
    Auth,
    Effect.gen(function* () {
      const read = yield* authSettingsConfig;
      const verification = yield* Config.option(Config.Boolean("AUTH_REQUIRE_EMAIL_VERIFICATION"));
      const limits = yield* Config.option(Config.Boolean("AUTH_RATE_LIMIT"));
      const settings: AuthSettings = {
        ...read,
        requireEmailVerification: Option.getOrElse(
          verification,
          () => options.requireEmailVerification ?? true,
        ),
        rateLimit: Option.getOrElse(limits, () => options.rateLimit ?? true),
      };
      const configured = yield* secretOrStandIn("BETTER_AUTH_SECRET");
      const secret = Option.orElse(configured, () => Option.fromUndefinedOr(options.secret));
      const mail = yield* AuthMail;
      const memberships = yield* Memberships;
      const context = yield* Effect.context<never>();
      const run = <A>(effect: Effect.Effect<A>) => Effect.runPromiseWith(context)(effect);
      const send = (message: AuthMessage) =>
        mail
          .send(message)
          .pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning(`A ${message._tag} email was not sent`, cause),
            ),
          );
      // The notifications model's hook, when the server hosts it: a new account's welcome.
      const newAccounts = yield* Effect.serviceOption(NewAccounts);
      const hooks: AuthHooks = {
        // Never awaited: an answer must not take longer for an address that
        // has an account.
        mail: (message) => void Effect.runForkWith(context)(send(message)),
        invited: (email, invitationId) => run(memberships.invited(email, invitationId)),
        isMember: (userId, workspaceId) => run(memberships.isMember(userId, workspaceId)),
        created: (userId) => {
          if (Option.isSome(newAccounts)) {
            Effect.runForkWith(context)(newAccounts.value.created(userId));
          }
        },
      };
      const auth = { ...(yield* makeAuth(settings, hooks, secret)), settings, send };
      // Not while a deploy evaluates the service on the operator's machine
      // (a stack in context, outside the runtime): Better Auth's secret is
      // then a deploy output not resolved yet, and there is no database to
      // write the client to. A running server, a test or `bun run dev` does.
      const deploying = globalThis.__ALCHEMY_RUNTIME__
        ? false
        : yield* Effect.serviceOption(Stack).pipe(Effect.map(Option.isSome));
      if (!deploying) yield* registerCliClient(auth);
      const handle = yield* Effect.serviceOption(AuthHandle);
      if (handle._tag === "Some") yield* handle.value.complete(auth);

      return auth;
    }),
  ).pipe(
    Layer.provide(Layer.mergeAll(MemoryAuthStorage, database as Layer.Layer<Database, E>)),
    Layer.provide(options.mail ?? UnsentAuthMail),
    Layer.orDie,
  );

/**
 * The secret the in-memory entry signs with when `BETTER_AUTH_SECRET` is
 * unset: made up, public, and good for nothing but a process whose accounts
 * vanish when it stops.
 */
export const inMemorySecret = Redacted.make("synthetic-in-memory-secret-not-for-any-server");
