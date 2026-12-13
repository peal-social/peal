import type * as Domain from "@alchemy.run/domain";
import * as DomainHttp from "@alchemy.run/domain/Http";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiError from "effect/http-api/HttpApiError";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { StaffApi as AccessStaffApi } from "peal-domain-access/StaffApi.api";
import { MemberApi as AdsApi } from "peal-domain-ads/MemberApi.api";
import { MemberApi as AgentApi } from "peal-domain-agent/MemberApi.api";
import { MemberApi as AnalyticsApi } from "peal-domain-analytics/MemberApi.api";
import { MemberApi as AssistantApi } from "peal-domain-assistant/MemberApi.api";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { StaffApi as AuditLogsStaffApi } from "peal-domain-audit-logs/StaffApi.api";
import { MemberApi as AutomationsApi } from "peal-domain-automations/MemberApi.api";
import { MemberApi as BillingApi } from "peal-domain-billing/MemberApi.api";
import { StaffApi as BillingStaffApi } from "peal-domain-billing/StaffApi.api";
import { MemberApi as BlogsApi } from "peal-domain-blogs/MemberApi.api";
import { MemberApi as InboxApi } from "peal-domain-inbox/MemberApi.api";
import { MemberApi as LegalApi } from "peal-domain-legal/MemberApi.api";
import { StaffApi as LegalStaffApi } from "peal-domain-legal/StaffApi.api";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as NotificationsApi } from "peal-domain-notifications/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { StaffApi as PublishingStaffApi } from "peal-domain-publishing/StaffApi.api";
import { VisitorApi } from "peal-domain-publishing/VisitorApi.api";
import { surfaceHeader } from "peal-domain-shared/Audit.middleware";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import { StaffApi as ShortLinksStaffApi } from "peal-domain-short-links/StaffApi.api";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { MemberApi as WebhooksApi } from "peal-domain-webhooks/MemberApi.api";
import { StaffApi as WebhooksStaffApi } from "peal-domain-webhooks/StaffApi.api";
import * as PealMcp from "peal-mcp/PealMcp";
import { PartnerRoutes } from "./Access/PartnerRoutes.ts";
import { AdsSignInRoutes } from "./Ads/SignInRoutes.ts";
import { AiRoutes } from "./Agent/Routes.ts";
import { MakingRoutes } from "./Assistant/MakingRoutes.ts";
import { Auth } from "./Auth/Auth.ts";
import { Authenticator } from "./Auth/Authenticator.ts";
import { MeExportRoutes, MeRoutes } from "./Auth/Me.ts";
import { MemberDirectoryRoutes } from "./Auth/MemberDirectory.ts";
import { AuthRoutes, KeyRoutes } from "./Auth/Routes.ts";
import { StaffAccountRoutes } from "./Auth/StaffAccounts.ts";
import { StaffUserRoutes } from "./Auth/StaffUsers.ts";
import { inWorkspaceOfPath, inWorkspacePath } from "./Auth/WorkspacePath.ts";
import { BillingRoutes } from "./Billing/BillingRoutes.ts";
import { ContractRoutes } from "./Billing/ContractRoutes.ts";
import { clientAddressSettings } from "./ClientAddress.ts";
import { ClientErrorRoutes } from "./ClientErrors.ts";
import { HealthRoutes } from "./Health.ts";
import { PlatformEventRoutes } from "./Inbox/PlatformEvents.ts";
import { EmailAssetRoutes } from "./Mail/EmailAssets.ts";
import { McpPublicAddress } from "./McpAddress.ts";
import { UnsubscribeRoutes } from "./Notifications/Unsubscribe.ts";
import { BlueskyClientRoutes } from "./Platforms/Bluesky/ClientRoutes.ts";
import { ConnectRoutes, LinkRoutes } from "./Platforms/Connect/ConnectRoutes.ts";
import { ProtocolRateLimit } from "./Public/ProtocolRateLimit.ts";
import { PublicApiLive } from "./Public/PublicApiLive.ts";
import { StaffRateLimitRoutes } from "./Public/StaffRateLimits.ts";
import { ReviewLinkRoutes } from "./Publishing/ReviewLinkRoutes.ts";
import { create } from "./ShortLinks/Create.ts";
import { follow } from "./ShortLinks/Follow.ts";
import { LinkStanding } from "./ShortLinks/LinkStanding.ts";
import { ShortCodes } from "./ShortLinks/ShortCodes.ts";
import { ShortLinkBase } from "./ShortLinks/ShortLinkBase.ts";
import { DataDeletionRoutes } from "./SocialAccounts/DataDeletionRoutes.ts";
import { StaffPublicAddress } from "./StaffAddress.ts";
import { StaffHealthRoutes } from "./StaffHealth.ts";
import { TestFakeRoutes } from "./TestFakes.ts";
import { TestRoutes } from "./TestRoutes.ts";
import { WebhookRoutes } from "./Webhooks/WebhookRoutes.ts";

