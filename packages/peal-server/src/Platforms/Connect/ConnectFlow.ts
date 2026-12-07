import { createHash, randomBytes } from "node:crypto";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId, WorkspaceId as WorkspaceIdSchema } from "peal-domain-shared/Workspace.id";
import { AttemptId } from "peal-domain-social-accounts/Attempt/Attempt.id";
import { ChoiceId } from "peal-domain-social-accounts/Choice/Choice.id";
import { Login, type Platform } from "peal-domain-social-accounts/Platform";
import { publicUrlConfig } from "../../PublicUrl.ts";
import {
  claimOf,
  connectReached,
  type SocialAccountsClient,
} from "../../SocialAccounts/Connect.ts";
import { TokenCipher } from "../../SocialAccounts/TokenCipher.ts";
import { Secret, TokenVault } from "../../SocialAccounts/TokenVault.ts";
import type { Reached, RedirectSignIn } from "../Adapter.ts";
import { QuotaLedgerFromConfig } from "../Google/DrizzleQuotaLedger.ts";
// The server's quota ledger (`platforms.quota_days`), which counts LinkedIn's and Google's calls too.
import { QuotaLedger } from "../Google/Quota.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import type { Unavailable } from "../Refusal/Unavailable.ts";
import { PlatformAdapters } from "../Registry.ts";
import { OAuthAppsStore } from "./OAuthAppsStore.ts";
import { SignInStore } from "./SignInStore.ts";

/** The server has no sign-in of this kind for the platform: nothing is offered. */

/**
 * The OAuth errors a platform's page sends back when the person said no
 * there: RFC 6749's `access_denied`, and LinkedIn's own for a sign-in or a
 * consent cancelled.
 */
const declined: ReadonlySet<string> = new Set([
  "access_denied",
  "user_cancelled_login",
  "user_cancelled_authorize",
]);

/**
 * What a callback's OAuth error says: `denied` for the person's own
 * refusal; anything else is the app's or the platform's (LinkedIn's
 * `invalid_scope_error` for an app whose product is still in review), a
 * `failed` sign-in, logged with the error's name when it reads as one.
 */
const refusedOnPage = (platform: string, error: string) =>
  declined.has(error)
    ? Effect.fail(SignInRefused.make({ reason: "denied" }))
    : Effect.logWarning("The platform's page refused the sign-in").pipe(
        Effect.annotateLogs({
          "peal.platform": platform,
          "oauth.error": /^[a-z_]{1,64}$/u.test(error) ? error : "unreadable",
        }),
        Effect.andThen(Effect.fail(SignInRefused.make({ reason: "failed" }))),
      );

class NotConnectable extends Schema.TaggedError<NotConnectable>()("NotConnectable", {}) {}

/**
 * The workspace tried too many secrets this hour: a secret sign-in (a
 * chat's webhook or bot token, a site's key or password, an app password)
 * hands the platform what the member typed, so a workspace cannot have
 * Peal try secrets at will. Nothing was sent.
 */
class ConnectLimited extends Schema.TaggedError<ConnectLimited>()("ConnectLimited", {}) {}

/** The secret sign-ins a workspace may try an hour: enough to fix a mistyped address or token many times over. */
const secretTriesPerHour = 30;

/** The hour `at` falls in, UTC, as the ledger's day: `YYYY-MM-DDTHH`. */
const hourOf = (at: DateTime.Utc) => DateTime.formatIso(at).slice(0, 13);

/** What a sign-in keeps: as long as the model keeps its attempt or choice. */
const keptFor = Duration.minutes(15);

/** Where a platform sends the member back: the address registered at each platform, as the old server served it. */
const callbackPath = (platform: Platform): string =>
  `/connect/${platform === "wordpressCom" ? "wordpress-com" : platform}/callback`;

/** A random secret a browser holds, and the digest the server keeps it under. */
const drawn = () => {
  const value = randomBytes(32).toString("base64url");
  return { value, digest: createHash("sha256").update(value).digest("hex") };
};

const digestOf = (value: string) => createHash("sha256").update(value).digest("hex");

/** One account offered in a choice, as kept: its profile and token set. */
const KeptReached = Schema.Struct({
  platformAccountId: Schema.String,
  handle: Schema.String,
  displayName: Schema.NullOr(Schema.String),
  avatarUrl: Schema.NullOr(Schema.String),
  secret: Secret,
}).pipe(Schema.toCodecJson, Schema.fromJsonString);

