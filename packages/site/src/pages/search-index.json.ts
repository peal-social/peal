import type { APIRoute } from "astro";
import type { CollectionEntry } from "astro:content";
import { getCollection } from "astro:content";

import { listApiEndpoints } from "../lib/api-reference.ts";
import { docsHref, sortDocs, sectionOfPage } from "../lib/docs-nav.ts";
import { classifyDocsSearchSection } from "../lib/search-index.ts";
import type { SearchSection } from "../lib/search-index.ts";

interface SearchIndexEntry {
  readonly description: string;
  readonly href: string;
  readonly keywords: readonly string[];
  readonly section: SearchSection;
  readonly title: string;
}

// Match Astro's rehypeHeadingIds (github-slugger): lowercase, strip punctuation
// while keeping underscores, and map each space to `-` without collapsing runs
// (e.g. "Core Runtime & Security" -> "core-runtime--security").
const slugifyHeading = (text: string): string =>
  text
    .trim()
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}_ -]/gu, "")
    .replaceAll(" ", "-");

const extractMarkdownHeadings = (body: string): readonly string[] => {
  const headings: string[] = [];

  for (const line of body.split("\n")) {
    const match = /^#{2,3}\s+(?<heading>.+)$/u.exec(line.trim());

    if (match?.groups?.["heading"] !== undefined) {
      headings.push(match.groups["heading"].replaceAll(/[`*]/gu, "").trim());
    }
  }

  return headings;
};

const extractEnvVarItems = (body: string): readonly SearchIndexEntry[] => {
  const results: SearchIndexEntry[] = [];
  const seenVars = new Set<string>();

  for (const match of body.matchAll(
    /^\|\s*`(?<name>[A-Z][A-Z0-9_]+)`\s*\|(?<rest>[^\n]+)/gmu
  )) {
    const varName = match.groups?.["name"];
    const rest = match.groups?.["rest"] ?? "";

    if (varName === undefined || seenVars.has(varName)) {
      continue;
    }

    seenVars.add(varName);

    const cells = rest
      .split("|")
      .map((cell) => cell.trim())
      .filter((cell) => cell.length > 0);

    const summary = cells.at(-1) ?? "Peal environment variable";

    results.push({
      description: summary.replaceAll("`", ""),
      href: "/docs/environment-variables",
      keywords: ["env", "config", "variable", varName.toLowerCase()],
      section: "docs",
      title: varName,
    });
  }

  return results;
};

const extractMcpToolItems = (body: string): readonly SearchIndexEntry[] => {
  const results: SearchIndexEntry[] = [];
  const seenTools = new Set<string>();

  for (const match of body.matchAll(/`(?<tool>Peal_[A-Za-z0-9_]+)`/gu)) {
    const toolName = match.groups?.["tool"];

    if (toolName === undefined || seenTools.has(toolName)) {
      continue;
    }

    seenTools.add(toolName);
    results.push({
      description: "Agent tool (MCP)",
      href: "/docs/agents/tools",
      keywords: ["mcp", "tool", "agent", toolName.toLowerCase()],
      section: "api",
      title: toolName,
    });
  }

  return results;
};

const collectDocsSearchItems = (
  docs: readonly CollectionEntry<"docs">[]
): readonly SearchIndexEntry[] => {
  const results: SearchIndexEntry[] = [];

  for (const entry of sortDocs(docs)) {
    const body = entry.body ?? "";
    const headings = extractMarkdownHeadings(body);
    const tab = sectionOfPage(entry.id);
    const section = classifyDocsSearchSection(tab?.id ?? "");
    const tabLabel = tab?.label ?? "Docs";

    results.push({
      description: entry.data.description,
      href: docsHref(entry.id),
      keywords: [tabLabel, entry.id, ...headings.slice(0, 8)],
      section,
      title: entry.data.title,
    });

    for (const heading of headings) {
      const slug = slugifyHeading(heading);

      if (slug.length > 0) {
        results.push({
          description: `${tabLabel}: ${entry.data.title}`,
          href: `${docsHref(entry.id)}#${slug}`,
          keywords: [entry.id, tabLabel, heading],
          section,
          title: heading,
        });
      }
    }

    if (entry.id === "environment-variables") {
      results.push(...extractEnvVarItems(body));
    }

    if (entry.id === "agents/tools") {
      results.push(...extractMcpToolItems(body));
    }
  }

  return results;
};

const collectEndpointItems = (): readonly SearchIndexEntry[] =>
  listApiEndpoints().map((endpoint) => ({
    description: `${endpoint.method === "SSE" ? "GET" : endpoint.method} ${endpoint.path}`,
    href: endpoint.href,
    keywords: ["api", "sdk", endpoint.groupLabel, endpoint.path],
    section: "api",
    title: `${endpoint.summary} (${endpoint.group}.${endpoint.sdkMethod})`,
  }));

export const GET: APIRoute = async () => {
  const [docs, blog, changelog] = await Promise.all([
    getCollection("docs"),
    getCollection("blog"),
    getCollection("changelog"),
  ]);

  const items: SearchIndexEntry[] = [
    {
      description: "The modern marketing infrastructure for teams and agents.",
      href: "/",
      keywords: ["home", "pricing", "features", "ads", "social"],
      section: "site",
      title: "Home",
    },
    {
      description: "One price per workspace, with unlimited teammates.",
      href: "/pricing",
      keywords: ["pricing", "plans", "usd", "self-host", "compare"],
      section: "site",
      title: "Pricing",
    },
    {
      description: "Legal notice, privacy, terms, cookies, and security.",
      href: "/legal",
      keywords: ["legal", "privacy", "terms", "cookies", "security", "agpl"],
      section: "site",
      title: "Legal",
    },
    {
      description:
        "How Peal collects, encrypts, uses, and retains personal and workspace data.",
      href: "/legal/privacy-policy",
      keywords: ["privacy", "policy", "gdpr", "encryption", "retention"],
      section: "site",
      title: "Privacy Policy",
    },
    {
      description:
        "Who publishes and hosts peal.social and the Peal app, and which consumer mediator handles disputes.",
      href: "/legal/legal-notice",
      keywords: [
        "legal notice",
        "mentions légales",
        "publisher",
        "hosting",
        "siret",
        "mediator",
      ],
      section: "site",
      title: "Legal Notice",
    },
    {
      description:
        "GDPR Article 28 data processing agreement, sub-processors, international transfers, and security measures for Peal Cloud.",
      href: "/legal/dpa",
      keywords: [
        "dpa",
        "data processing agreement",
        "gdpr",
        "article 28",
        "sub-processors",
        "scc",
        "processor",
      ],
      section: "site",
      title: "Data Processing Agreement",
    },
    {
      description: "News from the team, and how we build Peal.",
      href: "/blog",
      keywords: ["articles", "engineering", "blog", "guides"],
      section: "blog",
      title: "Blog",
    },
    {
      description: "What's new in each release.",
      href: "/changelog",
      keywords: ["releases", "updates", "rss", "versions"],
      section: "changelog",
      title: "Changelog",
    },
    ...collectDocsSearchItems(docs),
    ...collectEndpointItems(),
  ];

  const publishedBlog = blog
    .filter((entry) => entry.data.draft !== true)
    .toSorted(
      (left, right) =>
        right.data.publishedAt.getTime() - left.data.publishedAt.getTime()
    );

  for (const entry of publishedBlog) {
    items.push({
      description: entry.data.description,
      href: `/blog/${entry.id}`,
      keywords: [entry.data.category, ...entry.data.tags],
      section: "blog",
      title: entry.data.title,
    });
  }

  const sortedChangelog = [...changelog].toSorted(
    (left, right) =>
      right.data.publishedAt.getTime() - left.data.publishedAt.getTime()
  );

  for (const entry of sortedChangelog) {
    items.push({
      description: entry.data.summary,
      href: `/changelog/${entry.id}`,
      keywords: [
        entry.data.version,
        ...entry.data.categories,
        ...entry.data.surfaces,
      ],
      section: "changelog",
      title: `${entry.data.version} — ${entry.data.title}`,
    });
  }

  return Response.json({ items });
};