/**
 * `GET /l/{code}`: the redirect, what every short address is. Also at
 * `/api/l/{code}`, where the link domain's edge rewrite (`/<code>` to
 * `/api/l/<code>`, the Account stack's) and the tunnel's route send it:
 * an edge that forwards only `/api/*` to the server reaches it there.
 */
class RedirectGroup extends HttpApiGroup.make("redirect")
  .add(HttpApiEndpoint.get("follow", "/l/:code", { params: { code: Schema.String } }))
  .add(HttpApiEndpoint.get("followAtApi", "/api/l/:code", { params: { code: Schema.String } })) {}

/**
 * `POST /test/create`: create links as publishing does, for the deployed
 * tests only (issuing has no public endpoint). Off unless
 * `SHORT_LINKS_TEST_ROUTES=on`.
 */
class TestGroup extends HttpApiGroup.make("test").add(
  HttpApiEndpoint.post("create", "/test/create", {
    payload: Schema.Struct({
      workspaceId: WorkspaceId,
      socialAccountId: SocialAccountId,
      postId: PostId,
      targetId: PostTargetId,
      part: Schema.Int,
      destinations: Schema.Array(Schema.String),
    }),
    success: Schema.Struct({ addresses: Schema.Array(Schema.String) }),
    error: HttpApiError.NotFound,
  }),
) {}

export class ServerApi extends HttpApi.make("PealServer").add(RedirectGroup).add(TestGroup) {}

const header = (headers: Headers.Headers, name: string) =>
  Option.getOrUndefined(Headers.get(headers, name));

/** What `follow` and `create` read, resolved once when the routes are built. */
const useCases = Effect.context<
  Domain.Api.ClientKey<"short-links-internal"> | LinkStanding | ShortCodes | ShortLinkBase
>();

const RedirectLive = HttpApiBuilder.group(ServerApi, "redirect", (handlers) =>
  Effect.gen(function* () {
    const services = yield* useCases;

    const answer = (
      code: string,
      request: { readonly method: string; readonly headers: Headers.Headers },
    ) =>
      follow(code, {
        method: request.method,
        purpose: header(request.headers, "sec-purpose") ?? header(request.headers, "purpose"),
        userAgent: header(request.headers, "user-agent"),
      }).pipe(
        Effect.map((followed) => {
          if (followed._tag === "found") {
            return HttpServerResponse.redirect(followed.destination, { status: 302 });
          }
          // The answer's code, as the uptime monitor's check reads it; nothing of the link.
          return followed._tag === "disabled"
            ? HttpServerResponse.jsonUnsafe({ code: "gone" }, { status: 410 })
            : HttpServerResponse.jsonUnsafe({ code: "not_found" }, { status: 404 });
        }),
        Effect.provide(services),
      );
    return handlers
      .handle("follow", ({ params, request }) => answer(params.code, request))
      .handle("followAtApi", ({ params, request }) => answer(params.code, request));
  }),
);

