// Loaded before Blume's Node build in the docs image (docs.Dockerfile, with
// node --import), to put two settings of the stack's where Blume reads
// them. Node runs this file as it is, stripping its types.
//
// The assistant's rate limit counts each reader by the first address of
// X-Forwarded-For, for requests to the docs' host name (allowedDomains in
// blume.config.ts). The edge in front sets the reader's address in one of
// the headers AUTH_IP_HEADERS names, as the server reads it:
// cf-connecting-ip behind Cloudflare, which a reader cannot set, while
// Cloudflare only appends to any X-Forwarded-For a reader sends;
// x-forwarded-for behind Caddy, which replaces it. Node announces each
// request on the http.server.request.start channel before the server's
// listeners see it: its X-Forwarded-For then becomes that address alone,
// an IPv6 one cut to its /64 (`readerAddressOf`), as one subscriber holds
// a whole /64 and could ask from a new address each time; or it goes when
// no such header came, or not an address, so the count falls back to the
// connection's address.
//
// The Turnstile secret is DOCS_TURNSTILE_SECRET_KEY in the stack's
// environment, apart from the server's TURNSTILE_SECRET_KEY (which, without
// TURNSTILE_SITE_KEY, stops the server), and Blume reads it as
// TURNSTILE_SECRET_KEY.
//
// Every HTML docs page announces its Markdown mirror, llms.txt, and
// API catalog in HTTP Link headers so AI crawlers and developer tools can
// discover machine-readable representations without parsing HTML. Requests
// carrying `Accept: text/markdown` (with equal or higher quality than
// `text/html`) are transparently negotiated to the matching `.md` file with
// `Vary: Accept`, `Content-Type: text/markdown; charset=utf-8`, and
// `X-Markdown-Tokens`.
import { subscribe } from "node:diagnostics_channel";
import { statSync } from "node:fs";
import type { IncomingHttpHeaders } from "node:http";
import { IncomingMessage, ServerResponse } from "node:http";
import { isIPv4, isIPv6 } from "node:net";
import path from "node:path";
import process from "node:process";

const docsSecret = process.env["DOCS_TURNSTILE_SECRET_KEY"]?.trim();

if (docsSecret !== undefined && docsSecret !== "") {
  process.env["TURNSTILE_SECRET_KEY"] = docsSecret;
}

const addressHeaders = (process.env["AUTH_IP_HEADERS"] ?? "")
  .split(",")
  .map((name) => name.trim().toLowerCase())
  .filter((name) => name !== "");

// An IPv6 address's eight groups, from any spelling of it: `::` for a run
// of zeros, an IPv4 address in its last 32 bits.
const byte = 256;

const hexOfDotted = (dotted: string): string => {
  const [a = 0, b = 0, c = 0, d = 0] = dotted.split(".").map(Number);

  return `${(a * byte + b).toString(16)}:${(c * byte + d).toString(16)}`;
};

const groupsIn = (text: string): number[] =>
  text === "" ? [] : text.split(":").map((group) => Number.parseInt(group, 16));

const groupsOf = (address: string): number[] => {
  const dotted = /(?<v4>\d+\.\d+\.\d+\.\d+)$/u.exec(address)?.groups?.["v4"];

  const hex =
    dotted === undefined
      ? address
      : `${address.slice(0, -dotted.length)}${hexOfDotted(dotted)}`;

  const [head = "", tail] = hex.split("::");
  const before = groupsIn(head);
  const after = tail === undefined ? [] : groupsIn(tail);

  return [
    ...before,
    ...Array.from({ length: 8 - before.length - after.length }, () => 0),
    ...after,
  ];
};

/**
 * Who the rate limit counts, from the address the edge gives: an IPv4
 * address as it is (an IPv4-mapped IPv6 one too), and an IPv6 address as
 * its /64, the network one subscriber holds whole and may take any address
 * of, written as that network's first address. Anything else is none.
 */
