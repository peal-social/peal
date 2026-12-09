import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";

const publicPrefix = "/api/staff";
const apiPrefixLength = "/api".length;

/**
 * The staff console's public address, `/api/staff/*`, answered by the same
 * `/staff/*` routes: an edge that sends `/api/*` straight to the server
 * reaches `StaffServerApi`, `StaffHealthRoutes`, `StaffUserRoutes`,
 * `StaffAccountRoutes`, and `StaffRateLimitRoutes` without the web app's
 * forward, with the query string kept.
 */
export const StaffPublicAddress = HttpRouter.middleware(
  (httpEffect) =>
    Effect.flatMap(HttpServerRequest, (request) => {
      const url = request.url;
      const atPublic =
        url === publicPrefix ||
        url.startsWith(`${publicPrefix}/`) ||
        url.startsWith(`${publicPrefix}?`);
      return atPublic
        ? httpEffect.pipe(
            Effect.provideService(
              HttpServerRequest,
              request.modify({ url: url.slice(apiPrefixLength) }),
            ),
          )
        : httpEffect;
    }),
  { global: true },
);
