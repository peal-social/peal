/**
 * The five HTTP surfaces `peal-api` serves, used as a bounded metric and log
 * attribute (`peal.surface`) so error-rate and latency SLOs can slice traffic
 * without exploding cardinality.
 */
export type HttpSurface = "public_api" | "domain" | "mcp" | "auth" | "internal";

export const httpSurfaces: ReadonlyArray<HttpSurface> = [
  "public_api",
  "domain",
  "mcp",
  "auth",
  "internal",
];

/** Classifies a request path into one of the five bounded HTTP surfaces. */
export const surfaceOfPath = (rawPath: string): HttpSurface => {
  const path = stripQueryAndTrailingSlash(rawPath);
  if (path === "/api/v1" || path.startsWith("/api/v1/")) return "public_api";
  if (
    path === "/rpc" ||
    path.startsWith("/rpc/") ||
    path === "/api/rpc" ||
    path.startsWith("/api/rpc/")
  ) {
    return "domain";
  }
  if (
    path === "/mcp" ||
    path.startsWith("/mcp/") ||
    path === "/api/mcp" ||
    path.startsWith("/api/mcp/")
  ) {
    return "mcp";
  }
  if (
    path === "/api/auth" ||
    path.startsWith("/api/auth/") ||
    path === "/.well-known" ||
    path.startsWith("/.well-known/")
  ) {
    return "auth";
  }
  return "internal";
};

const uuidSegment = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const prefixedIdSegment =
  /^(?:ws|post|acc|usr|evt|del|key|lnk|med|wh|conv|run|org|sub|inv|tpl|rule|feed|art|ad|msg|thr|rev|tgt|ch|pl|job|sess)_[A-Za-z0-9_-]{6,}$/u;
const numericIdSegment = /^\d{4,}$/u;
const opaqueTokenSegment = /^[A-Za-z0-9_-]{20,}$/u;
const hexIdSegment = /^[0-9a-f]{16,}$/iu;

const isDynamicSegment = (segment: string): boolean =>
  uuidSegment.test(segment) ||
  prefixedIdSegment.test(segment) ||
  numericIdSegment.test(segment) ||
  hexIdSegment.test(segment) ||
  opaqueTokenSegment.test(segment);

const stripQueryAndTrailingSlash = (rawPath: string): string => {
  const noQuery = (rawPath.split(/[?#]/u)[0] ?? "").trim();
  if (noQuery === "" || noQuery === "/") return "/";
  const normalized = noQuery.startsWith("/") ? noQuery : `/${noQuery}`;
  return normalized.length > 1 ? normalized.replace(/\/+$/u, "") || "/" : normalized;
};

/**
 * Normalizes a raw HTTP path into a strictly low-cardinality `http.route`
 * template: strips query strings and fragments, collapses known parameter
 * positions (short-link codes, unsubscribe tokens, RPC workspace segments),
 * and replaces UUIDs, prefixed domain IDs, numeric IDs, and opaque tokens
 * with `:id`.
 */
export const normalizeHttpRoute = (rawPath: string): string => {
  const path = stripQueryAndTrailingSlash(rawPath);
  if (path.startsWith("/api/l/")) return "/api/l/:code";
  if (path.startsWith("/l/")) return "/l/:code";
  if (path.startsWith("/api/notifications/weekly-digest/unsubscribe/")) {
    return "/api/notifications/weekly-digest/unsubscribe/:token";
  }
  const segments = path.split("/");
  // `/rpc/<model>/w/<workspace>` or `/api/rpc/<model>/w/<workspace>`
  for (let i = 1; i < segments.length; i += 1) {
    const segment = segments[i] ?? "";
    const previous = segments[i - 1] ?? "";
    if (previous === "w" && (segments[1] === "rpc" || segments[2] === "rpc")) {
      segments[i] = ":workspace";
      continue;
    }
    if (isDynamicSegment(segment)) {
      segments[i] = ":id";
    }
  }
  return segments.join("/") || "/";
};
