// Runtime HTTP smoke test for the built @peal/site static bundle or a live preview URL.
//
// Usage:
//   bun packages/site/scripts/smoke-test-site.ts [--base-url <url>] [--dist <dir>]
//
// When --base-url is omitted, serves packages/site/dist on an ephemeral port (127.0.0.1:0)
// replicating public/_headers and 404.html fallback, and shuts down cleanly in finally.
import { existsSync, statSync } from "node:fs";
import path from "node:path";

import { parseStrictFlags, readStringFlag } from "@peal/utils/cli";
import { Schema } from "effect";

import { stripNonMarkup, stripSkippedRanges } from "./check-site-links.ts";

export type SmokeEndpointKind =
  | "html"
  | "text"
  | "markdown"
  | "json"
  | "xml"
  | "not-found";

export interface SmokeRouteSpec {
  readonly expectedRootTag?: "rss" | "sitemapindex";
  readonly expectedStatus: number;
  readonly kind: SmokeEndpointKind;
  readonly path: string;
}

export interface SmokeFailure {
  readonly check: string;
  readonly message: string;
  readonly path: string;
}

export interface SmokeTestOptions {
  readonly baseUrl?: string;
  readonly distDir?: string;
  readonly timeoutMs?: number;
}

export interface SmokeTestResult {
  readonly baseUrl: string;
  readonly checkedRoutes: number;
  readonly failures: readonly SmokeFailure[];
}

export interface HeaderRule {
  readonly headers: readonly (readonly [name: string, value: string])[];
  readonly pattern: string;
}

export interface StaticSiteServer {
  readonly baseUrl: string;
  readonly port: number;
  readonly stop: () => Promise<void>;
}

export const SMOKE_ROUTES: readonly SmokeRouteSpec[] = [
  { expectedStatus: 200, kind: "html", path: "/" },
  { expectedStatus: 200, kind: "html", path: "/pricing" },
  { expectedStatus: 200, kind: "html", path: "/changelog" },
  { expectedStatus: 200, kind: "html", path: "/blog" },
  { expectedStatus: 200, kind: "html", path: "/legal" },
  { expectedStatus: 200, kind: "html", path: "/legal/legal-notice" },
  { expectedStatus: 200, kind: "html", path: "/legal/privacy-policy" },
  { expectedStatus: 200, kind: "html", path: "/legal/terms-of-service" },
  { expectedStatus: 200, kind: "html", path: "/legal/data-deletion" },
  { expectedStatus: 200, kind: "html", path: "/legal/cookie-policy" },
  { expectedStatus: 200, kind: "html", path: "/legal/security" },
  { expectedStatus: 200, kind: "html", path: "/docs" },
  { expectedStatus: 200, kind: "html", path: "/docs/sdk-and-api" },
  { expectedStatus: 200, kind: "text", path: "/llms.txt" },
  { expectedStatus: 200, kind: "text", path: "/llms-full.txt" },
  { expectedStatus: 200, kind: "json", path: "/search-index.json" },
  { expectedStatus: 200, kind: "markdown", path: "/docs/mcp.md" },
  {
    expectedRootTag: "rss",
    expectedStatus: 200,
    kind: "xml",
    path: "/rss.xml",
  },
  {
    expectedRootTag: "rss",
    expectedStatus: 200,
    kind: "xml",
    path: "/blog/rss.xml",
  },
  { expectedStatus: 200, kind: "json", path: "/changelog/feed.json" },
  {
    expectedRootTag: "sitemapindex",
    expectedStatus: 200,
    kind: "xml",
    path: "/sitemap-index.xml",
  },
  { expectedStatus: 200, kind: "text", path: "/robots.txt" },
  { expectedStatus: 404, kind: "not-found", path: "/__peal_404_probe__" },
];

