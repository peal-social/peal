import * as Domain from "@alchemy.run/domain";
import * as DomainAi from "@alchemy.run/domain/Ai";
import { PealApi, pealMcpExpose } from "@peal/domain";
import { McpProtocol, McpServer } from "effect/ai";
import * as Layer from "effect/Layer";

/**
 * RFC 9728 OAuth 2.1 Protected Resource Metadata served at
 * `/.well-known/oauth-protected-resource` for Claude/Cursor MCP discovery.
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
  const base = apiBaseUrl.replace(/\/+$/u, "");

  return {
    authorization_servers: [base],
    bearer_methods_supported: ["header"],
    resource: `${base}/api/mcp`,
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
 * Canonical list of MCP tool names exposed by `DomainAi.toMcp(PealApi, { expose: pealMcpExpose })`.
 * Human-owner-only ad approval/rollback and destructive commands are structurally excluded.
 */
export const pealMcpToolkit = DomainAi.toToolkit(PealApi, {
  expose: pealMcpExpose,
});

/**
 * Domain-derived MCP tools layer with strong consistency so an agent's read tool
 * immediately observes writes it just committed.
 */
export const PealMcpToolsLayer = DomainAi.toMcp(PealApi, {
  expose: pealMcpExpose,
}).pipe(Layer.provide(Layer.succeed(Domain.DefaultConsistency, "strong")));

/**
 * Streamable HTTP MCP transport mounted at `/api/mcp` (default stateful `v2025_11_25`
 * for long-lived Node/Bun/Docker processes, or request-scoped `v2026_07_28` for Workers).
 */
export const PealMcpHttpLayer = PealMcpToolsLayer.pipe(
  Layer.provide(
    McpServer.layerHttp({
      name: "peal",
      path: "/api/mcp",
      protocols: [McpProtocol.v2025_11_25],
      version: "2.0.0",
    }),
  ),
);

export const PealMcpWorkerLayer = PealMcpToolsLayer.pipe(
  Layer.provide(
    McpServer.layerHttpRequestScoped({
      name: "peal",
      path: "/api/mcp",
      protocols: [McpProtocol.v2026_07_28],
      version: "2.0.0",
    }),
  ),
);
