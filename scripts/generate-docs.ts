import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import * as Schema from "effect/Schema";

import {
  pealHttpExpose,
  pealMcpExpose,
} from "../packages/domain/src/Apis.api.ts";
import { allSocialPlatforms } from "../packages/shared/src/Platforms.ts";
import { planRateCard, xApiCostCents } from "../packages/shared/src/Pricing.ts";

export interface GeneratedDoc {
  readonly content: string;
  readonly relativePath: string;
}

interface EnvVarMeta {
  readonly defaultDisplay: string;
  readonly purpose: string;
  readonly requiredDisplay: string;
  readonly section: "core" | "oauth" | "storage" | "integrations";
}

const envVarEntries: readonly (readonly [string, EnvVarMeta])[] = [
  [
    "BETTER_AUTH_SECRET",
    {
      defaultDisplay: "_(dev-only fallback)_",
      purpose:
        "32+ character secret signing Better Auth human sessions and CSRF tokens. Always generate a unique secret in production.",
      requiredDisplay: "Yes",
      section: "core",
    },
  ],
  [
    "DATABASE_URL",
    {
      defaultDisplay: "_(in-memory dev)_",
      purpose:
        "PostgreSQL 18 connection string (for example, `postgres://peal:peal@postgres:5432/peal`).",
      requiredDisplay: "Yes",
      section: "core",
    },
  ],
  [
    "GITHUB_CLIENT_ID",
    {
      defaultDisplay: "—",
      purpose: "GitHub OAuth app client ID for human sign-in.",
      requiredDisplay: "No",
      section: "oauth",
    },
  ],
  [
    "GITHUB_CLIENT_SECRET",
    {
      defaultDisplay: "—",
      purpose: "GitHub OAuth app client secret (redacted).",
      requiredDisplay: "No",
      section: "oauth",
    },
  ],
  [
    "GOOGLE_CLIENT_ID",
    {
      defaultDisplay: "—",
      purpose: "Google OAuth client ID for human sign-in.",
      requiredDisplay: "No",
      section: "oauth",
    },
  ],
  [
    "GOOGLE_CLIENT_SECRET",
    {
      defaultDisplay: "—",
      purpose: "Google OAuth client secret (redacted).",
      requiredDisplay: "No",
      section: "oauth",
    },
  ],
  [
    "HOST",
    {
      defaultDisplay: "`127.0.0.1` (`0.0.0.0` in Docker)",
      purpose:
        "Network interface bound by `@peal/server` (`127.0.0.1` for local dev, `0.0.0.0` inside Docker containers).",
      requiredDisplay: "No",
      section: "core",
    },
  ],
  [
    "PEAL_API_URL",
    {
      defaultDisplay: "`http://localhost:4000`",
      purpose:
        "Public API origin used in RFC 9728 OAuth 2.1 MCP discovery, OAuth callbacks, and OpenAPI server metadata.",
      requiredDisplay: "Yes",
      section: "core",
    },
  ],
  [
    "PEAL_APP_DIST_DIR",
    {
      defaultDisplay: "— (`/app/packages/app/dist` in Docker)",
      purpose:
        "Optional directory of pre-built `@peal/app` static assets served directly by `@peal/server` (enables 2-container Docker Compose self-hosting).",
      requiredDisplay: "No",
      section: "core",
    },
  ],
  [
    "PEAL_APP_URL",
    {
      defaultDisplay: "`http://localhost:5173`",
      purpose:
        "Public web application origin used in transactional email links and `/review/:token` shares.",
      requiredDisplay: "Yes",
      section: "core",
    },
  ],
  [
    "PEAL_BILLING_ENABLED",
    {
      defaultDisplay: "`false`",
      purpose:
        "Set `false` for AGPL-3.0 self-hosting (unlimited entitlements, no Stripe dependency); set `true` on Peal Cloud.",
      requiredDisplay: "No",
      section: "core",
    },
  ],
  [
    "PEAL_EMAIL_FROM",
    {
      defaultDisplay: "`Peal <no-reply@peal.social>`",
      purpose:
        "Sender address for transactional invite, review, and token-expiry emails.",
      requiredDisplay: "No",
      section: "core",
    },
  ],
  [
    "PEAL_ENCRYPTION_KEY",
    {
      defaultDisplay: "_(dev-only fallback)_",
      purpose:
        "32+ character master key encrypting OAuth refresh tokens and API credentials at rest.",
      requiredDisplay: "Yes",
      section: "core",
    },
  ],
  [
    "PORT",
    {
      defaultDisplay: "`4000` (`3001` in Docker)",
      purpose: "HTTP port bound by the Peal server container.",
      requiredDisplay: "No",
      section: "core",
    },
  ],
  [
    "POSTHOG_API_KEY",
    {
      defaultDisplay: "—",
      purpose:
        "Server-side PostHog API key for funnel events and GDPR person erasure on workspace deletion.",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "POSTHOG_HOST",
    {
      defaultDisplay: "`https://us.posthog.com`",
      purpose:
        "Upstream PostHog ingest host (browser traffic uses the first-party `/pulse/site/e/` relay).",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "POSTHOG_PROJECT_ID",
    {
      defaultDisplay: "—",
      purpose:
        "PostHog project ID targeted during 1-click GDPR person erasure.",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "POSTHOG_PUBLIC_KEY",
    {
      defaultDisplay: "—",
      purpose:
        "Public PostHog browser token injected when product analytics is enabled.",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "RESEND_API_KEY",
    {
      defaultDisplay: "—",
      purpose:
        "Resend API key used by `@distilled.cloud/resend` for invites and proactive 7-day/3-day OAuth expiry alerts.",
      requiredDisplay: "No",
      section: "integrations",
    },
  ],
  [
    "S3_ACCESS_KEY_ID",
    {
      defaultDisplay: "—",
      purpose: "S3 access key ID (redacted).",
      requiredDisplay: "Yes (for media)",
      section: "storage",
    },
  ],
  [
    "S3_BUCKET",
    {
      defaultDisplay: "`peal-media`",
      purpose:
        "Bucket storing original-byte images, videos, and LinkedIn PDF carousels.",
      requiredDisplay: "No",
      section: "storage",
    },
  ],
  [
    "S3_ENDPOINT",
    {
      defaultDisplay: "—",
      purpose: "Custom S3-compatible endpoint URL for SigV4 presigned uploads.",
      requiredDisplay: "Yes (for R2/MinIO)",
      section: "storage",
    },
  ],
  [
    "S3_PUBLIC_BASE_URL",
    {
      defaultDisplay: "—",
      purpose:
        "Public CDN/bucket URL used by social networks when fetching uploaded assets.",
      requiredDisplay: "Yes (for media)",
      section: "storage",
    },
  ],
  [
    "S3_REGION",
    {
      defaultDisplay: "`auto`",
      purpose: "S3 region or `auto` for Cloudflare R2.",
      requiredDisplay: "No",
      section: "storage",
    },
  ],
  [
    "S3_SECRET_ACCESS_KEY",
    {
      defaultDisplay: "—",
      purpose: "S3 secret access key (redacted).",
      requiredDisplay: "Yes (for media)",
      section: "storage",
    },
  ],
  [
    "STRIPE_API_KEY",
    {
      defaultDisplay: "—",
      purpose:
        "Stripe secret key for flat USD plans (`$29 / $49 / $99`), 1-click cancel, and card removal.",
      requiredDisplay: "Only if `PEAL_BILLING_ENABLED=true`",
      section: "integrations",
    },
  ],
  [
    "STRIPE_WEBHOOK_SECRET",
    {
      defaultDisplay: "—",
      purpose: "Stripe webhook signing secret for subscription lifecycle sync.",
      requiredDisplay: "Only if `PEAL_BILLING_ENABLED=true`",
      section: "integrations",
    },
  ],
];

const envVarCatalog = new Map<string, EnvVarMeta>(envVarEntries);

const humanOnlyCommands = [
  "ApproveAdChange",
  "RejectAdChange",
  "RollbackAdChange",
  "ConfigureAdAccountWrites",
  "CancelSubscription",
  "RemovePaymentMethod",
  "EraseWorkspace",
] as const;

const OpenApiSummarySchema = Schema.fromJsonString(
  Schema.Struct({
    paths: Schema.Record(
      Schema.String,
      Schema.Struct({
        get: Schema.optional(
          Schema.Struct({
            summary: Schema.optional(Schema.String),
            "x-fern-sdk-group-name": Schema.optional(Schema.String),
            "x-fern-sdk-method-name": Schema.optional(Schema.String),
            "x-fern-streaming": Schema.optional(Schema.Json),
          })
        ),
        post: Schema.optional(
          Schema.Struct({
            summary: Schema.optional(Schema.String),
            "x-fern-sdk-group-name": Schema.optional(Schema.String),
            "x-fern-sdk-method-name": Schema.optional(Schema.String),
            "x-fern-streaming": Schema.optional(Schema.Json),
          })
        ),
      })
    ),
  })
);

const extractServerEnvVars = (rootDir: string): readonly string[] => {
  const source = readFileSync(
    path.join(rootDir, "packages/server/src/config/ServerConfig.ts"),
    "utf-8"
  );

  const matches = [
    ...source.matchAll(
      /Config\.(?:String|Int|Boolean|Redacted)\("(?<varName>[A-Z0-9_]+)"\)/gu
    ),
  ];

  const vars = [
    ...new Set(matches.map((match) => match.groups?.["varName"] ?? "")),
  ].filter((name) => name.length > 0);

  for (const name of vars) {
    if (!envVarCatalog.has(name)) {
      throw new Error(
        `ServerConfig.ts declares ${name}, which is missing from envVarCatalog in scripts/generate-docs.ts`
      );
    }
  }

  for (const documented of envVarCatalog.keys()) {
    if (!vars.includes(documented)) {
      throw new Error(
        `envVarCatalog in scripts/generate-docs.ts documents stale variable ${documented} not present in ServerConfig.ts`
      );
    }
  }

  return vars;
};

const renderEnvTable = (
  vars: readonly string[],
  section: EnvVarMeta["section"],
  requiredHeader: string
): string => {
  const rows = vars
    .filter((name) => envVarCatalog.get(name)?.section === section)
    .toSorted((left, right) => left.localeCompare(right))
    .map((name) => {
      const meta = envVarCatalog.get(name);

      if (meta === undefined) {
        throw new Error(`Missing metadata for ${name}`);
      }

      return `| \`${name}\` | ${meta.requiredDisplay} | ${meta.defaultDisplay} | ${meta.purpose} |`;
    });

  return [
    `| Variable | ${requiredHeader} | Default | Purpose |`,
    "| --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
};

const buildEnvironmentVariablesMdx = (rootDir: string): string => {
  const vars = extractServerEnvVars(rootDir);

  return `---
layout: ../../layouts/docs-layout.astro
title: Environment Variables
description: Canonical code-derived reference for every environment variable read by Peal V2 server, CLI, and SDKs.
---

{/* GENERATED BY scripts/generate-docs.ts — DO NOT EDIT DIRECTLY; RUN bun run docs:generate */}

# Environment Variables

Peal keeps self-hosting clean with zero root \`.env.example\` clutter. Every environment variable below (${String(vars.length)} server variables) is generated directly from \`packages/server/src/config/ServerConfig.ts\` and enforced against drift in CI.

## Core Runtime & Security

${renderEnvTable(vars, "core", "Required in Prod")}

## Human Sign-In OAuth Providers (Optional)

${renderEnvTable(vars, "oauth", "Required")}

## Media Storage (S3 / Cloudflare R2 — Zero Re-Compression)

${renderEnvTable(vars, "storage", "Required for Uploads")}

## Transactional Email, Billing & Telemetry (Optional for Self-Host)

${renderEnvTable(vars, "integrations", "Required")}

## CLI & SDK Client Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| \`PEAL_API_KEY\` | — | Scoped API key automatically read by \`@peal-social/sdk\` (TypeScript), \`peal-social\` (Python), and \`@peal-social/cli\`. |
| \`PEAL_API_URL\` | \`https://api.peal.social\` | Overrides the API target for \`@peal-social/cli\` when talking to a self-hosted instance. |
| \`PEAL_BASE_URL\` | \`https://api.peal.social\` | Overrides the base URL in \`PealClient\` (TypeScript) and \`Peal\` / \`AsyncPeal\` (Python) SDK wrappers when self-hosting. |
`;
};

const mcpToolNameOf = (entry: string): string => {
  if (entry.endsWith(".get")) {
    return `Peal_${entry.slice(0, -4)}_get`;
  }

  return `Peal_${entry}_send`;
};

const formatMcpGroups = () => {
  const toolNames = pealMcpExpose.map(mcpToolNameOf);
  const reads = toolNames.filter((name) => name.endsWith("_get"));

  const adsTools = toolNames.filter(
    (name) =>
      name.includes("AdChange") ||
      name.includes("OrganicPostMetrics") ||
      name.includes("PaidCampaignSnapshot")
  );

  const publishingTools = toolNames.filter(
    (name) => !reads.includes(name) && !adsTools.includes(name)
  );

  const exposedSet = new Set<string>(pealMcpExpose);

  for (const sensitive of humanOnlyCommands) {
    if (exposedSet.has(sensitive)) {
      throw new Error(
        `Safety violation: human-only command ${sensitive} must never appear in pealMcpExpose`
      );
    }
  }

  return { adsTools, publishingTools, reads, total: toolNames.length };
};

const buildMcpMdx = (): string => {
  const { adsTools, publishingTools, reads, total } = formatMcpGroups();
  const freeMonthly = planRateCard.free.monthlyPriceUsdCents / 100;

  return `---
layout: ../../layouts/docs-layout.astro
title: Remote MCP Server
description: Connect Claude Desktop, Cursor, or any MCP client to Peal over Streamable HTTP with RFC 9728 OAuth 2.1 discovery and structural ad-safety invariants.
---

{/* GENERATED BY scripts/generate-docs.ts — DO NOT EDIT DIRECTLY; RUN bun run docs:generate */}

# Remote MCP Server

Peal includes a first-party **Streamable HTTP Remote MCP server** at \`/api/mcp\` on every plan—including Free (\`$${String(freeMonthly)}/mo\`) and AGPL-3.0 self-hosting. It is generated directly from \`@peal/domain\` via \`@alchemy.run/domain/Ai\`, guaranteeing zero drift between domain rules and AI agent tools.

## Connect Claude Desktop or Cursor

Add Peal to your MCP client configuration:

\`\`\`json
{
  "mcpServers": {
    "peal": {
      "type": "http",
      "url": "https://app.peal.social/api/mcp"
    }
  }
}
\`\`\`

Peal publishes RFC 9728 Protected Resource Metadata at \`/.well-known/oauth-protected-resource\` so OAuth 2.1 MCP clients discover authorization endpoints and scopes (\`workspace:read\`, \`workspace:write\`, \`ads:read\`, \`ads:propose\`) automatically. You can also authenticate with a scoped \`Authorization: Bearer <PEAL_API_KEY>\` header.

## Curated ${String(total)}-Tool Surface

Every MCP tool maps 1:1 to an explicitly allowlisted command or view on \`PealApi\` (\`pealMcpExpose\` in \`packages/domain/src/Apis.api.ts\`):

- **Workspace & Reads (${String(reads.length)}):** ${reads.map((name) => `\`${name}\``).join(", ")}
- **Media, Publishing, Connections & Reviews (${String(publishingTools.length)}):** ${publishingTools.map((name) => `\`${name}\``).join(", ")}
- **Analytics Ingestion & Safety-First Ads (${String(adsTools.length)}):** ${adsTools.map((name) => `\`${name}\``).join(", ")}

## Structural Safety Invariants (What Agents Cannot Do)

The following ${String(humanOnlyCommands.length)} sensitive mutations are **structurally omitted** from \`pealMcpExpose\` AND additionally rejected with HTTP \`403 HumanSessionRequired\` on the HTTP API if called with an API key:

${humanOnlyCommands.map((cmd) => `- \`${cmd}\``).join("\n")}

AI agents can inspect live performance and draft fully reasoned **Change Sheet proposals** (\`Peal_ProposeAdChange_send\`), while real ad spend mutations always require an authenticated human workspace owner.
`;
};

const buildSkillMd = (): string => {
  const { adsTools, publishingTools, reads, total } = formatMcpGroups();
  const linkCost = (xApiCostCents.linkPost / 100).toFixed(2);
  const platformCount = allSocialPlatforms.length;

  return `---
name: peal
description: Schedule social posts across ${String(platformCount)} networks, manage client review batches, and inspect or propose Meta & Google Ads Change Sheets via Peal's Domain-derived Remote MCP server and CLI.
---

<!-- GENERATED BY scripts/generate-docs.ts — DO NOT EDIT DIRECTLY; RUN bun run docs:generate -->

# Peal Agent Skill

Peal is an open-source social media scheduling (LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, Bluesky) and Meta/Google Ads control plane. Its HTTP API (${String(pealHttpExpose.length)} endpoints), CLI, and Remote MCP server (${String(total)} tools) are all derived directly from \`@peal/domain\` via \`@alchemy.run/domain/{Http,Cli,Ai}\`.

## Remote MCP Endpoint (Streamable HTTP)

Connect your MCP client (Claude Desktop, Cursor, or custom agent) to:

\`\`\`json
{
  "mcpServers": {
    "peal": {
      "type": "http",
      "url": "https://app.peal.social/api/mcp"
    }
  }
}
\`\`\`

OAuth 2.1 Protected Resource Metadata is published at \`/.well-known/oauth-protected-resource\`. All ${String(total)} curated MCP tools are included on every plan (including Free \`$0/mo\` and AGPL self-hosted \`$0\`).

### Exposed MCP Tools (\`Peal_<Call>_<op>\`)

- **Workspace & Reads (${String(reads.length)}):** ${reads.map((name) => `\`${name}\``).join(", ")}
- **Social Publishing, Media, Connections & Reviews (${String(publishingTools.length)}):** ${publishingTools.map((name) => `\`${name}\``).join(", ")}
- **Paid Ads Propose-Only & Analytics (${String(adsTools.length)}):** ${adsTools.map((name) => `\`${name}\``).join(", ")}

## Hard Safety Rules for AI Agents

1. **Ads are read-only + Change Sheet proposals only:** ${humanOnlyCommands.map((cmd) => `\`Peal_${cmd}_send\``).join(", ")} are structurally omitted from the MCP server. Always propose ad mutations with a clear \`rationale\`, \`currentValue\`, \`proposedValue\`, and spend delta for a human owner to approve in the Peal UI.
2. **Never blend organic and paid metrics:** Organic metrics (\`Peal\` / \`Native\`) and paid campaign rows (\`attributionWindow\`, \`conversionAction\`) are kept strictly separate.
3. **X API \`$${linkCost}\` link guardrail:** Before putting an outbound URL in an X post body, warn the user about the \`$${linkCost}\` X API link surcharge or place the link in a thread self-reply.
4. **TikTok delivery:** Prefer Draft / Inbox mode when human sound/caption polish is desired; Direct Posts are verified publicly live 5 minutes after publishing.

## CLI (\`@peal-social/cli\`)

Every command and read view is generated directly from \`PealApi\` via \`@alchemy.run/domain/Cli\`:

\`\`\`sh
export PEAL_API_URL="https://app.peal.social"
export PEAL_API_KEY="peal_live_..."

peal workspace-connections get --key ws_northstar
peal create-post --json '{"workspaceId":"ws_northstar","postId":"post_1","idempotencyKey":"k1","parts":[{"text":"Hello","mediaIds":[]}],"targets":[{"targetId":"t1","socialAccountId":"conn_li","platform":"linkedin"}]}'
peal workspace-posts get --key ws_northstar
peal workspace-ads get --key ws_northstar
\`\`\`
`;
};