const DEFAULT_MIME_TYPES: ReadonlyMap<string, string> = new Map([
  [".css", "text/css; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".jpg", "image/jpeg"],
  [".js", "application/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".md", "text/markdown; charset=utf-8"],
  [".mjs", "application/javascript; charset=utf-8"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".txt", "text/plain; charset=utf-8"],
  [".webp", "image/webp"],
  [".woff2", "font/woff2"],
  [".xml", "application/xml; charset=utf-8"],
]);

const JsonItemsEnvelopeSchema = Schema.Struct({
  items: Schema.Array(Schema.Record(Schema.String, Schema.Json)),
});

const decodeJsonItems = Schema.decodeUnknownSync(
  Schema.fromJsonString(JsonItemsEnvelopeSchema)
);

const H1_OPEN_RE = /<h1(?:\s[^>]*)?>/giu;
const TITLE_RE = /<title(?:\s[^>]*)?>(?<text>[\s\S]*?)<\/title>/iu;
const LINK_TAG_RE = /<link\b[^>]*>/giu;
const META_TAG_RE = /<meta\b[^>]*>/giu;

const XML_IGNORABLE_DELIMITERS: readonly (readonly [string, string])[] = [
  ["<![CDATA[", "]]>"],
  ["<!--", "-->"],
  ["<?", "?>"],
];

const stripXmlIgnorable = (xml: string): string | null => {
  let hasUnclosedConstruct = false;

  const stripped = stripSkippedRanges(xml, (ltIdx) => {
    for (const [open, close] of XML_IGNORABLE_DELIMITERS) {
      if (xml.startsWith(open, ltIdx)) {
        const end = xml.indexOf(close, ltIdx + open.length);

        if (end === -1) {
          hasUnclosedConstruct = true;

          return xml.length;
        }

        return end + close.length;
      }
    }

    return null;
  });

  return hasUnclosedConstruct ? null : stripped;
};

const XML_TAG_RE =
  /<(?<closing>\/)?(?<name>[A-Za-z_][\w:.-]*)(?<attrs>(?:"[^"]*"|'[^']*'|[^>"'])*?)(?<selfClose>\/)?>/gu;

const attrValue = (tag: string, name: string): string | null => {
  const re = new RegExp(`\\b${name}=(?:"(?<dq>[^"]*)"|'(?<sq>[^']*)')`, "iu");
  const match = re.exec(tag);
  const value = match?.groups?.["dq"] ?? match?.groups?.["sq"];

  return value === undefined ? null : value.trim();
};

export const parseHeadersFile = (raw: string): readonly HeaderRule[] => {
  const rules: {
    headers: [string, string][];
    pattern: string;
  }[] = [];

  let current: { headers: [string, string][]; pattern: string } | null = null;

  for (const rawLine of raw.replaceAll("\r\n", "\n").split("\n")) {
    const trimmed = rawLine.trim();

    if (trimmed.length === 0 || trimmed.startsWith("#")) {
      continue;
    }

    if (/^[ \t]/u.test(rawLine)) {
      const colonIndex = trimmed.indexOf(":");

      if (current !== null && colonIndex > 0) {
        const headerName = trimmed.slice(0, colonIndex).trim();
        const headerValue = trimmed.slice(colonIndex + 1).trim();

        current.headers.push([headerName, headerValue]);
      }

      continue;
    }

    current = { headers: [], pattern: trimmed };
    rules.push(current);
  }

  return rules;
};

// Mirrors Cloudflare static-asset `_headers` matching: a splat (`*`) greedily matches any
// characters including `/`, and a `:placeholder` matches one path segment.
const matchesHeaderPattern = (pathname: string, pattern: string): boolean => {
  const escaped = pattern
    .replaceAll(/[.+?^${}()|[\]\\]/gu, "\\$&")
    .replaceAll("*", ".*")
    .replaceAll(/:[A-Za-z]\w*/gu, "[^/]+");

  return new RegExp(`^${escaped}$`, "u").test(pathname);
};

// Every matching rule applies. A header repeated across matching rules is comma-joined, exactly
// like Cloudflare, so the smoke test surfaces duplicated rules instead of hiding them. Rule
// headers replace the default extension-derived Content-Type.
export const buildResponseHeaders = (
  pathname: string,
  filePath: string,
  rules: readonly HeaderRule[]
): Headers => {
  const headers = new Headers();
  const ext = path.extname(filePath).toLowerCase();
  const defaultType = DEFAULT_MIME_TYPES.get(ext);

  if (defaultType !== undefined) {
    headers.set("Content-Type", defaultType);
  }

  const ruleHeaderNames = new Set<string>();

  for (const rule of rules) {
    if (matchesHeaderPattern(pathname, rule.pattern)) {
      for (const [name, value] of rule.headers) {
        const key = name.toLowerCase();

        if (ruleHeaderNames.has(key)) {
          headers.append(name, value);
        } else {
          ruleHeaderNames.add(key);
          headers.set(name, value);
        }
      }
    }
  }

  return headers;
};

const isRegularFile = (filePath: string): boolean =>
  existsSync(filePath) && statSync(filePath).isFile();

const resolveStaticFile = (
  distDir: string,
  pathname: string
): string | null => {
  let decodedPath: string;

  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return null;
  }

  if (decodedPath.split("/").includes("..")) {
    return null;
  }

  const trimmed = decodedPath.replace(/^\/+/u, "").replace(/\/+$/u, "");
  const rootResolved = path.resolve(distDir);

  const candidates =
    trimmed.length === 0
      ? [path.join(rootResolved, "index.html")]
      : [
          path.join(rootResolved, trimmed),
          path.join(rootResolved, trimmed, "index.html"),
          path.join(rootResolved, `${trimmed}.html`),
        ];

  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);

    if (
      (resolved === rootResolved ||
        resolved.startsWith(`${rootResolved}${path.sep}`)) &&
      isRegularFile(resolved)
    ) {
      return resolved;
    }
  }

  return null;
};