/** Where a choice's picks go, kept with it. */
const ChoiceKept = Schema.fromJsonString(
  Schema.Struct({ workspaceId: WorkspaceIdSchema, login: Schema.NullOr(Login) }),
);

/** One account a sign-in connected, with what the platform shows of it, for the browser to name it. */
export interface ConnectedAccount {
  readonly socialAccountId: SocialAccountId;
  readonly handle: string;
  readonly displayName: string | null;
}

/** How a sign-in ends: accounts connected, or a choice to make among those reached. */
export type Ended =
  | {
      readonly _tag: "Connected";
      readonly socialAccountIds: ReadonlyArray<SocialAccountId>;
      readonly accounts: ReadonlyArray<ConnectedAccount>;
    }
  | {
      readonly _tag: "Choose";
      /** What the browser sends back with its pick; the server keeps only its digest. */
      readonly selection: string;
      readonly expiresAt: DateTime.Utc;
      readonly options: ReadonlyArray<{
        readonly platformAccountId: string;
        readonly handle: string;
        readonly displayName: string | null;
      }>;
    };

const connectedOf = (
  socialAccountId: SocialAccountId,
  reached: Pick<Reached, "handle" | "displayName">,
): ConnectedAccount => ({
  socialAccountId,
  handle: reached.handle,
  displayName: reached.displayName,
});

const endedWith = (accounts: ReadonlyArray<ConnectedAccount>): Ended => ({
  _tag: "Connected",
  socialAccountIds: accounts.map((account) => account.socialAccountId),
  accounts,
});

/**
 * Connecting a social account, as a browser goes through it, for a member
 * (with their session's headers) or a connect link's holder (with a client
 * that acts for the link). Every step is the social accounts model's
 * command first, so the session and the workspace's permission are checked,
 * and recorded, before the platform is asked anything:
 *
 * - `start`: draws the state, records the attempt under its digest
 *   (`StartAttempt`), asks the adapter where to send the browser, and keeps
 *   what the adapter needs back (a PKCE verifier, an instance's app)
 *   sealed under the digest. Answers the platform's page.
 * - `callback`: the platform sent the browser back with a code: the
 *   attempt is completed by its starter only, once (`CompleteAttempt`),
 *   then the code exchanged. One account reached is connected (or
 *   connected again); several are offered (`OfferChoice`), their token
 *   sets kept sealed for the pick. A platform that said no ends the attempt.
 * - `choose`: the pick (`MakeChoice`), then each account picked connected.
 * - `secret`: a sign-in with a secret the member gives (an app password):
 *   the attempt is started and completed at once, then the secret tried.
 *
 * The state, the selection and the secrets never reach an event, a log or
 * a span: events carry their digests.
 */
export class ConnectFlow extends Context.Service<
  ConnectFlow,
  {
    readonly start: (
      client: SocialAccountsClient,
      headers: Headers.Headers,
      request: {
        readonly workspaceId: WorkspaceId;
        readonly platform: Platform;
        readonly server: string | null;
        readonly accountId: SocialAccountId | null;
        /** The way in the member chose, where the platform has several; null takes the first. */
        readonly login?: Login | null;
        /** Optional custom OAuth callback URL; null or omitted uses `<PUBLIC_URL>/connect/<platform>/callback`. */
        readonly redirectUrl?: string | null;
        /** Optional custom OAuth scopes to request; null or omitted uses the platform's defaults. */
        readonly scopes?: ReadonlyArray<string> | null;
        /** Optional workspace BYO OAuth app id; null or omitted uses Peal's default app. */
        readonly oauthAppId?: string | null;
      },
    ) => Effect.Effect<
      { readonly url: string; readonly expiresAt: DateTime.Utc; readonly redirectUri: string },
      ConnectFailure
    >;
    readonly callback: (
      client: SocialAccountsClient,
      headers: Headers.Headers,
      request: {
        readonly platform: Platform;
        readonly state: string;
        readonly code: string | null;
        readonly error: string | null;
        /** The `iss` the browser came back with, if any (RFC 9207). */
        readonly issuer?: string | null;
      },
    ) => Effect.Effect<Ended, ConnectFailure>;
    readonly choose: (
      client: SocialAccountsClient,
      headers: Headers.Headers,
      request: {
        readonly platform: Platform;
        readonly selection: string;
        readonly picked: ReadonlyArray<string>;
      },
    ) => Effect.Effect<Ended, ConnectFailure>;
    readonly secret: (
      client: SocialAccountsClient,
      headers: Headers.Headers,
      request: {
        readonly workspaceId: WorkspaceId;
        readonly platform: Platform;
        readonly identifier: string;
        /** The server the member named (a self-hosted site's address); null where the platform has one. */
        readonly server: string | null;
        readonly secret: string;
        readonly accountId: SocialAccountId | null;
        /** The way in the member chose, where the platform has several; null takes the first. */
        readonly login?: Login | null;
      },
    ) => Effect.Effect<Ended, ConnectFailure>;
  }
