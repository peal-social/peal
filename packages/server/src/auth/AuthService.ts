import type {
  Actor,
  MediaLibrary,
  MemberDirectory,
  MemberEntitlements,
  ShareLinkIssuer,
  StoredMedia,
} from "@peal/domain";
import {
  CurrentActor,
  NotSignedIn,
  Session,
  SignInCheckUnavailable,
  apiKeyMember,
  humanMember,
  mcpMember,
  person,
  system,
  visitor,
} from "@peal/domain";
import { remainingDaysInUtcMonth } from "@peal/shared/Ads";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as RpcSchema from "effect/rpc/RpcSchema";
import { workspaceAccountLimit } from "../billing/AccountLimit.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type { WorkspaceBillingSnapshot } from "../db/OperationalStore.ts";
import { OperationalStore, sha256Hex } from "../db/OperationalStore.ts";
import {
  SYNCED_DOMAIN_COMMANDS,
  bindDomainSyncServices,
  runSessionDomainSync,
} from "../http/DomainSync.ts";
import { ShareLinkIssuerLive } from "../http/ShareLinks.ts";
import { Mailer } from "../mail/Mailer.ts";
import { MediaLibraryLive } from "../media/MediaLibraryLive.ts";
import { StoredMediaLive } from "../media/StoredMediaLive.ts";
import { PublicHttp } from "../outbound/PublicHttp.ts";
import { AfterCommit, WebhookSecretEncryptionKey } from "../runtime/CommandGuard.ts";
import { isApiScope, timingSafeEqualString } from "../shared/ServerHelpers.ts";
import type {
  ApiKeyRecord,
  AuthFailure,
  AuthServiceShape,
  McpTokenRecord,
  SessionRecord,
  VisitorTokenRecord,
} from "./AuthContext.ts";
import { AuthService, RequestAuthMemo, resolveOncePerTurn } from "./AuthContext.ts";
import { PealBetterAuth } from "./EnterpriseAuth.ts";
import { MemberDirectoryLive } from "./MemberDirectoryLive.ts";
import { TokenVault } from "./TokenVault.ts";

export {
  AuthService,
  RequestAuthMemo,
  type ApiKeyRecord,
  type AuthFailure,
  type AuthServiceShape,
  type McpTokenRecord,
  type SessionRecord,
  type VisitorTokenRecord,
};

const API_KEY_TOUCH_INTERVAL_MS = 60_000;
const MAX_API_KEY_TOUCH_TRACKED = 2048;

/**
 * Keeps a lookup that failed apart from one that found nothing: the caller is asked to try again,
 * and is never told that their key or session doesn't work. Why it failed is only logged.
 */