const TestLive = HttpApiBuilder.group(ServerApi, "test", (handlers) =>
  Effect.gen(function* () {
    const services = yield* useCases;
    const on = yield* Config.String("SHORT_LINKS_TEST_ROUTES").pipe(Config.withDefault("off"));

    return handlers.handle("create", ({ payload }) =>
      on === "on"
        ? create(payload).pipe(
            Effect.map((addresses) => ({ addresses })),
            Effect.provide(services),
          )
        : Effect.fail(HttpApiError.NotFound.make()),
    );
  }),
);

/**
 * The staff's calls, as the domain publishes them, each under its model:
 * `POST /staff/short-links/DisableLink`, `/staff/short-links/EnableLink`;
 * the webhooks' oversight of a workspace's endpoints and deliveries (hosts
 * and statuses, never a receiver's answer); the legal officers' requests
 * and answers; billing's payment method requirement, free tier, credit
 * problems and the contract requests left to staff.
 */
const ShortLinksStaffHttp = DomainHttp.toHttpApi(ShortLinksStaffApi, {
  expose: ["DisableLink", "EnableLink", "Oversight.get"],
});
const WebhooksStaffHttp = DomainHttp.toHttpApi(WebhooksStaffApi, {
  expose: ["Oversight.get", "Deliveries"],
});
const LegalStaffHttp = DomainHttp.toHttpApi(LegalStaffApi, {
  expose: ["AnswerRequest", "Requests", "Answer", "Standing"],
});
const BillingStaffHttp = DomainHttp.toHttpApi(BillingStaffApi, {
  expose: [
    "RequirePaymentMethod",
    "RestoreFreeTier",
    "GrantLimitOverride",
    "RevokeLimitOverride",
    "SettleCreditProblem",
    "Oversight.get",
    "LimitOverrides.get",
    "CreditProblems.get",
    // The contract requests the form could not apply: read, applied or closed by staff.
    "OpenRequests.get",
    "Senders",
    "ApplyRequest",
    "CloseRequest",
  ],
});
// A workspace by its id or slug and a person's workspaces; the staff's own audit log.
const AccessStaffHttp = DomainHttp.toHttpApi(AccessStaffApi, {
  expose: ["Oversight", "Belongings"],
});
const AuditLogsStaffHttp = DomainHttp.toHttpApi(AuditLogsStaffApi, { expose: ["StaffEntries"] });
// The posts due and overdue across every workspace: the publishing side of the server's health.
const PublishingStaffHttp = DomainHttp.toHttpApi(PublishingStaffApi, { expose: ["Due"] });
export class StaffServerApi extends HttpApi.make("PealStaff")
  .add(ShortLinksStaffHttp.group.prefix("/staff/short-links"))
  .add(WebhooksStaffHttp.group.prefix("/staff/webhooks"))
  .add(LegalStaffHttp.group.prefix("/staff/legal"))
  .add(BillingStaffHttp.group.prefix("/staff/billing"))
  .add(AccessStaffHttp.group.prefix("/staff/access"))
  .add(AuditLogsStaffHttp.group.prefix("/staff/audit-logs"))
  .add(PublishingStaffHttp.group.prefix("/staff/publishing")) {}

/**
 * The Domain protocol (`Domain.protocolHttp`) for each member-facing Api,
 * one URL each: a client of an Api speaks only its own RPCs. Each is also
 * served at `/api/rpc/<api>`, so an edge that sends `/api/*` straight to
 * the server serves the web app's calls without its forward, and the
 * command line's (`peal <api>` calls `/api/rpc/<api>`). No `-internal` Api is
 * ever served; the agent's is the web app's alone (no command line, no MCP).
 */
