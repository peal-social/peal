export type SearchSection = "docs" | "api" | "blog" | "changelog" | "site";

export type SearchFilterScope = "all" | "docs" | "api" | "changelog" | "blog";

const API_DOC_IDS: ReadonlySet<string> = new Set(["mcp", "sdk-and-api"]);
const API_DOC_SECTIONS: ReadonlySet<string> = new Set(["ai-mcp", "api-sdk"]);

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

/**
 * Classifies a docs entry into `"api"` (Remote MCP, HTTP API, CLI & SDK docs)
 * or `"docs"` (guides, platforms, self-hosting, env vars) for command search.
 */
export const classifyDocsSearchSection = (
  entryId: string,
  docSection?: string
): "docs" | "api" => {
  if (
    API_DOC_IDS.has(entryId) ||
    (docSection !== undefined && API_DOC_SECTIONS.has(docSection))
  ) {
    return "api";
  }

  return "docs";
};

const isApiHref = (href: string): boolean =>
  href.includes("/sdk") || href.includes("/api") || href.includes("/mcp");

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
