import * as ByteSize from "effect/ByteSize";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApi from "effect/http-api/HttpApi";
import * as Headers from "effect/http/Headers";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerError from "effect/http/HttpServerError";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { Deprecation, type DeprecationNotice } from "peal-contract/Deprecation";
import { errorsByTag, generalErrorOf } from "peal-contract/ErrorCatalogue";
import { errorCodeOf } from "peal-contract/ErrorCodes";
import { isRefusedPath } from "peal-contract/PathSpelling";
import { PublicApi } from "peal-contract/PublicApi";
import { apiVersion, apiVersionHeader, apiVersions } from "peal-contract/Version";
import { randomUuid } from "../RandomIds.ts";

// What every answer of the server carries, and what every answer of the
// public API (`/api/v1`) carries beside it: the cross-cutting answers of
// the former server's `answers` middleware, as one global router middleware.

/** The public API's paths. */
export const publicPrefix = "/api/v1/";

/** The routes that draw a webhook endpoint's secret (`Webhooks/WebhookRoutes.ts`), which answer errors in the API's envelope. */
export const webhookRoutesPrefix = "/api/webhooks/";

/** A request id a caller may choose: 8 to 128 letters, digits, `_`, `.`, `:` or `-`. */
const callerRequestId = /^[\w.:-]{8,128}$/u;

/** The id a request is known by: the caller's `X-Request-Id` when it is one, else a new one. */
export const requestIdOf = (headers: Headers.Headers): Effect.Effect<string> => {
  const sent = headers["x-request-id"];
  return sent !== undefined && callerRequestId.test(sent) ? Effect.succeed(sent) : randomUuid;
};

/**
 * The most a request's body may hold: 8 MiB for posts, whose parts and
 * options run long, 1 MiB elsewhere. A declared `Content-Length` past it is
 * answered 413 before any route; a body sent without one stops being read
 * there.
 */
export const bodyLimitOf = (path: string): number =>
  path.startsWith("/api/v1/posts") ? 8 * 1024 * 1024 : 1024 * 1024;

/** How many requests sent which version: a release's day, `none`, or `unknown`. */
const versions = Metric.counter("peal.api.versions", {
  description: "Public API requests by the Peal-Version they sent.",
  incremental: true,
});

const versionSent = (headers: Headers.Headers): string => {
  const sent = headers[apiVersionHeader];
  if (sent === undefined) return "none";
  return apiVersions.includes(sent) ? sent : "unknown";
};

/** The deprecated endpoints, by method and path pattern, read from the contract's annotations. */
const deprecations = (): ReadonlyArray<{
  readonly method: string;
  readonly path: RegExp;
  readonly notice: DeprecationNotice;
}> => {
  const found: Array<{
    readonly method: string;
    readonly path: RegExp;
    readonly notice: DeprecationNotice;
  }> = [];
  HttpApi.reflect(PublicApi, {
    onGroup: () => {},
    onEndpoint: ({ endpoint, mergedAnnotations }) => {
      const notice = Context.getOption(mergedAnnotations, Deprecation);
      if (notice._tag === "None") return;
      const pattern = endpoint.path.replaceAll(/:[^/]+/gu, "[^/]+").replace(/\/$/u, "");
      found.push({
        method: endpoint.method,
        path: new RegExp(`^${pattern}/?$`, "u"),
        notice: notice.value,
      });
    },
  });
  return found;
};

const httpDate = (iso: string) => DateTime.toDateUtc(DateTime.makeUnsafe(iso)).toUTCString();

/** The headers of a deprecated endpoint: `Deprecation` (RFC 9745), `Sunset` (RFC 8594) and its `Link`. */
const deprecationHeaders = (notice: DeprecationNotice) => {
  const headers: globalThis.Record<string, string> = {};
  headers["deprecation"] =
    `@${Math.floor(DateTime.toEpochMillis(DateTime.makeUnsafe(notice.since)) / 1000)}`;
  if (notice.sunset !== undefined) headers["sunset"] = httpDate(notice.sunset);
  if (notice.link !== undefined) headers["link"] = `<${notice.link}>; rel="deprecation"`;
  return headers;
};

const decoder = new TextDecoder();

const decodeJsonObject = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.JsonObject));