>()("Peal/Platforms/ConnectFlow") {}

/** Every way a step can fail: the platform's, the server's, and the model's own refusals. */
export type ConnectFailure =
  | SignInRefused
  | Unavailable
  | { readonly _tag: "NotConnectable" }
  | { readonly _tag: "ConnectLimited" }
  | Effect.Error<ReturnType<SocialAccountsClient["StartAttempt"]>>
  | Effect.Error<ReturnType<SocialAccountsClient["CompleteAttempt"]>>
  | Effect.Error<ReturnType<SocialAccountsClient["MakeChoice"]>>
  | Effect.Error<ReturnType<SocialAccountsClient["ConnectAccount"]>>
  | Effect.Error<ReturnType<SocialAccountsClient["ReconnectAccount"]>>;

/** `PUBLIC_URL`: the origin the platforms send the browser back to. */
const publicUrl = publicUrlConfig;

const ConnectFlowOverLedger = Layer.effect(
  ConnectFlow,
  Effect.gen(function* () {
    const ledger = yield* QuotaLedger;
    const adapters = yield* PlatformAdapters;
    const store = yield* SignInStore;
    const oauthApps = yield* OAuthAppsStore;
    const cipher = yield* TokenCipher;
    const vault = yield* TokenVault;
    const origin = yield* publicUrl;
    const redirectUriOf = (platform: Platform) => new URL(callbackPath(platform), origin).href;

    const redirectOf = (platform: Platform): Effect.Effect<RedirectSignIn, NotConnectable> => {
      const signIn = adapters.of(platform)?.signIn;
      return signIn?._tag === "Redirect"
        ? Effect.succeed(signIn)
        : Effect.fail(NotConnectable.make());
    };

    /**
     * The way in a sign-in takes: the one the member chose, which must be
     * one the adapter offers, else the first it offers; none where the
     * platform has one way in.
     */
    const loginOf = (
      platform: Platform,
      chosen: Login | null,
    ): Effect.Effect<Login | null, NotConnectable> => {
      const offered = adapters.of(platform)?.capabilities.logins ?? [];
      if (chosen === null) return Effect.succeed(offered[0] ?? null);
      return offered.includes(chosen) ? Effect.succeed(chosen) : Effect.fail(NotConnectable.make());
    };

    const keep = (key: string, plain: string) =>
      Effect.gen(function* () {
        const expiresAt = DateTime.addDuration(yield* DateTime.now, keptFor);
        yield* store.put({ key, sealed: yield* cipher.seal(plain, key), expiresAt });
      });
    const taken = (key: string) =>
      store.take(key).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.succeed(Option.none<string>()),
            onSome: (sealed) => cipher.open(sealed, key).pipe(Effect.option),
          }),
        ),
      );

    /** Connects one account, or offers the several a sign-in reached. */
    const ended = (
      client: SocialAccountsClient,
      headers: Headers.Headers,
      destination: Parameters<typeof connectReached>[2],
      reached: ReadonlyArray<Reached>,
    ): Effect.Effect<Ended, ConnectFailure, never> =>
      Effect.gen(function* () {
        const [only, ...rest] = reached;
        if (only === undefined) return yield* SignInRefused.make({ reason: "denied" });
        const connect = (each: Reached) =>
          connectReached(client, headers, destination, each).pipe(
            Effect.map((socialAccountId) => connectedOf(socialAccountId, each)),
            Effect.provideService(TokenVault, vault),
          );
        if (destination.accountId !== null) {
          // Connecting one account again: the one of those reached that it is.
          let account = yield* connect(only).pipe(Effect.option);
          for (const each of rest)
            if (Option.isNone(account)) account = yield* connect(each).pipe(Effect.option);
          if (Option.isSome(account)) return endedWith([account.value]);
          // None was it: the first one's refusal says why.
          return endedWith([yield* connect(only)]);
        }
        if (rest.length === 0) return endedWith([yield* connect(only)]);
        const selection = drawn();
        const choiceId = ChoiceId.make(selection.digest);
        yield* keep(
          `choice:${choiceId}`,
          JSON.stringify({ workspaceId: destination.workspaceId, login: destination.login }),
        );
        for (const each of reached) {
          yield* keep(
            `choice:${choiceId}:${digestOf(each.platformAccountId)}`,
            yield* Schema.encodeEffect(KeptReached)(each).pipe(Effect.orDie),
          );
        }
        const offered = yield* client.OfferChoice(
          {
            choiceId,
            workspaceId: destination.workspaceId,
            platform: destination.platform,
            login: destination.login,
            options: [
              {
                platformAccountId: only.platformAccountId,
                claim: claimOf(
                  destination.workspaceId,
                  destination.platform,
                  only.platformAccountId,
                ),
                handle: only.handle,
                displayName: only.displayName,
                avatarUrl: only.avatarUrl,
              },
              ...rest.map((each) => ({
                platformAccountId: each.platformAccountId,
                claim: claimOf(
                  destination.workspaceId,
                  destination.platform,
                  each.platformAccountId,
                ),
                handle: each.handle,
                displayName: each.displayName,
                avatarUrl: each.avatarUrl,
              })),
            ],
          },
          { headers, consistency: "strong" },
        );
        return {
          _tag: "Choose" as const,
          selection: selection.value,
          expiresAt: offered.reply.expiresAt,
          options: reached.map((each) => ({
            platformAccountId: each.platformAccountId,
            handle: each.handle,
            displayName: each.displayName,
          })),
        };
      });

    return ConnectFlow.of({
      start: (
        client,
        headers,
        {
          workspaceId,
          platform,
          server,
          accountId,
          login: chosen,
          redirectUrl,
          scopes,
          oauthAppId,
        },
      ) =>
        Effect.gen(function* () {
          const signIn = yield* redirectOf(platform);
          const login = yield* loginOf(platform, chosen ?? null);
          const byo =
            oauthAppId === undefined || oauthAppId === null
              ? null
              : Option.getOrUndefined(yield* oauthApps.credentials(workspaceId, oauthAppId));
          if (oauthAppId !== undefined && oauthAppId !== null) {
            if (byo === null || byo === undefined || byo.platform !== platform) {
              return yield* SignInRefused.make({ reason: "failed" });
            }
          }
          const resolvedRedirectUri = redirectUrl ?? byo?.redirectUri ?? redirectUriOf(platform);
          const resolvedScopes =
            scopes !== undefined && scopes !== null && scopes.length > 0
              ? scopes
              : byo !== null && byo !== undefined && byo.scopes.length > 0
                ? byo.scopes
                : null;
          const state = drawn();
          const attemptId = AttemptId.make(state.digest);
          const started = yield* client.StartAttempt(
            { attemptId, workspaceId, platform, login, instance: server, accountId },
            { headers, consistency: "strong" },
          );
          const answer = yield* signIn.start({
            state: state.value,
            redirectUri: resolvedRedirectUri,
            server,
            login,
            ...(resolvedScopes === null ? {} : { scopes: resolvedScopes }),
            ...(byo === null || byo === undefined
              ? {}
              : { client: { clientId: byo.clientId, clientSecret: byo.clientSecret } }),
          });
          yield* keep(
            `attempt:${attemptId}`,
            JSON.stringify({
              kept: answer.kept,
              server: answer.server,
              redirectUri: resolvedRedirectUri,
              oauthAppId: byo?.id ?? null,
            }),
          );
          return {
            url: answer.url,
            expiresAt: started.reply.expiresAt,
            redirectUri: resolvedRedirectUri,
          };
        }),
      callback: (client, headers, { platform, state, code, error, issuer }) =>
        Effect.gen(function* () {
          const signIn = yield* redirectOf(platform);
          const attemptId = AttemptId.make(digestOf(state));
          const attempt = yield* client.CompleteAttempt(
            { attemptId, platform },
            { headers, consistency: "strong" },
          );
          const kept = yield* taken(`attempt:${attemptId}`);
          if (error !== null) return yield* refusedOnPage(platform, error);
          if (code === null) return yield* SignInRefused.make({ reason: "denied" });
          if (Option.isNone(kept)) return yield* SignInRefused.make({ reason: "failed" });
          const {
            kept: value,
            server,
            redirectUri,
            oauthAppId,
          } = yield* Schema.decodeEffect(
            Schema.fromJsonString(
              Schema.Struct({
                kept: Schema.String,
                server: Schema.NullOr(Schema.String),
                redirectUri: Schema.optionalKey(Schema.String),
                oauthAppId: Schema.NullOr(Schema.String).pipe(Schema.optionalKey),
              }),
            ),
          )(kept.value).pipe(Effect.orDie);
          const { reply } = attempt;
          const byo =
            oauthAppId === undefined || oauthAppId === null
              ? null
              : Option.getOrUndefined(yield* oauthApps.credentials(reply.workspaceId, oauthAppId));
          if (oauthAppId !== undefined && oauthAppId !== null && byo === undefined) {
            return yield* SignInRefused.make({ reason: "failed" });
          }
          const reached = yield* signIn.complete({
            code,
            redirectUri: redirectUri ?? redirectUriOf(platform),
            kept: value,
            server,
            login: reply.login,
            issuer: issuer ?? null,
            ...(byo === null || byo === undefined
              ? {}
              : { client: { clientId: byo.clientId, clientSecret: byo.clientSecret } }),
          });
          const tagged =
            byo === null || byo === undefined
              ? reached
              : reached.map((each) => ({
                  ...each,
                  secret: { ...each.secret, oauthAppId: byo.id },
                }));
          return yield* ended(
            client,
            headers,
            {
              workspaceId: reply.workspaceId,
              platform: reply.platform,
              login: reply.login,
              accountId: reply.accountId,
            },
            tagged,
          );
        }),
      choose: (client, headers, { platform, selection, picked }) =>
        Effect.gen(function* () {
          const choiceId = ChoiceId.make(digestOf(selection));
          const [first, ...others] = picked;
          if (first === undefined) return yield* SignInRefused.make({ reason: "denied" });
          const made = yield* client.MakeChoice(
            { choiceId, platform, picked: [first, ...others] },
            { headers, consistency: "strong" },
          );
          const kept = yield* taken(`choice:${choiceId}`);
          if (Option.isNone(kept)) return yield* SignInRefused.make({ reason: "failed" });
          const { workspaceId, login } = yield* Schema.decodeEffect(ChoiceKept)(kept.value).pipe(
            Effect.orDie,
          );
          const accounts: Array<ConnectedAccount> = [];
          for (const option of made.reply.picked) {
            const plain = yield* taken(`choice:${choiceId}:${digestOf(option.platformAccountId)}`);
            if (Option.isNone(plain)) continue;
            const each = yield* Schema.decodeEffect(KeptReached)(plain.value).pipe(Effect.orDie);
            const id = yield* connectReached(
              client,
              headers,
              { workspaceId, platform, login, accountId: null },
              {
                platformAccountId: each.platformAccountId,
                handle: each.handle,
                displayName: each.displayName,
                avatarUrl: each.avatarUrl,
                secret: each.secret,
                lifetime: each.secret.lifetime ?? { _tag: "Lasting" },
                scopes: each.secret.scopes ?? [],
              },
            ).pipe(Effect.provideService(TokenVault, vault));
            accounts.push(connectedOf(id, each));
          }
          return endedWith(accounts);
        }),
      secret: (
        client,
        headers,
        { workspaceId, platform, identifier, secret, server, accountId, login: chosen },
      ) =>
        Effect.gen(function* () {
          const signIn = adapters.of(platform)?.signIn;
          if (signIn?._tag !== "Secret") return yield* NotConnectable.make();
          const login = yield* loginOf(platform, chosen ?? null);
          // The attempt is the sign-in's record and its permission check, before the platform sees the secret.
          const attemptId = AttemptId.make(drawn().digest);
          yield* client.StartAttempt(
            { attemptId, workspaceId, platform, login, instance: null, accountId },
            { headers, consistency: "strong" },
          );
          const attempt = yield* client.CompleteAttempt(
            { attemptId, platform },
            { headers, consistency: "strong" },
          );
          // One try of the workspace's hour, counted where every runner counts alike, before the platform sees the secret.
          const tried = yield* ledger.spend({
            bucket: `connect.secret:${attempt.reply.workspaceId}`,
            day: hourOf(yield* DateTime.now),
            units: 1,
            allowance: secretTriesPerHour,
          });
          if (!tried) return yield* ConnectLimited.make();
          const reached = yield* signIn.connect({ identifier, secret, server });
          const { reply } = attempt;
          return yield* ended(
            client,
            headers,
            {
              workspaceId: reply.workspaceId,
              platform: reply.platform,
              login: reply.login,
              accountId: reply.accountId,
            },
            [reached],
          );
        }),
    });
  }),
);

/**
 * The connect flow, its secret sign-ins counted on the server's quota
 * ledger: the index's Postgres where the server has one, so a cluster's
 * runners share the count; memory otherwise (the local entry).
 */
export const ConnectFlowLive = ConnectFlowOverLedger.pipe(Layer.provide(QuotaLedgerFromConfig));