export const readerAddressOf = (address: string): string | undefined => {
  const bare = address
    .trim()
    .replace(/^\[(?<inner>[^\]]*)\](?::\d+)?$/u, "$<inner>")
    .replace(/%.*$/u, "");

  if (isIPv4(bare)) {
    return bare;
  }

  if (!isIPv6(bare)) {
    return undefined;
  }

  const groups = groupsOf(bare.toLowerCase());

  // ::ffff:0:0/96 carries an IPv4 address.
  if (
    groups.slice(0, 5).every((group) => group === 0) &&
    groups[5] === 0xff_ff
  ) {
    return groups
      .slice(6)
      .flatMap((group) => [Math.floor(group / byte), group % byte])
      .join(".");
  }

  return `${groups
    .slice(0, 4)
    .map((group) => group.toString(16))
    .join(":")}::`;
};

// The first value of the first header named that the request carries.
const readerAddress = (headers: IncomingHttpHeaders): string | undefined =>
  addressHeaders
    .map((name) => {
      const value = headers[name];

      return (Array.isArray(value) ? value[0] : value)?.split(",")[0]?.trim();
    })
    .find((address) => address !== undefined && address !== "");

const forwardReader = (request: IncomingMessage): void => {
  const given = readerAddress(request.headers);
  const address = given === undefined ? undefined : readerAddressOf(given);

  if (address === undefined) {
    delete request.headers["x-forwarded-for"];
  } else {
    request.headers["x-forwarded-for"] = address;
  }
};

const docsHistogramBounds = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
] as const;

const docsOtlpEndpoint = (): string | undefined => {
  const raw = process.env["OTEL_EXPORTER_OTLP_ENDPOINT"]?.trim();

  return raw === undefined || raw === "" ? undefined : raw.replace(/\/+$/u, "");
};

const normalizeDocsRoute = (rawUrl: string | undefined): string => {
  const pathname = (rawUrl ?? "/").split("?")[0]?.split("#")[0] ?? "/";

  if (pathname === "/") {
    return "/";
  }

  if (pathname.startsWith("/api/chat")) {
    return "/api/chat";
  }

  if (pathname.startsWith("/api/")) {
    return "/api/:route";
  }

  if (pathname.startsWith("/fr/")) {
    const section = pathname.split("/")[2] ?? "index";

    return `/fr/${section}`;
  }

  const section = pathname.split("/")[1] ?? "index";

  return `/${section}`;
};

interface DocsOtlpAttribute {
  readonly key: string;
  readonly value:
    | { readonly stringValue: string }
    | { readonly intValue: string };
}

interface DocsOtlpResource {
  readonly attributes: readonly DocsOtlpAttribute[];
}

interface DocsOtlpMetricEntry {
  readonly name: string;
  readonly description: string;
  readonly unit?: string;
  readonly sum?: {
    readonly aggregationTemporality: number;
    readonly isMonotonic: boolean;
    readonly dataPoints: readonly {
      readonly asInt: string;
      readonly attributes: readonly DocsOtlpAttribute[];
      readonly startTimeUnixNano: string;
      readonly timeUnixNano: string;
    }[];
  };
  readonly histogram?: {
    readonly aggregationTemporality: number;
    readonly dataPoints: readonly {
      readonly attributes: readonly DocsOtlpAttribute[];
      readonly bucketCounts: readonly string[];
      readonly count: string;
      readonly explicitBounds: readonly number[];
      readonly startTimeUnixNano: string;
      readonly sum: number;
      readonly timeUnixNano: string;
    }[];
  };
}

interface DocsOtlpMetricsPayload {
  readonly resourceMetrics: readonly {
    readonly resource: DocsOtlpResource;
    readonly scopeMetrics: readonly {
      readonly scope: { readonly name: string };
      readonly metrics: readonly DocsOtlpMetricEntry[];
    }[];
  }[];
}

interface DocsOtlpLogsPayload {
  readonly resourceLogs: readonly {
    readonly resource: DocsOtlpResource;
    readonly scopeLogs: readonly {
      readonly scope: { readonly name: string };
      readonly logRecords: readonly {
        readonly timeUnixNano: string;
        readonly severityNumber: number;
        readonly severityText: string;
        readonly body: { readonly stringValue: string };
        readonly attributes: readonly DocsOtlpAttribute[];
      }[];
    }[];
  }[];
}

const docsEnvString = (name: string, fallback: string): string => {
  const raw = process.env[name]?.trim();

  return raw !== undefined && raw !== "" ? raw : fallback;
};

const docsStartedNano = `${Date.now()}000000`;

const docsCounters = new Map<
  string,
  { method: string; route: string; status: number; count: number }
>();

const docsHistograms = new Map<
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

