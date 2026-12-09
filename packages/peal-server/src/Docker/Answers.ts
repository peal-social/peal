import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpServerError from "effect/http/HttpServerError";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import { recordHttpRequest } from "../HttpMetrics.ts";
import {
  parsePostHogSessionId,
  type ProductSurface,
  telemetryAttributesOf,
  withCorrelation,
} from "../ProductAnalytics/Correlation.ts";
import { type HttpSurface, normalizeHttpRoute, surfaceOfPath } from "../Route.ts";
import { isUntraced } from "../Telemetry.ts";

const productSurfaceForHttp = (surface: HttpSurface): ProductSurface => {
  switch (surface) {
    case "public_api":
      return "api";
    case "mcp":
      return "mcp";
    case "domain":
    case "auth":
      return "web";
    case "internal":
      return "internal";
  }
};

/**
 * One log line per answer, inside the request's span, so it carries the
 * trace id and a query goes from the line to the trace. It names the
 * method, the normalized route without its query, the surface, the status,
 * the duration in milliseconds, the active `trace_id`, and (only when a
 * consented browser sent a valid `x-posthog-session-id`) `posthog.session_id`.
 * Nothing of the caller; a short link's redirect (`/l/…`) and probes are left
 * out, as their spans are.
 */
const logAnswer = (
  request: HttpServerRequest,
  response: HttpServerResponse.HttpServerResponse,
  durationMs: number,
  sessionId: string | undefined,
) => {
  const path = request.url.split("?")[0] ?? "";
  if (isUntraced(path)) return Effect.void;
  const route = normalizeHttpRoute(path);
  return Effect.currentSpan.pipe(
    Effect.option,
    Effect.flatMap((span) =>
      Effect.logInfo("answered").pipe(
        Effect.annotateLogs({
          "http.method": request.method,
          "url.path": route,
          "http.route": route,
          "http.status": response.status,
          duration_ms: durationMs,
          "peal.surface": surfaceOfPath(path),
          ...(Option.isSome(span) ? { trace_id: span.value.traceId } : {}),
          ...(sessionId === undefined ? {} : { "posthog.session_id": sessionId }),
        }),
      ),
    ),
  );
};

/**
 * A request's loggers with one JSON line on stdout beside them, as
 * `docker service logs` reads it. They are the request fiber's own: the
 * bootstrap runs the server under the process's telemetry, so they hold
 * its OTLP logger, which sends the lines to the collector, whence the alerts read
 * them. The Api's start-up has no such logger (its telemetry is built
 * after it): a request given the start-up's loggers logged to stdout only,
 * and both log alerts went blind (2026-12-01).
 */
const withStdoutLine = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.flatMap(Logger.CurrentLoggers, (loggers) =>
    effect.pipe(
      Effect.provideService(Logger.CurrentLoggers, new Set([...loggers, Logger.consoleJson])),
    ),
  );

/**
 * Each answer of the Api, logged (`answered`) to the collector and on stdout,
 * with tracing disabled inside the handler for untraced paths (`isUntraced`)
 * so probes, short-link redirects and unsubscribe links emit no child spans.
 * Consented `x-posthog-session-id` headers are validated and propagated to
 * the active span, structured logs, and fiber correlation context.
 */
export const answering = <E, R>(
  fetch: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
): Effect.Effect<HttpServerResponse.HttpServerResponse, E, R | HttpServerRequest> =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const path = request.url.split("?")[0] ?? "";
    if (isUntraced(path)) {
      return yield* fetch.pipe(Effect.withTracerEnabled(false));
    }
    const sessionId = Option.getOrUndefined(parsePostHogSessionId(request.headers));
    const httpSurface = surfaceOfPath(path);
    const productSurface = productSurfaceForHttp(httpSurface);
    const spanAttrs = telemetryAttributesOf({ sessionId });
    if (Object.keys(spanAttrs).length > 0) {
      yield* Effect.annotateCurrentSpan(spanAttrs);
    }
    const started = yield* Clock.currentTimeMillis;
    const recordAndLog = (response: HttpServerResponse.HttpServerResponse) =>
      Effect.gen(function* () {
        const ended = yield* Clock.currentTimeMillis;
        const durationMs = Math.max(0, ended - started);
        yield* recordHttpRequest({
          method: request.method,
          rawPath: path,
          status: response.status,
          durationMs,
        });
        yield* logAnswer(request, response, durationMs, sessionId);
      });
    return yield* fetch.pipe(
      withCorrelation({
        ...(sessionId === undefined ? {} : { sessionId }),
        surface: productSurface,
      }),
      Effect.onExit((exit) =>
        Exit.isSuccess(exit)
          ? recordAndLog(exit.value)
          : Effect.flatMap(HttpServerError.causeResponse(exit.cause), ([derived]) =>
              recordAndLog(derived),
            ),
      ),
    );
  }).pipe(withStdoutLine);