/** A JSON object body of an answer, when it has one. */
const jsonBodyOf = (
  response: HttpServerResponse.HttpServerResponse,
): Readonly<globalThis.Record<string, Schema.Json>> | undefined => {
  if (response.body._tag !== "Uint8Array") return undefined;
  return Option.getOrUndefined(decodeJsonObject(decoder.decode(response.body.body)));
};

/**
 * An error answer in the envelope every error of the API shares: its own
 * fields, `_tag`, `code` (its tag in snake case, from the catalogue),
 * `message` (the catalogue's unless it has its own) and `requestId`. A body
 * that is no error of the contract (none, Effect's own text) becomes the
 * general error of its status.
 */
export const enveloped = (
  response: HttpServerResponse.HttpServerResponse,
  requestId: string,
  catalogue: ReturnType<typeof errorsByTag>,
): HttpServerResponse.HttpServerResponse => {
  const read = jsonBodyOf(response);
  // An error built without a message is encoded with an empty one: the catalogue's is given instead.
  const body = read !== undefined && read["message"] === "" ? Record.remove(read, "message") : read;
  const rawTag = body?.["_tag"];
  const tag = Predicate.isString(rawTag) ? rawTag : undefined;
  const known = tag === undefined ? undefined : catalogue.get(tag);
  const entry = known ?? (tag === undefined ? generalErrorOf(response.status) : undefined);
  const rawMessage = body?.["message"];
  const envelope =
    entry === undefined
      ? {
          ...body,
          _tag: tag,
          code: errorCodeOf(tag ?? "HttpError"),
          message: body?.["message"] ?? "The request was not answered as asked.",
          requestId,
        }
      : {
          ...(known === undefined ? {} : body),
          _tag: entry.tag,
          code: entry.code,
          message:
            Predicate.isString(rawMessage) && known !== undefined ? rawMessage : entry.message,
          requestId,
        };
  return HttpServerResponse.jsonUnsafe(envelope, {
    status: response.status,
    headers: Headers.remove(response.headers, "content-type"),
  });
};

/** The router's failure for an address no route answers. */
const isRouteNotFound = (cause: unknown): boolean =>
  Predicate.isTagged(cause, "HttpServerError") &&
  Predicate.hasProperty(cause, "reason") &&
  Predicate.isTagged(cause.reason, "RouteNotFound");

/** What the answers read of the contract, worked out on the first request. */
let read:
  | {
      readonly catalogue: ReturnType<typeof errorsByTag>;
      readonly deprecated: ReturnType<typeof deprecations>;
    }
  | undefined;
const contract = () => {
  read ??= { catalogue: errorsByTag(), deprecated: deprecations() };
  return read;
};

/** What a refused path is told, more precisely than the general 400 says it. */
const refusedPathMessage =
  "The request's path is spelled in a way Peal refuses (an encoded slash, a semicolon, a dot segment). Nothing was done.";

const refused = (status: 400 | 413, requestId: string) => {
  const entry = generalErrorOf(status);
  const message = status === 400 ? refusedPathMessage : entry.message;
  return HttpServerResponse.jsonUnsafe(
    { _tag: entry.tag, code: entry.code, message, requestId },
    { status, headers: { "x-request-id": requestId, "cache-control": "no-store" } },
  );
};

/**
 * A failure no handler answered stays that failure (the host logs, traces
 * and counts it), but is answered with `answer` of the response the host
 * would send for it (an empty 500 for a defect): a defect that is a
 * response is what the host sends. An interrupted request is left as it is,
 * so a client abort stays an abort.
 */
const answeringFailures =
  (
    answer: (
      response: HttpServerResponse.HttpServerResponse,
    ) => HttpServerResponse.HttpServerResponse,
  ) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.catchCauseIf(
      effect,
      (cause) => !Cause.hasInterruptsOnly(cause),
      (cause) =>
        Effect.flatMap(HttpServerError.causeResponse(cause), ([response]) =>
          // The host logs the cause outside the request's annotations: this line carries its id.
          Effect.logError("The request failed without an answer").pipe(
            Effect.annotateLogs("http.status", response.status),
            Effect.andThen(Effect.failCause(Cause.combine(cause, Cause.die(answer(response))))),
          ),
        ),
    );

