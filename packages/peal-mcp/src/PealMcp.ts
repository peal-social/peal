import * as Domain from "@alchemy.run/domain";
import type * as DomainAi from "@alchemy.run/domain/Ai";
import * as McpProtocol from "effect/ai/McpProtocol";
import * as McpServer from "effect/ai/McpServer";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import { MemberApi as AnalyticsApi } from "peal-domain-analytics/MemberApi.api";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { MemberApi as AutomationsApi } from "peal-domain-automations/MemberApi.api";
import { MemberApi as BillingApi } from "peal-domain-billing/MemberApi.api";
import { MemberApi as BlogsApi } from "peal-domain-blogs/MemberApi.api";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { surfaceHeader } from "peal-domain-shared/Audit.middleware";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { MemberApi as WebhooksApi } from "peal-domain-webhooks/MemberApi.api";
import {
  type McpProvider,
  ProviderVisibility,
  isToolAllowedForProvider,
} from "./ProviderPolicy.ts";
import { CurrentMcpCaller, McpCallerResolver, curateApiToolkit, toolMeta } from "./ToolCatalog.ts";

export {
  CurrentMcpCaller,
  McpCallerResolver,
  type McpCaller,
  type ToolMeta,
  toolMeta,
} from "./ToolCatalog.ts";
export {
  type McpProvider,
  type ProviderPolicy,
  ProviderVisibility,
  detectProvider,
  isToolAllowedForProvider,
  mcpProviders,
  providerHeader,
  providerPolicies,
  providerQueryParam,
} from "./ProviderPolicy.ts";

/** Published semantic version of Peal's MCP server (synced with `packages/peal-mcp/package.json`). */
export const serverVersion = "0.2.0";

/**
 * What an agent gets of short links: the workspace's default, one link's clicks by day,
 * and the report across links.
 */
export const shortLinksTools = [
  "ChooseDefault",
  "List",
  "Default.get",
  "Clicks.get",
] as const satisfies ReadonlyArray<DomainAi.Exposable<typeof ShortLinksApi>>;

/** What an agent gets of audit logs: the list (extended profile). */
export const auditLogsTools = ["List"] as const satisfies ReadonlyArray<
  DomainAi.Exposable<typeof AuditLogsApi>
>;

/** What an agent gets of billing: read-only standing and monthly usage (extended profile). */
export const billingTools = ["Standing.get", "Usage.get"] as const satisfies ReadonlyArray<
  DomainAi.Exposable<typeof BillingApi>
>;

/**
 * What an agent gets of social accounts: the workspace roster and each account's details.
 * Disconnecting, disabling, and connect links stay human-only.
 */
export const socialAccountsTools = ["Roster.get", "Details.get"] as const satisfies ReadonlyArray<
  DomainAi.Exposable<typeof SocialAccountsApi>
>;

/**
 * What an agent gets of media: listing, asset details, storage usage, and setting alt text.
 * Binary uploads and permanent deletions stay out of MCP.
 */
export const mediaTools = [
  "List",
  "Details.get",
  "Usage.get",
  "DescribeAsset",
] as const satisfies ReadonlyArray<DomainAi.Exposable<typeof MediaApi>>;

/**
 * What an agent gets of publishing: drafting, validating, copying, scheduling, revising,
 * unscheduling, cancelling, retrying failed targets, reading posts/shelf/lookups/abilities,
 * and managing queues, tags, signatures, and social account sets. Deleting, approving,
 * confirming unconfirmed targets, mutating live posts, and review links stay human-only.
 */
export const publishingTools = [
  "CreatePost",
  "EditPost",
  "RevisePost",
  "CopyPost",
  "SchedulePost",
  "SendPost",
  "UnschedulePost",
  "CancelPost",
  "RetryTarget",
  "CreateQueue",
  "ChangeQueue",
  "ReshuffleQueue",
  "CreateTag",
  "TagPost",
  "CreateSignature",
  "ChangeSignature",
  "CreateSocialAccountSet",
  "ChangeSocialAccountSet",
  "List",
  "Validation",
  "Lookup",
  "Details.get",
  "PostAttempts.get",
  "PostChanges.get",
  "Shelf.get",
  "Approvals.get",
  "Timetable.get",
  "TagCard.get",
  "PostTagList.get",
  "SignatureCard.get",
  "SetCard.get",
  "Abilities",
  "ApprovalHistory.get",
  "ReviewThreads.get",
] as const satisfies ReadonlyArray<DomainAi.Exposable<typeof PublishingApi>>;

