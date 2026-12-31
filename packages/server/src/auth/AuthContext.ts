import type { Actor, NotSignedIn, SignInCheckUnavailable } from "@peal/domain";
import type { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import type { ApiScope, WorkspaceRole } from "@peal/shared/Roles";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import type { TrustedProxyHeader } from "../config/ServerConfig.ts";
import type { OperationalStoreError } from "../db/OperationalStore.ts";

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

/** Why a request has no caller: it isn't signed in, or Peal couldn't check whether it is. */
export type AuthFailure = NotSignedIn | SignInCheckUnavailable;

export interface AuthServiceShape {
  readonly internalSystemHeaders: (workerName: string) => Effect.Effect<Headers.Headers>;
  readonly registerApiKey: (record: ApiKeyRecord) => Effect.Effect<void>;
  readonly registerMcpToken: (record: McpTokenRecord) => Effect.Effect<void>;
  readonly registerSession: (record: SessionRecord) => Effect.Effect<void>;
  readonly registerVisitorToken: (record: VisitorTokenRecord) => Effect.Effect<void>;
  readonly resolveHeaders: (headers: Headers.Headers) => Effect.Effect<Actor, AuthFailure>;
  readonly revokeApiKey: (
    workspaceId: WorkspaceId,
    apiKeyId: ApiKeyId,
  ) => Effect.Effect<void, OperationalStoreError>;
  /** The header that says where a caller without credentials is, for the limits they count under. */
  readonly trustedProxyHeader: TrustedProxyHeader;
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
 * Per-HTTP-request authentication resolution memo. Provided fresh by HTTP middleware
 * for the duration of a single request so middleware, RPC `SessionLive`, `DomainSync`,
 * and developer logging share one answer with zero cross-request caching. A request that is counted
 * (`RequestLimits.ts`) looks its caller up before it waits, and forgets the answer when its turn comes.
 */
export const RequestAuthMemo = Context.Reference<
  Map<string, Effect.Effect<Actor, AuthFailure>> | undefined
>("Peal/RequestAuthMemo", {
  defaultValue: () => undefined,
});

const authMemoKey = (headers: Headers.Headers): string =>
  `${headers["x-peal-internal-system-token"] ?? ""}\0${headers["x-peal-internal-system-name"] ?? ""}\0${headers["authorization"] ?? ""}\0${headers["x-peal-workspace-id"] ?? ""}\0${headers["x-peal-review-token"] ?? ""}\0${headers["x-peal-connect-token"] ?? ""}\0${headers["cookie"] ?? ""}`;

/** `resolve`, answered from the request's memo when it can be. */
export const resolveOncePerTurn = (
  resolve: AuthServiceShape["resolveHeaders"],
): AuthServiceShape["resolveHeaders"] =>
  Effect.fn(function* (headers) {
    const memo = yield* RequestAuthMemo;
    if (memo === undefined) {
      return yield* resolve(headers);
    }

    const key = authMemoKey(headers);
    const cached = memo.get(key) ?? (yield* Effect.cached(resolve(headers)));
    memo.set(key, cached);

    return yield* cached;
  });