let docsFlushTimer: ReturnType<typeof setInterval> | undefined;

const docsResource = (): DocsOtlpResource => ({
  attributes: [
    {
      key: "service.name",
      value: { stringValue: docsEnvString("OTEL_SERVICE_NAME", "peal-docs") },
    },
    {
      key: "service.version",
      value: { stringValue: docsEnvString("OTEL_SERVICE_VERSION", "dev") },
    },
  ],
});

const docsAttrsOf = (
  method: string,
  route: string,
  status: number
): readonly DocsOtlpAttribute[] => [
  { key: "http.request.method", value: { stringValue: method } },
  { key: "http.route", value: { stringValue: route } },
  { key: "http.response.status_code", value: { stringValue: String(status) } },
  { key: "peal.surface", value: { stringValue: "docs" } },
];

const postDocsOtlp = (
  suffix: string,
  payload: DocsOtlpMetricsPayload | DocsOtlpLogsPayload
): void => {
  const endpoint = docsOtlpEndpoint();

  if (endpoint === undefined) {
    return;
  }

  void fetch(`${endpoint}${suffix}`, {
    body: JSON.stringify(payload),
    headers: { "content-type": "application/json" },
    method: "POST",
    signal: AbortSignal.timeout(4000),
  }).catch(() => null);
};

const flushDocsMetrics = (): void => {
  if (docsCounters.size === 0 && docsHistograms.size === 0) {
    return;
  }

  const nowNano = `${Date.now()}000000`;
  const metrics: DocsOtlpMetricEntry[] = [];

  if (docsCounters.size > 0) {
    metrics.push({
      description: "HTTP requests handled by peal-docs",
      name: "peal.http.requests",
      sum: {
        aggregationTemporality: 2,
        dataPoints: [...docsCounters.values()].map((entry) => ({
          asInt: String(entry.count),
          attributes: docsAttrsOf(entry.method, entry.route, entry.status),
          startTimeUnixNano: docsStartedNano,
          timeUnixNano: nowNano,
        })),
        isMonotonic: true,
      },
    });
  }

  if (docsHistograms.size > 0) {
    metrics.push({
      description: "HTTP server request duration in seconds",
      histogram: {
        aggregationTemporality: 2,
        dataPoints: [...docsHistograms.values()].map((entry) => ({
          attributes: docsAttrsOf(entry.method, entry.route, entry.status),
          bucketCounts: entry.buckets.map(String),
          count: String(entry.count),
          explicitBounds: [...docsHistogramBounds],
          startTimeUnixNano: docsStartedNano,
          sum: entry.sum,
          timeUnixNano: nowNano,
        })),
      },
      name: "http.server.request.duration",
      unit: "s",
    });
  }

  postDocsOtlp("/v1/metrics", {
    resourceMetrics: [
      {
        resource: docsResource(),
        scopeMetrics: [{ metrics, scope: { name: "peal-docs" } }],
      },
    ],
  });
};

const recordDocsRequest = (
  method: string,
  route: string,
  status: number,
  durationMs: number
): void => {
  if (docsOtlpEndpoint() === undefined) {
    return;
  }

  if (docsFlushTimer === undefined) {
    docsFlushTimer = setInterval(flushDocsMetrics, 15_000);
    docsFlushTimer.unref();
  }

  const key = `${method}|${route}|${status}`;
  const seconds = Math.max(0, durationMs) / 1000;
  const counter = docsCounters.get(key);

  if (counter !== undefined) {
    counter.count += 1;
  } else if (docsCounters.size < 200) {
    docsCounters.set(key, { count: 1, method, route, status });
  }

  let hist = docsHistograms.get(key);

  if (hist === undefined && docsHistograms.size < 200) {
    hist = {
      buckets: Array.from({ length: docsHistogramBounds.length + 1 }, () => 0),
      count: 0,
      method,
      route,
      status,
      sum: 0,
    };
    docsHistograms.set(key, hist);
  }

  if (hist !== undefined) {
    hist.count += 1;
    hist.sum += seconds;
    const idx = docsHistogramBounds.findIndex((bound) => seconds <= bound);
    const target = idx === -1 ? docsHistogramBounds.length : idx;

    hist.buckets[target] = (hist.buckets[target] ?? 0) + 1;
  }

  if (status >= 500) {
    postDocsOtlp("/v1/logs", {
      resourceLogs: [
        {
          resource: docsResource(),
          scopeLogs: [
            {
              logRecords: [
                {
                  attributes: docsAttrsOf(method, route, status),
                  body: {
                    stringValue: `peal-docs answered ${status} on ${method} ${route}`,
                  },
                  severityNumber: 17,
                  severityText: "ERROR",
                  timeUnixNano: `${Date.now()}000000`,
                },
              ],
              scope: { name: "peal-docs" },
            },
          ],
        },
      ],
    });
  }
};

