import type { Actor, MemberEntitlements } from "@peal/domain";
import {
  CurrentActor,
  NotSignedIn,
  Session,
  apiKeyMember,
  humanMember,
  mcpMember,
  person,
  system,
  visitor,
} from "@peal/domain";
import { remainingDaysInUtcMonth } from "@peal/shared/Ads";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { entitlementsFor } from "@peal/shared/Pricing";
import type { ApiScope, WorkspaceRole } from "@peal/shared/Roles";
import { betterAuth } from "better-auth";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import type { ServerConfigValues } from "../config/ServerConfig.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore, sha256Hex } from "../db/OperationalStore.ts";
import { PealBetterAuth } from "./EnterpriseAuth.ts";

export interface SessionRecord {
  readonly email?: string;
  readonly emailVerified?: boolean;
  readonly role?: WorkspaceRole;
  readonly secondFactor: boolean;
  readonly token: string;
  readonly userId: UserId;
  readonly workspaceId?: WorkspaceId;
}

export interface ApiKeyRecord {
  readonly apiKeyId: ApiKeyId;
  readonly revoked: boolean;
  readonly role: WorkspaceRole;
  readonly scopes: readonly ApiScope[];
  readonly secret: string;
  readonly userId: UserId;
  readonly workspaceId: WorkspaceId;
}

export interface McpTokenRecord {
  readonly clientId: string;
  readonly revoked: boolean;
  readonly role: WorkspaceRole;
  readonly scopes: readonly ApiScope[];
  readonly token: string;
  readonly userId: UserId;
  readonly workspaceId: WorkspaceId;
}

export interface VisitorTokenRecord {
  readonly digest: string;
  readonly rawToken: string;
}

export interface AuthServiceShape {
  readonly internalSystemHeaders: (workerName: string) => Effect.Effect<Headers.Headers>;
  readonly registerApiKey: (record: ApiKeyRecord) => Effect.Effect<void>;
  readonly registerMcpToken: (record: McpTokenRecord) => Effect.Effect<void>;
  readonly registerSession: (record: SessionRecord) => Effect.Effect<void>;
  readonly registerVisitorToken: (record: VisitorTokenRecord) => Effect.Effect<void>;
  readonly resolveHeaders: (headers: Headers.Headers) => Effect.Effect<Actor, NotSignedIn>;
  readonly revokeApiKey: (apiKeyId: ApiKeyId) => Effect.Effect<void>;
}

/**
 * Peal authentication boundary:
 * - Human browser sessions (Better Auth: email/password + optional Google/GitHub)
 * - Scoped workspace API keys (`Authorization: Bearer peal_sk_...`)
 * - OAuth 2.1 MCP tokens (`Authorization: Bearer peal_mcp_...`)
 * - Capability tokens for zero-login `/review/:token` and `/connect/:token` visitors
 */
export class AuthService extends Context.Service<AuthService, AuthServiceShape>()(
  "Peal/AuthService",
) {}

/**
 * Creates a Better Auth instance wired from `ServerConfigValues` (email/password + optional Google & GitHub).
 */
export const createPealBetterAuth = (config: ServerConfigValues) => {
  const google =
    Option.isSome(config.googleClientId) && Option.isSome(config.googleClientSecret)
      ? {
          google: {
            clientId: config.googleClientId.value,
            clientSecret: Redacted.value(config.googleClientSecret.value),
          },
        }
      : {};

  const github =
    Option.isSome(config.githubClientId) && Option.isSome(config.githubClientSecret)
      ? {
          github: {
            clientId: config.githubClientId.value,
            clientSecret: Redacted.value(config.githubClientSecret.value),
          },
        }
      : {};

  return betterAuth({
    baseURL: config.apiUrl,
    emailAndPassword: {
      enabled: true,
    },
    secret: Redacted.value(config.authSecret),
    socialProviders: {
      ...google,
      ...github,
    },
    trustedOrigins: [config.appUrl, config.apiUrl],
  });
};

