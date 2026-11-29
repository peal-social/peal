import type * as Domain from "@alchemy.run/domain";
import * as DomainHttp from "@alchemy.run/domain/Http";
import { ActivityApi } from "peal-activity/ActivityApi.api";
import { ActivityStaffApi } from "peal-activity/ActivityStaffApi.api";
import { ChannelId } from "peal-kernel/Channel.id";
import { PostId } from "peal-kernel/Post.id";
import { PostTargetId } from "peal-kernel/PostTarget.id";
import { WorkspaceId } from "peal-kernel/Workspace.id";
import * as PealMcp from "peal-mcp/PealMcp";
import { ShortLinksApi } from "peal-shortlinks/ShortLinksApi.api";
import { ShortLinksStaffApi } from "peal-shortlinks/ShortLinksStaffApi.api";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiError from "effect/http-api/HttpApiError";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ActivityGroupLive } from "./Public/ActivityGroupLive.ts";
import { ActivityRecordingLive } from "./Public/ActivityRecordingLive.ts";
import { PublicApi } from "./Public/PublicApi.ts";
import { ShortLinksGroupLive } from "./Public/ShortLinksGroupLive.ts";
import { follow } from "./ShortLinks/Follow.ts";
import { issue } from "./ShortLinks/Issue.ts";
import { LinkStanding } from "./ShortLinks/LinkStanding.ts";
import { ShortCodes } from "./ShortLinks/ShortCodes.ts";
import { ShortLinkBase } from "./ShortLinks/ShortLinkBase.ts";

/** `GET /l/{code}`: the redirect, what every short address is. */
class RedirectGroup extends HttpApiGroup.make("redirect").add(
  HttpApiEndpoint.get("follow", "/l/:code", { params: { code: Schema.String } }),
) {}

/**
 * `POST /test/issue`: issue links as publishing does, for the deployed
 * tests only (issuing has no public endpoint). Off unless
 * `SHORTLINKS_TEST_ROUTES=on`.
 */
class TestGroup extends HttpApiGroup.make("test").add(
  HttpApiEndpoint.post("issue", "/test/issue", {
    payload: Schema.Struct({
      workspaceId: WorkspaceId,
      channelId: ChannelId,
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

/** What `follow` and `issue` read, resolved once when the routes are built. */
const useCases = Effect.context<
  Domain.Api.ClientKey<"shortlinks-internal"> | LinkStanding | ShortCodes | ShortLinkBase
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
    const on = yield* Config.String("SHORTLINKS_TEST_ROUTES").pipe(Config.withDefault("off"));
    return handlers.handle("issue", ({ payload }) =>
      on === "on"
        ? issue(payload).pipe(
            Effect.map((addresses) => ({ addresses })),
            Effect.provide(services),
          )
        : Effect.fail(new HttpApiError.NotFound()),
    );
  }),
);

/**
 * The staff's commands of both models, as the domain publishes them:
 * `POST /staff/shortlinks/DisableShortLink`, `/staff/activity/SetRequestLimit`, ...
 */
const ShortLinksStaffHttp = DomainHttp.toHttpApi(ShortLinksStaffApi, {
  expose: ["DisableShortLink", "EnableShortLink"],
});
const ActivityStaffHttp = DomainHttp.toHttpApi(ActivityStaffApi, { expose: ["SetRequestLimit", "ClearRequestLimit"] });
export class StaffServerApi extends HttpApi.make("PealStaff")
  .add(ShortLinksStaffHttp.group.prefix("/staff/shortlinks"))
  .add(ActivityStaffHttp.group.prefix("/staff/activity")) {}

/**
 * The Domain protocol (`Domain.protocolHttp`) for each member-facing Api,
 * one URL each: a client of an Api speaks only its own RPCs. The CLI points
 * `peal shortlinks` at `/rpc/shortlinks` and `peal activity` at `/rpc/activity`.
 */
export const rpcPaths = { shortlinks: "/rpc/shortlinks", activity: "/rpc/activity" } as const;
/**
 * Every route the server answers, on one router. Whatever serves a model's
 * Api is given that model's host alone (see `hostPeal`); the public API,
 * the redirect and the test route use the long-lived clients in `clients`.
 */
export const routesOf = <CS, ES, RS, CA, EA, RA, CC, EC, RC>(host: {
  readonly shortLinks: Layer.Layer<CS, ES, RS>;
  readonly activity: Layer.Layer<CA, EA, RA>;
  readonly clients: Layer.Layer<CC, EC, RC>;
}) =>
  Layer.mergeAll(
    HttpApiBuilder.layer(PublicApi, { openapiPath: "/api/v1/openapi.json" }).pipe(
      Layer.provide(Layer.mergeAll(ShortLinksGroupLive, ActivityGroupLive)),
    ),
    HttpApiBuilder.layer(ServerApi).pipe(Layer.provide(Layer.mergeAll(RedirectLive, TestLive))),
    HttpApiBuilder.layer(StaffServerApi).pipe(
      Layer.provide(
        Layer.mergeAll(
          ShortLinksStaffHttp.layerFor(StaffServerApi).pipe(Layer.provide(host.shortLinks)),
          ActivityStaffHttp.layerFor(StaffServerApi).pipe(Layer.provide(host.activity)),
        ),
      ),
    ),
    // The Domain protocol for each member-facing Api, built over its own model.
    Layer.unwrap(Effect.map(ShortLinksApi, (api) => HttpRouter.add("*", rpcPaths.shortlinks, api.fetch))).pipe(
      Layer.provide(host.shortLinks),
    ),
    Layer.unwrap(Effect.map(ActivityApi, (api) => HttpRouter.add("*", rpcPaths.activity, api.fetch))).pipe(
      Layer.provide(host.activity),
    ),
    PealMcp.layerHttp(host, "/mcp"),
  ).pipe(Layer.provide(host.clients));

/**
 * The routes, served: the activity recording is middleware the public API's
 * handlers look up per request, so it is given to the served router.
 */
export const servePeal = <CS, ES, RS, CA, EA, RA, CC, EC, RC>(host: {
  readonly shortLinks: Layer.Layer<CS, ES, RS>;
  readonly activity: Layer.Layer<CA, EA, RA>;
  readonly clients: Layer.Layer<CC, EC, RC>;
}) =>
  HttpRouter.serve(routesOf(host)).pipe(
    Layer.provide(ActivityRecordingLive),
    Layer.provide(host.clients),
  );