/**
 * Parses an RFC 9110 `Accept` header and reports whether the caller prefers
 * `text/markdown` (or `text/x-markdown`) at least as strongly as `text/html`.
 */
export const prefersMarkdown = (
  accept: string | string[] | undefined
): boolean => {
  const header: string | undefined = Array.isArray(accept)
    ? accept.join(",")
    : accept;

  if (header === undefined || header.trim() === "") {
    return false;
  }

  let markdownQ = -1;
  let htmlQ = 0;

  for (const part of header.split(",")) {
    const segments = part.trim().split(";");
    const mediaType = (segments[0] ?? "").trim().toLowerCase();

    if (
      mediaType !== "text/markdown" &&
      mediaType !== "text/x-markdown" &&
      mediaType !== "text/html"
    ) {
      continue;
    }

    const qSegment = segments
      .slice(1)
      .map((segment) => segment.trim().toLowerCase())
      .find((segment) => segment.startsWith("q="));

    const parsedQ = qSegment === undefined ? 1 : Number(qSegment.slice(2));
    const q = Number.isFinite(parsedQ) ? parsedQ : 1;

    if (mediaType === "text/html") {
      htmlQ = Math.max(htmlQ, q);
    } else {
      markdownQ = Math.max(markdownQ, q);
    }
  }

  return markdownQ > 0 && markdownQ >= htmlQ;
};

/**
 * Maps a negotiable docs request URL to its static `.md` mirror path, or
 * returns `undefined` for non-page routes (assets, API routes, `.well-known`,
 * files with extensions, or unsafe paths).
 */
export const markdownPathFor = (
  rawUrl: string | undefined
): string | undefined => {
  const [rawPath = "/"] = (rawUrl ?? "/").split("?");
  const [withoutHash = "/"] = rawPath.split("#");

  let decoded: string;

  try {
    decoded = decodeURIComponent(withoutHash);
  } catch {
    return undefined;
  }

  if (
    decoded.includes("\0") ||
    decoded.includes("\\") ||
    decoded.split("/").includes("..")
  ) {
    return undefined;
  }

  const cleaned = decoded.replace(/\/+$/u, "");

  if (
    cleaned.startsWith("/_astro") ||
    cleaned.startsWith("/api/") ||
    cleaned.startsWith("/.well-known/") ||
    /\.[a-z0-9]+$/iu.test(cleaned)
  ) {
    return undefined;
  }

  return cleaned === "" ? "/index.md" : `${cleaned}.md`;
};

/** Estimates Markdown token count (~4 UTF-8 bytes per token). */
export const markdownTokenEstimate = (bytes: number): number =>
  Math.max(1, Math.ceil(Math.max(0, bytes) / 4));

/**
 * Resolves `mdPath` strictly inside `clientDir` and returns its file path and
 * byte size when a regular file exists there.
 */
export const resolveMarkdownFile = (
  clientDir: string,
  mdPath: string
): { readonly bytes: number; readonly filePath: string } | undefined => {
  if (!mdPath.startsWith("/") || !mdPath.endsWith(".md")) {
    return undefined;
  }

  const root = path.resolve(clientDir);
  const candidate = path.resolve(root, mdPath.slice(1));

  if (!candidate.startsWith(`${root}${path.sep}`)) {
    return undefined;
  }

  try {
    const stat = statSync(candidate);

    return stat.isFile()
      ? { bytes: stat.size, filePath: candidate }
      : undefined;
  } catch {
    return undefined;
  }
};

const defaultDocsClientDir = (): string => {
  const configured = process.env["DOCS_CLIENT_DIR"]?.trim();

  return configured !== undefined && configured !== ""
    ? path.resolve(configured)
    : path.resolve(process.cwd(), "packages/peal-docs/dist/client");
};

