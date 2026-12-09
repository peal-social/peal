// Renders hierarchical `llms.txt` index files (root index of indexes + per-section
// indexes + OpenAPI reference index) from scanned docs and OpenAPI operations.
import path from "node:path";

import { docsPkgRoot, groupBy, packagesRoot } from "./cli-utils.ts";
import type { GeneratedTextFile } from "./cli-utils.ts";
import {
  humanize,
  scanEnglishDocs,
  scanOpenApiOperations,
  sectionDescriptions,
} from "./llms-scan.ts";
import type { DocPageInfo, OpenApiTagGroup } from "./llms-scan.ts";

export interface GenerateLlmsOptions {
  readonly docsDir?: string;
  readonly openApiPath?: string;
  readonly siteOrigin?: string;
}

export const defaultDocsDir = path.join(docsPkgRoot, "docs");
export const defaultPublicDir = path.join(docsPkgRoot, "public");
export const defaultSiteOrigin = "https://docs.peal.social";

const defaultOpenApiPath = path.join(
  packagesRoot,
  "peal-contract",
  "out",
  "openapi.json"
);

const preferredRoutes = [
  "/",
  "/quickstart",
  "/peal-creative",
  "/peal-api",
  "/peal-api/quickstart",
  "/api-quickstart",
  "/guides",
  "/developers",
  "/developers/sdks",
  "/peal-api/sdks",
  "/developers/cli",
  "/peal-api/cli",
  "/developers/mcp",
  "/peal-api/mcp",
  "/self-hosting",
  "/peal-api/self-hosting",
];

const preferredSectionOrder = [
  "peal-creative",
  "peal-api",
  "guides",
  "platforms",
  "developers",
  "self-hosting",
  "changelog",
];

const mdUrlOf = (origin: string, route: string): string => {
  const cleanOrigin = origin.replace(/\/+$/u, "");

  return route === "/"
    ? `${cleanOrigin}/index.md`
    : `${cleanOrigin}${route}.md`;
};

const formatPageBullet = (origin: string, page: DocPageInfo): string => {
  const desc = page.description === "" ? "" : `: ${page.description}`;

  return `- [${page.title}](${mdUrlOf(origin, page.route)})${desc}`;
};

interface StartHereEntry {
  readonly label: string;
  readonly url: string;
  readonly summary: string;
}

const pickStartHerePages = (
  pages: readonly DocPageInfo[],
  origin: string
): readonly StartHereEntry[] => {
  const byRoute = new Map(pages.map((page) => [page.route, page]));
  const cleanOrigin = origin.replace(/\/+$/u, "");
  const picked: StartHereEntry[] = [];
  const seen = new Set<string>();

  for (const route of preferredRoutes) {
    const page = byRoute.get(route);

    if (page === undefined || seen.has(page.route) || picked.length >= 6) {
      continue;
    }

    seen.add(page.route);
    picked.push({
      label: page.title,
      summary: page.description || humanize(page.section),
      url: mdUrlOf(origin, page.route),
    });
  }

  picked.push({
    label: "API Reference",
    summary: "OpenAPI 3.1 endpoint reference for every `/api/v1/*` route.",
    url: `${cleanOrigin}/reference.md`,
  });

  if (byRoute.has("/changelog")) {
    picked.push({
      label: "Changelog",
      summary: "Latest PealCreative and PealAPI product and API releases.",
      url: `${cleanOrigin}/changelog.md`,
    });
  }

  return picked.slice(0, 8);
};

const groupPagesBySubsection = (
  section: string,
  rest: readonly DocPageInfo[]
): ReadonlyMap<string, readonly DocPageInfo[]> => {
  if (section === "changelog") {
    return new Map([
      [
        "releases",
        rest.toSorted((left, right) => right.route.localeCompare(left.route)),
      ],
    ]);
  }

  return groupBy(rest, (page) => page.subsection);
};

const renderSectionLlms = (
  section: string,
  pages: readonly DocPageInfo[],
  origin: string
): string => {
  const cleanOrigin = origin.replace(/\/+$/u, "");
  const title = humanize(section);

  const summary =
    sectionDescriptions.get(section) ?? `Documentation pages under ${title}.`;

  const indexPage = pages.find((page) => page.route === `/${section}`);
  const rest = pages.filter((page) => page.route !== `/${section}`);
  const bySub = groupPagesBySubsection(section, rest);

  const lines: string[] = [
    `# Peal Documentation — ${title}`,
    "",
    `> Index: [Peal Documentation](${cleanOrigin}/llms.txt) / ${title}`,
    `> ${summary}`,
    "",
    "Fetch any page as plain Markdown by opening its `.md` URL below or sending `Accept: text/markdown` to the canonical page URL.",
    "",
  ];

  if (indexPage !== undefined) {
    lines.push(
      "## Overview",
      "",
      `- [${indexPage.title}](${mdUrlOf(origin, indexPage.route)}): ${indexPage.description}`,
      ""
    );
  }

  for (const [subsection, items] of bySub) {
    const heading = subsection === "general" ? "Pages" : humanize(subsection);

    lines.push(
      `## ${heading}`,
      "",
      ...items.map((page) => formatPageBullet(origin, page)),
      ""
    );
  }

  return lines.join("\n");
};

