import { Config, DateTime, Effect, Fiber, Schedule } from "effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { redactText } from "#errors/report.ts";
import { parseTraceId } from "#errors/trace-context.ts";

const histogramBounds = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10] as const;

const randomHex = (byteLength: number): string =>
  Array.from(SecureRandom.randomBytesUnsafe(byteLength), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

const traceparentFullPattern = /^00-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/u;

export interface WebSpanContext {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId: string | undefined;
  /** Child W3C `traceparent` header forwarded to `peal-api` so API spans nest under `peal-web`. */
  readonly traceparent: string;
}

/** Creates a `peal-web` server span context, preserving an incoming W3C `traceparent` when present. */
export const createWebSpanContext = (incomingHeader: string | null | undefined): WebSpanContext => {
  const spanId = randomHex(8);
  const existingTraceId = parseTraceId(incomingHeader);

  if (existingTraceId !== null && typeof incomingHeader === "string") {
    const match = traceparentFullPattern.exec(incomingHeader.trim().toLowerCase());
    const parentSpanId = match?.[2];

    return {
      parentSpanId,
      spanId,
      traceId: existingTraceId,
      traceparent: `00-${existingTraceId}-${spanId}-01`,
    };
  }

  const traceId = randomHex(16);

  return {
    parentSpanId: undefined,
    spanId,
    traceId,
    traceparent: `00-${traceId}-${spanId}-01`,
  };
};

/** Whether a pathname should stay dark (health checks, short-link redirects, static assets). */
export const isUntracedWebPath = (pathname: string): boolean => {
  if (
    pathname === "/healthz" ||
    pathname === "/api/health" ||
    pathname === "/api/ready" ||
    pathname === "/favicon.ico"
  ) {
    return true;
  }

  return (
    pathname.startsWith("/assets/") ||
    pathname.startsWith("/l/") ||
    pathname.startsWith("/api/l/") ||
    pathname.startsWith("/api/notifications/weekly-digest/unsubscribe/")
  );
};

const uuidSegment = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const prefixedIdSegment =
  /^(?:ws|post|acc|usr|evt|del|key|lnk|med|wh|conv|run|org|sub|inv)_[A-Za-z0-9_-]{6,}$/u;
const numericSegment = /^\d{4,}$/u;
const longOpaqueSegment = /^[A-Za-z0-9_-]{24,}$/u;

/** Normalizes a web pathname into a low-cardinality `http.route` template (never includes query strings or IDs). */
export const normalizeWebRoute = (pathname: string): string => {
  const clean = pathname.split("?")[0]?.split("#")[0] ?? "/";
  const parts = clean.split("/").filter((part) => part !== "");

  if (parts.length === 0) {
    return "/";
  }

  const out: Array<string> = [];

  for (let i = 0; i < parts.length; i += 1) {
    const segment = parts[i] ?? "";
    const previous = i > 0 ? parts[i - 1] : undefined;

    if (previous === "w") {
      out.push(":workspace");
    } else if (
      uuidSegment.test(segment) ||
      prefixedIdSegment.test(segment) ||
      numericSegment.test(segment) ||
      longOpaqueSegment.test(segment)
    ) {
      out.push(":id");
    } else {
      out.push(segment);
    }
  }

  return `/${out.slice(0, 8).join("/")}`;
};

interface OtlpAttr {
  readonly key: string;
  readonly value: { readonly stringValue: string } | { readonly intValue: string };
}

const strAttr = (key: string, value: string): OtlpAttr => ({
  key,
  value: { stringValue: value },
});

const intAttr = (key: string, value: number): OtlpAttr => ({
  key,
  value: { intValue: String(Math.trunc(value)) },
});

interface PendingSpan {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly name: string;
  readonly kind: number;
  readonly startTimeUnixNano: string;
  readonly endTimeUnixNano: string;
  readonly attributes: ReadonlyArray<OtlpAttr>;
  readonly status: { readonly code: number; readonly message?: string };
}

interface PendingLog {
  readonly timeUnixNano: string;
  readonly severityNumber: number;
  readonly severityText: string;
  readonly body: { readonly stringValue: string };
  readonly traceId: string;
  readonly spanId: string;
  readonly attributes: ReadonlyArray<OtlpAttr>;
}

interface CounterBucket {
  readonly attributes: ReadonlyArray<OtlpAttr>;
  count: number;
}

interface HistogramBucket {
  readonly attributes: ReadonlyArray<OtlpAttr>;
  count: number;
  sum: number;
  readonly bucketCounts: Array<number>;
}

/** A setting read from the environment, trimmed; empty when unset. */
const settingOf = (name: string): string =>
  Effect.runSync(
    Config.String(name).pipe(
      Config.withDefault(""),
      Effect.orElseSucceed(() => ""),
    ),
  ).trim();

const endpointOf = (): string | null => {
  const raw = settingOf("OTEL_EXPORTER_OTLP_ENDPOINT");

  if (raw === "") {
    return null;
  }

  return raw.replace(/\/+$/u, "");
};

const resourceAttributes = (): ReadonlyArray<OtlpAttr> => [
  strAttr("service.name", settingOf("OTEL_SERVICE_NAME") || "peal-web"),
  strAttr("service.version", settingOf("OTEL_SERVICE_VERSION") || "dev"),
];

const startedNano = `${String(
  DateTime.now.pipe(Effect.map(DateTime.toEpochMillis), Effect.runSync),
)}000000`;
const pendingSpans: Array<PendingSpan> = [];
const pendingLogs: Array<PendingLog> = [];
const requestCounters = new Map<string, CounterBucket>();
const durationHistograms = new Map<string, HistogramBucket>();

const maxBuffered = 256;

const postJson = (url: string, body: unknown): Effect.Effect<void, never, HttpClient.HttpClient> =>
  Effect.gen(function* post() {
    const client = yield* HttpClient.HttpClient;
    const request = yield* HttpClientRequest.bodyJson(HttpClientRequest.post(url), body);

    yield* client.execute(request);
  }).pipe(
    Effect.timeout("4 seconds"),
    // Telemetry export never breaks request serving.
    Effect.ignore,
  );

/** Flushes buffered OTLP spans, RED metrics, and error logs to `OTEL_EXPORTER_OTLP_ENDPOINT`. */
export const flushWebTelemetry = async (): Promise<void> => {
  const endpoint = endpointOf();

  if (endpoint === null) {
    pendingSpans.length = 0;
    pendingLogs.length = 0;
    requestCounters.clear();
    durationHistograms.clear();

    return;
  }

  const resource = { attributes: resourceAttributes() };
  const scope = { name: "peal-web" };
  const nowNano = `${String(
    DateTime.now.pipe(Effect.map(DateTime.toEpochMillis), Effect.runSync),
  )}000000`;
  const tasks: Array<Effect.Effect<void, never, HttpClient.HttpClient>> = [];

  if (pendingSpans.length > 0) {
    const spans = pendingSpans.splice(0, pendingSpans.length);

    tasks.push(
      postJson(`${endpoint}/v1/traces`, {
        resourceSpans: [{ resource, scopeSpans: [{ scope, spans }] }],
      }),
    );
  }

  if (pendingLogs.length > 0) {
    const logRecords = pendingLogs.splice(0, pendingLogs.length);

    tasks.push(
      postJson(`${endpoint}/v1/logs`, {
        resourceLogs: [{ resource, scopeLogs: [{ logRecords, scope }] }],
      }),
    );
  }

  if (requestCounters.size > 0 || durationHistograms.size > 0) {
    const metrics: Array<unknown> = [];

    if (requestCounters.size > 0) {
      metrics.push({
        description: "HTTP requests handled by peal-web",
        name: "peal.http.requests",
        sum: {
          aggregationTemporality: 2,
          dataPoints: [...requestCounters.values()].map((entry) => ({
            asInt: String(entry.count),
            attributes: entry.attributes,
            startTimeUnixNano: startedNano,
            timeUnixNano: nowNano,
          })),
          isMonotonic: true,
        },
      });
    }

    if (durationHistograms.size > 0) {
      metrics.push({
        description: "HTTP server request duration in seconds",
        histogram: {
          aggregationTemporality: 2,
          dataPoints: [...durationHistograms.values()].map((entry) => ({
            attributes: entry.attributes,
            bucketCounts: entry.bucketCounts.map(String),
            count: String(entry.count),
            explicitBounds: [...histogramBounds],
            startTimeUnixNano: startedNano,
            sum: entry.sum,
            timeUnixNano: nowNano,
          })),
        },
        name: "http.server.request.duration",
        unit: "s",
      });
    }

    tasks.push(
      postJson(`${endpoint}/v1/metrics`, {
        resourceMetrics: [{ resource, scopeMetrics: [{ metrics, scope }] }],
      }),
    );
  }

  await Effect.runPromise(
    Effect.all(tasks, { concurrency: "unbounded", discard: true }).pipe(
      Effect.provide(FetchHttpClient.layer),
    ),
  );
};

let flushTimer: Fiber.Fiber<unknown> | null = null;

/** Starts the periodic OTLP flush timer when `OTEL_EXPORTER_OTLP_ENDPOINT` is configured. */
export const startWebTelemetry = (): void => {
  if (endpointOf() === null || flushTimer !== null) {
    return;
  }

  // Every 10 seconds, the first 10 seconds from now.
  flushTimer = Effect.runFork(
    Effect.promise(flushWebTelemetry).pipe(
      Effect.delay("10 seconds"),
      Effect.repeat(Schedule.fixed("10 seconds")),
    ),
  );
};

/** Stops the periodic flush timer and flushes any remaining telemetry on shutdown. */
export const stopWebTelemetry = async (): Promise<void> => {
  if (flushTimer !== null) {
    await Effect.runPromise(Fiber.interrupt(flushTimer));
    flushTimer = null;
  }

  await flushWebTelemetry();
};

/** Formats and redacts a web server error before emitting it to OTLP spans or logs. */
export const safeErrorMessage = (error: unknown): string => {
  if (error instanceof Error) {
    return redactText(`${error.name}: ${error.message}`).slice(0, 300);
  }

  return "Unhandled web server error";
};

/** Records one handled `peal-web` HTTP request across traces, RED metrics, and 5xx error logs. */
export const recordWebRequest = (input: {
  readonly method: string;
  readonly pathname: string;
  readonly status: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly span: WebSpanContext;
  readonly error?: unknown;
}): void => {
  if (endpointOf() === null || isUntracedWebPath(input.pathname)) {
    return;
  }

  const route = normalizeWebRoute(input.pathname);
  const method = input.method.toUpperCase();
  const durationSeconds = Math.max(0, input.endMs - input.startMs) / 1000;
  const metricAttrs: ReadonlyArray<OtlpAttr> = [
    strAttr("http.request.method", method),
    strAttr("http.route", route),
    strAttr("http.response.status_code", String(Math.trunc(input.status))),
    strAttr("peal.surface", "web"),
  ];
  const spanAttrs: ReadonlyArray<OtlpAttr> = [
    strAttr("http.request.method", method),
    strAttr("http.route", route),
    intAttr("http.response.status_code", input.status),
    strAttr("peal.surface", "web"),
  ];

  // Update cumulative RED counters & histograms (bounded attributes only).
  const key = `${method}|${route}|${input.status}`;
  const existingCounter = requestCounters.get(key);

  if (existingCounter !== undefined) {
    existingCounter.count += 1;
  } else if (requestCounters.size < 500) {
    requestCounters.set(key, { attributes: metricAttrs, count: 1 });
  }

  const histKey = `${method}|${route}|${input.status}`;
  let hist = durationHistograms.get(histKey);

  if (hist === undefined && durationHistograms.size < 500) {
    hist = {
      attributes: metricAttrs,
      bucketCounts: Array.from({ length: histogramBounds.length + 1 }, () => 0),
      count: 0,
      sum: 0,
    };
    durationHistograms.set(histKey, hist);
  }

  if (hist !== undefined) {
    hist.count += 1;
    hist.sum += durationSeconds;
    const bucketIndex = histogramBounds.findIndex((bound) => durationSeconds <= bound);
    const target = bucketIndex === -1 ? histogramBounds.length : bucketIndex;

    hist.bucketCounts[target] = (hist.bucketCounts[target] ?? 0) + 1;
  }

  // Record server span (tail sampling in otel-collector keeps 100% of errors/slow, samples healthy).
  if (pendingSpans.length < maxBuffered) {
    pendingSpans.push({
      attributes: spanAttrs,
      endTimeUnixNano: `${Math.trunc(input.endMs)}000000`,
      kind: 2,
      name: `${method} ${route}`,
      ...(input.span.parentSpanId === undefined ? {} : { parentSpanId: input.span.parentSpanId }),
      spanId: input.span.spanId,
      startTimeUnixNano: `${Math.trunc(input.startMs)}000000`,
      status:
        input.status >= 500 || input.error !== undefined
          ? {
              code: 2,
              message:
                input.error === undefined ? `HTTP ${input.status}` : safeErrorMessage(input.error),
            }
          : { code: 1 },
      traceId: input.span.traceId,
    });
  }

  // Emit structured ERROR log on 5xx responses or unhandled SSR errors.
  if ((input.status >= 500 || input.error !== undefined) && pendingLogs.length < maxBuffered) {
    pendingLogs.push({
      attributes: [
        ...metricAttrs,
        strAttr("trace_id", input.span.traceId),
        ...(input.error === undefined
          ? []
          : [strAttr("exception.message", safeErrorMessage(input.error))]),
      ],
      body: {
        stringValue:
          input.error === undefined
            ? `peal-web answered ${input.status} on ${method} ${route}`
            : `peal-web error on ${method} ${route}: ${safeErrorMessage(input.error)}`,
      },
      severityNumber: 17,
      severityText: "ERROR",
      spanId: input.span.spanId,
      timeUnixNano: `${Math.trunc(input.endMs)}000000`,
      traceId: input.span.traceId,
    });
  }

  if (pendingSpans.length >= 64 || pendingLogs.length >= 32) {
    void flushWebTelemetry();
  }
};
