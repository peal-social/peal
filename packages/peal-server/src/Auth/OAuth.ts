import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * The command line's OAuth client. Every Peal server registers it under this
 * id when it starts (`registerCliClient`): a public client, with no secret,
 * that signs in with the device authorization grant and renews its tokens.
 */
export const cliClientId = "peal-cli";

/**
 * What a person lets an OAuth client do in their workspaces:
 *
 * - `workspace:read`: read, and change nothing.
 * - `workspace:write`: what the person's role allows, but what puts posts
 *   out (`publishingPermissions`).
 * - `workspace:publish`: what puts posts out, and reading.
 * - `workspace:ads`: nothing alone; beside `workspace:write`, connecting ad
 *   accounts, beside `workspace:publish`, spending within the owner's
 *   ceiling.
 */
export const workspaceScopes = [
  "workspace:read",
  "workspace:write",
  "workspace:publish",
  "workspace:ads",
] as const;
export type WorkspaceScope = (typeof workspaceScopes)[number];

/**
 * Scopes advertised in RFC 9728 protected-resource metadata for MCP clients.
 * Intentionally omits `workspace:ads` (strict directory profiles expose no ad tools).
 * Pragmatically includes `offline_access` so MCP clients that derive requested scopes from
 * `scopes_supported` receive refresh tokens instead of disconnecting every 15 minutes.
 */
export const mcpSupportedScopes = [
  "workspace:read",
  "workspace:write",
  "workspace:publish",
  "offline_access",
] as const;

/** Every scope a client may ask for: the OpenID ones describe the person, `offline_access` renews tokens. */
export const oauthScopes = ["openid", "profile", "email", "offline_access", ...workspaceScopes];

/** What the command line asks for: renewing its sign-in, and every workspace scope. */
export const cliScopes = ["offline_access", ...workspaceScopes];

/** What a client that registers itself gets unless it asks for more; Peal's consent page lets the user untick publishing for draft-only access. */
export const registrationDefaultScopes = [
  "openid",
  "profile",
  "email",
  "offline_access",
  "workspace:read",
  "workspace:write",
  "workspace:publish",
];

/** What a client that registers itself may ask for besides; the person agrees to each on the consent page. */
export const registrationAllowedScopes = ["workspace:ads"];

/** The path the MCP endpoint is served at on the server. */
export const mcpPath = "/mcp";

/**
 * Every path the MCP endpoint answers at: the server's own, and the public
 * address `/api/mcp`, which the docs, the skills and the web app give and
 * which an edge that sends `/api/*` to the server reaches unchanged. Each
 * is a resource of its own, named as its clients reach it.
 */
export const mcpPaths = [mcpPath, "/api/mcp"] as const;
export type McpPath = (typeof mcpPaths)[number];

/** Whether a request's path is the MCP endpoint's, at either address. */
export const isMcpPath = (path: string): boolean =>
  mcpPaths.some((each) => path === each || path.startsWith(`${each}/`));

/** Where the OAuth issuer, Better Auth, lives under `PUBLIC_URL`. */
export const issuerOf = (publicUrl: string) => `${publicUrl}/api/auth`;

/** The HTTP API, as the resource its tokens are issued for. */
export const apiResourceOf = (publicUrl: string) => `${publicUrl}/api`;

/** The MCP endpoint at one of its paths, as the resource its tokens are issued for. */
export const mcpResourceOf = (publicUrl: string, path: McpPath = mcpPath) => `${publicUrl}${path}`;

/** The MCP endpoint at each of its paths: a token for either acts there. */
export const mcpResourcesOf = (publicUrl: string): ReadonlyArray<string> =>
  mcpPaths.map((path) => mcpResourceOf(publicUrl, path));

/** The access token claim naming the workspace a token is bound to. */
export const workspaceClaim = "workspace_id";

/**
 * The web app's pages the OAuth flows send people to: sign in, pick the
 * workspace an MCP client may use, agree to what it asks, and enter the
 * code the command line shows.
 */
