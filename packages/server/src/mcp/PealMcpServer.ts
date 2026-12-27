import * as Domain from "@alchemy.run/domain";
import * as DomainAi from "@alchemy.run/domain/Ai";
import { PealApi, pealMcpExpose } from "@peal/domain";
import { McpProtocol, McpServer } from "effect/ai";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { INTERNAL_DOMAIN_SYNC_HEADER, RequestDomainSyncId } from "../http/DomainSync.ts";
import { stripTrailingSlashes } from "../shared/ServerHelpers.ts";
import { MAX_MCP_SESSIONS } from "./McpSessions.ts";

/** Path of the Remote MCP protected resource. */
export const MCP_RESOURCE_PATH = "/api/mcp";

/** Root RFC 9728 metadata path, kept for clients that only probe the host-level URL. */
export const OAUTH_PROTECTED_RESOURCE_ROOT_PATH = "/.well-known/oauth-protected-resource";

/**
 * RFC 9728 §3.1 path-scoped metadata path for the `/api/mcp` resource: the well-known suffix is
 * inserted between the host and the resource path.
 */
export const OAUTH_PROTECTED_RESOURCE_MCP_PATH = `${OAUTH_PROTECTED_RESOURCE_ROOT_PATH}${MCP_RESOURCE_PATH}`;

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

const mcpRequestHeaders = Effect.gen(function* () {
  const maybeReq = yield* Effect.serviceOption(HttpServerRequest);
  const baseHeaders = Option.isSome(maybeReq) ? maybeReq.value.headers : Headers.empty;
  const cleaned = Headers.remove(baseHeaders, INTERNAL_DOMAIN_SYNC_HEADER);
  const syncId = yield* RequestDomainSyncId;

  return syncId !== undefined ? Headers.set(cleaned, INTERNAL_DOMAIN_SYNC_HEADER, syncId) : cleaned;
});

/**
 * Domain-derived MCP tools layer with strong consistency so an agent's read tool
 * immediately observes writes it just committed.
 */
export const PealMcpToolsLayer = DomainAi.toMcp(PealApi, {
  expose: pealMcpExpose,
  headers: mcpRequestHeaders,
}).pipe(Layer.provide(Layer.succeed(Domain.DefaultConsistency, "strong")));

/**
 * Streamable HTTP MCP transport mounted at `/api/mcp` (`v2025_11_25`
 * for long-lived Node/Bun/Docker processes).
 */
export const PealMcpHttpLayer = PealMcpToolsLayer.pipe(
  Layer.provide(
    McpServer.layerHttp({
      allowSessionTermination: true,
      maxSessions: MAX_MCP_SESSIONS,
      name: "peal",
      path: MCP_RESOURCE_PATH,
      protocols: [McpProtocol.v2025_11_25],
      version: "2.0.0",
    }),
  ),
);

export interface CompactAnalyticsSummary {
  readonly organicPostsCount: number;
  readonly organicViewsTotal: number | null;
  readonly paidCampaignsCount: number;
  readonly paidSpendMinorUnitsTotal: number | null;
  readonly strictSeparationInvariant: "organic_and_paid_never_blended";
}

/**
 * Produces a token-efficient compact analytics summary for MCP clients while preserving
 * strict organic/paid separation and never coercing missing (`null`) metrics to `0`.
 */
export const formatMcpCompactAnalytics = (input: {
  readonly organicPosts: ReadonlyArray<{ readonly views: number | null }>;
  readonly paidCampaigns: ReadonlyArray<{ readonly spendMinorUnits: number }> | null;
}): CompactAnalyticsSummary => {
  let organicViewsTotal: number | null = null;
  for (const post of input.organicPosts) {
    if (post.views !== null) {
      organicViewsTotal = (organicViewsTotal ?? 0) + post.views;
    }
  }

  let paidSpendMinorUnitsTotal: number | null = null;
  if (input.paidCampaigns !== null) {
    paidSpendMinorUnitsTotal = 0;
    for (const row of input.paidCampaigns) {
      paidSpendMinorUnitsTotal += row.spendMinorUnits;
    }
  }

  return {
    organicPostsCount: input.organicPosts.length,
    organicViewsTotal,
    paidCampaignsCount: input.paidCampaigns?.length ?? 0,
    paidSpendMinorUnitsTotal,
    strictSeparationInvariant: "organic_and_paid_never_blended",
  };
};

export interface McpErrorHint {
  readonly code: string;
  readonly hint: string;
  readonly isError: true;
  readonly retryable: boolean;
}

/**
 * Formats structured MCP `isError: true` hints so agents self-recover cleanly
 * without guessing or attempting forbidden human-only actions.
 */
export const formatMcpErrorHint = (code: string, message: string): McpErrorHint => {
  if (code === "HUMAN_SESSION_REQUIRED") {
    return {
      code,
      hint: `${message} Surface the Change Sheet or approval URL to a human workspace owner instead of retrying via MCP.`,
      isError: true,
      retryable: false,
    };
  }
  if (code === "RATE_LIMITED") {
    return {
      code,
      hint: `${message} Respect Retry-After before re-issuing this MCP call.`,
      isError: true,
      retryable: true,
    };
  }

  return {
    code,
    hint: message,
    isError: true,
    retryable: code === "UPSTREAM_UNAVAILABLE",
  };
};