export const startStaticSiteServer = async (
  distDir: string
): Promise<StaticSiteServer> => {
  const headersFilePath = path.join(distDir, "_headers");

  const headerRules = existsSync(headersFilePath)
    ? parseHeadersFile(await Bun.file(headersFilePath).text())
    : [];

  const notFoundPath = path.join(distDir, "404.html");

  const server = Bun.serve({
    fetch(request) {
      const { pathname } = new URL(request.url);
      const resolvedFile = resolveStaticFile(distDir, pathname);

      if (resolvedFile !== null) {
        const headers = buildResponseHeaders(
          pathname,
          resolvedFile,
          headerRules
        );

        return new Response(Bun.file(resolvedFile), {
          headers,
          status: 200,
        });
      }

      if (isRegularFile(notFoundPath)) {
        const headers = buildResponseHeaders(
          pathname,
          notFoundPath,
          headerRules
        );

        return new Response(Bun.file(notFoundPath), {
          headers,
          status: 404,
        });
      }

      return new Response("Not Found", {
        headers: { "Content-Type": "text/plain; charset=utf-8" },
        status: 404,
      });
    },
    hostname: "127.0.0.1",
    port: 0,
  });

  const { port } = server;

  if (port === undefined) {
    await server.stop(true);
    throw new Error("Bun.serve failed to allocate an ephemeral port.");
  }

  return {
    baseUrl: `http://127.0.0.1:${String(port)}`,
    port,
    stop: async () => {
      await server.stop(true);
    },
  };
};

const hasCanonicalLink = (cleanedHtml: string): boolean => {
  for (const match of cleanedHtml.matchAll(LINK_TAG_RE)) {
    const [tag] = match;
    const rel = attrValue(tag, "rel");
    const href = attrValue(tag, "href");

    if (
      rel !== null &&
      rel.toLowerCase().split(/\s+/u).includes("canonical") &&
      href !== null &&
      href.length > 0
    ) {
      return true;
    }
  }

  return false;
};

const hasMetaDescription = (cleanedHtml: string): boolean => {
  for (const match of cleanedHtml.matchAll(META_TAG_RE)) {
    const [tag] = match;
    const name = attrValue(tag, "name");
    const content = attrValue(tag, "content");

    if (
      name !== null &&
      name.toLowerCase() === "description" &&
      content !== null &&
      content.length > 0
    ) {
      return true;
    }
  }

  return false;
};

export const validateHtmlDocument = (
  routePath: string,
  html: string
): readonly SmokeFailure[] => {
  const failures: SmokeFailure[] = [];
  const cleaned = stripNonMarkup(html);

  const h1Count = cleaned.match(H1_OPEN_RE)?.length ?? 0;

  if (h1Count !== 1) {
    failures.push({
      check: "single-h1",
      message: `Expected exactly 1 <h1> element, found ${String(h1Count)}.`,
      path: routePath,
    });
  }

  const titleMatch = TITLE_RE.exec(cleaned);
  const titleText = titleMatch?.groups?.["text"]?.trim() ?? "";

  if (titleText.length === 0) {
    failures.push({
      check: "title",
      message: "Missing or empty <title> element.",
      path: routePath,
    });
  }

  if (!hasCanonicalLink(cleaned)) {
    failures.push({
      check: "canonical",
      message: 'Missing <link rel="canonical" href="..."> element.',
      path: routePath,
    });
  }

  if (!hasMetaDescription(cleaned)) {
    failures.push({
      check: "meta-description",
      message:
        'Missing or empty <meta name="description" content="..."> element.',
      path: routePath,
    });
  }

  return failures;
};

/**
 * Flags headers whose value repeats once comma-joined (e.g. `noindex, noindex`), which is how a
 * response looks when overlapping `_headers` rules both set the same header.
 */