export const rpcPaths = {
  "short-links": "/rpc/short-links",
  "audit-logs": "/rpc/audit-logs",
  access: "/rpc/access",
  billing: "/rpc/billing",
  "social-accounts": "/rpc/social-accounts",
  media: "/rpc/media",
  publishing: "/rpc/publishing",
  /** A review link's visitors: no session, the link's token is the credential (`VisitorCheck`). */
  "publishing-visitor": "/rpc/publishing-visitor",
  inbox: "/rpc/inbox",
  analytics: "/rpc/analytics",
  ads: "/rpc/ads",
  automations: "/rpc/automations",
  blogs: "/rpc/blogs",
  webhooks: "/rpc/webhooks",
  notifications: "/rpc/notifications",
  legal: "/rpc/legal",
  assistant: "/rpc/assistant",
  agent: "/rpc/agent",
  /** Staff-only Domain protocol endpoints (authenticated as staff; never exposed to members). */
  "access-staff": "/rpc/access-staff",
  "audit-logs-staff": "/rpc/audit-logs-staff",
  "billing-staff": "/rpc/billing-staff",
  "legal-staff": "/rpc/legal-staff",
  "publishing-staff": "/rpc/publishing-staff",
  "short-links-staff": "/rpc/short-links-staff",
  "webhooks-staff": "/rpc/webhooks-staff",
} as const;

type Host = Layer.Layer<any, any, never>;

/**
 * The hosts of the models besides the first three. Each is optional, so a
 * caller that hosts fewer (a test of one model) still builds: a model whose
 * host is missing has no route. `serving` is what the routes beside the
 * Domain protocol run with (the connect flow, the inbox's events, the
 * unsubscribe link's signer), from `hostPeal`.
 */
export interface Hosts {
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
  readonly notifications?: Host;
  readonly legal?: Host;
  readonly assistant?: Host;
  readonly agent?: Host;
  readonly serving?: Host;
}

/** A route over a model's host, when that model is hosted. */
const whenHosted = <A, E, R>(host: Host | undefined, route: Layer.Layer<A, E, R>) =>
  host === undefined ? Layer.empty : route.pipe(Layer.provide(host));

/**
 * The headers that carry a client's address, whatever `AUTH_IP_HEADERS`
 * names: only the HTTP request, as the edge set it, says where a client
 * is, never a message the client wrote.
 */
const addressHeaders = [
  "x-forwarded-for",
  "x-real-ip",
  "cf-connecting-ip",
  "true-client-ip",
  "forwarded",
  "x-client-ip",
];

/**
 * One NDJSON line of the Domain protocol, with the `rpc` surface set on its
 * request: a client's own value for the header is dropped, and the route's
 * appended last, so it wins. The message's own headers that would name the
 * client's address (`addressHeaders`, and those `AUTH_IP_HEADERS` names,
 * `named`) are dropped too: the legal journal and every limit by address
 * read the HTTP request's alone.
 */
export const stampRpc = (line: string, named: ReadonlyArray<string> = []): string => {
  if (line.trim() === "") return line;
  try {
    const message = JSON.parse(line) as { _tag?: unknown; headers?: unknown };
    if (message._tag !== "Request" || !Array.isArray(message.headers)) return line;
    const dropped = new Set([
      surfaceHeader,
      ...addressHeaders,
      ...named.map((name) => name.toLowerCase()),
    ]);
    const kept = (message.headers as ReadonlyArray<readonly [string, string]>).filter(
      ([name]) => !dropped.has(name.toLowerCase()),
    );
    return JSON.stringify({ ...message, headers: [...kept, [surfaceHeader, "rpc"]] });
  } catch {
    return line;
  }
};

/**
 * An Api's Domain protocol, with the `rpc` surface set whatever its client
 * sent. The RPC server puts the HTTP request's headers first and each
 * message's own headers after them (`requestHeaders.concat(message.headers)`
 * in effect/rpc/RpcServer.ts), and `Headers.fromInput` joins a header given
 * twice ("rpc, api"): so the route removes the header from the HTTP request
 * and sets it in each message, last.
 */
