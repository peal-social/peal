import type { CollectionEntry } from "astro:content";

import { absolutizeDocsLinks, cleanRawMarkdown } from "./agent-markdown.ts";
import type {
  ApiReferenceEndpoint,
  ApiReferenceGroup,
} from "./api-reference.ts";
import { loadApiReference, renderEndpointMarkdown } from "./api-reference.ts";
import type { DocsNavSection } from "./docs-nav.ts";
import { docsMarkdownHref, pagesOfSection } from "./docs-nav.ts";
import { SITE_ORIGIN } from "./site-content.ts";

type DocsEntry = CollectionEntry<"docs">;

/** First lines of every Markdown page, so an agent landing anywhere can find the rest. */
const PAGE_PREAMBLE = `> Documentation Index: ${SITE_ORIGIN}/llms.txt`;

export const renderDocBody = (entry: DocsEntry): string => {
  const cleanedBody = absolutizeDocsLinks(
    cleanRawMarkdown(entry.body ?? ""),
    SITE_ORIGIN
  );

  const faqItems = entry.data.faq;

  if (faqItems === undefined || faqItems.length === 0) {
    return cleanedBody;
  }

  const faqMarkdown = [
    "## Frequently asked questions",
    "",
    ...faqItems.flatMap((item) => [
      `### ${item.question}`,
      "",
      item.answer,
      "",
    ]),
  ].join("\n");

  return `${cleanedBody}\n\n${faqMarkdown}`.trimEnd();
};

const renderPage = (input: {
  readonly body: string;
  readonly canonicalPath: string;
  readonly description?: string;
  readonly title: string;
}): string =>
  [
    PAGE_PREAMBLE,
    `> Canonical URL: ${SITE_ORIGIN}${input.canonicalPath}`,
    "",
    `# ${input.title}`,
    "",
    ...(input.description === undefined ? [] : [`> ${input.description}`, ""]),
    input.body,
    "",
  ].join("\n");

export const renderDocMarkdown = (entry: DocsEntry): string =>
  renderPage({
    body: renderDocBody(entry),
    canonicalPath: entry.id === "index" ? "/docs" : `/docs/${entry.id}`,
    description: entry.data.description,
    title: entry.data.title,
  });

export const renderEndpointPage = (endpoint: ApiReferenceEndpoint): string =>
  renderPage({
    body: absolutizeDocsLinks(renderEndpointMarkdown(endpoint), SITE_ORIGIN),
    canonicalPath: endpoint.href,
    title: endpoint.summary,
  });

const endpointLine = (endpoint: ApiReferenceEndpoint): string =>
  `- [${endpoint.summary}](${SITE_ORIGIN}${endpoint.href}.md): \`${endpoint.method === "SSE" ? "GET" : endpoint.method} ${endpoint.path}\``;

const groupLines = (group: ApiReferenceGroup): readonly string[] => [
  `## ${group.label}`,
  "",
  group.summary,
  "",
  ...group.endpoints.map((endpoint) => endpointLine(endpoint)),
  "",
];

export const renderApiReferenceIndex = (): string =>
  renderPage({
    body: loadApiReference()
      .flatMap((group) => groupLines(group))
      .join("\n"),
    canonicalPath: "/docs/api-reference",
    description:
      "Every HTTP endpoint, with its parameters, the scope it needs, and an example. The OpenAPI 3.1 document is at https://api.peal.social/openapi.json.",
    title: "API reference",
  });

const pageLine = (entry: DocsEntry): string =>
  `- [${entry.data.title}](${SITE_ORIGIN}${docsMarkdownHref(entry.id)}): ${entry.data.description}`;

export const docLinesOfSection = (
  tab: DocsNavSection,
  entries: readonly DocsEntry[]
): readonly string[] => {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));

  return pagesOfSection(tab).flatMap((page) => {
    const entry = byId.get(page.id);

    return entry === undefined ? [] : [pageLine(entry)];
  });
};

const docGroupLines = (
  tab: DocsNavSection,
  entries: readonly DocsEntry[]
): readonly string[] => {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));

  return tab.groups.flatMap((group) => {
    const lines = group.pages.flatMap((page) => {
      const entry = byId.get(page.id);

      return entry === undefined ? [] : [pageLine(entry)];
    });

    return lines.length === 0 ? [] : [`## ${group.label}`, "", ...lines, ""];
  });
};

/** `llms.txt` for one section. */
export const renderSectionIndex = (
  tab: DocsNavSection,
  entries: readonly DocsEntry[]
): string =>
  [
    `# Peal docs: ${tab.label}`,
    "",
    `> ${tab.summary}`,
    "",
    `All sections: ${SITE_ORIGIN}/llms.txt`,
    "",
    ...(tab.id === "api-reference"
      ? loadApiReference().flatMap((group) => groupLines(group))
      : docGroupLines(tab, entries)),
  ].join("\n");
