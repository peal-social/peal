import type * as Domain from "@alchemy.run/domain";
import * as DomainHttp from "@alchemy.run/domain/Http";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { MemberApi as BillingApi } from "peal-domain-billing/MemberApi.api";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { VisitorApi } from "peal-domain-publishing/VisitorApi.api";
import { MemberApi as AuditLogsApi } from "peal-domain-audit-logs/MemberApi.api";
import { surfaceHeader } from "peal-domain-shared/Audit.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import * as PealMcp from "peal-mcp/PealMcp";
import { MemberApi as ShortLinksApi } from "peal-domain-short-links/MemberApi.api";
import { StaffApi as ShortLinksStaffApi } from "peal-domain-short-links/StaffApi.api";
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
import { AuditLogsGroupLive } from "./Public/AuditLogsGroupLive.ts";
import { PublicApi } from "peal-contract/PublicApi";
import { ShortLinksGroupLive } from "./Public/ShortLinksGroupLive.ts";
import { AuthRoutes, KeyRoutes } from "./Auth/Routes.ts";
import { EmailAssetRoutes } from "./Mail/EmailAssets.ts";
import { follow } from "./ShortLinks/Follow.ts";
import { create } from "./ShortLinks/Create.ts";
import { LinkStanding } from "./ShortLinks/LinkStanding.ts";
import { ShortCodes } from "./ShortLinks/ShortCodes.ts";
import { ShortLinkBase } from "./ShortLinks/ShortLinkBase.ts";
import { TestRoutes } from "./TestRoutes.ts";

/** `GET /l/{code}`: the redirect, what every short address is. */
class RedirectGroup extends HttpApiGroup.make("redirect").add(
  HttpApiEndpoint.get("follow", "/l/:code", { params: { code: Schema.String } }),
) {}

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

const header = (headers: Headers.Headers, name: string) => Option.getOrUndefined(Headers.get(headers, name));

/** What `follow` and `create` read, resolved once when the routes are built. */
const useCases = Effect.context<
  Domain.Api.ClientKey<"short-links-internal"> | LinkStanding | ShortCodes | ShortLinkBase
>();

const RedirectLive = HttpApiBuilder.group(ServerApi, "redirect", (handlers) =>
  Effect.gen(function* () {
    const services = yield* useCases;
    return handlers.handle("follow", ({ params, request }) =>
      follow(params.code, {
        method: request.method,
        purpose: header(request.headers, "sec-purpose") ?? header(request.headers, "purpose"),
        userAgent: header(request.headers, "user-agent"),
      }).pipe(
        Effect.map((followed) =>
          followed._tag === "found"
            ? HttpServerResponse.redirect(followed.destination, { status: 302 })
            : HttpServerResponse.empty({ status: followed._tag === "disabled" ? 410 : 404 }),
        ),
        Effect.provide(services),
      ),
    );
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
        : Effect.fail(new HttpApiError.NotFound()),
    );
  }),
);

/**
 * The staff's commands, as the domain publishes them:
 * `POST /staff/short-links/DisableLink`, `/staff/short-links/EnableLink`.
 */
const ShortLinksStaffHttp = DomainHttp.toHttpApi(ShortLinksStaffApi, {
  expose: ["DisableLink", "EnableLink"],
});
export class StaffServerApi extends HttpApi.make("PealStaff")
  .add(ShortLinksStaffHttp.group.prefix("/staff/short-links")) {}

/**
 * The Domain protocol (`Domain.protocolHttp`) for each member-facing Api,
 * one URL each: a client of an Api speaks only its own RPCs. The CLI points
 * `peal short-links` at `/rpc/short-links`, `peal audit-logs` at
 * `/rpc/audit-logs` and `peal access` at `/rpc/access`.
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
} as const;

/**
 * The hosts of the models added this wave. Each is optional, so a caller
 * that hosts only the first three (the App stack's Api, until it passes
 * them) still builds: a model whose host is missing has no route.
 */
// oxlint-disable-next-line typescript/no-explicit-any -- a host's services are whatever its model provides
type Host = Layer.Layer<any, any, never>;
export interface Hosts {
  readonly billing?: Host;
  readonly socialAccounts?: Host;
  readonly media?: Host;
  readonly publishing?: Host;
}

/** A route over a model's host, when that model is hosted. */
const whenHosted = <A, E, R>(host: Host | undefined, route: Layer.Layer<A, E, R>) =>
  host === undefined ? Layer.empty : route.pipe(Layer.provide(host));

/**
 * One NDJSON line of the Domain protocol, with the `rpc` surface set on its
 * request: a client's own value for the header is dropped, and the route's
 * appended last, so it wins.
 */
