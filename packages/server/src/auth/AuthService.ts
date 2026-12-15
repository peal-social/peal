import type { Actor } from "@peal/domain";
import {
  CurrentActor,
  NotSignedIn,
  Session,
  apiKeyMember,
  humanMember,
  mcpMember,
  person,
  visitor,
} from "@peal/domain";
import { UserId } from "@peal/shared/Ids";
import type { ApiKeyId, WorkspaceId } from "@peal/shared/Ids";
import type { ApiScope, WorkspaceRole } from "@peal/shared/Roles";
import { betterAuth } from "better-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import type { ServerConfigValues } from "../config/ServerConfig.ts";
import { ServerConfig } from "../config/ServerConfig.ts";

export interface SessionRecord {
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

/**
 * Deterministic in-memory `AuthService` layer (also used by local dev & test harnesses).
 * Fails closed (`NotSignedIn`) on missing, unknown, or revoked credentials.
 */
export const AuthServiceMemory: Layer.Layer<AuthService> = Layer.effect(
  AuthService,
  Effect.gen(function* () {
    const stateRef = yield* Ref.make<AuthMemoryState>(emptyAuthState);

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
      const state = yield* Ref.get(stateRef);
      const authHeader = headers["authorization"];

      if (authHeader !== undefined && authHeader.startsWith("Bearer ")) {
        const token = authHeader.slice("Bearer ".length).trim();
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
          return sessionFromBearer.workspaceId !== undefined && sessionFromBearer.role !== undefined
            ? humanMember(
                sessionFromBearer.workspaceId,
                sessionFromBearer.userId,
                sessionFromBearer.role,
                sessionFromBearer.secondFactor,
              )
            : person(sessionFromBearer.userId, sessionFromBearer.secondFactor);
        }

        return yield* new NotSignedIn();
      }

      const cookieHeader = headers["cookie"];
      if (cookieHeader !== undefined) {
        const sessionToken = extractCookieValue(cookieHeader, "better-auth.session_token");
        if (sessionToken !== null) {
          const session = state.sessions.get(sessionToken);
          if (session !== undefined) {
            return session.workspaceId !== undefined && session.role !== undefined
              ? humanMember(session.workspaceId, session.userId, session.role, session.secondFactor)
              : person(session.userId, session.secondFactor);
          }
        }
      }

      const capabilityToken = headers["x-peal-review-token"] ?? headers["x-peal-connect-token"];
      if (capabilityToken !== undefined) {
        const found = state.visitors.get(capabilityToken.trim());
        if (found !== undefined) {
          return visitor(found.digest);
        }
      }

      return yield* new NotSignedIn();
    });

    return {
      registerApiKey,
      registerMcpToken,
      registerSession,
      registerVisitorToken,
      resolveHeaders,
      revokeApiKey,
    };
  }),
);

/**
 * Live `AuthService` combining Better Auth verification with scoped API/MCP/visitor resolution.
 */
export const AuthServiceLive: Layer.Layer<AuthService, never, ServerConfig> = Layer.effect(
  AuthService,
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const betterAuthInstance = createPealBetterAuth(config);
    const memory = yield* Effect.provide(
      Effect.gen(function* () {
        const svc = yield* AuthService;

        return svc;
      }),
      AuthServiceMemory,
    );

    const resolveHeaders: AuthServiceShape["resolveHeaders"] = Effect.fn(function* (headers) {
      const fromMemory = yield* memory.resolveHeaders(headers).pipe(Effect.option);
      if (Option.isSome(fromMemory)) {
        return fromMemory.value;
      }

      const webHeaders = new globalThis.Headers();
      for (const [key, value] of Object.entries(headers)) {
        webHeaders.set(key, value);
      }

      const sessionResult = yield* Effect.tryPromise({
        catch: () => new NotSignedIn(),
        try: () => betterAuthInstance.api.getSession({ headers: webHeaders }),
      });

      if (sessionResult === null || sessionResult === undefined) {
        return yield* new NotSignedIn();
      }

      return person(UserId.make(sessionResult.user.id), false);
    });

    return {
      ...memory,
      resolveHeaders,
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
