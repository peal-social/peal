import { createHash, randomBytes } from "node:crypto";
import { AttemptId } from "peal-domain-social-accounts/Attempt/Attempt.id";
import { ChoiceId } from "peal-domain-social-accounts/Choice/Choice.id";
import { Login, type Platform } from "peal-domain-social-accounts/Platform";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId, WorkspaceId as WorkspaceIdSchema } from "peal-domain-shared/Workspace.id";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { claimOf, connectReached, type SocialAccountsClient } from "../../SocialAccounts/Connect.ts";
import { TokenCipher } from "../../SocialAccounts/TokenCipher.ts";
import { Secret, TokenVault } from "../../SocialAccounts/TokenVault.ts";
import type { Reached, RedirectSignIn } from "../Adapter.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import type { Unavailable } from "../Refusal/Unavailable.ts";
import { PlatformAdapters } from "../Registry.ts";
import { SignInStore } from "./SignInStore.ts";

/** The server has no sign-in of this kind for the platform: nothing is offered. */
export class NotConnectable extends Schema.TaggedError<NotConnectable>()("NotConnectable", {}) {}

/** What a sign-in keeps: as long as the model keeps its attempt or choice. */
const keptFor = Duration.minutes(15);

/** Where a platform sends the member back: the address registered at each platform, as the old server served it. */
export const callbackPath = (platform: Platform): string =>
  `/connect/${platform === "wordpressCom" ? "wordpress-com" : platform}/callback`;

/** A random secret a browser holds, and the digest the server keeps it under. */
const drawn = () => {
  const value = randomBytes(32).toString("base64url");
  return { value, digest: createHash("sha256").update(value).digest("hex") };
};

const digestOf = (value: string) => createHash("sha256").update(value).digest("hex");

/** One account offered in a choice, as kept: its profile and token set. */
const KeptReached = Schema.fromJsonString(
  Schema.toCodecJson(Schema.Struct({
    platformAccountId: Schema.String,
    handle: Schema.String,
    displayName: Schema.NullOr(Schema.String),
    avatarUrl: Schema.NullOr(Schema.String),
    secret: Secret,
  })),
);

/** Where a choice's picks go, kept with it. */
const ChoiceKept = Schema.fromJsonString(
  Schema.Struct({ workspaceId: WorkspaceIdSchema, login: Schema.NullOr(Login) }),
);

/** How a sign-in ends: accounts connected, or a choice to make among those reached. */
export type Ended =
  | { readonly _tag: "Connected"; readonly socialAccountIds: ReadonlyArray<SocialAccountId> }
  | {
      readonly _tag: "Choose";
      /** What the browser sends back with its pick; the server keeps only its digest. */
      readonly selection: string;
      readonly expiresAt: DateTime.Utc;
      readonly options: ReadonlyArray<{ readonly platformAccountId: string; readonly handle: string; readonly displayName: string | null }>;
    };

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
      },
    ) => Effect.Effect<{ readonly url: string; readonly expiresAt: DateTime.Utc }, ConnectFailure>;
    readonly callback: (
      client: SocialAccountsClient,
      headers: Headers.Headers,
      request: { readonly platform: Platform; readonly state: string; readonly code: string | null; readonly error: string | null },
    ) => Effect.Effect<Ended, ConnectFailure>;
    readonly choose: (
      client: SocialAccountsClient,
      headers: Headers.Headers,
      request: { readonly platform: Platform; readonly selection: string; readonly picked: ReadonlyArray<string> },
    ) => Effect.Effect<Ended, ConnectFailure>;
    readonly secret: (
      client: SocialAccountsClient,
      headers: Headers.Headers,
      request: {
        readonly workspaceId: WorkspaceId;
        readonly platform: Platform;
        readonly identifier: string;
        readonly secret: string;
        readonly accountId: SocialAccountId | null;
      },
    ) => Effect.Effect<Ended, ConnectFailure>;
  }
>()("Peal/Platforms/ConnectFlow") {}

/** Every way a step can fail: the platform's, the server's, and the model's own refusals. */
export type ConnectFailure =
  | SignInRefused
  | Unavailable
  | NotConnectable
  | Effect.Error<ReturnType<SocialAccountsClient["StartAttempt"]>>
  | Effect.Error<ReturnType<SocialAccountsClient["CompleteAttempt"]>>
  | Effect.Error<ReturnType<SocialAccountsClient["OfferChoice"]>>
  | Effect.Error<ReturnType<SocialAccountsClient["MakeChoice"]>>
  | Effect.Error<ReturnType<SocialAccountsClient["ConnectAccount"]>>
  | Effect.Error<ReturnType<SocialAccountsClient["ReconnectAccount"]>>;

/** `PUBLIC_URL`: the origin the platforms send the browser back to. */
const publicUrl = Config.String("PUBLIC_URL").pipe(Config.withDefault("http://localhost:3001"));