/**
 * What an agent gets of the inbox: threads, comments, reviews, conversations, replies,
 * archiving, reactions, pinning, and capabilities. `ReplyToReview` (in-person only) and
 * `ModerateComment` (bundles permanent comment deletion) are excluded from MCP.
 */
export const inboxTools = [
  "ReplyToComment",
  "CommentOnPost",
  "ArchiveComment",
  "OpenComment",
  "ReplyPrivately",
  "SendMessage",
  "MarkConversationRead",
  "ReactToComment",
  "ReactToPost",
  "PinComment",
  "ArchiveReview",
  "OpenReview",
  "Handling.get",
  "ThreadHandling.get",
  "Details.get",
  "Threads",
  "Comments",
  "Conversations",
  "Messages",
  "UnreadCount",
  "Automations",
  "Reviews",
  "Abilities",
] as const satisfies ReadonlyArray<DomainAi.Exposable<typeof InboxApi>>;

/** What an agent gets of analytics: every report (core subset on directory profiles, all on full). */
export const analyticsTools = [
  "PostSnapshots",
  "PostTimeline",
  "SocialAccountSnapshots",
  "Summary",
  "Comparison",
  "BestTimes",
  "Posts",
  "Days",
  "Engagement",
  "CountedPlatforms",
  "Delta",
  "ContentDecay",
  "PostingFrequency",
] as const satisfies ReadonlyArray<DomainAi.Exposable<typeof AnalyticsApi>>;

/**
 * What an agent gets of ads (extended profile only): reading ad accounts/spending/boosts/insights
 * and pausing or stopping a running boost. Spending money and configuring caps stay human-only.
 */
export const adsTools = [
  "PauseBoost",
  "StopBoost",
  "Account.get",
  "Spending.get",
  "Details.get",
  "Campaigns",
  "Accounts",
  "Boosts",
  "AccountInsights",
  "CampaignInsights",
  "PostInsights",
  "Networks",
] as const satisfies ReadonlyArray<DomainAi.Exposable<typeof AdsApi>>;

/**
 * What an agent gets of automations (extended profile only): inspecting rules, sequences,
 * workflows, ad rules, approvals, runs, checks, actions, workspace controls, and pausing active
 * rules as a safety kill-switch. Creating or activating automations, sequences, workflows, or
 * ad rules (which can trigger ad spend, budget changes, outbound webhooks, or bulk messaging)
 * stays out of MCP.
 */
export const automationsTools = [
  "PauseAutomation",
  "PauseSequence",
  "PauseWorkflow",
  "PauseAdRule",
  "AutomationDetails.get",
  "SequenceDetails.get",
  "WorkflowDetails.get",
  "AdRuleDetails.get",
  "ApprovalDetails.get",
  "RunDetails.get",
  "WorkspaceControls.get",
  "ListAutomations",
  "ListSequences",
  "ListWorkflows",
  "ListAdRules",
  "ListApprovals",
  "ListEnrollments",
  "ListRuns",
  "ListChecks",
  "ListActions",
] as const satisfies ReadonlyArray<DomainAi.Exposable<typeof AutomationsApi>>;

/** What an agent gets of blogs (extended profile): drafting, scheduling, updating, and reading articles. */
export const blogsTools = [
  "CreateArticle",
  "EditArticle",
  "ScheduleArticle",
  "RetryArticle",
  "UnscheduleArticle",
  "UpdateArticle",
  "Details.get",
  "List",
] as const satisfies ReadonlyArray<DomainAi.Exposable<typeof BlogsApi>>;

/** What an agent gets of webhooks (extended profile): inspecting endpoints/deliveries and testing/resending. */
export const webhooksTools = [
  "SendTest",
  "ResendDelivery",
  "Endpoints.get",
  "Standing.get",
  "List",
] as const satisfies ReadonlyArray<DomainAi.Exposable<typeof WebhooksApi>>;

/**
 * The headers each tool call carries to the model: the MCP request's, with the `mcp` surface set
 * whatever the client sent, so the audit log says where the call came from.
 */
const headers = Effect.map(Effect.serviceOption(HttpServerRequest), (request) =>
  Headers.set(
    Option.match(request, { onNone: () => Headers.empty, onSome: (r) => r.headers }),
    surfaceHeader,
    "mcp",
  ),
);

/**
 * Returns the Peal workspace bound to the current MCP sign-in or API key, allowing agents to
 * discover `workspaceId` and granted permissions on an empty workspace without guessing.
 */
