import type * as Domain from "@alchemy.run/domain";
import { Layer } from "effect";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import { MemberApi as AgentApi } from "peal-domain-agent/MemberApi.api";
import { MemberApi as AnalyticsApi } from "peal-domain-analytics/MemberApi.api";
import { MemberApi as AssistantApi } from "peal-domain-assistant/MemberApi.api";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { MemberApi as BillingApi } from "peal-domain-billing/MemberApi.api";
import { MemberApi as BlogsApi } from "peal-domain-blogs/MemberApi.api";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import { MemberApi as LegalApi } from "peal-domain-legal/MemberApi.api";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as NotificationsApi } from "peal-domain-notifications/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { VisitorApi as ReviewVisitorApi } from "peal-domain-publishing/VisitorApi.api";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { MemberApi as WebhooksApi } from "peal-domain-webhooks/MemberApi.api";

// The domain models the web app calls, each through its own Api's typed
// client (`Api.layerClient`): the server serves each Api's Domain protocol
// at `/rpc/<name>` (peal-server's `rpcPaths`), and the browser reaches it
// through the app's own origin at `/api/rpc/<name>`, which src/proxy.ts
// forwards there. A model joins this list when its screens are ported.

export { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";

export { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";

export { MemberApi as AnalyticsApi } from "peal-domain-analytics/MemberApi.api";

export { MemberApi as AgentApi } from "peal-domain-agent/MemberApi.api";

export { MemberApi as AssistantApi } from "peal-domain-assistant/MemberApi.api";

export { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";

export { MemberApi as LegalApi } from "peal-domain-legal/MemberApi.api";

export { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";

export { MemberApi as BillingApi } from "peal-domain-billing/MemberApi.api";

export { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";

export { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";

export { MemberApi as NotificationsApi } from "peal-domain-notifications/MemberApi.api";

export { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";

export { VisitorApi as ReviewVisitorApi } from "peal-domain-publishing/VisitorApi.api";

export { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";

export { MemberApi as BlogsApi } from "peal-domain-blogs/MemberApi.api";

export { MemberApi as WebhooksApi } from "peal-domain-webhooks/MemberApi.api";

/** The Apis the web app calls, by the name their Domain protocol is served under. */
export const domainApis = {
  access: AccessApi,
  ads: AdsApi,
  analytics: AnalyticsApi,
  agent: AgentApi,
  assistant: AssistantApi,
  "audit-logs": AuditLogsApi,
  legal: LegalApi,
  "short-links": ShortLinksApi,
  billing: BillingApi,
  inbox: InboxApi,
  media: MediaApi,
  notifications: NotificationsApi,
  publishing: PublishingApi,
  "publishing-visitor": ReviewVisitorApi,
  "social-accounts": SocialAccountsApi,
  blogs: BlogsApi,
  webhooks: WebhooksApi,
} as const;

export type DomainApiName = keyof typeof domainApis;

/** Every client the app's atoms and pages ask for. */
export type DomainClients =
  | Domain.Api.ClientKey<"access">
  | Domain.Api.ClientKey<"ads">
  | Domain.Api.ClientKey<"analytics">
  | Domain.Api.ClientKey<"agent">
  | Domain.Api.ClientKey<"assistant">
  | Domain.Api.ClientKey<"audit-logs">
  | Domain.Api.ClientKey<"legal">
  | Domain.Api.ClientKey<"short-links">
  | Domain.Api.ClientKey<"billing">
  | Domain.Api.ClientKey<"inbox">
  | Domain.Api.ClientKey<"media">
  | Domain.Api.ClientKey<"notifications">
  | Domain.Api.ClientKey<"publishing">
  | Domain.Api.ClientKey<"publishing-visitor">
  | Domain.Api.ClientKey<"social-accounts">
  | Domain.Api.ClientKey<"blogs">
  | Domain.Api.ClientKey<"webhooks">;

/** A client's protocol, as `Domain.protocolHttp` and its kin provide it. */
type Protocol = Layer.Success<ReturnType<typeof Domain.protocolHttp>>;

/** Where the browser reaches an Api: on the app's own origin, under `/api`. */
export const browserRpcPath = (name: DomainApiName): string =>
  `/api/rpc/${name}`;

/** Where the server serves an Api's Domain protocol. */
export const serverRpcPath = (name: DomainApiName): string => `/rpc/${name}`;

/**
 * Every client, each over the protocol `protocolAt` gives for its address:
 * the WebSocket protocol in the browser, the HTTP one on the server.
 */
export const clientsAt = <R>(
  protocolAt: (name: DomainApiName) => Layer.Layer<Protocol, never, R>
): Layer.Layer<DomainClients, never, R> =>
  Layer.mergeAll(
    AccessApi.layerClient.pipe(Layer.provide(protocolAt("access"))),
    AdsApi.layerClient.pipe(Layer.provide(protocolAt("ads"))),
    AnalyticsApi.layerClient.pipe(Layer.provide(protocolAt("analytics"))),
    AgentApi.layerClient.pipe(Layer.provide(protocolAt("agent"))),
    AssistantApi.layerClient.pipe(Layer.provide(protocolAt("assistant"))),
    AuditLogsApi.layerClient.pipe(Layer.provide(protocolAt("audit-logs"))),
    LegalApi.layerClient.pipe(Layer.provide(protocolAt("legal"))),
    ShortLinksApi.layerClient.pipe(Layer.provide(protocolAt("short-links"))),
    BillingApi.layerClient.pipe(Layer.provide(protocolAt("billing"))),
    InboxApi.layerClient.pipe(Layer.provide(protocolAt("inbox"))),
    MediaApi.layerClient.pipe(Layer.provide(protocolAt("media"))),
    NotificationsApi.layerClient.pipe(
      Layer.provide(protocolAt("notifications"))
    ),
    PublishingApi.layerClient.pipe(Layer.provide(protocolAt("publishing"))),
    ReviewVisitorApi.layerClient.pipe(
      Layer.provide(protocolAt("publishing-visitor"))
    ),
    SocialAccountsApi.layerClient.pipe(
      Layer.provide(protocolAt("social-accounts"))
    ),
    BlogsApi.layerClient.pipe(Layer.provide(protocolAt("blogs"))),
    WebhooksApi.layerClient.pipe(Layer.provide(protocolAt("webhooks")))
  );

/**
 * The options that name the workspace a call acts in: the `peal-workspace`
 * header the server's session reads (never the path, never the client as a
 * whole, so two workspaces' calls stay apart).
 */
export const inWorkspace = (workspaceId: string) => ({
  headers: { [workspaceHeader]: workspaceId },
});
