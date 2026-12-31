export type SearchSection = "docs" | "api" | "blog" | "changelog" | "site";

export type SearchFilterScope = "all" | "docs" | "api" | "changelog" | "blog";

const API_TABS: ReadonlySet<string> = new Set([
  "agents",
  "api-reference",
  "developers",
]);

const RAW_SECTION_MAP: ReadonlyMap<string, SearchSection> = new Map<
  string,
  SearchSection
>([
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
  ["site", "site"],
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

const sectionFromHref = (href: string): SearchSection => {
  if (href.startsWith("/changelog")) {
    return "changelog";
  }

  if (href.startsWith("/blog")) {
    return "blog";
  }

  if (!href.startsWith("/docs")) {
    return "site";
  }

  return isApiHref(href) ? "api" : "docs";
};

/** Normalizes a raw search-index section and href into one of the result labels. */
export const normalizeSearchSection = (
  raw: string | undefined,
  href: string
): SearchSection => {
  const mapped =
    raw === undefined
      ? undefined
      : RAW_SECTION_MAP.get(raw.trim().toLowerCase());

  if (mapped === "docs") {
    return isApiHref(href) ? "api" : "docs";
  }

  return mapped ?? sectionFromHref(href);
};

/**
 * Tells whether an entry shows under a search filter. "Docs" also covers the "API" section, whose
 * pages all live in the documentation: "Search docs" opens on that filter.
 */
export const isInSearchScope = (
  section: SearchSection,
  scope: SearchFilterScope
): boolean =>
  scope === "all" ||
  section === scope ||
  (scope === "docs" && section === "api");
