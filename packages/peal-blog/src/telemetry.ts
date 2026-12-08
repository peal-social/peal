const histogramBounds = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
] as const;

interface OtlpAttribute {
  readonly key: string;
  readonly value:
    | { readonly stringValue: string }
    | { readonly intValue: string };
}

interface OtlpResource {
  readonly attributes: readonly OtlpAttribute[];
}

interface OtlpMetricEntry {
  readonly name: string;
  readonly description: string;
  readonly unit?: string;
  readonly sum?: {
    readonly aggregationTemporality: number;
    readonly isMonotonic: boolean;
    readonly dataPoints: readonly {
      readonly asInt: string;
      readonly attributes: readonly OtlpAttribute[];
      readonly startTimeUnixNano: string;
      readonly timeUnixNano: string;
    }[];
  };
  readonly histogram?: {
    readonly aggregationTemporality: number;
    readonly dataPoints: readonly {
      readonly attributes: readonly OtlpAttribute[];
      readonly bucketCounts: readonly string[];
      readonly count: string;
      readonly explicitBounds: readonly number[];
      readonly startTimeUnixNano: string;
      readonly sum: number;
      readonly timeUnixNano: string;
    }[];
  };
}

interface OtlpMetricsPayload {
  readonly resourceMetrics: readonly {
    readonly resource: OtlpResource;
    readonly scopeMetrics: readonly {
      readonly scope: { readonly name: string };
      readonly metrics: readonly OtlpMetricEntry[];
    }[];
  }[];
}

interface OtlpLogsPayload {
  readonly resourceLogs: readonly {
    readonly resource: OtlpResource;
    readonly scopeLogs: readonly {
      readonly scope: { readonly name: string };
      readonly logRecords: readonly {
        readonly timeUnixNano: string;
        readonly severityNumber: number;
        readonly severityText: string;
        readonly body: { readonly stringValue: string };
        readonly attributes: readonly OtlpAttribute[];
      }[];
    }[];
  }[];
}

const envString = (name: string, fallback: string): string => {
  const raw = process.env[name]?.trim();

  return raw !== undefined && raw !== "" ? raw : fallback;
};

const endpointOf = (): string | null => {
  const raw = process.env["OTEL_EXPORTER_OTLP_ENDPOINT"]?.trim();

  return raw !== undefined && raw !== "" ? raw.replace(/\/+$/u, "") : null;
};

export const normalizeBlogRoute = (pathname: string): string => {
  const clean = pathname.split("?")[0]?.split("#")[0] ?? "/";

  if (clean === "/blog" || clean === "/blog/" || clean === "/") {
    return "/blog";
  }

  if (clean.startsWith("/_emdash/")) {
    return "/_emdash/:route";
  }

  if (clean.startsWith("/blog/tag/")) {
    return "/blog/tag/:tag";
  }

  if (clean.startsWith("/blog/author/")) {
    return "/blog/author/:author";
  }

  if (clean.startsWith("/blog/")) {
    return "/blog/:slug";
  }

  return "/other";
};

const isUntracedBlogPath = (pathname: string): boolean =>
  pathname === "/_emdash/api/health" || pathname.startsWith("/_astro/");

const startedNano = `${Date.now()}000000`;

const counters = new Map<
  string,
  { method: string; route: string; status: number; count: number }
>();

const histograms = new Map<
  string,
  {
    method: string;
    route: string;
    status: number;
    count: number;
    sum: number;
    buckets: number[];
  }
>();

let flushTimer: ReturnType<typeof setInterval> | null = null;

const resource = (): OtlpResource => ({
  attributes: [
    {
      key: "service.name",
      value: { stringValue: envString("OTEL_SERVICE_NAME", "peal-blog") },
    },
    {
      key: "service.version",
      value: { stringValue: envString("OTEL_SERVICE_VERSION", "dev") },
    },
  ],
});

const attrsOf = (
  method: string,
  route: string,
  status: number
): readonly OtlpAttribute[] => [
  { key: "http.request.method", value: { stringValue: method } },
  { key: "http.route", value: { stringValue: route } },
  { key: "http.response.status_code", value: { stringValue: String(status) } },
  { key: "peal.surface", value: { stringValue: "blog" } },
];