export const findDuplicatedHeaderValues = (
  routePath: string,
  headers: Headers,
  names: readonly string[]
): SmokeFailure[] => {
  const failures: SmokeFailure[] = [];

  for (const name of names) {
    const raw = headers.get(name);

    if (raw === null) {
      continue;
    }

    const parts = raw
      .split(",")
      .map((part) => part.trim().toLowerCase())
      .filter((part) => part.length > 0);

    if (new Set(parts).size !== parts.length) {
      failures.push({
        check: "duplicate-header",
        message: `Header "${name}" repeats a value ("${raw}"); overlapping _headers rules likely both match.`,
        path: routePath,
      });
    }
  }

  return failures;
};

type XmlRootParseResult =
  | { readonly failure: SmokeFailure; readonly ok: false }
  | { readonly ok: true; readonly rootTag: string };

interface XmlParseState {
  rootClosed: boolean;
  rootTag: string | null;
  readonly stack: string[];
}

const xmlWellFormedFailure = (
  routePath: string,
  message: string
): SmokeFailure => ({
  check: "xml-wellformed",
  message,
  path: routePath,
});

const applyXmlTag = (
  routePath: string,
  state: XmlParseState,
  match: RegExpMatchArray
): SmokeFailure | null => {
  const isClosing = match.groups?.["closing"] === "/";
  const isSelfClosing = match.groups?.["selfClose"] === "/";
  const name = match.groups?.["name"] ?? "";

  if (isClosing) {
    const top = state.stack.pop();

    if (top !== name) {
      return xmlWellFormedFailure(
        routePath,
        `Mismatched XML closing tag </${name}> (expected </${top ?? "none"}>).`
      );
    }

    state.rootClosed = state.stack.length === 0;

    return null;
  }

  if (state.rootClosed) {
    return xmlWellFormedFailure(
      routePath,
      `Unexpected trailing XML element <${name}> after closing root element.`
    );
  }

  state.rootTag ??= name;

  if (!isSelfClosing) {
    state.stack.push(name);
  } else if (state.stack.length === 0) {
    state.rootClosed = true;
  }

  return null;
};

const findXmlRootTag = (
  routePath: string,
  withoutIgnorable: string
): XmlRootParseResult => {
  const state: XmlParseState = {
    rootClosed: false,
    rootTag: null,
    stack: [],
  };

  for (const match of withoutIgnorable.matchAll(XML_TAG_RE)) {
    const failure = applyXmlTag(routePath, state, match);

    if (failure !== null) {
      return { failure, ok: false };
    }
  }

  if (state.rootTag === null) {
    return {
      failure: xmlWellFormedFailure(routePath, "No XML root element found."),
      ok: false,
    };
  }

  if (state.stack.length > 0) {
    return {
      failure: xmlWellFormedFailure(
        routePath,
        `Unclosed XML element(s): ${state.stack.join(", ")}.`
      ),
      ok: false,
    };
  }

  return { ok: true, rootTag: state.rootTag };
};

export const validateXmlDocument = (
  routePath: string,
  xml: string,
  expectedRootTag?: "rss" | "sitemapindex"
): readonly SmokeFailure[] => {
  const trimmed = xml.trim();

  if (trimmed.length === 0 || !trimmed.startsWith("<")) {
    return [
      xmlWellFormedFailure(
        routePath,
        "XML response is empty or does not start with an XML tag."
      ),
    ];
  }

  const withoutIgnorable = stripXmlIgnorable(trimmed);

  if (withoutIgnorable === null) {
    return [
      xmlWellFormedFailure(
        routePath,
        "Unclosed XML comment, CDATA section, or processing instruction."
      ),
    ];
  }

  const parsed = findXmlRootTag(routePath, withoutIgnorable);

  if (!parsed.ok) {
    return [parsed.failure];
  }

  if (expectedRootTag !== undefined && parsed.rootTag !== expectedRootTag) {
    return [
      {
        check: "xml-root",
        message: `Expected XML root element <${expectedRootTag}>, found <${parsed.rootTag}>.`,
        path: routePath,
      },
    ];
  }

  return [];
};