const buildSdkAndApiMdx = (rootDir: string): string => {
  const openApiRaw = readFileSync(
    path.join(rootDir, "fern/openapi/openapi.json"),
    "utf-8"
  );

  const spec = Schema.decodeSync(OpenApiSummarySchema)(openApiRaw);
  const grouped = new Map<string, string[]>();
  const streamPaths: string[] = [];
  let endpointCount = 0;

  for (const [routePath, item] of Object.entries(spec.paths)) {
    const op = item.post ?? item.get;

    if (op !== undefined) {
      endpointCount += 1;
      const group = op["x-fern-sdk-group-name"] ?? "other";
      const method = op["x-fern-sdk-method-name"] ?? routePath;
      const list = grouped.get(group) ?? [];

      list.push(method);
      grouped.set(group, list);

      if (op["x-fern-streaming"] !== undefined) {
        streamPaths.push(`\`${group}.${method}()\` (\`${routePath}\`)`);
      }
    }
  }

  const namespaceRows = [...grouped.entries()]
    .toSorted(([left], [right]) => left.localeCompare(right))
    .map(
      ([group, methods]) =>
        `| \`client.${group}\` | ${String(methods.length)} | ${methods
          .toSorted((left, right) => left.localeCompare(right))
          .map((m) => `\`${m}()\``)
          .join(", ")} |`
    );

  return `---