const postOtlp = (
  pathSuffix: string,
  body: OtlpMetricsPayload | OtlpLogsPayload
): void => {
  const endpoint = endpointOf();

  if (endpoint === null) {
    return;
  }

  void fetch(`${endpoint}${pathSuffix}`, {
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
    method: "POST",
    signal: AbortSignal.timeout(4000),
  }).catch(() => null);
};

const flushMetrics = (): void => {
  if (counters.size === 0 && histograms.size === 0) {
    return;
  }

  const nowNano = `${Date.now()}000000`;
  const metrics: OtlpMetricEntry[] = [];

  if (counters.size > 0) {
    metrics.push({
      description: "HTTP requests handled by peal-blog",
      name: "peal.http.requests",
      sum: {
        aggregationTemporality: 2,
        dataPoints: [...counters.values()].map((entry) => ({
          asInt: String(entry.count),
          attributes: attrsOf(entry.method, entry.route, entry.status),
          startTimeUnixNano: startedNano,
          timeUnixNano: nowNano,
        })),
        isMonotonic: true,
      },
    });
  }

  if (histograms.size > 0) {
    metrics.push({
      description: "HTTP server request duration in seconds",
      histogram: {
        aggregationTemporality: 2,
        dataPoints: [...histograms.values()].map((entry) => ({
          attributes: attrsOf(entry.method, entry.route, entry.status),
          bucketCounts: entry.buckets.map(String),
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

  postOtlp("/v1/metrics", {
    resourceMetrics: [
      {
        resource: resource(),
        scopeMetrics: [{ metrics, scope: { name: "peal-blog" } }],
      },
    ],
  });
};

const isWorkersRuntime = (): boolean =>
  typeof navigator !== "undefined" &&
  navigator.userAgent === "Cloudflare-Workers";

const ensureTimer = (): void => {
  if (flushTimer !== null || isWorkersRuntime()) {
    return;
  }

  flushTimer = setInterval(flushMetrics, 15_000);
  flushTimer.unref();
};

export const recordBlogRequest = (
  method: string,
  pathname: string,
  status: number,
  durationMs: number,
  errorMessage?: string
): void => {
  if (endpointOf() === null || isUntracedBlogPath(pathname)) {
    return;
  }

  ensureTimer();

  const upper = method.toUpperCase();
  const route = normalizeBlogRoute(pathname);
  const key = `${upper}|${route}|${status}`;
  const seconds = Math.max(0, durationMs) / 1000;
  const counter = counters.get(key);

  if (counter !== undefined) {
    counter.count += 1;
  } else if (counters.size < 200) {
    counters.set(key, { count: 1, method: upper, route, status });
  }

  let hist = histograms.get(key);

  if (hist === undefined && histograms.size < 200) {
    hist = {
      buckets: Array.from({ length: histogramBounds.length + 1 }, () => 0),
      count: 0,
      method: upper,
      route,
      status,
      sum: 0,
    };
    histograms.set(key, hist);
  }

  if (hist !== undefined) {
    hist.count += 1;
    hist.sum += seconds;

    const idx = histogramBounds.findIndex((bound) => seconds <= bound);
    const target = idx === -1 ? histogramBounds.length : idx;

    hist.buckets[target] = (hist.buckets[target] ?? 0) + 1;
  }

  if (status >= 500 || errorMessage !== undefined) {
    const message = errorMessage ?? `HTTP ${status}`;

    postOtlp("/v1/logs", {
      resourceLogs: [
        {
          resource: resource(),
          scopeLogs: [
            {
              logRecords: [
                {
                  attributes: attrsOf(upper, route, status),
                  body: {
                    stringValue: `peal-blog error on ${upper} ${route}: ${message}`,
                  },
                  severityNumber: 17,
                  severityText: "ERROR",
                  timeUnixNano: `${Date.now()}000000`,
                },
              ],
              scope: { name: "peal-blog" },
            },
          ],
        },
      ],
    });
  }
};