const atRpc = <E, R>(
  fetch: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R | HttpServerRequest>,
) =>
  Effect.flatMap(
    Effect.zip(HttpServerRequest, Effect.orDie(clientAddressSettings)),
    ([request, { ipAddressHeaders }]) =>
      Effect.flatMap(Effect.orDie(request.text), (text) => {
        const body = text
          .split("\n")
          .map((line) => stampRpc(line, ipAddressHeaders))
          .join("\n");
        const stamped = Object.create(request, {
          // Removed here and set in each message: a header in both would be joined ("rpc, api").
          headers: { value: Headers.remove(request.headers, surfaceHeader) },
          text: { value: Effect.succeed(body) },
        }) as typeof request;
        return fetch.pipe(Effect.provideService(HttpServerRequest, stamped));
      }),
  );

/**
 * An Api's Domain protocol at `/rpc/<api>` and `/api/rpc/<api>`, and each
 * also at `.../w/<workspace>`: the workspace named in the path, which a live
 * read over a WebSocket (no headers of its own) needs, as `peal-workspace`.
 */
const servedAt = <E, R>(
  path: `/rpc/${string}`,
  fetch: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R | HttpServerRequest>,
) =>
  Layer.mergeAll(
    HttpRouter.add("*", path, atRpc(fetch)),
    HttpRouter.add("*", `/api${path}`, atRpc(fetch)),
    HttpRouter.add("*", inWorkspacePath(path), fetch.pipe(atRpc, inWorkspaceOfPath)),
    HttpRouter.add("*", inWorkspacePath(`/api${path}`), fetch.pipe(atRpc, inWorkspaceOfPath)),
  );

const McpCallerResolverLive = Layer.effect(
  PealMcp.McpCallerResolver,
  Effect.map(Authenticator, (authenticator) => ({
    resolve: (requestHeaders: Headers.Input) =>
      authenticator.authenticate(Headers.fromInput(requestHeaders), { write: false }).pipe(
        Effect.map((actor) =>
          actor._tag === "Member"
            ? Option.some<PealMcp.McpCaller>({
                workspaceId: actor.workspaceId,
                credential: actor.via?._tag ?? "Session",
                permissions: actor.permissions,
              })
            : Option.none<PealMcp.McpCaller>(),
        ),
        Effect.orElseSucceed(() => Option.none<PealMcp.McpCaller>()),
      ),
  })),
);

/**
 * Every route the server answers, on one router. Whatever serves a model's
 * Api is given that model's host alone (see `hostPeal`); the public API,
 * the redirect, the test routes, Better Auth's routes, key issuance, the
 * platforms' sign-in and events, the payment provider's events and the
 * unsubscribe link use the long-lived clients in `clients` and what
 * `serving` holds.
 */