export interface HeaderWriter {
  readonly setHeader: (
    name: string,
    value: string | number | readonly string[]
  ) => void;
}

/**
 * Applies `Vary: Accept` on negotiable docs routes and rewrites `request.url`
 * to its `.md` twin when the client prefers Markdown and a matching static
 * `.md` file exists under `clientDir`.
 */
export const negotiateMarkdownRequest = (
  request: Pick<IncomingMessage, "headers" | "method" | "url">,
  response: HeaderWriter,
  clientDir: string = defaultDocsClientDir()
): boolean => {
  const verb = (request.method ?? "GET").toUpperCase();

  if (verb !== "GET" && verb !== "HEAD") {
    return false;
  }

  const mdPath = markdownPathFor(request.url);

  if (mdPath === undefined) {
    return false;
  }

  response.setHeader("Vary", "Accept");

  if (!prefersMarkdown(request.headers.accept)) {
    return false;
  }

  const found = resolveMarkdownFile(clientDir, mdPath);

  if (found === undefined) {
    return false;
  }

  const rawUrl = request.url ?? "/";
  const queryIndex = rawUrl.indexOf("?");
  const query = queryIndex === -1 ? "" : rawUrl.slice(queryIndex);

  request.url = `${encodeURI(mdPath)}${query}`;
  response.setHeader("Content-Type", "text/markdown; charset=utf-8");
  response.setHeader(
    "X-Markdown-Tokens",
    String(markdownTokenEstimate(found.bytes))
  );

  return true;
};

/**
 * Builds the HTTP Link header for a docs route: always links llms.txt and
 * the API catalog, and adds rel="alternate" type="text/markdown" for HTML
 * doc pages.
 */
export const docsLinkHeaderOf = (rawUrl: string | undefined): string => {
  const baseLinks = [
    '</llms.txt>; rel="describedby"; type="text/markdown"',
    '</.well-known/api-catalog>; rel="api-catalog"; type="application/linkset+json"',
  ];

  const [pathname = "/"] = (rawUrl ?? "/").split("?");
  const cleaned = pathname.replace(/\/+$/u, "");

  if (
    cleaned === "" ||
    cleaned.startsWith("/_astro") ||
    cleaned.startsWith("/api/") ||
    cleaned.startsWith("/.well-known/") ||
    /\.[a-z0-9]+$/iu.test(cleaned)
  ) {
    if (cleaned === "") {
      return [
        '</index.md>; rel="alternate"; type="text/markdown"',
        ...baseLinks,
      ].join(", ");
    }

    return baseLinks.join(", ");
  }

  return [
    `<${cleaned}.md>; rel="alternate"; type="text/markdown"`,
    ...baseLinks,
  ].join(", ");
};

const applyDocsResponseHeaders = (
  request: IncomingMessage | undefined,
  response: Pick<ServerResponse, "setHeader">
): void => {
  response.setHeader("Link", docsLinkHeaderOf(request?.url));

  const verb = (request?.method ?? "GET").toUpperCase();
  const [pathname = "/"] = (request?.url ?? "/").split("?");

  if (
    (verb === "GET" || verb === "HEAD") &&
    !pathname.startsWith("/api/") &&
    !pathname.startsWith("/_astro/")
  ) {
    response.setHeader(
      "Cache-Control",
      "public, max-age=300, stale-while-revalidate=86400"
    );
  }
};

subscribe("http.server.request.start", (message) => {
  if (!(message instanceof Object)) {
    return;
  }

  const request =
    "request" in message && message.request instanceof IncomingMessage
      ? message.request
      : undefined;

  const response =
    "response" in message && message.response instanceof ServerResponse
      ? message.response
      : undefined;

  if (addressHeaders.length > 0 && request !== undefined) {
    forwardReader(request);
  }

  if (response !== undefined) {
    if (request !== undefined) {
      negotiateMarkdownRequest(request, response);
    }

    applyDocsResponseHeaders(request, response);

    if (request !== undefined && docsOtlpEndpoint() !== undefined) {
      const started = Date.now();
      const method = (request.method ?? "GET").toUpperCase();
      const route = normalizeDocsRoute(request.url);

      response.once("finish", () => {
        recordDocsRequest(
          method,
          route,
          response.statusCode,
          Date.now() - started
        );
      });
    }
  }
});
