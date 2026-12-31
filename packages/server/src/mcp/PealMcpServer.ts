import * as Domain from "@alchemy.run/domain";
import * as DomainAi from "@alchemy.run/domain/Ai";
import { PealApi, pealMcpExpose } from "@peal/domain";
import { McpProtocol, McpServer, Tool, Toolkit } from "effect/ai";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { INTERNAL_DOMAIN_SYNC_HEADER, RequestDomainSyncId } from "../http/DomainSync.ts";
import { stripTrailingSlashes } from "../shared/ServerHelpers.ts";
import { withErrorHints } from "./McpErrorHints.ts";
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

type McpCommand = Exclude<(typeof pealMcpExpose)[number], `${string}.get`>;

interface CommandHints {
  /** It takes something away that can't be brought back. */
  readonly destructive: boolean;
  /** The same call sent twice does no more than once, even when the second is refused. */
  readonly idempotent: boolean;
  /** It reaches people outside the workspace by itself. */
  readonly openWorld: boolean;
}

const commandHints: Readonly<Record<McpCommand, CommandHints>> = {
  CancelPost: { destructive: true, idempotent: true, openWorld: false },
  ConfigureQueueSlots: { destructive: false, idempotent: true, openWorld: false },
  CreatePost: { destructive: false, idempotent: true, openWorld: false },
  CreateReviewBatch: { destructive: false, idempotent: true, openWorld: false },
  MarkMediaReady: { destructive: false, idempotent: true, openWorld: false },
  ProposeAdChange: { destructive: false, idempotent: true, openWorld: false },
  ReserveMediaUpload: { destructive: false, idempotent: true, openWorld: false },
  SchedulePost: { destructive: false, idempotent: true, openWorld: true },
  SubmitPostForReview: { destructive: false, idempotent: true, openWorld: false },
  UpdatePost: { destructive: false, idempotent: true, openWorld: false },
};

const commandHintsByTool: ReadonlyMap<string, CommandHints> = new Map(
  Object.entries(commandHints).map(([name, hints]) => [
    DomainAi.toolName({ api: PealApi.apiName, name, operation: "send" }),
    hints,
  ]),
);

const describeTool = ([name, tool]: readonly [string, Tool.Any]): Tool.Any => {
  const hints = commandHintsByTool.get(name);
  if (hints === undefined) {
    return tool
      .setFailure(withErrorHints(tool.failureSchema, "Read"))
      .annotate(Tool.OpenWorld, false);
  }

  return tool
    .setFailure(withErrorHints(tool.failureSchema, "Command"))
    .annotate(Tool.Destructive, hints.destructive)
    .annotate(Tool.Idempotent, hints.idempotent)
    .annotate(Tool.OpenWorld, hints.openWorld);
};

const domainTools = DomainAi.toToolkit(PealApi, {
  expose: pealMcpExpose,
  headers: mcpRequestHeaders,
});

/**
 * Typed as if it held no tools: with `Tool.Any`, the layer would require `any`, and nothing would
 * check that its services are provided. `domainTools.layer` answers every tool.
 */
const describedTools: Toolkit.Toolkit<Record<never, Tool.Any>> = Toolkit.make(
  ...Object.entries(domainTools.toolkit.tools).map(describeTool),
);

/**
 * Domain-derived MCP tools layer with strong consistency so an agent's read tool
 * immediately observes writes it just committed.
 */
export const PealMcpToolsLayer = McpServer.toolkit(describedTools).pipe(
  Layer.provide(domainTools.layer),
  Layer.provide(Layer.succeed(Domain.DefaultConsistency, "strong")),
);

/**
 * `2025-03-26` lets one request carry any number of calls, which the request limits would count as
 * one. Later versions dropped batches, so a client sends each message on its own.
 */
const v2025_03_26WithoutBatches: typeof McpProtocol.v2025_03_26 = {
  ...McpProtocol.v2025_03_26,
  runtime: {
    ...McpProtocol.v2025_03_26.runtime,
    transport: {
      ...McpProtocol.v2025_03_26.runtime.transport,
      jsonRpc: { acceptsBatches: false },
    },
  },
};

/** Streamable HTTP MCP transport mounted at `/api/mcp`, for long-lived Node/Bun/Docker processes. */
export const PealMcpHttpLayer = PealMcpToolsLayer.pipe(
  Layer.provide(
    McpServer.layerHttp({
      allowSessionTermination: true,
      // The tools never change while the server runs, so there is nothing to subscribe to.
      allowSubscriptions: false,
      description: "Schedule social posts and propose ad changes in a Peal workspace.",
      instructions:
        "Read the workspace's connections before you write a post: its targets need their account ids. Every id you choose, such as postId, makes a call safe to send again. You can propose an ad change, but only an owner can approve it, in the Peal app. When a call fails, its hint says what to do next.",
      maxSessions: MAX_MCP_SESSIONS,
      name: "peal",
      path: MCP_RESOURCE_PATH,
      // A client that asks for a version Peal doesn't know is offered the first one.
      protocols: [
        McpProtocol.v2025_11_25,
        McpProtocol.v2025_06_18,
        v2025_03_26WithoutBatches,
        McpProtocol.v2024_11_05,
      ],
      version: "0.1.0",
      websiteUrl: "https://peal.social",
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
