import * as DomainAi from "@alchemy.run/domain/Ai";
import * as McpProtocol from "effect/ai/McpProtocol";
import * as McpServer from "effect/ai/McpServer";
import * as Tool from "effect/ai/Tool";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import { MemberApi as AnalyticsApi } from "peal-domain-analytics/MemberApi.api";
import { MemberApi as AssistantApi } from "peal-domain-assistant/MemberApi.api";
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

/**
 * What an agent gets of the short links: the workspace's default, which it
 * may change, one link's clicks by day, and the report across links. Left
 * out: the views' `list` and `snapshot`, which answer the model's own
 * emitted events and cursors, not anything an agent acts on; the staff and
 * internal Apis, which no agent of a workspace reaches.
 */
export const shortLinksTools = [
  "ChooseDefault",
  "List",
  "Default.get",
  "Clicks.get",
] as const satisfies ReadonlyArray<DomainAi.Exposable<typeof ShortLinksApi>>;

/** What an agent gets of the audit logs: the list. */
export const auditLogsTools = ["List"] as const satisfies ReadonlyArray<
  DomainAi.Exposable<typeof AuditLogsApi>
>;

/** What an agent gets of billing: where the customer stands and a month's usage. Spend caps are a person's to set. */
export const billingTools = ["Standing.get", "Usage.get"] as const satisfies ReadonlyArray<
  DomainAi.Exposable<typeof BillingApi>
>;

/**
 * What an agent gets of the accounts: the list and each account's details,
 * to know where a post can go. Disconnecting, turning off and connect links
 * are a person's.
 */
export const socialAccountsTools = ["Roster.get", "Details.get"] as const satisfies ReadonlyArray<
  DomainAi.Exposable<typeof SocialAccountsApi>
>;

/**
 * What an agent gets of the media: the list, a file's details, the
 * workspace's storage, and describing a file. Uploading sends bytes, which
 * an agent's tool call does not carry; deleting is a person's.
 */
export const mediaTools = [
  "List",
  "Details.get",
  "Usage.get",
  "DescribeAsset",
] as const satisfies ReadonlyArray<DomainAi.Exposable<typeof MediaApi>>;

/**
 * What an agent gets of publishing: writing, checking, copying, scheduling,
 * changing a scheduled post, taking back and cancelling posts, retrying a
 * target that failed, the list, a post's details, attempts and changes,
 * what a workspace saved, and what an account's platform tells the
 * composer; saving queues, tags, signatures and social account sets, and tagging
 * posts. Deleting, approving and rejecting, choosing which posts wait for
 * an approval, confirming what became of an unconfirmed target, changing
 * or deleting a live post on its platform, removing what a workspace
 * saved, and review links (a link's id is the digest of its token, which
 * acts as the link) are a person's.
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
  // What each account's platform lets a post do, a post's approvals as they went, and its review threads: reads.
  "Abilities",
  "ApprovalHistory.get",
  "ReviewThreads.get",
] as const satisfies ReadonlyArray<DomainAi.Exposable<typeof PublishingApi>>;

/**
 * What an agent gets of the inbox: the threads, comments, reviews and
 * conversations, replying to a comment or a review, archiving and
 * reopening, hiding or deleting a comment, what each account can do and
 * the automations' list, private replies and messages (on the accounts whose messages
 * are on, and only for an application the workspace allowed). Changing
 * automations, confirming an answer that was lost, withdrawing a review's
 * reply and turning messages on are a person's.
 */