const orUnavailable =
  (lookup: string) =>
  <A, E extends { readonly reason: string }, R>(
    effect: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, SignInCheckUnavailable, R> =>
    effect.pipe(
      Effect.tapError(({ reason }) =>
        Effect.logError("Could not check a caller's sign-in").pipe(
          Effect.annotateLogs({ lookup, reason }),
        ),
      ),
      Effect.mapError(
        () =>
          new SignInCheckUnavailable({
            reason: "Peal couldn't check your sign-in. Try again in a moment.",
          }),
      ),
    );

const extractBearerToken = (authHeader: string | undefined): string | null => {
  if (authHeader === undefined) {
    return null;
  }

  const parts = authHeader
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (Array.isReadonlyArrayEmpty(parts)) {
    return null;
  }

  let matched: string | null = null;

  for (const part of parts) {
    if (!part.startsWith("Bearer ")) {
      return null;
    }

    const token = part.slice("Bearer ".length).trim();
    if (token.length === 0) {
      return null;
    }

    if (matched === null) {
      matched = token;
    } else if (matched !== token) {
      return null;
    }
  }

  return matched;
};

const extractCookieValue = (cookieHeader: string, name: string): string | null => {
  const segments = cookieHeader.split(";");
  for (const segment of segments) {
    const trimmed = segment.trim();
    const prefix = `${name}=`;
    if (trimmed.startsWith(prefix)) {
      const value = trimmed.slice(prefix.length).trim();
      return value.length > 0 ? value : null;
    }
  }

  return null;
};

interface AuthMemoryState {
  readonly apiKeys: ReadonlyMap<string, ApiKeyRecord>;
  readonly mcpTokens: ReadonlyMap<string, McpTokenRecord>;
  readonly sessions: ReadonlyMap<string, SessionRecord>;
  readonly visitors: ReadonlyMap<string, VisitorTokenRecord>;
}

const emptyAuthState: AuthMemoryState = {
  apiKeys: new Map(),
  mcpTokens: new Map(),
  sessions: new Map(),
  visitors: new Map(),
};

const makeProcessSystemSecret: Effect.Effect<string> = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom;
  const bytes = yield* random.randomBytes(24);

  return `peal_sys_${globalThis.Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}).pipe(Effect.provide(SecureRandom.layerWebCrypto));

/**
 * Deterministic in-memory `AuthService` layer (also used by local dev & test harnesses).
 * Fails closed (`NotSignedIn`) on missing, unknown, or revoked credentials.
 */
export const AuthServiceMemory: Layer.Layer<AuthService> = Layer.effect(
  AuthService,
  Effect.gen(function* () {
    const stateRef = yield* Ref.make<AuthMemoryState>(emptyAuthState);
    const processSystemSecret = yield* makeProcessSystemSecret;
    const maybeConfig = yield* Effect.serviceOption(ServerConfig);

    const internalSystemHeaders: AuthServiceShape["internalSystemHeaders"] = (workerName) =>
      Effect.succeed(
        Headers.fromInput({
          "x-peal-internal-system-name": workerName,
          "x-peal-internal-system-token": processSystemSecret,
        }),
      );

    const registerSession: AuthServiceShape["registerSession"] = (record) =>
      Ref.update(stateRef, (state) => {
        const next = new Map(state.sessions);
        next.set(record.token, record);
        return { ...state, sessions: next };
      });

    const registerApiKey: AuthServiceShape["registerApiKey"] = (record) =>
      Ref.update(stateRef, (state) => {
        const next = new Map(state.apiKeys);
        next.set(record.secret, record);
        return { ...state, apiKeys: next };
      });

    const revokeApiKey: AuthServiceShape["revokeApiKey"] = (workspaceId, apiKeyId) =>
      Ref.update(stateRef, (state) => {
        const next = new Map<string, ApiKeyRecord>();
        for (const [secret, rec] of state.apiKeys) {
          next.set(
            secret,
            rec.apiKeyId === apiKeyId && rec.workspaceId === workspaceId
              ? { ...rec, revoked: true }
              : rec,
          );
        }

        return { ...state, apiKeys: next };
      });

    const registerMcpToken: AuthServiceShape["registerMcpToken"] = (record) =>
      Ref.update(stateRef, (state) => {
        const next = new Map(state.mcpTokens);
        next.set(record.token, record);
        return { ...state, mcpTokens: next };
      });

    const registerVisitorToken: AuthServiceShape["registerVisitorToken"] = (record) =>
      Ref.update(stateRef, (state) => {
        const next = new Map(state.visitors);
        next.set(record.rawToken, record);
        return { ...state, visitors: next };
      });

    const resolveHeaders: AuthServiceShape["resolveHeaders"] = Effect.fn(function* (headers) {
      const internalToken = headers["x-peal-internal-system-token"];
      if (internalToken !== undefined) {
        if (timingSafeEqualString(internalToken, processSystemSecret)) {
          const workerName = headers["x-peal-internal-system-name"]?.trim() || "peal-system";
          return system(workerName);
        }

        return yield* new NotSignedIn();
      }

      const state = yield* Ref.get(stateRef);
      const authHeader = headers["authorization"];

      if (authHeader !== undefined) {
        const token = extractBearerToken(authHeader);
        if (token === null) {
          return yield* new NotSignedIn();
        }

        const apiKey = state.apiKeys.get(token);
        if (apiKey !== undefined && !apiKey.revoked) {
          return apiKeyMember(
            apiKey.workspaceId,
            apiKey.userId,
            apiKey.role,
            apiKey.apiKeyId,
            apiKey.scopes,
          );
        }

        const mcp = state.mcpTokens.get(token);
        if (mcp !== undefined && !mcp.revoked) {
          return mcpMember(mcp.workspaceId, mcp.userId, mcp.role, mcp.clientId, mcp.scopes);
        }

        const sessionFromBearer = state.sessions.get(token);
        if (sessionFromBearer !== undefined) {
          const emailOpts = {
            ...(sessionFromBearer.email !== undefined ? { email: sessionFromBearer.email } : {}),
            ...(sessionFromBearer.emailVerified !== undefined
              ? { emailVerified: sessionFromBearer.emailVerified }
              : {}),
          };

          return sessionFromBearer.workspaceId !== undefined && sessionFromBearer.role !== undefined
            ? humanMember(
                sessionFromBearer.workspaceId,
                sessionFromBearer.userId,
                sessionFromBearer.role,
                sessionFromBearer.secondFactor,
                emailOpts,
              )
            : person(sessionFromBearer.userId, sessionFromBearer.secondFactor, emailOpts);
        }

        return yield* new NotSignedIn();
      }

      const capabilityToken = headers["x-peal-review-token"] ?? headers["x-peal-connect-token"];
      if (capabilityToken !== undefined) {
        const found = state.visitors.get(capabilityToken.trim());
        if (found !== undefined) {
          return visitor(found.digest);
        }

        return yield* new NotSignedIn();
      }

      const cookieHeader = headers["cookie"];
      if (cookieHeader !== undefined) {
        const sessionToken = extractCookieValue(cookieHeader, "better-auth.session_token");
        if (sessionToken !== null) {
          const session = state.sessions.get(sessionToken);
          if (session !== undefined) {
            const emailOpts = {
              ...(session.email !== undefined ? { email: session.email } : {}),
              ...(session.emailVerified !== undefined
                ? { emailVerified: session.emailVerified }
                : {}),
            };

            return session.workspaceId !== undefined && session.role !== undefined
              ? humanMember(
                  session.workspaceId,
                  session.userId,
                  session.role,
                  session.secondFactor,
                  emailOpts,
                )
              : person(session.userId, session.secondFactor, emailOpts);
          }
        }
      }

      return yield* new NotSignedIn();
    });

    return {
      internalSystemHeaders,
      registerApiKey,
      registerMcpToken,
      registerSession,
      registerVisitorToken,
      resolveHeaders,
      revokeApiKey,
      trustedProxyHeader: Option.isSome(maybeConfig) ? maybeConfig.value.trustProxyHeader : "none",
    };
  }),
);

/**
 * Live `AuthService` combining:
 * 1. Persisted SHA-256 hashed workspace API keys (`OperationalStore.findApiKeyByHash`)
 * 2. Better Auth OAuth 2.1 access tokens (`PealBetterAuth.verifyOAuthBearer` → `mcpMember`)
 * 3. Better Auth browser sessions (`PealBetterAuth.getSession` + workspace RBAC & MFA from `OperationalStore`)
 * 4. In-memory / capability tokens (`x-peal-review-token`, `x-peal-connect-token`, dev seeds)
 */
export const AuthServiceLive: Layer.Layer<AuthService, never, OperationalStore | PealBetterAuth> =
  Layer.effect(
    AuthService,
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const betterAuthService = yield* PealBetterAuth;
      const maybeConfig = yield* Effect.serviceOption(ServerConfig);
      const defaultBillingEnabled = Option.isSome(maybeConfig)
        ? maybeConfig.value.billingEnabled
        : false;
      const memory = yield* Effect.provide(
        Effect.gen(function* () {
          const svc = yield* AuthService;

          return svc;
        }),
        AuthServiceMemory,
      );

      const apiKeyLastTouchedMs = new Map<string, number>();

      const buildEntitlements = (
        billing: WorkspaceBillingSnapshot | null,
        activeSocialAccountCount: number,
      ): MemberEntitlements => ({
        activeSocialAccountCount,
        maxSocialAccounts: workspaceAccountLimit(billing, defaultBillingEnabled),
      });

      const attachEntitlements = (
        actor: Extract<Actor, { readonly _tag: "Member" }>,
        billing: WorkspaceBillingSnapshot | null,
        activeSocialAccountCount: number,
      ): Effect.Effect<Actor> =>
        DateTime.now.pipe(
          Effect.map((now) => ({
            ...actor,
            entitlements: buildEntitlements(billing, activeSocialAccountCount),
            remainingDaysInMonth: remainingDaysInUtcMonth(now),
          })),
        );

      const resolveWorkspaceEntitlements = (
        workspaceId: string,
      ): Effect.Effect<MemberEntitlements, SignInCheckUnavailable> =>
        Effect.all(
          [
            store.getWorkspaceBilling(workspaceId),
            store.countWorkspaceTokens(workspaceId, "social"),
          ],
          { concurrency: 2 },
        ).pipe(
          orUnavailable("entitlements"),
          Effect.map(([billing, activeSocialAccountCount]) =>
            buildEntitlements(billing, activeSocialAccountCount),
          ),
        );

      const enrichMemberActor = (actor: Actor): Effect.Effect<Actor, SignInCheckUnavailable> =>
        Effect.gen(function* () {
          if (actor._tag !== "Member") {
            return actor;
          }

          const [now, entitlements] = yield* Effect.all(
            [DateTime.now, resolveWorkspaceEntitlements(actor.workspaceId)],
            { concurrency: 2 },
          );
          const remainingDaysInMonth = remainingDaysInUtcMonth(now);

          return {
            ...actor,
            entitlements,
            remainingDaysInMonth,
          };
        });

      const registerApiKey: AuthServiceShape["registerApiKey"] = (record) =>
        Effect.gen(function* () {
          yield* memory.registerApiKey(record);
          const secretHash = yield* sha256Hex(record.secret);
          const nowMs = yield* Clock.currentTimeMillis;
          yield* store
            .saveApiKey({
              createdAtIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
              id: record.apiKeyId,
              lastUsedAtIso: null,
              name: record.apiKeyId,
              prefix: record.secret.slice(0, 12),
              revoked: record.revoked,
              role: record.role,
              scopes: record.scopes,
              secretHash,
              userId: record.userId,
              workspaceId: record.workspaceId,
            })
            .pipe(Effect.ignore);
        });

      const revokeApiKey: AuthServiceShape["revokeApiKey"] = (workspaceId, apiKeyId) =>
        Effect.gen(function* () {
          apiKeyLastTouchedMs.delete(apiKeyId);
          yield* memory.revokeApiKey(workspaceId, apiKeyId);
          yield* store.revokeApiKey(workspaceId, apiKeyId);
        });

      const resolveHeadersUncached: AuthServiceShape["resolveHeaders"] = Effect.fn(
        function* (headers) {
          const fromMemory = yield* memory.resolveHeaders(headers).pipe(
            Effect.asSome,
            Effect.catchTag("NotSignedIn", () => Effect.succeed(Option.none<Actor>())),
          );
          if (Option.isSome(fromMemory)) {
            return yield* enrichMemberActor(fromMemory.value);
          }

          if (headers["x-peal-internal-system-token"] !== undefined) {
            return yield* new NotSignedIn();
          }

          const authHeader = headers["authorization"];
          const requestedWorkspaceId = headers["x-peal-workspace-id"];

          if (authHeader !== undefined) {
            const token = extractBearerToken(authHeader);
            if (token === null) {
              return yield* new NotSignedIn();
            }

            const secretHash = yield* sha256Hex(token);
            const apiKeyCtx = yield* store
              .resolveApiKeyAuthContext(secretHash)
              .pipe(orUnavailable("api key"));

            if (apiKeyCtx !== null) {
              const nowMs = yield* Clock.currentTimeMillis;
              const lastTouched = apiKeyLastTouchedMs.get(apiKeyCtx.apiKey.id);
              if (lastTouched === undefined || nowMs - lastTouched >= API_KEY_TOUCH_INTERVAL_MS) {
                if (apiKeyLastTouchedMs.size >= MAX_API_KEY_TOUCH_TRACKED) {
                  apiKeyLastTouchedMs.clear();
                }
                apiKeyLastTouchedMs.set(apiKeyCtx.apiKey.id, nowMs);
                yield* store.touchApiKeyLastUsed(apiKeyCtx.apiKey.id).pipe(Effect.ignore);
              }

              return yield* attachEntitlements(
                apiKeyMember(
                  WorkspaceId.make(apiKeyCtx.apiKey.workspaceId),
                  UserId.make(apiKeyCtx.apiKey.userId),
                  apiKeyCtx.membershipRole,
                  ApiKeyId.make(apiKeyCtx.apiKey.id),
                  apiKeyCtx.apiKey.scopes,
                ),
                apiKeyCtx.billing,
                apiKeyCtx.activeSocialAccountCount,
              );
            }

            if (token.startsWith("peal_sk_")) {
              return yield* new NotSignedIn();
            }

            const oauth = yield* betterAuthService
              .verifyOAuthBearer(token)
              .pipe(orUnavailable("oauth token"));

            if (
              oauth.active &&
              oauth.userId !== undefined &&
              oauth.clientId !== undefined &&
              oauth.workspaceId !== undefined
            ) {
              const apiScopes = oauth.scopes.filter(isApiScope);

              // Never inflate OIDC-only scopes (e.g. ["openid"]) to workspace:read!
              if (Array.isReadonlyArrayEmpty(apiScopes)) {
                return yield* new NotSignedIn();
              }

              // The user picked this workspace at consent. A header can't move the token to another.
              if (
                requestedWorkspaceId !== undefined &&
                requestedWorkspaceId.trim().length > 0 &&
                requestedWorkspaceId.trim() !== oauth.workspaceId
              ) {
                return yield* new NotSignedIn();
              }

              const memberCtx = yield* store
                .resolveMemberAuthContext(oauth.userId, oauth.workspaceId)
                .pipe(orUnavailable("membership"));

              // Never escalate an OAuth bearer token to a human Person actor!
              if (memberCtx === null) {
                return yield* new NotSignedIn();
              }

              return yield* attachEntitlements(
                mcpMember(
                  WorkspaceId.make(memberCtx.membership.workspaceId),
                  UserId.make(oauth.userId),
                  memberCtx.membership.role,
                  oauth.clientId,
                  apiScopes,
                ),
                memberCtx.billing,
                memberCtx.activeSocialAccountCount,
              );
            }

            return yield* new NotSignedIn();
          }

          // Durable visitor capability tokens (/review/:token, /connect/:token)
          const reviewToken = headers["x-peal-review-token"];
          const connectToken = headers["x-peal-connect-token"];
          if (reviewToken !== undefined || connectToken !== undefined) {
            const rawVisitorToken = (reviewToken ?? connectToken ?? "").trim();
            if (rawVisitorToken.length === 0) {
              return yield* new NotSignedIn();
            }

            const expectedKind = reviewToken !== undefined ? "review" : "connect";
            const tokenHash = yield* sha256Hex(rawVisitorToken);
            const persistedVisitor = yield* store
              .findVisitorTokenByHash(tokenHash)
              .pipe(orUnavailable("visitor link"));
            const nowMs = yield* Clock.currentTimeMillis;

            if (
              persistedVisitor !== null &&
              !persistedVisitor.revoked &&
              persistedVisitor.kind === expectedKind &&
              persistedVisitor.expiresAtMs > nowMs
            ) {
              return visitor(persistedVisitor.tokenHash);
            }

            // Never fall through to session cookies when an explicit visitor token header was supplied.
            return yield* new NotSignedIn();
          }

          if (headers["cookie"] === undefined) {
            return yield* new NotSignedIn();
          }

          const webHeaders = new globalThis.Headers();
          for (const [key, value] of Object.entries(headers)) {
            webHeaders.set(key, value);
          }

          const sessionResult = yield* betterAuthService
            .getSession(webHeaders)
            .pipe(orUnavailable("session"));

          if (sessionResult === null) {
            return yield* new NotSignedIn();
          }

          const memberCtx = yield* store
            .resolveMemberAuthContext(sessionResult.userId, requestedWorkspaceId)
            .pipe(orUnavailable("membership"));

          if (memberCtx !== null) {
            return yield* attachEntitlements(
              humanMember(
                WorkspaceId.make(memberCtx.membership.workspaceId),
                UserId.make(sessionResult.userId),
                memberCtx.membership.role,
                sessionResult.secondFactorVerified,
                {
                  email: sessionResult.email,
                  emailVerified: sessionResult.emailVerified,
                },
              ),
              memberCtx.billing,
              memberCtx.activeSocialAccountCount,
            );
          }

          return person(UserId.make(sessionResult.userId), sessionResult.secondFactorVerified, {
            email: sessionResult.email,
            emailVerified: sessionResult.emailVerified,
          });
        },
      );

      return {
        ...memory,
        registerApiKey,
        resolveHeaders: resolveOncePerTurn(resolveHeadersUncached),
        revokeApiKey,
        trustedProxyHeader: Option.isSome(maybeConfig)
          ? maybeConfig.value.trustProxyHeader
          : memory.trustedProxyHeader,
      };
    }),
  );

/** How long a live read keeps going before its credential is checked again. */
export const LiveReadRecheckInterval = Context.Reference<Duration.Duration>(
  "Peal/LiveReadRecheckInterval",
  { defaultValue: () => Duration.seconds(10) },
);

/** What a live read's access rests on: who is asking, where, and with which rights. */
const accessOf = (actor: Actor): string =>
  Match.value(actor).pipe(
    Match.tag("Member", ({ role, userId, via, workspaceId }) => {
      const scopes = via._tag === "Session" ? [] : via.scopes.toSorted();

      return ["Member", workspaceId, userId, role, via._tag, ...scopes].join("\0");
    }),
    Match.tag("Person", ({ userId }) => `Person\0${userId}`),
    Match.tag("Visitor", ({ tokenDigest }) => `Visitor\0${tokenDigest}`),
    Match.tag("System", ({ name }) => `System\0${name}`),
    Match.exhaustive,
  );

/**
 * `@alchemy.run/domain` `Session` RPC middleware backed by `AuthService`.
 * Runs verified post-commit `DomainSync` side effects as soon as a domain command is committed,
 * covering `/rpc`, `/v1/*`, `/api/mcp`, and direct in-process `PealApi.Client` calls.
 * Comes with `StoredMedia`, which keeps posts from naming files that aren't uploaded, with
 * `MediaLibrary`, which tells whether a workspace has the file it deletes, with
 * `ShareLinkIssuer`, which makes the tokens of review and connect links, and with
 * `MemberDirectory`, which tells a workspace the address of the member it removes.
 */
export const SessionLive: Layer.Layer<
  MediaLibrary | MemberDirectory | Session | ShareLinkIssuer | StoredMedia,
  never,
  AuthService
> = Layer.effect(
  Session,
  Effect.gen(function* () {
    const auth = yield* AuthService;
    const maybeBetterAuth = yield* Effect.serviceOption(PealBetterAuth);
    const recheckInterval = yield* LiveReadRecheckInterval;
    const maybeConfig = yield* Effect.serviceOption(ServerConfig);
    const maybeStore = yield* Effect.serviceOption(OperationalStore);
    const maybeVault = yield* Effect.serviceOption(TokenVault);
    const maybeMailer = yield* Effect.serviceOption(Mailer);
    const config = Option.getOrUndefined(maybeConfig);
    const store = Option.getOrUndefined(maybeStore);
    const vault = Option.getOrUndefined(maybeVault);
    const mailer = Option.getOrUndefined(maybeMailer);
    const maybePublicHttp = yield* Effect.serviceOption(PublicHttp);
    const publicHttp = Option.getOrUndefined(maybePublicHttp);

    /**
     * A live read is authorized once, when it opens, so its credential is resolved again at an
     * interval. The read ends when the credential stops working or the caller's rights changed;
     * a caller who still has access opens a new one under its current rights. It also ends when the
     * check itself fails, and then says so.
     */
    const failWhenAccessChanges = (
      headers: Headers.Headers,
      opened: Actor,
    ): Effect.Effect<never, AuthFailure> =>
      auth.resolveHeaders(headers).pipe(
        // The request's memo holds the answer from when the read opened.
        Effect.provideService(RequestAuthMemo, undefined),
        Effect.filterOrFail(
          (current) => accessOf(current) === accessOf(opened),
          () => new NotSignedIn(),
        ),
        Effect.delay(recheckInterval),
        Effect.forever,
      );

    const middleware: Session["Service"] = (effect, options) =>
      Effect.gen(function* () {
        const actor = yield* auth.resolveHeaders(options.headers);
        const commandName = options.rpc._tag;

        if (RpcSchema.isStreamSchema(options.rpc.successSchema)) {
          return yield* Effect.provideService(effect, CurrentActor, actor).pipe(
            Effect.raceFirst(failWhenAccessChanges(options.headers, actor)),
          );
        }

        if (!SYNCED_DOMAIN_COMMANDS.has(commandName)) {
          // A call made while another command is synced must not sync that one again.
          return yield* Effect.provideService(effect, CurrentActor, actor).pipe(
            Effect.provideService(AfterCommit, () => Effect.void),
          );
        }

        return yield* Effect.provideService(effect, CurrentActor, actor).pipe(
          Effect.provideService(WebhookSecretEncryptionKey, config?.encryptionKey),
          Effect.provideService(AfterCommit, (receipt) =>
            runSessionDomainSync({
              actor,
              commandName,
              headers: options.headers,
              payload: options.payload,
              result: receipt,
              session: middleware,
            }).pipe(Effect.provideService(AuthService, auth)),
          ),
          Effect.uninterruptible,
        );
      });

    bindDomainSyncServices(middleware, {
      betterAuth: Option.getOrUndefined(maybeBetterAuth),
      config,
      mailer,
      publicHttp,
      store,
      vault,
    });

    return middleware;
  }),
).pipe(
  Layer.merge(
    Layer.mergeAll(MediaLibraryLive, MemberDirectoryLive, ShareLinkIssuerLive, StoredMediaLive),
  ),
);
