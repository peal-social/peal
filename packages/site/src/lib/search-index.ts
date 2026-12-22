export type SearchSection = "docs" | "api" | "blog" | "changelog" | "site";

export type SearchFilterScope = "all" | "docs" | "api" | "changelog" | "blog";

const API_TABS: ReadonlySet<string> = new Set([
  "agents",
  "api-reference",
  "developers",
]);

const RAW_SECTION_MAP: ReadonlyMap<
  string,
  Exclude<SearchFilterScope, "all">
> = new Map([
  ["api", "api"],
  ["sdk", "api"],
  ["mcp", "api"],
  ["ai-mcp", "api"],
  ["api-sdk", "api"],
  ["changelog", "changelog"],
  ["releases", "changelog"],
  ["blog", "blog"],
  ["editorial", "blog"],
  ["docs", "docs"],
  ["guides", "docs"],
  ["reference", "docs"],
]);

/** Files agent, developer, and API pages under "API" in the command search, the rest under "Docs". */
export const classifyDocsSearchSection = (tabId: string): "docs" | "api" =>
  API_TABS.has(tabId) ? "api" : "docs";

const isApiHref = (href: string): boolean =>
  [
    "/docs/sdk",
    "/docs/api",
    "/docs/mcp",
    "/docs/agent",
    "/docs/developers/",
  ].some((prefix) => href.startsWith(prefix));

const sectionFromHref = (href: string): Exclude<SearchFilterScope, "all"> => {
  if (href.startsWith("/changelog")) {
    return "changelog";
  }

  if (href.startsWith("/blog")) {
    return "blog";
  }

  return isApiHref(href) ? "api" : "docs";
};

/**
 * Normalizes a raw search-index section + href into one of the four UI filter scopes.
 */
export const normalizeSearchSection = (
  raw: string | undefined,
  href: string
): Exclude<SearchFilterScope, "all"> => {
  const mapped =
    raw === undefined
      ? undefined
      : RAW_SECTION_MAP.get(raw.trim().toLowerCase());

  if (mapped === "docs") {
    return isApiHref(href) ? "api" : "docs";
  }

  return mapped ?? sectionFromHref(href);
};