const CurrentWorkspaceTool = Tool.dynamic("workspace_Current_get", {
  description:
    "Returns the Peal workspace bound to the current MCP OAuth sign-in or API key (workspaceId, credential type, and granted permissions).",
  parameters: {
    type: "object",
    properties: {},
    additionalProperties: false,
  },
  success: Schema.Struct({
    workspaceId: Schema.String,
    credential: Schema.String,
    permissions: Schema.Array(Schema.String),
  }),
  failure: Schema.TaggedStruct("Unauthorized", {
    message: Schema.String,
  }),
  failureMode: "return",
})
  .annotate(Tool.Title, toolMeta["workspace_Current_get"]?.title ?? "Get Current Workspace")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(Tool.OpenWorld, false);

const WorkspaceToolkit = Toolkit.make(CurrentWorkspaceTool);

export const WorkspaceTools: Layer.Layer<never, never, McpServer.McpServer> = McpServer.toolkit(
  WorkspaceToolkit,
).pipe(
  Layer.provide(
    WorkspaceToolkit.toLayer(
      Effect.gen(function* () {
        const resolver = yield* Effect.serviceOption(McpCallerResolver);

        return {
          workspace_Current_get: () =>
            Effect.gen(function* () {
              const current = yield* CurrentMcpCaller;
              let caller = current;
              if (Option.isNone(caller) && Option.isSome(resolver)) {
                const requestHeaders = yield* headers;
                caller = yield* resolver.value.resolve(requestHeaders);
              }
              if (Option.isNone(caller)) {
                return yield* Effect.fail({
                  _tag: "Unauthorized" as const,
                  message: "No authenticated workspace bound to this MCP session.",
                });
              }

              return {
                workspaceId: caller.value.workspaceId,
                credential: caller.value.credential,
                permissions: [...caller.value.permissions],
              };
            }),
        };
      }),
    ),
  ),
) as Layer.Layer<never, never, McpServer.McpServer>;

const StrongConsistency = Layer.succeed(Domain.DefaultConsistency, "strong");

const toCuratedMcp = <A extends DomainAi.Toolable>(
  api: A,
  expose: ReadonlyArray<DomainAi.Exposable<A>>,
): Layer.Layer<never, never, McpServer.McpServer | DomainAi.Services<A>> => {
  const { toolkit, layer } = curateApiToolkit(api, { expose, headers }, headers);
  return McpServer.toolkit(toolkit).pipe(
    Layer.provide(layer),
    Layer.provide(StrongConsistency),
  ) as Layer.Layer<never, never, McpServer.McpServer | DomainAi.Services<A>>;
};

export const ShortLinksTools = toCuratedMcp(ShortLinksApi, shortLinksTools);
export const AuditLogsTools = toCuratedMcp(AuditLogsApi, auditLogsTools);
export const BillingTools = toCuratedMcp(BillingApi, billingTools);
export const SocialAccountsTools = toCuratedMcp(SocialAccountsApi, socialAccountsTools);
export const MediaTools = toCuratedMcp(MediaApi, mediaTools);
export const PublishingTools = toCuratedMcp(PublishingApi, publishingTools);
export const InboxTools = toCuratedMcp(InboxApi, inboxTools);
export const AnalyticsTools = toCuratedMcp(AnalyticsApi, analyticsTools);
export const AdsTools = toCuratedMcp(AdsApi, adsTools);
export const AutomationsTools = toCuratedMcp(AutomationsApi, automationsTools);
export const BlogsTools = toCuratedMcp(BlogsApi, blogsTools);
export const WebhooksTools = toCuratedMcp(WebhooksApi, webhooksTools);

/** What `tools/list` shows of every tool (optionally filtered for a specific provider profile). */
export const listing = (provider?: McpProvider) =>
  [
    WorkspaceToolkit,
    curateApiToolkit(ShortLinksApi, { expose: shortLinksTools }, headers).toolkit,
    curateApiToolkit(AuditLogsApi, { expose: auditLogsTools }, headers).toolkit,
    curateApiToolkit(BillingApi, { expose: billingTools }, headers).toolkit,
    curateApiToolkit(SocialAccountsApi, { expose: socialAccountsTools }, headers).toolkit,
    curateApiToolkit(MediaApi, { expose: mediaTools }, headers).toolkit,
    curateApiToolkit(PublishingApi, { expose: publishingTools }, headers).toolkit,
    curateApiToolkit(InboxApi, { expose: inboxTools }, headers).toolkit,
    curateApiToolkit(AnalyticsApi, { expose: analyticsTools }, headers).toolkit,
    curateApiToolkit(AdsApi, { expose: adsTools }, headers).toolkit,
    curateApiToolkit(AutomationsApi, { expose: automationsTools }, headers).toolkit,
    curateApiToolkit(BlogsApi, { expose: blogsTools }, headers).toolkit,
    curateApiToolkit(WebhooksApi, { expose: webhooksTools }, headers).toolkit,
  ]
    .values()
    .flatMap((toolkit) => Object.values(toolkit.tools))
    .filter((tool) => provider === undefined || isToolAllowedForProvider(provider, tool.name))
    .map((tool) => {
      const title = Context.getOrUndefined(tool.annotations, Tool.Title);
      const inputSchema = Tool.isDynamic(tool)
        ? (tool.jsonSchema ?? Tool.getJsonSchema(tool))
        : Tool.getJsonSchema(tool);
      return {
        name: tool.name,
        ...(title === undefined ? {} : { title }),
        description: Tool.getDescription(tool),
        annotations: {
          ...(title === undefined ? {} : { title }),
          readOnlyHint: Context.get(tool.annotations, Tool.Readonly),
          destructiveHint: Context.get(tool.annotations, Tool.Destructive),
          idempotentHint: Context.get(tool.annotations, Tool.Idempotent),
          openWorldHint: Context.get(tool.annotations, Tool.OpenWorld),
        },
        inputSchema,
        outputSchema: Tool.getJsonSchemaFromSchema(tool.successSchema),
      };
    })
    .toArray();

