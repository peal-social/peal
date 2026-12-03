import * as Effect from "effect/Effect";
import * as HttpApiMiddleware from "effect/http-api/HttpApiMiddleware";
import * as Layer from "effect/Layer";
import { Authentication, RequestValidation } from "peal-contract/Authentication";
import { InvalidRequest } from "peal-contract/Errors";
import { issuesOf } from "./Domain.ts";
import { RateLimitLive } from "./RateLimit.ts";

/**
 * A request the endpoint cannot read is `InvalidRequest`, with each problem
 * and its place in the request. An answer the server cannot encode is its
 * own fault: a defect.
 */
export const RequestValidationLive = HttpApiMiddleware.layerSchemaErrorTransform(
  RequestValidation,
  (error) => {
    if (error.kind === "Body" || error.kind === "ResponseHeaders") return Effect.die(error);
    const slot =
      error.kind === "Params"
        ? "path"
        : error.kind === "Payload"
          ? "body"
          : error.kind.toLowerCase();
    const issues = issuesOf(error.cause, [slot]);
    const first = issues[0];
    return Effect.fail(
      InvalidRequest.make({
        issues,
        ...(first === undefined ? {} : { field: first.path.join(".") }),
      }),
    );
  },
);

/**
 * The bearer scheme the document declares. It admits every request as it
 * is: the models' session reads the credential, and a request without one
 * is refused by the handler's first step (`workspaceOf`).
 */
export const AuthenticationLive = Layer.succeed(Authentication, {
  bearer: (httpEffect) => httpEffect,
});

/** The middlewares the public API declares. */
export const PublicMiddlewareLive = Layer.mergeAll(
  RequestValidationLive,
  AuthenticationLive,
  RateLimitLive,
);
