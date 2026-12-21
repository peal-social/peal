import { readFileSync } from "node:fs";
import path from "node:path";

import type { PealIconName } from "@peal/ui/tokens";
import { z } from "astro/zod";
import type { CollectionEntry } from "astro:content";
import { getCollection } from "astro:content";

export { cleanRawMarkdown } from "./agent-markdown.ts";

export type EditorialVisual =
  | "publishing"
  | "ads"
  | "mcp"
  | "media"
  | "self-host"
  | "agency";

export interface BlogAuthor {
  readonly avatar?: string | undefined;
  readonly bio: string;
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly url?: string | undefined;
}

export interface BlogPostSummary {
  readonly authors: readonly BlogAuthor[];
  readonly category: string;
  readonly description: string;
  readonly publishedAt: Date;
  readonly readingMinutes: number;
  readonly slug: string;
  readonly tags?: readonly string[] | undefined;
  readonly title: string;
  readonly visual?: EditorialVisual | undefined;
}

export type ApiEndpointMethod =
  | "GET"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE"
  | "SSE";

export interface ApiEndpointRequestTab {
  readonly code: string;
  readonly filename?: string;
  readonly id: string;
  readonly label: string;
  readonly lang: string;
}

export interface ParamRow {
  readonly defaultValue?: string;
  readonly description: string;
  readonly name: string;
  readonly redacted?: boolean;
  readonly required?: boolean;
  readonly type: string;
}

interface DocsSidebarItem {
  readonly badge?: string | undefined;
  readonly href: string;
  readonly icon?: PealIconName;
  readonly label: string;
  readonly method?: ApiEndpointMethod;
}

export interface DocsSidebarGroup {
  readonly defaultOpen?: boolean;
  readonly icon?: PealIconName;
  readonly items: readonly DocsSidebarItem[];
  readonly label: string;
}

export interface PaginationLink {
  readonly href: string;
  readonly label: string;
  readonly section?: string;
}

export interface PillNavItem {
  readonly active?: boolean;
  readonly count?: number;
  readonly href: string;
  readonly label: string;
}

export type DocsSectionId =
  | "guides"
  | "platforms"
  | "ai-mcp"
  | "api-sdk"
  | "self-host";

interface DocsCollectionEntryLike {
  readonly data: {
    readonly badge?: string | undefined;
    readonly description: string;
    readonly order: number;
    readonly section: DocsSectionId;
    readonly title: string;
  };
  readonly id: string;
}

interface DocsSectionInfo {
  readonly href: string;
  readonly id: DocsSectionId;
  readonly label: string;
}

const DOCS_SECTIONS: readonly DocsSectionInfo[] = [
  { href: "/docs", id: "guides", label: "Guides" },
  { href: "/docs/platforms", id: "platforms", label: "Platforms" },
  { href: "/docs/mcp", id: "ai-mcp", label: "AI & MCP" },
  { href: "/docs/sdk-and-api", id: "api-sdk", label: "API & SDKs" },
  { href: "/docs/self-hosting", id: "self-host", label: "Self-Host" },
];

export const SITE_ORIGIN = "https://peal.social";

const BLOG_CATEGORY_LABELS = new Map<string, string>([
  ["ads-control", "Ads Control"],
  ["ai-mcp", "AI & MCP"],
  ["engineering", "Engineering"],
  ["guides", "Guides"],
  ["releases", "Releases"],
  ["self-hosting", "Self-Hosting"],
]);