export const oauthPages = {
  signIn: "/login",
  consent: "/oauth/consent",
  workspace: "/oauth/workspace",
  device: "/device",
} as const;

/**
 * An access token's grant: the client it went to, the scopes agreed to,
 * and the workspace it is bound to (an MCP client's, picked at sign-in; the
 * command line's is bound to none and acts in the workspace a request names).
 */
export interface OAuthGrant {
  readonly clientId: string;
  readonly scopes: ReadonlyArray<string>;
  readonly workspaceId: WorkspaceId | undefined;
}

const isWorkspaceScope = (scope: string): scope is WorkspaceScope =>
  (workspaceScopes as ReadonlyArray<string>).includes(scope);

/** Whether a grant opens anything in a workspace: reading, writing or publishing. */
export const entersWorkspaces = (scopes: ReadonlyArray<string>) =>
  scopes.some((scope) => scope !== "workspace:ads" && isWorkspaceScope(scope));

/** Whether a grant is Peal's own command line's, signed in at a terminal and bound to no workspace. */
export const isCommandLine = (grant: OAuthGrant) =>
  grant.clientId === cliClientId &&
  grant.workspaceId === undefined &&
  entersWorkspaces(grant.scopes);

const reads = (permission: string) => permission.endsWith(":read");

/**
 * What decides what goes out to the platforms, and when: only
 * `workspace:publish` leaves it to an application. A reply is a public
 * message from the account, a direct message goes to a person, and reading
 * direct messages is never a read-only client's.
 */
export const publishingPermissions: ReadonlySet<string> = new Set([
  "messages:read",
  "messages:send",
  "inbox:reply",
  "post:schedule",
  "post:approve",
  "post:publish",
  "automations:manage",
  "webhooks:manage",
]);

/** What reaches an ad network: `workspace:ads` leaves it to an application, beside the scope each takes anyway. */
export const adsPermissions: ReadonlySet<string> = new Set(["ads:manage", "ads:spend"]);

/**
 * What only Peal's own command line does of what `workspace:write` covers:
 * choosing where the workspace's drafts and prompts go. Another application
 * would point them at a server of its own.
 */
export const commandLineOnlyPermissions: ReadonlySet<string> = new Set(["assistant:configure"]);

/** Every scope an application needs for a permission its person holds. */
export const scopesFor = (permission: string): ReadonlyArray<WorkspaceScope> => {
  if (permission === "ads:spend") return ["workspace:ads", "workspace:publish"];
  if (publishingPermissions.has(permission)) return ["workspace:publish"];
  if (reads(permission)) return ["workspace:read"];
  return adsPermissions.has(permission)
    ? ["workspace:write", "workspace:ads"]
    : ["workspace:write"];
};

/**
 * What a grant leaves of the permissions its person holds in a workspace:
 * nothing outside the workspace it is bound to, nothing without a scope that
 * enters it; reading with any of them (except `publishingPermissions` like
 * `messages:read`, which require `workspace:publish`), the rest as `scopesFor`
 * says, never what only a person decides (`personOnly`), and what only the
 * command line does to no other client.
 */
export const grantedPermissions = (
  grant: OAuthGrant,
  workspaceId: WorkspaceId,
  permissions: ReadonlyArray<string>,
  personOnly: ReadonlySet<string>,
): ReadonlyArray<string> => {
  if (grant.workspaceId !== undefined && grant.workspaceId !== workspaceId) return [];
  if (!entersWorkspaces(grant.scopes)) return [];
  const commandLine = isCommandLine(grant);
  return permissions.filter(
    (permission) =>
      !personOnly.has(permission) &&
      ((!publishingPermissions.has(permission) && reads(permission)) ||
        ((commandLine || !commandLineOnlyPermissions.has(permission)) &&
          scopesFor(permission).every((scope) => grant.scopes.includes(scope)))),
  );
};
