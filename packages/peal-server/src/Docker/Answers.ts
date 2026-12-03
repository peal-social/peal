import * as Effect from "effect/Effect";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Logger from "effect/Logger";
import { isUntraced } from "../Telemetry.ts";

/**
 * One log line per answer, inside the request's span, so it carries the
 * trace id and a query goes from the line to the trace. It names the
 * method, the path without its query and the status, and nothing of the
 * caller; a short link's redirect (`/l/…`), a visitor's, is left out, as
 * its span is.
 */
const logAnswer = (response: HttpServerResponse.HttpServerResponse) =>
  Effect.flatMap(HttpServerRequest, (request) => {
    const path = request.url.split("?")[0] ?? "";
    return isUntraced(path)
      ? Effect.void
      : Effect.logInfo("answered").pipe(
          Effect.annotateLogs({
            "http.method": request.method,
            "url.path": path,
            "http.status": response.status,
          }),
        );
  });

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

/** Each answer of the Api, logged (`answered`, which the 5xx alert counts) to the collector and on stdout. */
export const answering = <E, R>(
  fetch: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
): Effect.Effect<HttpServerResponse.HttpServerResponse, E, R | HttpServerRequest> =>
  fetch.pipe(Effect.tap(logAnswer), withStdoutLine);
