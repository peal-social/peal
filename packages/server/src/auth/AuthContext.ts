import type { Actor, NotSignedIn } from "@peal/domain";
import type { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import type { ApiScope, WorkspaceRole } from "@peal/shared/Roles";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import type * as Result from "effect/Result";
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

export interface AuthServiceShape {
  readonly internalSystemHeaders: (workerName: string) => Effect.Effect<Headers.Headers>;
  readonly registerApiKey: (record: ApiKeyRecord) => Effect.Effect<void>;
  readonly registerMcpToken: (record: McpTokenRecord) => Effect.Effect<void>;
  readonly registerSession: (record: SessionRecord) => Effect.Effect<void>;
  readonly registerVisitorToken: (record: VisitorTokenRecord) => Effect.Effect<void>;
  readonly resolveHeaders: (headers: Headers.Headers) => Effect.Effect<Actor, NotSignedIn>;
  readonly revokeApiKey: (
    workspaceId: WorkspaceId,
    apiKeyId: ApiKeyId,
  ) => Effect.Effect<void, OperationalStoreError>;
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
 * and developer logging resolve credentials at most once per request with zero cross-request caching.
 */
export const RequestAuthMemo = Context.Reference<
  Map<string, Result.Result<Actor, NotSignedIn>> | undefined
>("Peal/RequestAuthMemo", {
  defaultValue: () => undefined,
});
