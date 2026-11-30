import * as DomainAi from "@alchemy.run/domain/Ai";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { MemberApi as BillingApi } from "peal-domain-billing/MemberApi.api";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import * as McpProtocol from "effect/ai/McpProtocol";
import * as Tool from "effect/ai/Tool";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as Option from "effect/Option";
import { surfaceHeader } from "peal-domain-shared/Audit.middleware";
import * as McpServer from "effect/ai/McpServer";
import * as Layer from "effect/Layer";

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
export const auditLogsTools = ["List"] as const satisfies ReadonlyArray<DomainAi.Exposable<typeof AuditLogsApi>>;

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
export const mediaTools = ["List", "Details.get", "Usage.get", "DescribeAsset"] as const satisfies ReadonlyArray<
  DomainAi.Exposable<typeof MediaApi>
>;

/**
 * What an agent gets of publishing: writing, scheduling, taking back and
 * cancelling posts, retrying a target that failed, the list and a post's
 * details; saving queues, tags, signatures and social account sets, and tagging
 * posts. Deleting, approving and rejecting, choosing which posts wait for
 * an approval, confirming what became of an unconfirmed target, changing
 * or deleting a live post on its platform, and removing what a workspace
 * saved are a person's.
 */
export const publishingTools = [
  "CreatePost",
  "EditPost",
  "SchedulePost",
  "SendPost",
  "UnschedulePost",
  "CancelPost",
  "RetryTarget",
  "CreateQueue",
  "ChangeQueue",
  "CreateTag",
  "TagPost",
  "CreateSignature",
  "ChangeSignature",
  "CreateSocialAccountSet",
  "ChangeSocialAccountSet",
  "List",
  "Details.get",
  "Approvals.get",
  "Timetable.get",
  "TagCard.get",
  "PostTagList.get",
  "SignatureCard.get",
  "SetCard.get",
] as const satisfies ReadonlyArray<DomainAi.Exposable<typeof PublishingApi>>;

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
export const SocialAccountsTools = DomainAi.toMcp(SocialAccountsApi, { expose: socialAccountsTools, headers });
export const MediaTools = DomainAi.toMcp(MediaApi, { expose: mediaTools, headers });
export const PublishingTools = DomainAi.toMcp(PublishingApi, { expose: publishingTools, headers });

/** What `tools/list` shows of every tool: name, description, hints and schemas. */
export const listing = () =>
  [
    DomainAi.toToolkit(ShortLinksApi, { expose: shortLinksTools }).toolkit,
    DomainAi.toToolkit(AuditLogsApi, { expose: auditLogsTools }).toolkit,
    DomainAi.toToolkit(BillingApi, { expose: billingTools }).toolkit,
    DomainAi.toToolkit(SocialAccountsApi, { expose: socialAccountsTools }).toolkit,
    DomainAi.toToolkit(MediaApi, { expose: mediaTools }).toolkit,
    DomainAi.toToolkit(PublishingApi, { expose: publishingTools }).toolkit,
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
  McpServer.layerHttp({ name: "peal", version: "0.0.0", path, protocols: [McpProtocol.v2025_11_25] });

// oxlint-disable-next-line typescript/no-explicit-any -- a host's services are whatever its model provides
type Host = Layer.Layer<any, any, never>;

/** A domain's tools over its host, when that model is hosted. */
const whenHosted = <A, E, R>(host: Host | undefined, tools: Layer.Layer<A, E, R>) =>
  host === undefined ? Layer.empty : tools.pipe(Layer.provide(host));

/**
 * Every domain's tools on one MCP server, each over the Layer that hosts
 * its model. The models added this wave are optional: a server that hosts
 * only the first ones still serves theirs.
 */
export const layerHttp = <S, ES, RS, A, EA, RA>(
  hosts: {
    readonly shortLinks: Layer.Layer<S, ES, RS>;
    readonly auditLogs: Layer.Layer<A, EA, RA>;
    readonly billing?: Host;
    readonly socialAccounts?: Host;
    readonly media?: Host;
    readonly publishing?: Host;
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
  ).pipe(Layer.provide(transport(path)));