const verifyRoute = async (
  baseUrl: string,
  route: SmokeRouteSpec,
  timeoutMs: number
): Promise<readonly SmokeFailure[]> => {
  const url = `${baseUrl}${route.path}`;

  let response: Response;

  try {
    response = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error: unknown) {
    return [
      {
        check: "fetch",
        message: `Request failed for ${url}: ${error instanceof Error ? error.message : String(error)}`,
        path: route.path,
      },
    ];
  }

  const body = await response.text();
  const failures: SmokeFailure[] = [];

  if (response.status !== route.expectedStatus) {
    failures.push({
      check: "status",
      message: `Expected HTTP ${String(route.expectedStatus)}, got HTTP ${String(response.status)}.`,
      path: route.path,
    });
  }

  if (body.trim().length === 0) {
    failures.push({
      check: "non-empty",
      message: "Response body is empty.",
      path: route.path,
    });

    return failures;
  }

  switch (route.kind) {
    case "html": {
      failures.push(...validateHtmlDocument(route.path, body));
      break;
    }

    case "json": {
      try {
        const parsed = decodeJsonItems(body);

        if (parsed.items.length === 0) {
          failures.push({
            check: "json-items",
            message: "JSON endpoint returned an empty `items` array.",
            path: route.path,
          });
        }
      } catch (error: unknown) {
        failures.push({
          check: "json-valid",
          message: `Invalid JSON payload: ${error instanceof Error ? error.message : String(error)}`,
          path: route.path,
        });
      }

      break;
    }

    case "xml": {
      failures.push(
        ...validateXmlDocument(route.path, body, route.expectedRootTag)
      );
      break;
    }

    case "markdown": {
      const contentType = response.headers.get("content-type") ?? "";

      if (
        !contentType.toLowerCase().includes("text/markdown") &&
        !contentType.toLowerCase().includes("text/plain")
      ) {
        failures.push({
          check: "markdown-content-type",
          message: `Expected text/markdown Content-Type, got "${contentType || "(missing)"}".`,
          path: route.path,
        });
      }

      failures.push(
        ...findDuplicatedHeaderValues(route.path, response.headers, [
          "content-type",
          "x-robots-tag",
        ])
      );

      break;
    }

    case "text":
    case "not-found": {
      break;
    }

    default: {
      break;
    }
  }

  return failures;
};

export const runSmokeTest = async (
  options: SmokeTestOptions = {}
): Promise<SmokeTestResult> => {
  const siteDir = path.join(import.meta.dirname, "..");

  const distDir = options.distDir ?? path.join(siteDir, "dist");

  const timeoutMs = options.timeoutMs ?? 15_000;

  let localServer: StaticSiteServer | null = null;
  let targetBaseUrl: string;

  if (options.baseUrl === undefined) {
    if (!existsSync(distDir)) {
      return {
        baseUrl: "",
        checkedRoutes: 0,
        failures: [
          {
            check: "dist",
            message:
              "Built site directory packages/site/dist does not exist. Run `bun run --filter @peal/site build` first.",
            path: distDir,
          },
        ],
      };
    }

    localServer = await startStaticSiteServer(distDir);
    targetBaseUrl = localServer.baseUrl;
  } else {
    targetBaseUrl = options.baseUrl.replace(/\/+$/u, "");
  }

  try {
    const failureGroups = await Promise.all(
      SMOKE_ROUTES.map(
        async (route) => await verifyRoute(targetBaseUrl, route, timeoutMs)
      )
    );

    return {
      baseUrl: targetBaseUrl,
      checkedRoutes: SMOKE_ROUTES.length,
      failures: failureGroups.flat(),
    };
  } finally {
    await localServer?.stop();
  }
};

interface MutableSmokeTestOptions {
  baseUrl?: string;
  distDir?: string;
}

const parseCliArgs = (argv: readonly string[]): SmokeTestOptions => {
  const flags = parseStrictFlags(argv, {
    "base-url": { type: "string" },
    dist: { type: "string" },
  });

  const parsed: MutableSmokeTestOptions = {};
  const baseUrl = readStringFlag(flags, "base-url");
  const distDir = readStringFlag(flags, "dist");

  if (baseUrl !== undefined) {
    parsed.baseUrl = baseUrl;
  }

  if (distDir !== undefined) {
    parsed.distDir = distDir;
  }

  return parsed;
};

if (import.meta.main) {
  const options = parseCliArgs(process.argv.slice(2));
  const result = await runSmokeTest(options);

  if (result.failures.length > 0) {
    for (const failure of result.failures) {
      process.stderr.write(
        `[site-smoke] ${failure.check} | ${failure.path}: ${failure.message}\n`
      );
    }

    process.stderr.write(
      `[site-smoke] FAILED: ${String(result.failures.length)} check(s) failed across ${String(result.checkedRoutes)} route(s) (${result.baseUrl || "no server"}).\n`
    );
    process.exitCode = 1;
  } else {
    process.stdout.write(
      `[site-smoke] OK: ${String(result.checkedRoutes)} route(s) verified against ${result.baseUrl}.\n`
    );
  }
}