layout: ../../layouts/docs-layout.astro
title: HTTP API, CLI & Fern SDKs
description: Typed OpenAPI 3.1 HTTP API (${String(endpointCount)} endpoints), Apache-2.0 TypeScript & Python SDKs generated by Fern, Standard Webhooks verification, and the Peal terminal CLI.
---

{/* GENERATED BY scripts/generate-docs.ts — DO NOT EDIT DIRECTLY; RUN bun run docs:generate */}

# HTTP API, CLI & Fern SDKs

Peal derives its HTTP API (${String(endpointCount)} endpoints under \`/v1/...\`), OpenAPI 3.1 specification (\`/openapi.json\`), and terminal CLI directly from \`@peal/domain\` (\`@alchemy.run/domain/Http\` and \`@alchemy.run/domain/Cli\`). Standalone **Apache-2.0** TypeScript and Python SDKs are generated outside the monorepo with **Fern** (\`fern/sdk-config.yml\`).

## SDK Resource Namespaces (${String(grouped.size)} Groups, ${String(endpointCount)} Endpoints)

Generated directly from \`fern/openapi/openapi.json\` (\`x-fern-sdk-group-name\` and \`x-fern-sdk-method-name\`):

| Namespace | Endpoints | Methods |
| --- | --- | --- |
${namespaceRows.join("\n")}

Real-time SSE streams (${String(streamPaths.length)}): ${streamPaths.join(", ")}.

## TypeScript SDK (\`@peal-social/sdk\`)

Hosted at \`peal-social/peal-typescript-sdk\` (Apache-2.0). Automatically reads \`PEAL_API_KEY\` (and \`PEAL_BASE_URL\` when self-hosting), retries transient failures with backoff, supports \`AbortSignal\`, \`.withRawResponse()\`, named environments (\`Production\` / \`Local\`), SSE streaming (\`watch\`), and zero-dependency Standard Webhooks HMAC-SHA256 verification:

\`\`\`bash
npm install @peal-social/sdk
export PEAL_API_KEY="peal_live_..."
\`\`\`

\`\`\`ts
import { PealClient, PealEnvironment } from "@peal-social/sdk";

// Automatically falls back to process.env.PEAL_API_KEY
const peal = new PealClient({
  environment: PealEnvironment.Production,
  maxRetries: 2,
  timeoutInSeconds: 60,
});

// Create a post and inspect raw HTTP headers via .withRawResponse()
const { data: receipt, rawResponse } = await peal.posts
  .create(
    {
      commandId: "cmd_release_2026_12_15",
      consistency: "strong",
      input: {
        workspaceId: "ws_northstar",
        postId: "post_launch_2026",
        idempotencyKey: "release_2026_12_15",
        parts: [
          {
            text: "Shipping Peal V2 across 8 networks today.",
            mediaIds: [],
          },
        ],
        targets: [
          {
            targetId: "tgt_li",
            platform: "linkedin",
            socialAccountId: "conn_li_northstar",
          },
          {
            targetId: "tgt_bsky",
            platform: "bluesky",
            socialAccountId: "conn_bsky_northstar",
          },
        ],
      },
    },
    { abortSignal: AbortSignal.timeout(10_000) }
  )
  .withRawResponse();

// Read-your-writes consistency using the receipt stream + version cursor
const posts = await peal.posts.get("ws_northstar", {
  stream: receipt.stream,
  version: receipt.version,
});

// Verify an inbound Standard Webhooks delivery (HMAC-SHA256)
const event = await peal.webhooks.constructEvent(
  rawBody,
  request.headers,
  process.env.PEAL_WEBHOOK_SECRET ?? ""
);

console.log(rawResponse.status, Object.keys(posts.posts), event.type);
\`\`\`

## Python SDK (\`peal-social\`)

Hosted at \`peal-social/peal-python-sdk\` (Apache-2.0) with both synchronous (\`Peal\`) and asynchronous (\`AsyncPeal\`) clients, \`PEAL_API_KEY\` / \`PEAL_BASE_URL\` env fallbacks, TypedDict request params, Pydantic v1/v2 compatibility, \`Stream\` / \`AsyncStream\` SSE helpers, \`.with_raw_response\`, and stdlib Standard Webhooks verification:

\`\`\`bash
pip install peal-social
export PEAL_API_KEY="peal_live_..."
\`\`\`

\`\`\`python
from peal_social import AsyncPeal, Peal, PealEnvironment

# Synchronous client (reads PEAL_API_KEY automatically)
client = Peal(environment=PealEnvironment.PRODUCTION, timeout=60.0)
raw = client.posts.with_raw_response.get("ws_northstar")
print(raw.headers, len(raw.data.posts))

# Verify an inbound Standard Webhooks delivery (HMAC-SHA256)
event = client.webhooks.construct_event(raw_body, request.headers, webhook_secret)

# Asynchronous client for agent loops and SSE watches
async def propose_budget_bump() -> None:
    async_client = AsyncPeal()
    await async_client.ads.propose_change(
        input={
            "workspaceId": "ws_northstar",
            "proposalId": "prop_meta_01",
            "adAccountId": "ad_meta_northstar",
            "campaignId": "cmp_meta_retarg",
            "linkedPostId": None,
            "network": "meta",
            "kind": "updateBudget",
            "field": "dailyBudgetUsd",
            "currentValue": "$100/day",
            "proposedValue": "$120/day",
            "proposedDailyBudgetCents": 12000,
            "estimatedDailySpendDeltaCents": 2000,
            "targetRef": "adset_q4_retarg",
            "rationale": "7-day click ROAS reached 3.8x with zero frequency fatigue.",
        }
    )
\`\`\`

## Terminal CLI (\`@peal-social/cli\`)

Generated directly from \`PealApi\` (\`DomainCli.toCli\`) and speaking Effect RPC over \`/rpc\`:

\`\`\`bash
export PEAL_API_KEY="peal_live_..."
export PEAL_API_URL="https://api.peal.social"

peal --help
peal workspace-posts get --key ws_northstar
peal workspace-connections get --key ws_northstar
\`\`\`

## OpenAPI 3.1 & Read-Your-Writes Consistency

- Every Peal server exposes its live specification at \`GET /openapi.json\`.
- Command responses return a typed \`CommandReceipt\` (\`{ stream, version, commits }\`). Pass \`?stream=<stream>&version=<version>\` on subsequent view reads (\`GET /v1/WorkspacePosts/{key}\`) for guaranteed read-your-writes consistency.
- All private view responses emit \`Cache-Control: private, no-store\`.
- Pass optional \`X-PostHog-Session-Id\` (\`posthogSessionId\` in SDK constructors) to correlate API and browser traces.
`;
};