/**
 * The answers layer, a global router middleware:
 *
 * - every answer carries `X-Request-Id`, the caller's when it is one, else
 *   a new one, which every log line of the request carries as
 *   `peal.request_id` and its span as an attribute;
 * - a path spelled in a way Peal refuses is answered 400 before any route;
 * - under `/api/v1`: a declared body past its limit is 413 before any
 *   route, and a body is read up to it; every answer carries `Peal-Version`
 *   and `Cache-Control: private, no-store` unless the route set its own
 *   (except `GET`/`HEAD` `200` on `/api/v1/openapi.json`, which is publicly
 *   cacheable); the version a client sent is counted; a deprecated
 *   endpoint's answers carry its deprecation; and every error answer is in
 *   the envelope, as it is under `/api/webhooks/`.
 *
 * A failure no handler turned into an answer (a defect) stays the failure
 * it is, so the host logs, traces and counts it, and is answered as the
 * other answers are: an enveloped `InternalError` 500 under `/api/v1` and
 * `/api/webhooks/`. An interrupted request is left as Effect answers it.
 */
export const AnswersLive = HttpRouter.middleware(
  (httpEffect) =>
    Effect.flatMap(HttpServerRequest, (request) =>
      Effect.flatMap(requestIdOf(request.headers), (requestId) => {
        const { catalogue, deprecated } = contract();
        const path = new URL(request.url, "http://localhost").pathname;
        if (isRefusedPath(request.url)) return Effect.succeed(refused(400, requestId));
        const withId = (response: HttpServerResponse.HttpServerResponse) =>
          HttpServerResponse.setHeader(response, "x-request-id", requestId);
        // The span carries the id before the route runs, so a request that fails has it too.
        const annotated = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          Effect.andThen(Effect.annotateCurrentSpan("peal.request_id", requestId), effect).pipe(
            Effect.annotateLogs("peal.request_id", requestId),
          );
        // The webhook endpoints' routes, beside the API: their errors in its envelope too.
        if (path.startsWith(webhookRoutesPrefix)) {
          const answer = (response: HttpServerResponse.HttpServerResponse) =>
            withId(response.status >= 400 ? enveloped(response, requestId, catalogue) : response);
          return annotated(Effect.map(httpEffect, answer).pipe(answeringFailures(answer)));
        }
        if (!path.startsWith(publicPrefix)) return annotated(Effect.map(httpEffect, withId));

        const limit = bodyLimitOf(path);
        const declared = Number(request.headers["content-length"] ?? "0");
        if (Number.isFinite(declared) && declared > limit)
          return Effect.succeed(refused(413, requestId));
        const notice = deprecated.find(
          (each) =>
            each.method === (request.method === "HEAD" ? "GET" : request.method) &&
            each.path.test(path),
        );
        const answer = (response: HttpServerResponse.HttpServerResponse) => {
          const answered =
            response.status >= 400 ? enveloped(response, requestId, catalogue) : response;
          const isOpenApiDoc =
            (request.method === "GET" || request.method === "HEAD") &&
            path === "/api/v1/openapi.json" &&
            answered.status === 200;
          const headers: globalThis.Record<string, string> = {};
          headers["x-request-id"] = requestId;
          headers[apiVersionHeader] = apiVersion;
          if (notice !== undefined) {
            Object.assign(headers, deprecationHeaders(notice.notice));
          }
          if (answered.headers["cache-control"] === undefined) {
            headers["cache-control"] = isOpenApiDoc
              ? "public, max-age=300, stale-while-revalidate=3600"
              : "private, no-store";
          }
          return HttpServerResponse.setHeaders(answered, headers);
        };
        return annotated(
          Metric.update(
            Metric.withAttributes(versions, { version: versionSent(request.headers) }),
            1,
          ).pipe(
            Effect.andThen(httpEffect),
            // No route of the public API at this address: the general 404, in the envelope below.
            Effect.catchIf(isRouteNotFound, () =>
              Effect.succeed(HttpServerResponse.empty({ status: 404 })),
            ),
            Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(limit)),
            Effect.map(answer),
            answeringFailures(answer),
          ),
        );
      }),
    ),
  { global: true },
);