const renderReferenceLlms = (
  groups: readonly OpenApiTagGroup[],
  origin: string
): string => {
  const cleanOrigin = origin.replace(/\/+$/u, "");

  const totalOps = groups.reduce(
    (sum, group) => sum + group.operations.length,
    0
  );

  const lines: string[] = [
    "# Peal Documentation — API Reference",
    "",
    `> Index: [Peal Documentation](${cleanOrigin}/llms.txt) / API Reference`,
    `> ${sectionDescriptions.get("reference") ?? ""} (${totalOps} endpoints across ${groups.length} resource groups.)`,
    "",
    `- [API Reference overview](${cleanOrigin}/reference.md): Authentication, base URL, and resource directory.`,
    `- [OpenAPI 3.1 specification](${cleanOrigin}/openapi.json): Machine-readable API contract.`,
    "",
  ];

  for (const group of groups) {
    lines.push(`## ${group.tag}`, "");

    if (group.description !== "") {
      lines.push(group.description.replaceAll(/\s+/gu, " ").trim(), "");
    }

    for (const op of group.operations) {
      lines.push(
        `- [${op.method} ${op.path}](${mdUrlOf(origin, op.route)}): ${op.summary}`
      );
    }

    lines.push("");
  }

  return lines.join("\n");
};

interface SectionOutputs {
  readonly files: readonly GeneratedTextFile[];
  readonly links: readonly string[];
}

const buildSectionOutputs = (
  bySection: ReadonlyMap<string, readonly DocPageInfo[]>,
  openApiGroups: readonly OpenApiTagGroup[],
  origin: string
): SectionOutputs => {
  const docSections = [
    ...preferredSectionOrder.filter((name) => bySection.has(name)),
    ...[...bySection.keys()].filter(
      (name) => name !== "overview" && !preferredSectionOrder.includes(name)
    ),
  ];

  const files: GeneratedTextFile[] = [];
  const links: string[] = [];

  for (const section of docSections) {
    const sectionPages = bySection.get(section) ?? [];
    const relativePath = `${section}/llms.txt`;

    const desc =
      sectionDescriptions.get(section) ??
      `${sectionPages.length} documentation pages.`;

    files.push({
      content: renderSectionLlms(section, sectionPages, origin),
      relativePath,
    });
    links.push(`- [${humanize(section)}](${origin}/${relativePath}): ${desc}`);
  }

  if (openApiGroups.length > 0) {
    const refDesc =
      sectionDescriptions.get("reference") ?? "OpenAPI 3.1 endpoint reference.";

    files.push({
      content: renderReferenceLlms(openApiGroups, origin),
      relativePath: "reference/llms.txt",
    });
    links.push(`- [API Reference](${origin}/reference/llms.txt): ${refDesc}`);
  }

  return { files, links };
};

const renderRootLlms = (
  origin: string,
  startHere: readonly StartHereEntry[],
  sectionIndexLinks: readonly string[],
  overviewPages: readonly DocPageInfo[]
): string => {
  const rootLines: string[] = [
    "# Peal Documentation",
    "",
    "> Peal is an open-source social media scheduling platform: teams write a post once, schedule it across 15 platforms, manage engagement, and automate publishing through PealCreative and PealAPI.",
    "",
    "This file is the root index of Peal's documentation. Every page is served as clean Markdown by appending `.md` to its URL or sending `Accept: text/markdown` to the canonical page URL. Install the TypeScript SDK with `bun add @peal-social/sdk` or the CLI with `bun add -g @peal-social/cli`.",
    "",
    "## Start here",
    "",
    ...startHere.map(
      (item) => `- [${item.label}](${item.url}): ${item.summary}`
    ),
    "",
    "## Section indexes",
    "",
    ...sectionIndexLinks,
    "",
  ];

  if (overviewPages.length > 0) {
    rootLines.push(
      "## Overview pages",
      "",
      ...overviewPages.map((page) => formatPageBullet(origin, page)),
      ""
    );
  }

  rootLines.push(
    "## Machine-readable resources",
    "",
    `- [Full documentation corpus](${origin}/llms-full.txt): Complete Markdown of every page in a single file.`,
    `- [OpenAPI 3.1 specification](${origin}/openapi.json): Machine-readable HTTP API contract.`,
    `- [Changelog RSS feed](${origin}/changelog/rss.xml): RSS 2.0 release feed.`,
    `- [API catalog](${origin}/.well-known/api-catalog): RFC 9727 linkset of Peal APIs.`,
    `- [AI catalog](${origin}/.well-known/ai-catalog.json): Agentic Resource Discovery manifest.`,
    `- [Agent readability manifest](${origin}/agent-readability.json): Summary of machine-readable endpoints and content negotiation.`,
    `- [Agent skills index](${origin}/.well-known/agent-skills/index.json): Agent Skills Discovery RFC index with SHA-256 digests.`,
    `- [Sitemap](${origin}/sitemap.xml): XML sitemap of all indexable pages.`,
    ""
  );

  return rootLines.join("\n");
};

export const generateLlmsFiles = (
  options: GenerateLlmsOptions = {}
): readonly GeneratedTextFile[] => {
  const docsDir = options.docsDir ?? defaultDocsDir;
  const openApiPath = options.openApiPath ?? defaultOpenApiPath;
  const origin = (options.siteOrigin ?? defaultSiteOrigin).replace(/\/+$/u, "");

  const pages = scanEnglishDocs(docsDir);
  const openApiGroups = scanOpenApiOperations(openApiPath);
  const bySection = groupBy(pages, (page) => page.section);
  const sections = buildSectionOutputs(bySection, openApiGroups, origin);
  const startHere = pickStartHerePages(pages, origin);
  const startHereUrls = new Set(startHere.map((item) => item.url));

  const overviewPages = (bySection.get("overview") ?? []).filter(
    (page) => !startHereUrls.has(mdUrlOf(origin, page.route))
  );

  return [
    {
      content: renderRootLlms(origin, startHere, sections.links, overviewPages),
      relativePath: "llms.txt",
    },
    ...sections.files,
  ];
};
