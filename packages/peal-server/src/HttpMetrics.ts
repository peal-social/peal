import * as Effect from "effect/Effect";
import * as Metric from "effect/Metric";
import { normalizeHttpRoute, surfaceOfPath } from "./Route.ts";
import { isUntraced } from "./Telemetry.ts";

/** Standard HTTP methods kept as bounded labels; anything else collapses to `OTHER`. */
const allowedMethods: ReadonlySet<string> = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
]);

export const boundHttpMethod = (method: string): string => {
  const upper = method.toUpperCase();
  return allowedMethods.has(upper) ? upper : "OTHER";
};

/** OpenTelemetry HTTP server duration histogram buckets in seconds. */
export const httpDurationBoundaries: ReadonlyArray<number> = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
];

/**
 * Total HTTP requests answered by the server, sliced by bounded method,
 * normalized route, integer status code, and `peal.surface`.
 */
export const httpRequests = Metric.counter("peal.http.requests", {
  description: "HTTP requests answered by the server, by method, route, status code, and surface",
  incremental: true,
});

/**
 * OpenTelemetry semantic-convention HTTP server request duration in seconds,
 * sliced by bounded method, normalized route, status code, and `peal.surface`.
 */
export const httpRequestDuration = Metric.histogram("http.server.request.duration", {
  description: "Duration of inbound HTTP server requests in seconds",
  boundaries: httpDurationBoundaries,
});

/**
 * Records RED metrics (Rate, Errors, Duration) for one answered HTTP request.
 * Untraced paths (`/l/*`, `/api/l/*`, `/api/health`, `/api/ready`, unsubscribe
 * links) are skipped so probes and visitor redirects stay dark.
 */
export const recordHttpRequest = (input: {
  readonly method: string;
  readonly rawPath: string;
  readonly status: number;
  readonly durationMs: number;
}): Effect.Effect<void> => {
  const path = input.rawPath.split("?")[0] ?? "";
  if (isUntraced(path)) return Effect.void;
  const attributes = {
    "http.request.method": boundHttpMethod(input.method),
    "http.route": normalizeHttpRoute(path),
    "http.response.status_code": String(Math.trunc(input.status)),
    "peal.surface": surfaceOfPath(path),
  } as const;
  const durationSeconds = Math.max(0, input.durationMs) / 1000;
  return Effect.all(
    [
      Metric.update(Metric.withAttributes(httpRequests, attributes), 1),
      Metric.update(Metric.withAttributes(httpRequestDuration, attributes), durationSeconds),
    ],
    { concurrency: 1, discard: true },
  );
};
