import * as Domain from "@alchemy.run/domain";
import * as DomainAi from "@alchemy.run/domain/Ai";
import { PealApi, pealMcpExpose } from "@peal/domain";
import { McpProtocol, McpServer } from "effect/ai";
import * as Layer from "effect/Layer";

/** Path of the Remote MCP protected resource. */
export const MCP_RESOURCE_PATH = "/api/mcp";

/** Root RFC 9728 metadata path, kept for clients that only probe the host-level URL. */
export const OAUTH_PROTECTED_RESOURCE_ROOT_PATH = "/.well-known/oauth-protected-resource";

/**
 * RFC 9728 §3.1 path-scoped metadata path for the `/api/mcp` resource: the well-known suffix is
 * inserted between the host and the resource path.
 */
export const OAUTH_PROTECTED_RESOURCE_MCP_PATH = `${OAUTH_PROTECTED_RESOURCE_ROOT_PATH}${MCP_RESOURCE_PATH}`;

const stripTrailingSlashes = (value: string): string => {
  let end = value.length;
  while (end > 0 && value.endsWith("/", end)) {
    end -= 1;
  }
  return end === value.length ? value : value.slice(0, end);
};

/** Absolute metadata URL advertised in the `/api/mcp` 401 `WWW-Authenticate` challenge. */
export const buildOAuthProtectedResourceMetadataUrl = (apiBaseUrl: string): string =>
  `${stripTrailingSlashes(apiBaseUrl)}${OAUTH_PROTECTED_RESOURCE_MCP_PATH}`;

/**
 * RFC 9728 OAuth 2.1 Protected Resource Metadata served at both
 * `/.well-known/oauth-protected-resource/api/mcp` and `/.well-known/oauth-protected-resource`
 * for Claude/Cursor MCP discovery.
 */
export interface OAuthProtectedResourceMetadata {
  readonly authorization_servers: readonly string[];
  readonly bearer_methods_supported: readonly ["header"];
  readonly resource: string;
  readonly scopes_supported: readonly string[];
}

export const buildOAuthProtectedResourceMetadata = (
  apiBaseUrl: string,
): OAuthProtectedResourceMetadata => {
  const base = stripTrailingSlashes(apiBaseUrl);

  return {
    authorization_servers: [base],
    bearer_methods_supported: ["header"],
    resource: `${base}${MCP_RESOURCE_PATH}`,
    scopes_supported: [
      "workspace:read",
      "workspace:write",
      "workspace:publish",
      "ads:read",
      "ads:propose",
    ],
  };
};

/**
 * Domain-derived MCP tools layer with strong consistency so an agent's read tool
 * immediately observes writes it just committed.
 */
export const PealMcpToolsLayer = DomainAi.toMcp(PealApi, {
  expose: pealMcpExpose,
}).pipe(Layer.provide(Layer.succeed(Domain.DefaultConsistency, "strong")));

/**
 * Streamable HTTP MCP transport mounted at `/api/mcp` (`v2025_11_25`
 * for long-lived Node/Bun/Docker processes).
 */
export const PealMcpHttpLayer = PealMcpToolsLayer.pipe(
  Layer.provide(
    McpServer.layerHttp({
      name: "peal",
      path: MCP_RESOURCE_PATH,
      protocols: [McpProtocol.v2025_11_25],
      version: "2.0.0",
    }),
  ),
);