/** Deterministic human label for a blog category slug (preserves hyphens and acronyms). */
export const formatBlogCategory = (slug: string): string =>
  BLOG_CATEGORY_LABELS.get(slug) ??
  slug
    .split("-")
    .map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`)
    .join(" ");

const REPO_ROOT = path.resolve(process.cwd(), "../..");

const SITE_ROOT_CHECK = path.resolve(process.cwd(), "packages/site");

export const resolveRepoFile = (relativePath: string): string => {
  const fromCwd = path.resolve(process.cwd(), relativePath);

  if (process.cwd().endsWith(path.join("packages", "site"))) {
    return path.resolve(REPO_ROOT, relativePath);
  }

  if (SITE_ROOT_CHECK.length > 0) {
    return fromCwd;
  }

  return fromCwd;
};

/** Deterministic UTC YYYY-MM-DD formatter (zero Intl/ICU drift). */
export const formatIsoDate = (date: Date): string => {
  const year = String(date.getUTCFullYear());
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
};

/** Deterministic reading time estimate in whole minutes (minimum 1). */
const estimateReadingMinutes = (markdownBody: string): number => {
  const plain = markdownBody
    .replaceAll(/```[\s\S]*?```/gu, " ")
    .replaceAll(/<[^>]+>/gu, " ")
    .replaceAll(/[^\p{L}\p{N}\s]+/gu, " ")
    .trim();

  if (plain.length === 0) {
    return 1;
  }

  const words = plain.split(/\s+/u).length;

  return Math.max(1, Math.ceil(words / 220));
};

export const FALLBACK_BLOG_AUTHOR: BlogAuthor = {
  bio: "Building an open-source social publishing and Meta/Google Ads control plane for teams and AI agents.",
  id: "peal-team",
  name: "Peal Engineering",
  role: "Core Maintainers",
};

interface LoadedBlogSummaries {
  readonly publishedPosts: readonly CollectionEntry<"blog">[];
  readonly summaries: readonly BlogPostSummary[];
}

export const loadPublishedBlogSummaries =
  async (): Promise<LoadedBlogSummaries> => {
    const [rawPosts, rawAuthors] = await Promise.all([
      getCollection("blog"),
      getCollection("authors"),
    ]);

    const authorById = new Map<string, BlogAuthor>(
      rawAuthors.map((author) => [author.id, author.data])
    );

    const publishedPosts = rawPosts
      .filter((entry) => entry.data.draft !== true)
      .toSorted(
        (left, right) =>
          right.data.publishedAt.getTime() - left.data.publishedAt.getTime()
      );

    const summaries: readonly BlogPostSummary[] = publishedPosts.map(
      (entry) => {
        const resolvedAuthors = entry.data.authors
          .map((id) => authorById.get(id))
          .filter((author): author is BlogAuthor => author !== undefined);

        return {
          authors:
            resolvedAuthors.length > 0
              ? resolvedAuthors
              : [FALLBACK_BLOG_AUTHOR],
          category: entry.data.category,
          description: entry.data.description,
          publishedAt: entry.data.publishedAt,
          readingMinutes: estimateReadingMinutes(entry.body ?? ""),
          slug: entry.id,
          tags: entry.data.tags,
          title: entry.data.title,
          visual: entry.data.visual,
        };
      }
    );

    return { publishedPosts, summaries };
  };

export const buildDocsTopTabs = (
  activeSection: DocsSectionId
): readonly PillNavItem[] =>
  DOCS_SECTIONS.map((section) => ({
    active: section.id === activeSection,
    href: section.href,
    label: section.label,
  }));

const getDocsSectionLabel = (sectionId: DocsSectionId): string => {
  const match = DOCS_SECTIONS.find((section) => section.id === sectionId);

  return match === undefined ? "Documentation" : match.label;
};

export const buildDocsSidebarGroups = (
  entries: readonly DocsCollectionEntryLike[]
): readonly DocsSidebarGroup[] => {
  const sorted = [...entries].toSorted(
    (left, right) => left.data.order - right.data.order
  );

  const byId = new Map(sorted.map((entry) => [entry.id, entry]));

  const itemFor = (
    id: string,
    sidebarLabel: string,
    icon: "globe" | "bot" | "code" | "server" | "sliders"
  ): DocsSidebarItem => ({
    href: `/docs/${byId.get(id)?.id ?? id}`,
    icon,
    label: sidebarLabel,
  });

  return [
    {
      defaultOpen: true,
      icon: "bookOpen",
      items: [
        { href: "/docs", icon: "bookOpen", label: "Quickstart" },
        itemFor("platforms", "Platforms & Ads", "globe"),
      ],
      label: "Guides & platforms",
    },
    {
      defaultOpen: true,
      icon: "bot",
      items: [
        itemFor("mcp", "Remote MCP", "bot"),
        itemFor("sdk-and-api", "API, CLI & SDKs", "code"),
      ],
      label: "AI agents & APIs",
    },
    {
      defaultOpen: true,
      icon: "server",
      items: [
        itemFor("self-hosting", "Self-Hosting", "server"),
        itemFor("environment-variables", "Env Variables", "sliders"),
      ],
      label: "Self-hosting & config",
    },
  ];
};

interface DocsPagination {
  readonly next?: PaginationLink | undefined;
  readonly prev?: PaginationLink | undefined;
}

export const buildDocsPagination = (
  entries: readonly DocsCollectionEntryLike[],
  currentSlug: string | null
): DocsPagination => {
  const ordered: readonly PaginationLink[] = [
    { href: "/docs", label: "Overview & Quickstart", section: "Guides" },
    ...[...entries]
      .toSorted((left, right) => left.data.order - right.data.order)
      .map((entry) => ({
        href: `/docs/${entry.id}`,
        label: entry.data.title,
        section: getDocsSectionLabel(entry.data.section),
      })),
  ];

  const currentHref = currentSlug === null ? "/docs" : `/docs/${currentSlug}`;
  const currentIndex = ordered.findIndex((item) => item.href === currentHref);

  if (currentIndex === -1) {
    return {};
  }

  const prev = ordered[currentIndex - 1];
  const next = ordered[currentIndex + 1];

  return {
    next,
    prev,
  };
};

const openApiOperationSchema = z.object({
  description: z.string().optional(),
  summary: z.string().optional(),
  "x-fern-sdk-group-name": z.string().optional(),
  "x-fern-sdk-method-name": z.string().optional(),
  "x-fern-streaming": z
    .union([z.boolean(), z.record(z.string(), z.unknown())])
    .optional(),
});

const openApiPathItemSchema = z.object({
  delete: openApiOperationSchema.optional(),
  get: openApiOperationSchema.optional(),
  patch: openApiOperationSchema.optional(),
  post: openApiOperationSchema.optional(),
  put: openApiOperationSchema.optional(),
});

const openApiSpecSchema = z.object({
  paths: z.record(z.string(), openApiPathItemSchema),
});

interface OpenApiNamespaceSummary {
  readonly group: string;
  readonly methods: readonly string[];
  readonly paths: readonly string[];
}

interface OpenApiIndexSummary {
  readonly endpointCount: number;
  readonly namespaces: readonly OpenApiNamespaceSummary[];
  readonly operations: readonly {
    readonly group: string;
    readonly method: ApiEndpointMethod;
    readonly path: string;
    readonly sdkMethod: string;
    readonly summary: string;
  }[];
}

export const loadOpenApiSummary = (): OpenApiIndexSummary => {
  const raw = readFileSync(
    resolveRepoFile("packages/sdk/fern/openapi/openapi.json"),
    "utf-8"
  );

  const parsed = openApiSpecSchema.parse(JSON.parse(raw));
  const groupedMethods = new Map<string, string[]>();
  const groupedPaths = new Map<string, string[]>();

  const operations: {
    readonly group: string;
    readonly method: ApiEndpointMethod;
    readonly path: string;
    readonly sdkMethod: string;
    readonly summary: string;
  }[] = [];

  for (const [routePath, item] of Object.entries(parsed.paths)) {
    const methodEntries: readonly (readonly [
      Exclude<ApiEndpointMethod, "SSE">,
      z.infer<typeof openApiOperationSchema> | undefined,
    ])[] = [
      ["GET", item.get],
      ["POST", item.post],
      ["PUT", item.put],
      ["PATCH", item.patch],
      ["DELETE", item.delete],
    ];

    for (const [httpMethod, op] of methodEntries) {
      if (op === undefined) {
        continue;
      }

      const method: ApiEndpointMethod =
        op["x-fern-streaming"] === undefined ? httpMethod : "SSE";

      const group = op["x-fern-sdk-group-name"] ?? "core";
      const sdkMethod = op["x-fern-sdk-method-name"] ?? routePath;
      const summary = op.summary ?? `${method} ${routePath}`;

      operations.push({
        group,
        method,
        path: routePath,
        sdkMethod,
        summary,
      });

      const methods = groupedMethods.get(group) ?? [];
      methods.push(sdkMethod);
      groupedMethods.set(group, methods);

      const paths = groupedPaths.get(group) ?? [];
      paths.push(routePath);
      groupedPaths.set(group, paths);
    }
  }

  const namespaces: OpenApiNamespaceSummary[] = [...groupedMethods.entries()]
    .toSorted(([left], [right]) => left.localeCompare(right))
    .map(([group, methods]) => ({
      group,
      methods: methods.toSorted((left, right) => left.localeCompare(right)),
      paths: (groupedPaths.get(group) ?? []).toSorted((left, right) =>
        left.localeCompare(right)
      ),
    }));

  return {
    endpointCount: operations.length,
    namespaces,
    operations,
  };
};

interface FeaturedApiEndpointSpec {
  readonly description: string;
  readonly humanOnly: boolean;
  readonly method: ApiEndpointMethod;
  readonly params: readonly ParamRow[];
  readonly path: string;
  readonly requestTabs: readonly ApiEndpointRequestTab[];
  readonly responseCode: string;
  readonly responseStatus: number;
  readonly scopes: readonly string[];
  readonly summary: string;
}

export const buildFeaturedApiEndpoints =
  (): readonly FeaturedApiEndpointSpec[] => {
    const { operations } = loadOpenApiSummary();
    const byPath = new Map(operations.map((op) => [op.path, op]));

    const summaryFor = (routePath: string, fallback: string): string =>
      byPath.get(routePath)?.summary ?? fallback;

    return [
      {
        description:
          "Creates a multi-network post draft after running deterministic @peal/shared/PostText pre-flight validation across all selected targets.",
        humanOnly: false,
        method: "POST",
        params: [
          {
            description: "Optional idempotent client command identifier.",
            name: "commandId",
            type: "string",
          },
          {
            defaultValue: "eventual",
            description: "Set to strong to wait for projection commit receipt.",
            name: "consistency",
            type: '"strong" | "eventual"',
          },
          {
            description: "Target workspace identifier (e.g. ws_northstar).",
            name: "input.workspaceId",
            required: true,
            type: "string",
          },
          {
            description: "Client-generated opaque post identifier.",
            name: "input.postId",
            required: true,
            type: "string",
          },
          {
            description: "Idempotency key deduplicating retries.",
            name: "input.idempotencyKey",
            required: true,
            type: "string",
          },
          {
            description: "Ordered thread/post parts with text and mediaIds.",
            name: "input.parts",
            required: true,
            type: "PostPart[]",
          },
          {
            description: "Destination social accounts across 8 networks.",
            name: "input.targets",
            required: true,
            type: "PostTarget[]",
          },
        ],
        path: "/v1/CreatePost",
        requestTabs: [
          {
            code: `const { data } = await peal.posts.create({
  commandId: "cmd_launch_01",
  consistency: "strong",
  input: {
    workspaceId: "ws_northstar",
    postId: "post_launch_01",
    idempotencyKey: "launch_2026_12_18",
    parts: [{ text: "Peal V2 ships today.", mediaIds: [] }],
    targets: [{ targetId: "tgt_li", platform: "linkedin", socialAccountId: "conn_li_01" }],
  },
}).withRawResponse();`,
            filename: "create-post.ts",
            id: "ts",
            label: "TypeScript",
            lang: "ts",
          },
          {
            code: `curl -sS https://api.peal.social/v1/CreatePost \\
  -H "Authorization: Bearer $PEAL_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"commandId":"cmd_launch_01","consistency":"strong","input":{"workspaceId":"ws_northstar","postId":"post_launch_01","idempotencyKey":"launch_2026_12_18","parts":[{"text":"Peal V2 ships today.","mediaIds":[]}],"targets":[{"targetId":"tgt_li","platform":"linkedin","socialAccountId":"conn_li_01"}]}}'`,
            filename: "create-post.sh",
            id: "curl",
            label: "cURL",
            lang: "bash",
          },
        ],
        responseCode: `{
  "stream": "post:post_launch_01",
  "version": 1,
  "commits": [
    { "stream": "post:post_launch_01", "version": 1, "sig": null }
  ],
  "sig": null,
  "reply": { "postId": "post_launch_01" }
}`,
        responseStatus: 200,
        scopes: ["workspace:write"],
        summary: summaryFor("/v1/CreatePost", "Create a social post"),
      },
      {
        description:
          "Drafts a safety-first Meta or Google Ads Change Sheet validated against daily and projected monthly ceilings in the ad account's native ISO-4217 currency. Never mutates live spend on its own.",
        humanOnly: false,
        method: "POST",
        params: [
          {
            description: "Workspace owning the connected ad account.",
            name: "input.workspaceId",
            required: true,
            type: "string",
          },
          {
            description: "Target ad network (meta, google, tiktok, or x).",
            name: "input.network",
            required: true,
            type: '"meta" | "google" | "tiktok" | "x"',
          },
          {
            description:
              "Proposed daily budget in integer minor units of the ad account's native ISO-4217 currency.",
            name: "input.proposedDailyBudgetCents",
            required: true,
            type: "number",
          },
          {
            description: "Human-readable rationale shown on the Change Sheet.",
            name: "input.rationale",
            required: true,
            type: "string",
          },
        ],
        path: "/v1/ProposeAdChange",
        requestTabs: [
          {
            code: `const receipt = await peal.ads.proposeChange({
  input: {
    workspaceId: "ws_northstar",
    proposalId: "prop_meta_01",
    adAccountId: "ad_meta_northstar",
    campaignId: "cmp_meta_retarg",
    linkedPostId: null,
    network: "meta",
    kind: "updateBudget",
    field: "dailyBudget",
    currentValue: "$120/day",
    proposedValue: "$150/day",
    proposedDailyBudgetCents: 15000,
    estimatedDailySpendDeltaCents: 3000,
    targetRef: "adset_q4_retarg",
    rationale: "7-day click ROAS held above 3.6x.",
  },
});`,
            filename: "propose-ad-change.ts",
            id: "ts",
            label: "TypeScript",
            lang: "ts",
          },
          {
            code: `proposal = client.ads.propose_change(
    input={
        "workspace_id": "ws_northstar",
        "proposal_id": "prop_meta_01",
        "ad_account_id": "ad_meta_northstar",
        "campaign_id": "cmp_meta_retarg",
        "linked_post_id": None,
        "network": "meta",
        "kind": "updateBudget",
        "field": "dailyBudget",
        "current_value": "$120/day",
        "proposed_value": "$150/day",
        "proposed_daily_budget_cents": 15000,
        "estimated_daily_spend_delta_cents": 3000,
        "target_ref": "adset_q4_retarg",
        "rationale": "7-day click ROAS held above 3.6x.",
    }
)`,
            filename: "propose_ad_change.py",
            id: "py",
            label: "Python",
            lang: "python",
          },
        ],
        responseCode: `{
  "stream": "ad-proposal:prop_meta_01",
  "version": 1,
  "commits": [
    { "stream": "ad-proposal:prop_meta_01", "version": 1, "sig": null }
  ],
  "sig": null,
  "reply": { "proposalId": "prop_meta_01" }
}`,
        responseStatus: 200,
        scopes: ["ads:propose"],
        summary: summaryFor(
          "/v1/ProposeAdChange",
          "Propose an Ads Change Sheet"
        ),
      },
      {
        description:
          "Executes an approved Change Sheet against Meta Marketing API (Graph v27.0) or Google Ads v26, verifies the live read-back, and captures a 1-click rollback snapshot. Structurally omitted from Remote MCP and API-key clients.",
        humanOnly: true,
        method: "POST",
        params: [
          {
            description: "Workspace identifier for owner authorization.",
            name: "input.workspaceId",
            required: true,
            type: "string",
          },
          {
            description: "Connected ad account identifier owning the campaign.",
            name: "input.adAccountId",
            required: true,
            type: "string",
          },
          {
            description: "Identifier of the pending Change Sheet proposal.",
            name: "input.proposalId",
            required: true,
            type: "string",
          },
        ],
        path: "/v1/ApproveAdChange",
        requestTabs: [
          {
            code: `// Requires an authenticated human workspace-owner browser session.
// API keys and Remote MCP tokens deterministically receive 403 HumanSessionRequired.
await fetch("https://api.peal.social/v1/ApproveAdChange", {
  method: "POST",
  credentials: "include",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    commandId: "cmd_approve_01",
    input: {
      workspaceId: "ws_northstar",
      adAccountId: "ad_meta_northstar",
      proposalId: "prop_meta_01",
    },
  }),
});`,
            filename: "approve-ad-change.ts",
            id: "ts",
            label: "Session Only",
            lang: "ts",
          },
        ],
        responseCode: `{
  "stream": "ad-proposal:prop_meta_01",
  "version": 2,
  "commits": [
    { "stream": "ad-proposal:prop_meta_01", "version": 2, "sig": null }
  ],
  "sig": null,
  "reply": null
}`,
        responseStatus: 200,
        scopes: ["owner-session"],
        summary: summaryFor(
          "/v1/ApproveAdChange",
          "Approve an Ads Change Sheet"
        ),
      },
      {
        description:
          "Reads workspace posts with optional read-your-writes consistency cursor (?stream=&version=&sig=) returned by any command receipt.",
        humanOnly: false,
        method: "GET",
        params: [
          {
            description: "Workspace key path parameter (e.g. ws_northstar).",
            name: "key",
            required: true,
            type: "string",
          },
          {
            description: "Optional CommandReceipt stream name for strong read.",
            name: "stream",
            type: "string",
          },
          {
            description: "Optional CommandReceipt version number.",
            name: "version",
            type: "number",
          },
        ],
        path: "/v1/WorkspacePosts/{key}",
        requestTabs: [
          {
            code: `const view = await peal.posts.get("ws_northstar", {
  stream: receipt.stream,
  version: receipt.version,
});`,
            filename: "get-posts.ts",
            id: "ts",
            label: "TypeScript",
            lang: "ts",
          },
          {
            code: `curl -sS "https://api.peal.social/v1/WorkspacePosts/ws_northstar" \\
  -H "Authorization: Bearer $PEAL_API_KEY"`,
            filename: "get-posts.sh",
            id: "curl",
            label: "cURL",
            lang: "bash",
          },
        ],
        responseCode: `{
  "posts": {
    "post_launch_01": {
      "partCount": 1,
      "previewText": "Peal V2 ships today.",
      "scheduledAt": "2026-12-20T15:00:00Z",
      "status": "scheduled",
      "targetCount": 1
    }
  }
}`,
        responseStatus: 200,
        scopes: ["workspace:read"],
        summary: summaryFor("/v1/WorkspacePosts/{key}", "Get workspace posts"),
      },
      {
        description:
          "Server-Sent Events stream pushing live Change Sheet proposals, approvals, read-back verifications, and rollback transitions for a workspace.",
        humanOnly: false,
        method: "SSE",
        params: [
          {
            description: "Workspace key path parameter (e.g. ws_northstar).",
            name: "key",
            required: true,
            type: "string",
          },
        ],
        path: "/v1/WorkspaceAds/{key}/watch",
        requestTabs: [
          {
            code: `for await (const event of await peal.ads.watch("ws_northstar")) {
  const proposalCount = Object.keys(event.state?.proposals ?? {}).length;
  console.log(proposalCount, "active Change Sheets");
}`,
            filename: "watch-ads.ts",
            id: "ts",
            label: "TypeScript",
            lang: "ts",
          },
        ],
        responseCode: `event: snapshot
data: {"state":{"accounts":{},"proposals":{}},"cursor":1,"position":{"stream":"workspace:ws_northstar","seq":1}}`,
        responseStatus: 200,
        scopes: ["ads:read"],
        summary: summaryFor(
          "/v1/WorkspaceAds/{key}/watch",
          "Stream live workspace ad updates"
        ),
      },
    ];
  };