const extractBearerToken = (authHeader: string | undefined): string | null => {
  if (authHeader === undefined) {
    return null;
  }

  const parts = authHeader
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  if (parts.length === 0) {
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

const timingSafeEqualString = (left: string, right: string): boolean => {
  if (left.length !== right.length) {
    return false;
  }

  let diff = 0;

  for (let idx = 0; idx < left.length; idx += 1) {
    diff |= (left.codePointAt(idx) ?? 0) ^ (right.codePointAt(idx) ?? 0);
  }

  return diff === 0;
};

const makeProcessSystemSecret: Effect.Effect<string> = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom;
  const bytes = yield* random.randomBytes(24);

  return `peal_sys_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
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

    const revokeApiKey: AuthServiceShape["revokeApiKey"] = (apiKeyId) =>
      Ref.update(stateRef, (state) => {
        const next = new Map<string, ApiKeyRecord>();
        for (const [secret, rec] of state.apiKeys) {
          next.set(secret, rec.apiKeyId === apiKeyId ? { ...rec, revoked: true } : rec);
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
    };
  }),
);

const isApiScope = (value: string): value is ApiScope =>
  value === "workspace:read" ||
  value === "workspace:write" ||
  value === "workspace:publish" ||
  value === "ads:read" ||
  value === "ads:propose";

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

      const resolveWorkspaceEntitlements = (
        workspaceId: string,
      ): Effect.Effect<MemberEntitlements> =>
        Effect.gen(function* () {
          const billing = yield* store
            .getWorkspaceBilling(workspaceId)
            .pipe(Effect.orElseSucceed(() => null));
          const billingEnabled = billing?.billingEnabled ?? defaultBillingEnabled;
          const tier = billing?.tier ?? (billingEnabled ? "free" : "selfHosted");
          const limits = entitlementsFor(tier, billingEnabled);
          const activeSocialAccountCount = yield* store
            .countWorkspaceTokens(workspaceId, "social")
            .pipe(Effect.orElseSucceed(() => 0));

          return {
            activeSocialAccountCount,
            adsWriteApprovalEnabled: limits.adsWriteApprovalEnabled,
            clientConnectLinksIncluded: limits.clientConnectLinksIncluded,
            maxSocialAccounts: limits.maxSocialAccounts,
          };
        });

      const enrichMemberActor = (actor: Actor): Effect.Effect<Actor> =>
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

      const resolveMembershipForUser = (userId: string, requestedWorkspaceId: string | undefined) =>
        Effect.gen(function* () {
          if (requestedWorkspaceId !== undefined && requestedWorkspaceId.trim().length > 0) {
            return yield* store
              .getMembership(requestedWorkspaceId.trim(), userId)
              .pipe(Effect.orElseSucceed(() => null));
          }

          const memberships = yield* store
            .listMembershipsForUser(userId)
            .pipe(Effect.orElseSucceed(() => []));

          return memberships[0] ?? null;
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

      const revokeApiKey: AuthServiceShape["revokeApiKey"] = (apiKeyId) =>
        Effect.gen(function* () {
          yield* memory.revokeApiKey(apiKeyId);
          yield* store.revokeApiKey(apiKeyId).pipe(Effect.ignore);
        });

      const resolveHeaders: AuthServiceShape["resolveHeaders"] = Effect.fn(function* (headers) {
        const fromMemory = yield* memory.resolveHeaders(headers).pipe(Effect.option);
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
          const persistedKey = yield* store
            .findApiKeyByHash(secretHash)
            .pipe(Effect.orElseSucceed(() => null));

          if (persistedKey !== null) {
            if (persistedKey.revoked) {
              return yield* new NotSignedIn();
            }

            // Re-verify active workspace membership so removed members cannot retain API key access.
            const membership = yield* store
              .getMembership(persistedKey.workspaceId, persistedKey.userId)
              .pipe(Effect.orElseSucceed(() => null));
            if (membership === null) {
              return yield* new NotSignedIn();
            }

            yield* store.touchApiKeyLastUsed(persistedKey.id).pipe(Effect.ignore);

            return yield* enrichMemberActor(
              apiKeyMember(
                WorkspaceId.make(persistedKey.workspaceId),
                UserId.make(persistedKey.userId),
                membership.role,
                ApiKeyId.make(persistedKey.id),
                persistedKey.scopes,
              ),
            );
          }

          const oauth = yield* betterAuthService.verifyOAuthBearer(token);

          if (oauth.active && oauth.userId !== undefined && oauth.clientId !== undefined) {
            const apiScopes = oauth.scopes.filter(isApiScope);

            // Never inflate OIDC-only scopes (e.g. ["openid"]) to workspace:read!
            if (apiScopes.length === 0) {
              return yield* new NotSignedIn();
            }

            // Enforce workspace binding when the OAuth app belongs to a specific workspace.
            const effectiveWorkspaceId = oauth.workspaceId ?? requestedWorkspaceId;
            if (
              oauth.workspaceId !== undefined &&
              requestedWorkspaceId !== undefined &&
              requestedWorkspaceId.trim().length > 0 &&
              requestedWorkspaceId.trim() !== oauth.workspaceId
            ) {
              return yield* new NotSignedIn();
            }

            const membership = yield* resolveMembershipForUser(oauth.userId, effectiveWorkspaceId);

            // Never escalate an OAuth bearer token to a human Person actor!
            if (membership === null) {
              return yield* new NotSignedIn();
            }

            return yield* enrichMemberActor(
              mcpMember(
                WorkspaceId.make(membership.workspaceId),
                UserId.make(oauth.userId),
                membership.role,
                oauth.clientId,
                apiScopes,
              ),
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
            .pipe(Effect.orElseSucceed(() => null));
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

        const webHeaders = new globalThis.Headers();
        for (const [key, value] of Object.entries(headers)) {
          webHeaders.set(key, value);
        }

        const sessionResult = yield* betterAuthService.getSession(webHeaders);

        if (sessionResult === null) {
          return yield* new NotSignedIn();
        }

        const membership = yield* resolveMembershipForUser(
          sessionResult.userId,
          requestedWorkspaceId,
        );

        if (membership !== null) {
          return yield* enrichMemberActor(
            humanMember(
              WorkspaceId.make(membership.workspaceId),
              UserId.make(sessionResult.userId),
              membership.role,
              sessionResult.twoFactorEnabled || membership.mfaEnabled,
              {
                email: sessionResult.email,
                emailVerified: sessionResult.emailVerified,
              },
            ),
          );
        }

        return person(UserId.make(sessionResult.userId), sessionResult.twoFactorEnabled, {
          email: sessionResult.email,
          emailVerified: sessionResult.emailVerified,
        });
      });

      return {
        ...memory,
        registerApiKey,
        resolveHeaders,
        revokeApiKey,
      };
    }),
  );

/**
 * `@alchemy.run/domain` `Session` RPC middleware backed by `AuthService`.
 */
export const SessionLive: Layer.Layer<Session, never, AuthService> = Layer.effect(
  Session,
  Effect.gen(function* () {
    const auth = yield* AuthService;

    return (effect, options) =>
      Effect.gen(function* () {
        const actor = yield* auth.resolveHeaders(options.headers);
        const result = yield* Effect.provideService(effect, CurrentActor, actor);

        return result;
      });
  }),
);
