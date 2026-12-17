import * as Schema from "effect/Schema";

/**
 * The three workspace roles in Peal V2:
 * - `owner`: full workspace control, billing, ad spend caps, ad change approval, erasure.
 * - `editor`: drafts posts, uploads media, proposes ad changes; cannot directly approve ad spend.
 * - `approver`: reviews and approves/rejects posts and views workspace analytics.
 */
export const WorkspaceRole = Schema.Literals(["owner", "editor", "approver"]).annotate({
  description: "A workspace member's role: owner, editor, or approver.",
  identifier: "WorkspaceRole",
});
export type WorkspaceRole = typeof WorkspaceRole.Type;

/**
 * Fine-grained scopes for API keys and OAuth 2.1 MCP clients.
 * Notice `workspace:write` intentionally does NOT imply `workspace:publish`,
 * and `ads:propose` can NEVER approve or execute paid ad spend directly.
 */
export const ApiScope = Schema.Literals([
  "workspace:read",
  "workspace:write",
  "workspace:publish",
  "ads:read",
  "ads:propose",
]).annotate({
  description:
    "Scoped permission granted to an API key or MCP OAuth token. Destructive billing and ad spend approvals remain human-only.",
  identifier: "ApiScope",
});
export type ApiScope = typeof ApiScope.Type;

export const allApiScopes: readonly ApiScope[] = [
  "workspace:read",
  "workspace:write",
  "workspace:publish",
  "ads:read",
  "ads:propose",
];

const rolePermissions: Readonly<Record<WorkspaceRole, ReadonlySet<string>>> = {
  approver: new Set(["workspace:read", "posts:review", "analytics:read", "ads:read"]),
  editor: new Set([
    "workspace:read",
    "workspace:write",
    "workspace:publish",
    "media:write",
    "analytics:read",
    "ads:read",
    "ads:propose",
  ]),
  owner: new Set([
    "workspace:read",
    "workspace:write",
    "workspace:publish",
    "workspace:manage",
    "connections:manage",
    "team:manage",
    "keys:manage",
    "webhooks:manage",
    "billing:manage",
    "media:write",
    "posts:review",
    "analytics:read",
    "ads:read",
    "ads:propose",
    "ads:approve",
    "ads:configureCaps",
  ]),
};

/** Checks whether a workspace role holds a named workspace capability. */
export const roleHasCapability = (role: WorkspaceRole, capability: string): boolean =>
  rolePermissions[role].has(capability);