export const ConnectFlowLive = Layer.effect(
  ConnectFlow,
  Effect.gen(function* () {
    const adapters = yield* PlatformAdapters;
    const store = yield* SignInStore;
    const cipher = yield* TokenCipher;
    const vault = yield* TokenVault;
    const origin = yield* publicUrl;
    const redirectUriOf = (platform: Platform) => new URL(callbackPath(platform), origin).href;

    const redirectOf = (platform: Platform): Effect.Effect<RedirectSignIn, NotConnectable> => {
      const signIn = adapters.of(platform)?.signIn;
      return signIn?._tag === "Redirect" ? Effect.succeed(signIn) : Effect.fail(new NotConnectable());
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
        if (only === undefined) return yield* new SignInRefused({ reason: "denied" });
        const connect = (each: Reached) =>
          connectReached(client, headers, destination, each).pipe(Effect.provideService(TokenVault, vault));
        if (destination.accountId !== null) {
          // Connecting one account again: the one of those reached that it is.
          let id = yield* connect(only).pipe(Effect.option);
          for (const each of rest) if (Option.isNone(id)) id = yield* connect(each).pipe(Effect.option);
          if (Option.isSome(id)) return { _tag: "Connected" as const, socialAccountIds: [id.value] };
          // None was it: the first one's refusal says why.
          return { _tag: "Connected" as const, socialAccountIds: [yield* connect(only)] };
        }
        if (rest.length === 0) return { _tag: "Connected" as const, socialAccountIds: [yield* connect(only)] };
        const selection = drawn();
        const choiceId = ChoiceId.make(selection.digest);
        yield* keep(
          `choice:${choiceId}`,
          JSON.stringify({ workspaceId: destination.workspaceId, login: destination.login }),
        );
        for (const each of reached) {
          yield* keep(`choice:${choiceId}:${digestOf(each.platformAccountId)}`, Schema.encodeSync(KeptReached)(each));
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
                claim: claimOf(destination.workspaceId, destination.platform, only.platformAccountId),
                handle: only.handle,
                displayName: only.displayName,
                avatarUrl: only.avatarUrl,
              },
              ...rest.map((each) => ({
                platformAccountId: each.platformAccountId,
                claim: claimOf(destination.workspaceId, destination.platform, each.platformAccountId),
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
      start: (client, headers, { workspaceId, platform, server, accountId }) =>
        Effect.gen(function* () {
          const signIn = yield* redirectOf(platform);
          const state = drawn();
          const attemptId = AttemptId.make(state.digest);
          const started = yield* client.StartAttempt(
            { attemptId, workspaceId, platform, login: null, instance: server, accountId },
            { headers, consistency: "strong" },
          );
          const answer = yield* signIn.start({ state: state.value, redirectUri: redirectUriOf(platform), server });
          yield* keep(`attempt:${attemptId}`, JSON.stringify({ kept: answer.kept, server: answer.server }));
          return { url: answer.url, expiresAt: started.reply.expiresAt };
        }),
      callback: (client, headers, { platform, state, code, error }) =>
        Effect.gen(function* () {
          const signIn = yield* redirectOf(platform);
          const attemptId = AttemptId.make(digestOf(state));
          const attempt = yield* client.CompleteAttempt({ attemptId, platform }, { headers, consistency: "strong" });
          const kept = yield* taken(`attempt:${attemptId}`);
          if (error !== null || code === null) return yield* new SignInRefused({ reason: "denied" });
          if (Option.isNone(kept)) return yield* new SignInRefused({ reason: "failed" });
          const { kept: value, server } = Schema.decodeUnknownSync(
            Schema.fromJsonString(Schema.Struct({ kept: Schema.String, server: Schema.NullOr(Schema.String) })),
          )(kept.value);
          const reached = yield* signIn.complete({ code, redirectUri: redirectUriOf(platform), kept: value, server });
          const { reply } = attempt;
          return yield* ended(
            client,
            headers,
            { workspaceId: reply.workspaceId, platform: reply.platform, login: reply.login, accountId: reply.accountId },
            reached,
          );
        }),
      choose: (client, headers, { platform, selection, picked }) =>
        Effect.gen(function* () {
          const choiceId = ChoiceId.make(digestOf(selection));
          const [first, ...others] = picked;
          if (first === undefined) return yield* new SignInRefused({ reason: "denied" });
          const made = yield* client.MakeChoice({ choiceId, platform, picked: [first, ...others] }, { headers, consistency: "strong" });
          const kept = yield* taken(`choice:${choiceId}`);
          if (Option.isNone(kept)) return yield* new SignInRefused({ reason: "failed" });
          const { workspaceId, login } = Schema.decodeUnknownSync(ChoiceKept)(kept.value);
          const ids: Array<SocialAccountId> = [];
          for (const option of made.reply.picked) {
            const plain = yield* taken(`choice:${choiceId}:${digestOf(option.platformAccountId)}`);
            if (Option.isNone(plain)) continue;
            const each = Schema.decodeUnknownSync(KeptReached)(plain.value);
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
            ids.push(id);
          }
          return { _tag: "Connected" as const, socialAccountIds: ids };
        }),
      secret: (client, headers, { workspaceId, platform, identifier, secret, accountId }) =>
        Effect.gen(function* () {
          const signIn = adapters.of(platform)?.signIn;
          if (signIn?._tag !== "Secret") return yield* new NotConnectable();
          // The attempt is the sign-in's record and its permission check, before the platform sees the secret.
          const attemptId = AttemptId.make(drawn().digest);
          yield* client.StartAttempt(
            { attemptId, workspaceId, platform, login: null, instance: null, accountId },
            { headers, consistency: "strong" },
          );
          const attempt = yield* client.CompleteAttempt({ attemptId, platform }, { headers, consistency: "strong" });
          const reached = yield* signIn.connect({ identifier, secret });
          const { reply } = attempt;
          return yield* ended(
            client,
            headers,
            { workspaceId: reply.workspaceId, platform: reply.platform, login: reply.login, accountId: reply.accountId },
            [reached],
          );
        }),
    });
  }),
);
