import type * as Domain from "@alchemy.run/domain";
import * as DomainHttp from "@alchemy.run/domain/Http";
import * as Http from "alchemy/Http";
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
import { ChannelId, PostId, PostTargetId, WorkspaceId } from "../src/ids.ts";
import { StaffApi } from "../src/StaffApi.api.ts";
import { follow } from "./follow.ts";
import { issue } from "./issue.ts";
import { LinkStanding } from "./LinkStanding.ts";
import { PublicApi, PublicApiLive } from "./PublicApi.ts";
import { ShortCodes } from "./ShortCodes.ts";
import { ShortLinkBase } from "./ShortLinkBase.ts";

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

export class ServerApi extends HttpApi.make("ShortLinksServer").add(RedirectGroup).add(TestGroup) {}

const header = (headers: Headers.Headers, name: string) => Option.getOrUndefined(Headers.get(headers, name));

/** What `follow` and `issue` read, resolved once when the routes are built. */
const useCases = Effect.context<
  Domain.Api.ClientKey<"InternalApi"> | LinkStanding | ShortCodes | ShortLinkBase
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

/** The staff's commands, as the domain publishes them: `POST /staff/DisableShortLink`, `/staff/EnableShortLink`. */
const StaffHttp = DomainHttp.toHttpApi(StaffApi, { expose: ["DisableShortLink", "EnableShortLink"] });
export class StaffServerApi extends HttpApi.make("ShortLinksStaff").add(StaffHttp.group.prefix("/staff")) {}

/** Every route the Api's container serves, as one `fetch`. */
export const shortLinksFetch = HttpRouter.toHttpEffect(
  Layer.mergeAll(
    HttpApiBuilder.layer(PublicApi, { openapiPath: "/api/v1/openapi.json" }).pipe(Layer.provide(PublicApiLive)),
    HttpApiBuilder.layer(ServerApi).pipe(Layer.provide(Layer.mergeAll(RedirectLive, TestLive))),
    HttpApiBuilder.layer(StaffServerApi).pipe(Layer.provide(StaffHttp.layerFor(StaffServerApi))),
  ).pipe(Layer.provide(Http.Platform)),
);