/**
 * Deterministically builds every code-derived documentation file from `@peal/server`,
 * `@peal/domain`, `@peal/shared`, and `fern/openapi/openapi.json`.
 */
export const buildGeneratedDocs = (
  rootDir: string
): readonly GeneratedDoc[] => [
  {
    content: buildEnvironmentVariablesMdx(rootDir),
    relativePath: "packages/site/src/pages/docs/environment-variables.mdx",
  },
  {
    content: buildMcpMdx(),
    relativePath: "packages/site/src/pages/docs/mcp.mdx",
  },
  {
    content: buildSdkAndApiMdx(rootDir),
    relativePath: "packages/site/src/pages/docs/sdk-and-api.mdx",
  },
  {
    content: buildSkillMd(),
    relativePath: "packages/skills/skills/peal/SKILL.md",
  },
];

/**
 * Checks whether all code-derived documentation files on disk match the current codebase.
 * Returns the list of drifted relative file paths (empty means zero drift).
 */
export const checkGeneratedDocs = (rootDir: string): readonly string[] => {
  const drifted: string[] = [];

  for (const doc of buildGeneratedDocs(rootDir)) {
    const absolutePath = path.join(rootDir, doc.relativePath);
    const current = readFileSync(absolutePath, "utf-8");

    if (current !== doc.content) {
      drifted.push(doc.relativePath);
    }
  }

  return drifted;
};

const runCli = (): void => {
  const rootDir = path.resolve(import.meta.dirname, "..");
  const checkOnly = process.argv.includes("--check");

  if (checkOnly) {
    const drifted = checkGeneratedDocs(rootDir);

    if (drifted.length > 0) {
      process.stderr.write(
        `Documentation drift detected in ${String(drifted.length)} file(s):\n${drifted.map((file) => `  - ${file}`).join("\n")}\nRun \`bun run docs:generate\` to sync docs from code.\n`
      );
      process.exitCode = 1;

      return;
    }

    process.stdout.write(
      `All ${String(buildGeneratedDocs(rootDir).length)} code-derived docs are up to date with source code.\n`
    );

    return;
  }

  const docs = buildGeneratedDocs(rootDir);

  for (const doc of docs) {
    writeFileSync(path.join(rootDir, doc.relativePath), doc.content, "utf-8");
  }

  process.stdout.write(
    `Generated ${String(docs.length)} code-derived documentation files:\n${docs.map((doc) => `  - ${doc.relativePath}`).join("\n")}\n`
  );
};

if (import.meta.main) {
  runCli();
}
