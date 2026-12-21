import type { APIRoute } from "astro";
import type { CollectionEntry } from "astro:content";
import { getCollection } from "astro:content";

import { classifyDocsSearchSection } from "../lib/search-index.ts";
import type { SearchSection } from "../lib/search-index.ts";
import { loadOpenApiSummary } from "../lib/site-content.ts";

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
      description: "Remote MCP Streamable HTTP tool",
      href: "/docs/mcp",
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

  const sortedDocs = [...docs].toSorted(
    (left, right) => left.data.order - right.data.order
  );

  for (const entry of sortedDocs) {
    const body = entry.body ?? "";
    const headings = extractMarkdownHeadings(body);
    const section = classifyDocsSearchSection(entry.id, entry.data.section);

    results.push({
      description: entry.data.description,
      href: `/docs/${entry.id}`,
      keywords: [entry.data.section, entry.id, ...headings.slice(0, 8)],
      section,
      title: entry.data.title,
    });

    for (const heading of headings) {
      const slug = slugifyHeading(heading);

      if (slug.length > 0) {
        results.push({
          description: `${entry.data.title} — section`,
          href: `/docs/${entry.id}#${slug}`,
          keywords: [entry.id, entry.data.section, heading],
          section,
          title: `${heading} (${entry.data.title})`,
        });
      }
    }

    if (entry.id === "environment-variables") {
      results.push(...extractEnvVarItems(body));
    }

    if (entry.id === "mcp") {
      results.push(...extractMcpToolItems(body));
    }
  }

  return results;
};

export const GET: APIRoute = async () => {
  const [docs, blog, changelog] = await Promise.all([
    getCollection("docs"),
    getCollection("blog"),
    getCollection("changelog"),
  ]);

  const openApi = loadOpenApiSummary();

  const items: SearchIndexEntry[] = [
    {
      description:
        "Social scheduling across 8 networks and safety-first Meta & Google Ads control plane.",
      href: "/",
      keywords: ["home", "pricing", "features", "ads", "social"],
      section: "site",
      title: "Peal Homepage",
    },
    {
      description:
        "Flat USD workspace pricing ($0 Free, $29 Pro, $49 Agency, $99 Scale) plus $0 forever Docker self-hosting.",
      href: "/pricing",
      keywords: ["pricing", "plans", "usd", "self-host", "compare"],
      section: "site",
      title: "Pricing & Plan Comparison",
    },
    {
      description:
        "Privacy Policy, Terms of Service, Cookie Policy, and Security & Licensing.",
      href: "/legal",
      keywords: ["legal", "privacy", "terms", "cookies", "security", "agpl"],
      section: "site",
      title: "Legal Center",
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
        "Quickstart guide for teams, AI agents, developers, and 2-container Docker self-hosting.",
      href: "/docs",
      keywords: ["quickstart", "documentation", "overview", "architecture"],
      section: "docs",
      title: "Documentation Overview",
    },
    {
      description:
        "Engineering deep dives, release notes, and self-hosting architecture guides.",
      href: "/blog",
      keywords: ["articles", "engineering", "blog", "guides"],
      section: "blog",
      title: "Peal Blog",
    },
    {
      description:
        "Peal V2 release history across app, HTTP API, SDKs, CLI, MCP, and self-hosting.",
      href: "/changelog",
      keywords: ["releases", "updates", "rss", "versions"],
      section: "changelog",
      title: "Changelog",
    },
    ...collectDocsSearchItems(docs),
  ];

  for (const ns of openApi.namespaces) {
    items.push({
      description: `SDK namespace (${String(ns.methods.length)} endpoints): ${ns.methods.join(", ")}`,
      href: "/docs/sdk-and-api",
      keywords: ["sdk", "api", "openapi", ns.group, ...ns.methods],
      section: "api",
      title: `client.${ns.group} (SDK & HTTP API)`,
    });
  }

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
