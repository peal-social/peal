import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { ApiScope, WorkspaceRole } from "@peal/shared/Roles";
import * as Schema from "effect/Schema";

/** Credential backing a request. Distinguishes human browser sessions from API/MCP tokens. */
export const Credential = Schema.Union([
  Schema.TaggedStruct("Session", {
    secondFactor: Schema.Boolean,
  }),
  Schema.TaggedStruct("ApiKey", {
    apiKeyId: ApiKeyId,
    scopes: Schema.Array(ApiScope),
  }),
  Schema.TaggedStruct("OAuthMcp", {
    clientId: Schema.NonEmptyString,
    scopes: Schema.Array(ApiScope),
  }),
]);
export type Credential = typeof Credential.Type;

/**
 * Authenticated caller provided by `Session` middleware as `CurrentActor`:
 * - `Member`: signed-in member or scoped API/MCP credential acting in one workspace.
 * - `Person`: signed-in human acting outside a workspace (creating a workspace, listing theirs).
 * - `Visitor`: unauthenticated external reviewer or client using a capability token (`/review/:token` or `/connect/:token`).
 * - `System`: internal server process (cron, webhook worker, token refresh, Stripe sync).
 */
export const Actor = Schema.Union([
  Schema.TaggedStruct("Member", {
    role: WorkspaceRole,
    userId: UserId,
    via: Credential,
    workspaceId: WorkspaceId,
  }),
  Schema.TaggedStruct("Person", {
    userId: UserId,
    via: Schema.TaggedStruct("Session", { secondFactor: Schema.Boolean }),
  }),
  Schema.TaggedStruct("Visitor", {
    tokenDigest: Schema.NonEmptyString,
  }),
  Schema.TaggedStruct("System", {
    name: Schema.NonEmptyString,
  }),
]);
export type Actor = typeof Actor.Type;

export type MemberActor = Extract<Actor, { readonly _tag: "Member" }>;
export type PersonActor = Extract<Actor, { readonly _tag: "Person" }>;

export const humanMember = (
  workspaceId: WorkspaceId,
  userId: UserId,
  role: WorkspaceRole,
  secondFactor = false,
): MemberActor => ({
  _tag: "Member",
  role,
  userId,
  via: { _tag: "Session", secondFactor },
  workspaceId,
});

export const apiKeyMember = (
  workspaceId: WorkspaceId,
  userId: UserId,
  role: WorkspaceRole,
  apiKeyId: ApiKeyId,
  scopes: readonly ApiScope[],
): MemberActor => ({
  _tag: "Member",
  role,
  userId,
  via: { _tag: "ApiKey", apiKeyId, scopes },
  workspaceId,
});

export const mcpMember = (
  workspaceId: WorkspaceId,
  userId: UserId,
  role: WorkspaceRole,
  clientId: string,
  scopes: readonly ApiScope[],
): MemberActor => ({
  _tag: "Member",
  role,
  userId,
  via: { _tag: "OAuthMcp", clientId, scopes },
  workspaceId,
});

export const person = (userId: UserId, secondFactor = false): PersonActor => ({
  _tag: "Person",
  userId,
  via: { _tag: "Session", secondFactor },
});

export const visitor = (tokenDigest: string): Actor => ({
  _tag: "Visitor",
  tokenDigest,
});

export const system = (name: string): Actor => ({
  _tag: "System",
  name,
});