const stampRpc = (line: string): string => {
  if (line.trim() === "") return line;
  try {
    const message = JSON.parse(line) as { _tag?: unknown; headers?: unknown };
    if (message._tag !== "Request" || !Array.isArray(message.headers)) return line;
    const kept = (message.headers as ReadonlyArray<readonly [string, string]>).filter(
      ([name]) => name.toLowerCase() !== surfaceHeader,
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
const atRpc = <E, R>(fetch: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R | HttpServerRequest>) =>
  Effect.flatMap(HttpServerRequest, (request) =>
    Effect.flatMap(Effect.orDie(request.text), (text) => {
      const body = text.split("\n").map(stampRpc).join("\n");
      const stamped = Object.create(request, {
        // Removed here and set in each message: a header in both would be joined ("rpc, api").
        headers: { value: Headers.remove(request.headers, surfaceHeader) },
        text: { value: Effect.succeed(body) },
      }) as typeof request;
      return fetch.pipe(Effect.provideService(HttpServerRequest, stamped));
    }),
  );
/**
 * Every route the server answers, on one router. Whatever serves a model's
 * Api is given that model's host alone (see `hostPeal`); the public API,
 * the redirect, the test route, Better Auth's routes and key issuance use
 * the long-lived clients in `clients`.
 */
export const routesOf = <CS, ES, RS, CA, EA, RA, CX, EX, RX, CC, EC, RC>(host: {
  readonly shortLinks: Layer.Layer<CS, ES, RS>;
  readonly auditLogs: Layer.Layer<CA, EA, RA>;
  readonly access: Layer.Layer<CX, EX, RX>;
  readonly clients: Layer.Layer<CC, EC, RC>;
} & Hosts) =>
  Layer.mergeAll(
    HttpApiBuilder.layer(PublicApi, { openapiPath: "/api/v1/openapi.json" }).pipe(
      Layer.provide(Layer.mergeAll(ShortLinksGroupLive, AuditLogsGroupLive)),
    ),
    HttpApiBuilder.layer(ServerApi).pipe(Layer.provide(Layer.mergeAll(RedirectLive, TestLive))),
    HttpApiBuilder.layer(StaffServerApi).pipe(
      Layer.provide(
        Layer.mergeAll(
          ShortLinksStaffHttp.layerFor(StaffServerApi).pipe(Layer.provide(host.shortLinks)),
        ),
      ),
    ),
    // The Domain protocol for each member-facing Api, built over its own model.
    Layer.unwrap(Effect.map(ShortLinksApi, (api) => HttpRouter.add("*", rpcPaths["short-links"], atRpc(api.fetch)))).pipe(
      Layer.provide(host.shortLinks),
    ),
    Layer.unwrap(Effect.map(AuditLogsApi, (api) => HttpRouter.add("*", rpcPaths["audit-logs"], atRpc(api.fetch)))).pipe(
      Layer.provide(host.auditLogs),
    ),
    Layer.unwrap(Effect.map(AccessApi, (api) => HttpRouter.add("*", rpcPaths.access, atRpc(api.fetch)))).pipe(
      Layer.provide(host.access),
    ),
    whenHosted(
      host.billing,
      Layer.unwrap(Effect.map(BillingApi, (api) => HttpRouter.add("*", rpcPaths.billing, atRpc(api.fetch)))),
    ),
    whenHosted(
      host.socialAccounts,
      Layer.unwrap(Effect.map(SocialAccountsApi, (api) => HttpRouter.add("*", rpcPaths["social-accounts"], atRpc(api.fetch)))),
    ),
    whenHosted(
      host.media,
      Layer.unwrap(Effect.map(MediaApi, (api) => HttpRouter.add("*", rpcPaths.media, atRpc(api.fetch)))),
    ),
    whenHosted(
      host.publishing,
      Layer.unwrap(Effect.map(PublishingApi, (api) => HttpRouter.add("*", rpcPaths.publishing, atRpc(api.fetch)))),
    ),
    whenHosted(
      host.publishing,
      Layer.unwrap(Effect.map(VisitorApi, (api) => HttpRouter.add("*", rpcPaths["publishing-visitor"], atRpc(api.fetch)))),
    ),
    TestRoutes,
    AuthRoutes,
    KeyRoutes,
    EmailAssetRoutes,
    PealMcp.layerHttp(host, "/mcp"),
  ).pipe(Layer.provide(host.clients));

/**
 * The routes, served, with the long-lived clients they use.
 */
export const servePeal = <CS, ES, RS, CA, EA, RA, CX, EX, RX, CC, EC, RC>(host: {
  readonly shortLinks: Layer.Layer<CS, ES, RS>;
  readonly auditLogs: Layer.Layer<CA, EA, RA>;
  readonly access: Layer.Layer<CX, EX, RX>;
  readonly clients: Layer.Layer<CC, EC, RC>;
} & Hosts) =>
  HttpRouter.serve(routesOf(host)).pipe(
    Layer.provide(host.clients),
  );