export const routesOf = <CS, ES, RS, CA, EA, RA, CX, EX, RX, CC, EC, RC>(
  host: {
    readonly shortLinks: Layer.Layer<CS, ES, RS>;
    readonly auditLogs: Layer.Layer<CA, EA, RA>;
    readonly access: Layer.Layer<CX, EX, RX>;
    readonly clients: Layer.Layer<CC, EC, RC>;
  } & Hosts,
) =>
  Layer.mergeAll(
    whenHosted(host.serving, PublicApiLive),
    HttpApiBuilder.layer(ServerApi).pipe(Layer.provide(Layer.mergeAll(RedirectLive, TestLive))),
    HttpApiBuilder.layer(StaffServerApi).pipe(
      Layer.provide(
        Layer.mergeAll(
          ShortLinksStaffHttp.layerFor(StaffServerApi).pipe(Layer.provide(host.shortLinks)),
          whenHosted(host.webhooks, WebhooksStaffHttp.layerFor(StaffServerApi)),
          whenHosted(host.legal, LegalStaffHttp.layerFor(StaffServerApi)),
          whenHosted(host.billing, BillingStaffHttp.layerFor(StaffServerApi)),
          AccessStaffHttp.layerFor(StaffServerApi).pipe(Layer.provide(host.access)),
          AuditLogsStaffHttp.layerFor(StaffServerApi).pipe(Layer.provide(host.auditLogs)),
          whenHosted(host.publishing, PublishingStaffHttp.layerFor(StaffServerApi)),
        ),
      ),
    ),
    // The Domain protocol for each member-facing Api, built over its own model.
    Layer.unwrap(
      Effect.map(ShortLinksApi, (api) => servedAt(rpcPaths["short-links"], api.fetch)),
    ).pipe(Layer.provide(host.shortLinks)),
    Layer.unwrap(
      Effect.map(AuditLogsApi, (api) => servedAt(rpcPaths["audit-logs"], api.fetch)),
    ).pipe(Layer.provide(host.auditLogs)),
    Layer.unwrap(Effect.map(AccessApi, (api) => servedAt(rpcPaths.access, api.fetch))).pipe(
      Layer.provide(host.access),
    ),
    whenHosted(
      host.billing,
      Layer.unwrap(Effect.map(BillingApi, (api) => servedAt(rpcPaths.billing, api.fetch))),
    ),
    whenHosted(
      host.socialAccounts,
      Layer.unwrap(
        Effect.map(SocialAccountsApi, (api) => servedAt(rpcPaths["social-accounts"], api.fetch)),
      ),
    ),
    whenHosted(
      host.media,
      Layer.unwrap(Effect.map(MediaApi, (api) => servedAt(rpcPaths.media, api.fetch))),
    ),
    whenHosted(
      host.publishing,
      Layer.unwrap(Effect.map(PublishingApi, (api) => servedAt(rpcPaths.publishing, api.fetch))),
    ),
    whenHosted(
      host.publishing,
      Layer.unwrap(
        Effect.map(VisitorApi, (api) => servedAt(rpcPaths["publishing-visitor"], api.fetch)),
      ),
    ),
    whenHosted(
      host.inbox,
      Layer.unwrap(Effect.map(InboxApi, (api) => servedAt(rpcPaths.inbox, api.fetch))),
    ),
    whenHosted(
      host.analytics,
      Layer.unwrap(Effect.map(AnalyticsApi, (api) => servedAt(rpcPaths.analytics, api.fetch))),
    ),
    whenHosted(
      host.ads,
      Layer.unwrap(Effect.map(AdsApi, (api) => servedAt(rpcPaths.ads, api.fetch))),
    ),
    whenHosted(
      host.automations,
      Layer.unwrap(Effect.map(AutomationsApi, (api) => servedAt(rpcPaths.automations, api.fetch))),
    ),
    whenHosted(
      host.blogs,
      Layer.unwrap(Effect.map(BlogsApi, (api) => servedAt(rpcPaths.blogs, api.fetch))),
    ),
    whenHosted(
      host.webhooks,
      Layer.unwrap(Effect.map(WebhooksApi, (api) => servedAt(rpcPaths.webhooks, api.fetch))),
    ),
    whenHosted(
      host.notifications,
      Layer.unwrap(
        Effect.map(NotificationsApi, (api) => servedAt(rpcPaths.notifications, api.fetch)),
      ),
    ),
    whenHosted(
      host.legal,
      Layer.unwrap(Effect.map(LegalApi, (api) => servedAt(rpcPaths.legal, api.fetch))),
    ),
    whenHosted(
      host.assistant,
      Layer.unwrap(Effect.map(AssistantApi, (api) => servedAt(rpcPaths.assistant, api.fetch))),
    ),
    whenHosted(
      host.agent,
      Layer.unwrap(Effect.map(AgentApi, (api) => servedAt(rpcPaths.agent, api.fetch))),
    ),
    // The Domain protocol for each staff-facing Api, built over its own model.
    Layer.unwrap(
      Effect.map(ShortLinksStaffApi, (api) => servedAt(rpcPaths["short-links-staff"], api.fetch)),
    ).pipe(Layer.provide(host.shortLinks)),
    Layer.unwrap(
      Effect.map(AuditLogsStaffApi, (api) => servedAt(rpcPaths["audit-logs-staff"], api.fetch)),
    ).pipe(Layer.provide(host.auditLogs)),
    Layer.unwrap(
      Effect.map(AccessStaffApi, (api) => servedAt(rpcPaths["access-staff"], api.fetch)),
    ).pipe(Layer.provide(host.access)),
    whenHosted(
      host.billing,
      Layer.unwrap(
        Effect.map(BillingStaffApi, (api) => servedAt(rpcPaths["billing-staff"], api.fetch)),
      ),
    ),
    whenHosted(
      host.publishing,
      Layer.unwrap(
        Effect.map(PublishingStaffApi, (api) => servedAt(rpcPaths["publishing-staff"], api.fetch)),
      ),
    ),
    whenHosted(
      host.webhooks,
      Layer.unwrap(
        Effect.map(WebhooksStaffApi, (api) => servedAt(rpcPaths["webhooks-staff"], api.fetch)),
      ),
    ),
    whenHosted(
      host.legal,
      Layer.unwrap(
        Effect.map(LegalStaffApi, (api) => servedAt(rpcPaths["legal-staff"], api.fetch)),
      ),
    ),
    // The assistant's suggestions and provider keys, and a conversation's transcript, over the agent's processes.
    whenHosted(host.agent, AiRoutes),
    // The images, voice-overs and transcripts the assistant makes in the request.
    whenHosted(host.assistant, MakingRoutes),
    // A review link's token, drawn by the server and answered once.
    whenHosted(host.publishing, ReviewLinkRoutes),
    // What runs beside the protocol, over the clients and `serving`.
    whenHosted(
      host.serving,
      Layer.mergeAll(
        ConnectRoutes,
        LinkRoutes,
        PlatformEventRoutes,
        UnsubscribeRoutes,
        DataDeletionRoutes,
        WebhookRoutes,
        TestFakeRoutes,
        AdsSignInRoutes,
        MeExportRoutes,
      ),
    ),
    HealthRoutes,
    BlueskyClientRoutes,
    TestRoutes,
    AuthRoutes,
    MemberDirectoryRoutes,
    MeRoutes,
    StaffUserRoutes,
    StaffAccountRoutes,
    StaffHealthRoutes,
    StaffRateLimitRoutes,
    KeyRoutes,
    PartnerRoutes,
    BillingRoutes,
    ContractRoutes,
    EmailAssetRoutes,
    ClientErrorRoutes,
    // The public API's rate limit, on the Domain protocol and MCP too, for keys and applications.
    ProtocolRateLimit,
    // Keep AuthRoutes (`McpOriginGuard`) registered before `McpPublicAddress` so origin/auth checks
    // run outermost before `/api/mcp` is rewritten to `/mcp`; forward `mcpAllowedOrigins` to
    // `McpServer.layerHttp` so Effect's own origin check allows the same configured origins.
    Layer.unwrap(
      Effect.map(Auth, (auth) =>
        PealMcp.layerHttp(host, "/mcp", { allowedOrigins: auth.settings.mcpAllowedOrigins }),
      ),
    ).pipe(Layer.provide(McpCallerResolverLive)),
    // The same MCP server at its public address, `/api/mcp`.
    McpPublicAddress,
    // The same staff routes at their public address, `/api/staff/*`.
    StaffPublicAddress,
  ).pipe(Layer.provide(host.clients));

/**
 * The routes, served, with the long-lived clients they use.
 */
export const servePeal = <CS, ES, RS, CA, EA, RA, CX, EX, RX, CC, EC, RC>(
  host: {
    readonly shortLinks: Layer.Layer<CS, ES, RS>;
    readonly auditLogs: Layer.Layer<CA, EA, RA>;
    readonly access: Layer.Layer<CX, EX, RX>;
    readonly clients: Layer.Layer<CC, EC, RC>;
  } & Hosts,
) =>
  // What each request's handler reads is what the served router is given: the
  // long-lived clients, and what the routes beside the protocol run with.
  HttpRouter.serve(routesOf(host)).pipe(
    Layer.provide(host.serving ?? Layer.empty),
    Layer.provide(host.clients),
  );