export interface TransportOptions {
  /** Browser origins explicitly permitted to call the Streamable HTTP endpoint (from `MCP_ALLOWED_ORIGINS`). */
  readonly allowedOrigins?: ReadonlyArray<string> | undefined;
}

const serverDescription =
  "Social media publishing, inbox, and analytics for teams and AI agents in the signed-in Peal workspace.";

/**
 * One MCP server named `peal`, Streamable HTTP at `path`, supporting MCP protocol revisions
 * `2025-11-25`, `2025-06-18`, and `2025-03-26` with session termination enabled.
 */
export const transport = (path: `/${string}` = "/mcp", options: TransportOptions = {}) =>
  McpServer.layerHttp({
    name: "peal",
    version: serverVersion,
    description: serverDescription,
    websiteUrl: "https://docs.peal.social/peal-api/mcp",
    path,
    allowSessionTermination: true,
    ...(options.allowedOrigins === undefined || options.allowedOrigins.length === 0
      ? {}
      : { allowedOrigins: options.allowedOrigins }),
    protocols: [McpProtocol.v2025_11_25, McpProtocol.v2025_06_18, McpProtocol.v2025_03_26],
  });

type Host = Layer.Layer<any, any, never>;

/** A domain's tools over its host, when that model is hosted. */
const whenHosted = <A, E, R>(host: Host | undefined, tools: Layer.Layer<A, E, R>) =>
  host === undefined ? Layer.empty : tools.pipe(Layer.provide(host));

/**
 * Every safe domain's tools on one MCP server, guarded by `ProviderVisibility` so each client
 * platform sees only the tools permitted under its policies and tool-count limits.
 *
 * AI media generation (`assistant`), person-only review replies, comment deletion, ad spend
 * initiation, automation creation/activation, staff/internal Apis, notifications, legal
 * connections, and agent sessions are never exposed over MCP.
 */
export const layerHttp = <S, ES, RS, A, EA, RA>(
  hosts: {
    readonly shortLinks: Layer.Layer<S, ES, RS>;
    readonly auditLogs: Layer.Layer<A, EA, RA>;
    readonly billing?: Host;
    readonly socialAccounts?: Host;
    readonly media?: Host;
    readonly publishing?: Host;
    readonly inbox?: Host;
    readonly analytics?: Host;
    readonly ads?: Host;
    readonly automations?: Host;
    readonly blogs?: Host;
    readonly webhooks?: Host;
  },
  path: `/${string}` = "/mcp",
  options: TransportOptions = {},
) =>
  Layer.mergeAll(
    ProviderVisibility,
    WorkspaceTools,
    ShortLinksTools.pipe(Layer.provide(hosts.shortLinks)),
    AuditLogsTools.pipe(Layer.provide(hosts.auditLogs)),
    whenHosted(hosts.billing, BillingTools),
    whenHosted(hosts.socialAccounts, SocialAccountsTools),
    whenHosted(hosts.media, MediaTools),
    whenHosted(hosts.publishing, PublishingTools),
    whenHosted(hosts.inbox, InboxTools),
    whenHosted(hosts.analytics, AnalyticsTools),
    whenHosted(hosts.ads, AdsTools),
    whenHosted(hosts.automations, AutomationsTools),
    whenHosted(hosts.blogs, BlogsTools),
    whenHosted(hosts.webhooks, WebhooksTools),
  ).pipe(Layer.provide(transport(path, options)));