export const inboxTools = [
  "ReplyToComment",
  "CommentOnPost",
  "ArchiveComment",
  "OpenComment",
  "ReplyToReview",
  "ReplyPrivately",
  "SendMessage",
  "MarkConversationRead",
  "ModerateComment",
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

/** What an agent gets of analytics: every report. */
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
 * What an agent gets of ads: the ad accounts, their spending, the boosts
 * and their campaigns and numbers, and pausing or stopping a boost. Spending
 * (a boost, resuming a boost, allowing an account to spend) and disconnecting
 * are a person's.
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

/** What an agent gets of automations: reading rules, runs, checks, actions, controls, and pausing/activating rules. */
export const automationsTools = [
  "CreateAutomation",
  "UpdateAutomation",
  "ActivateAutomation",
  "PauseAutomation",
  "CreateSequence",
  "UpdateSequence",
  "ActivateSequence",
  "PauseSequence",
  "EnrollContact",
  "UnenrollContact",
  "CreateWorkflow",
  "UpdateWorkflow",
  "ActivateWorkflow",
  "PauseWorkflow",
  "RestoreWorkflowVersion",
  "CreateAdRule",
  "UpdateAdRule",
  "ActivateAdRule",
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

/** What an agent gets of blogs: writing, scheduling and updating articles, and the reads. Deleting and taking one off its site are a person's. */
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

/** What an agent gets of webhooks: the endpoints, the delivery log, a test event and resending. Secrets, changes and deletions are a person's. */
export const webhooksTools = [
  "SendTest",
  "ResendDelivery",
  "Endpoints.get",
  "Standing.get",
  "List",
] as const satisfies ReadonlyArray<DomainAi.Exposable<typeof WebhooksApi>>;

/** What an agent gets of the assistant: the providers and a generation's progress. Starting one spends; choosing a model is configuration. */
export const assistantTools = ["Providers.get", "Progress.get"] as const satisfies ReadonlyArray<
  DomainAi.Exposable<typeof AssistantApi>
>;

/**
 * The headers each tool call carries to the model: the MCP request's, so an
 * agent signs in as any other client does, with the `mcp` surface set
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
 * Each domain's tools, registered on the `McpServer` in scope. They are two
 * Layers, not one: the host gives each its own model (see `hostPeal` in
 * peal-server).
 */
export const ShortLinksTools = DomainAi.toMcp(ShortLinksApi, { expose: shortLinksTools, headers });
export const AuditLogsTools = DomainAi.toMcp(AuditLogsApi, { expose: auditLogsTools, headers });
export const BillingTools = DomainAi.toMcp(BillingApi, { expose: billingTools, headers });
export const SocialAccountsTools = DomainAi.toMcp(SocialAccountsApi, {
  expose: socialAccountsTools,
  headers,
});
export const MediaTools = DomainAi.toMcp(MediaApi, { expose: mediaTools, headers });
export const PublishingTools = DomainAi.toMcp(PublishingApi, { expose: publishingTools, headers });
export const InboxTools = DomainAi.toMcp(InboxApi, { expose: inboxTools, headers });
export const AnalyticsTools = DomainAi.toMcp(AnalyticsApi, { expose: analyticsTools, headers });
export const AdsTools = DomainAi.toMcp(AdsApi, { expose: adsTools, headers });
export const AutomationsTools = DomainAi.toMcp(AutomationsApi, {
  expose: automationsTools,
  headers,
});
export const BlogsTools = DomainAi.toMcp(BlogsApi, { expose: blogsTools, headers });
export const WebhooksTools = DomainAi.toMcp(WebhooksApi, { expose: webhooksTools, headers });
export const AssistantTools = DomainAi.toMcp(AssistantApi, { expose: assistantTools, headers });

/** What `tools/list` shows of every tool: name, description, hints and schemas. */
export const listing = () =>
  [
    DomainAi.toToolkit(ShortLinksApi, { expose: shortLinksTools }).toolkit,
    DomainAi.toToolkit(AuditLogsApi, { expose: auditLogsTools }).toolkit,
    DomainAi.toToolkit(BillingApi, { expose: billingTools }).toolkit,
    DomainAi.toToolkit(SocialAccountsApi, { expose: socialAccountsTools }).toolkit,
    DomainAi.toToolkit(MediaApi, { expose: mediaTools }).toolkit,
    DomainAi.toToolkit(PublishingApi, { expose: publishingTools }).toolkit,
    DomainAi.toToolkit(InboxApi, { expose: inboxTools }).toolkit,
    DomainAi.toToolkit(AnalyticsApi, { expose: analyticsTools }).toolkit,
    DomainAi.toToolkit(AdsApi, { expose: adsTools }).toolkit,
    DomainAi.toToolkit(AutomationsApi, { expose: automationsTools }).toolkit,
    DomainAi.toToolkit(BlogsApi, { expose: blogsTools }).toolkit,
    DomainAi.toToolkit(WebhooksApi, { expose: webhooksTools }).toolkit,
    DomainAi.toToolkit(AssistantApi, { expose: assistantTools }).toolkit,
  ].flatMap((toolkit) =>
    Object.values(toolkit.tools).map((tool) => ({
      name: tool.name,
      description: Tool.getDescription(tool),
      annotations: {
        readOnlyHint: Context.get(tool.annotations, Tool.Readonly),
        destructiveHint: Context.get(tool.annotations, Tool.Destructive),
        idempotentHint: Context.get(tool.annotations, Tool.Idempotent),
        openWorldHint: Context.get(tool.annotations, Tool.OpenWorld),
      },
      inputSchema: Tool.getJsonSchema(tool),
      outputSchema: Tool.getJsonSchemaFromSchema(tool.successSchema),
    })),
  );

/** One MCP server named `peal`, Streamable HTTP at `path` on the server's router. */
export const transport = (path: `/${string}` = "/mcp") =>
  McpServer.layerHttp({
    name: "peal",
    version: "0.0.0",
    path,
    protocols: [McpProtocol.v2025_11_25],
  });

type Host = Layer.Layer<any, any, never>;

/** A domain's tools over its host, when that model is hosted. */
const whenHosted = <A, E, R>(host: Host | undefined, tools: Layer.Layer<A, E, R>) =>
  host === undefined ? Layer.empty : tools.pipe(Layer.provide(host));

/**
 * Every domain's tools on one MCP server, each over the Layer that hosts
 * its model. All but the first two are optional: a server that hosts only
 * those still serves theirs. A person's own notifications and legal
 * connections, and the agent's sessions, are never tools: an agent is an
 * application, and those are a person's in their own session.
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
    readonly assistant?: Host;
  },
  path: `/${string}` = "/mcp",
) =>
  Layer.mergeAll(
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
    whenHosted(hosts.assistant, AssistantTools),
  ).pipe(Layer.provide(transport(path)));
