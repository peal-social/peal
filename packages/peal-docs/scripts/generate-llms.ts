// Generates hierarchical `llms.txt` indexes for Peal documentation:
//   - Root `public/llms.txt`: concise "index of indexes" with a curated
//     `## Start here` block (6–8 essential links), links to every section-level
//     `llms.txt`, the OpenAPI spec, RSS feed, and `.md` / `Accept: text/markdown`
//     retrieval guidance.
//   - Section-level `public/<section>/llms.txt`: uniform breadcrumb header and
//     clean `.md` URLs for every page in that section (including `/reference/llms.txt`
//     generated directly from `peal-contract/out/openapi.json` using Blume's slug rules).
//
// Automatically adapts to either the 5-section IA (`peal-creative`, `peal-api`,
// `reference`, `changelog`) or the current folder tree in `docs/`.
//
// Usage:
//   bun scripts/generate-llms.ts --dry-run [--site https://docs.peal.social]
//   bun scripts/generate-llms.ts --write [--out-dir <publicDir>] [--site <url>]
//   bun scripts/generate-llms.ts --check [--out-dir <publicDir>] [--site <url>]
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { Schema } from "effect";

export interface DocPageInfo {
  readonly route: string;
  readonly section: string;
  readonly subsection: string;
  readonly title: string;
  readonly description: string;
  readonly order: number;
  readonly hidden: boolean;
  readonly aiExclude: boolean;
  readonly draft: boolean;
}

export interface GeneratedLlmsFile {
  readonly relativePath: string;
  readonly content: string;
}

export interface GenerateLlmsOptions {
  readonly docsDir?: string;
  readonly openApiPath?: string;
  readonly siteOrigin?: string;
}

const packageRoot = path.resolve(import.meta.dirname, "..");
const defaultDocsDir = path.join(packageRoot, "docs");
const defaultPublicDir = path.join(packageRoot, "public");

const defaultOpenApiPath = path.resolve(
  packageRoot,
  "..",
  "peal-contract",
  "out",
  "openapi.json"
);

const defaultSiteOrigin = "https://docs.peal.social";

const caseBoundary = /(?<before>[\p{Ll}\p{N}])(?<capital>\p{Lu})/gu;
const acronymBoundary = /(?<acronym>\p{Lu})(?<word>\p{Lu}\p{Ll})/gu;

const slugOf = (name: string): string =>
  name
    .replaceAll(caseBoundary, "$<before>-$<capital>")
    .replaceAll(acronymBoundary, "$<acronym>-$<word>")
    .normalize("NFC")
    .toLowerCase()
    .replaceAll(/\p{Cf}/gu, "")
    .replaceAll(/[^\p{L}\p{M}\p{N}]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");

const unquote = (value: string): string => {
  const trimmed = value.trim();

  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).replaceAll('\\"', '"');
  }

  return trimmed;
};

const specialNames = new Map<string, string>([
  ["api", "API"],
  ["changelog", "Changelog"],
  ["cli", "CLI"],
  ["developers", "Developers"],
  ["guides", "Guides"],
  ["mcp", "MCP"],
  ["overview", "Overview"],
  ["peal-api", "PealAPI"],
  ["peal-creative", "PealCreative"],
  ["platforms", "Platforms"],
  ["reference", "API Reference"],
  ["sdks", "SDKs"],
  ["self-hosting", "Self-hosting"],
]);

const humanize = (segment: string): string =>
  specialNames.get(segment) ??
  segment
    .split("-")
    .map((part) =>
      part === "" ? "" : `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`
    )
    .join(" ");

const sectionDescriptions = new Map<string, string>([
  [
    "changelog",
    "Product, PealCreative, and PealAPI release history, newest first, paired with the RSS feed.",
  ],
  [
    "developers",
    "HTTP API conventions, TypeScript SDK, CLI, MCP server, webhooks, agents, and embedding guides.",
  ],
  [
    "guides",
    "Workspace guides for channels, posts, media, inbox, analytics, ads, and billing.",
  ],
  [
    "peal-api",
    "Developer platform documentation: HTTP API quickstart, conventions, TypeScript SDK, CLI, MCP, webhooks, agents, embedding, and self-hosting.",
  ],
  [
    "peal-creative",
    "Product workspace documentation: composer, scheduling, queues, 15 connected platforms, media library, inbox, analytics, ads, and billing.",
  ],
  [
    "platforms",
    "Per-platform publishing rules, character limits, media specs, and connection setup for all 15 supported networks.",
  ],
  [
    "reference",
    "Complete OpenAPI 3.1 HTTP endpoint reference grouped by resource tag.",
  ],
  [
    "self-hosting",
    "Deploy and operate Peal on your own infrastructure with Postgres, S3-compatible storage, email, SSO, monitoring, and environment variables.",
  ],
]);

const parseMdxMeta = (
  raw: string,
  route: string
): Omit<DocPageInfo, "route" | "section" | "subsection"> => {
  const normalized = raw.replaceAll("\r\n", "\n");
  const frontMatch = /^---\n(?<front>[\s\S]*?)\n---/u.exec(normalized);
  const front = frontMatch?.groups?.["front"] ?? "";

  const scalar = (key: string): string | undefined => {
    const match = new RegExp(`^${key}:\\s*(?<val>.+)$`, "mu").exec(front);

    return match?.groups?.["val"] === undefined
      ? undefined
      : unquote(match.groups["val"]);
  };

  const title =
    scalar("title") ?? humanize(route.split("/").at(-1) ?? "overview");

  const description = scalar("description") ?? "";
  const orderMatch = /^\s+order:\s*(?<num>-?\d+)/mu.exec(front);

  const order =
    orderMatch?.groups?.["num"] === undefined
      ? 1000
      : Number(orderMatch.groups["num"]);

  const hidden =
    /^hidden:\s*true$/mu.test(front) || /^\s+hidden:\s*true$/mu.test(front);

  const draft = /^draft:\s*true$/mu.test(front);
  const aiExclude = /ai:\s*\n\s+exclude:\s*true/mu.test(front);

  return { aiExclude, description, draft, hidden, order, title };
};

const routeFromRelativeMdx = (rel: string): string => {
  const withoutExt = rel.replaceAll("\\", "/").replace(/\.mdx$/u, "");
  const trimmed = withoutExt.replace(/(?:^|\/)index$/u, "");

  return trimmed === "" ? "/" : `/${trimmed}`;
};

export const scanEnglishDocs = (
  docsDir: string = defaultDocsDir
): readonly DocPageInfo[] => {
  if (!existsSync(docsDir)) {
    return [];
  }

  const walk = (dir: string, acc: string[]): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (
        dir === docsDir &&
        entry.isDirectory() &&
        (entry.name === "fr" || entry.name.startsWith("_"))
      ) {
        continue;
      }

      const full = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        if (!entry.name.startsWith("_")) {
          walk(full, acc);
        }
      } else if (entry.isFile() && entry.name.endsWith(".mdx")) {
        acc.push(full);
      }
    }
  };

  const files: string[] = [];

  walk(docsDir, files);

  return files
    .flatMap((file) => {
      const rel = path.relative(docsDir, file);
      const route = routeFromRelativeMdx(rel);
      const segments = route.split("/").filter((part) => part !== "");
      const hasFolder = rel.includes(path.sep);
      const section = hasFolder ? (segments[0] ?? "overview") : "overview";

      const subsection =
        hasFolder && segments.length >= 2
          ? (segments[1] ?? "general")
          : "general";

      const meta = parseMdxMeta(readFileSync(file, "utf-8"), route);

      if (meta.draft || meta.aiExclude || meta.hidden) {
        return [];
      }

      return [{ ...meta, route, section, subsection }];
    })
    .toSorted((left, right) => {
      if (left.order !== right.order) {
        return left.order - right.order;
      }

      return left.route.localeCompare(right.route);
    });
};

const OpenApiOperationSchema = Schema.Struct({
  operationId: Schema.optional(Schema.String),
  summary: Schema.optional(Schema.String),
  tags: Schema.optional(Schema.Array(Schema.String)),
});

const OpenApiSpecSchema = Schema.Struct({
  paths: Schema.Record(
    Schema.String,
    Schema.Struct({
      delete: Schema.optional(OpenApiOperationSchema),
      get: Schema.optional(OpenApiOperationSchema),
      patch: Schema.optional(OpenApiOperationSchema),
      post: Schema.optional(OpenApiOperationSchema),
      put: Schema.optional(OpenApiOperationSchema),
    })
  ),
  tags: Schema.optional(
    Schema.Array(
      Schema.Struct({
        description: Schema.optional(Schema.String),
        name: Schema.String,
      })
    )
  ),
});

interface OpenApiTagGroup {
  readonly tag: string;
  readonly tagSlug: string;
  readonly description: string;
  readonly operations: readonly {
    readonly method: string;
    readonly path: string;
    readonly route: string;
    readonly summary: string;
  }[];
}

const scanOpenApiOperations = (
  openApiPath: string
): readonly OpenApiTagGroup[] => {
  if (!existsSync(openApiPath)) {
    return [];
  }

  const doc = Schema.decodeUnknownSync(
    Schema.fromJsonString(OpenApiSpecSchema)
  )(readFileSync(openApiPath, "utf-8"));

  const tagDescriptions = new Map<string, string>(
    (doc.tags ?? []).map((tag) => [tag.name, tag.description ?? ""])
  );

  const tagOrder = (doc.tags ?? []).map((tag) => tag.name);

  const grouped = new Map<
    string,
    { method: string; path: string; route: string; summary: string }[]
  >();

  for (const [routePath, item] of Object.entries(doc.paths)) {
    const entries = [
      ["GET", item.get],
      ["POST", item.post],
      ["PUT", item.put],
      ["PATCH", item.patch],
      ["DELETE", item.delete],
    ] as const;

    for (const [method, op] of entries) {
      if (op === undefined) {
        continue;
      }

      const tag = op.tags?.[0] ?? "Operations";
      const tagSlug = slugOf(tag);
      const opSlug = slugOf(op.operationId ?? `${method}-${routePath}`);
      const list = grouped.get(tag) ?? [];

      list.push({
        method,
        path: routePath,
        route: `/reference/${tagSlug}/${opSlug}`,
        summary: op.summary ?? `${method} ${routePath}`,
      });
      grouped.set(tag, list);
    }
  }

  const orderedTags = [
    ...tagOrder.filter((name) => grouped.has(name)),
    ...[...grouped.keys()].filter((name) => !tagOrder.includes(name)),
  ];

  return orderedTags.map((tag) => ({
    description: tagDescriptions.get(tag) ?? "",
    operations: grouped.get(tag) ?? [],
    tag,
    tagSlug: slugOf(tag),
  }));
};

const mdUrlOf = (origin: string, route: string): string => {
  const cleanOrigin = origin.replace(/\/+$/u, "");

  if (route === "/") {
    return `${cleanOrigin}/index.md`;
  }

  return `${cleanOrigin}${route}.md`;
};

const pickStartHerePages = (
  pages: readonly DocPageInfo[],
  origin: string
): readonly {
  readonly label: string;
  readonly url: string;
  readonly summary: string;
}[] => {
  const byRoute = new Map(pages.map((page) => [page.route, page]));
  const cleanOrigin = origin.replace(/\/+$/u, "");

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

  const picked: { label: string; url: string; summary: string }[] = [];
  const seen = new Set<string>();

  for (const route of preferredRoutes) {
    const page = byRoute.get(route);

    if (page !== undefined && !seen.has(page.route) && picked.length < 6) {
      seen.add(page.route);
      picked.push({
        label: page.title,
        summary: page.description || humanize(page.section),
        url: mdUrlOf(origin, page.route),
      });
    }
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
  const bySub = new Map<string, DocPageInfo[]>();

  for (const page of rest) {
    const key = page.subsection;
    const list = bySub.get(key) ?? [];

    list.push(page);
    bySub.set(key, list);
  }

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

    lines.push(`## ${heading}`, "");

    for (const page of items) {
      const desc = page.description === "" ? "" : `: ${page.description}`;

      lines.push(`- [${page.title}](${mdUrlOf(origin, page.route)})${desc}`);
    }

    lines.push("");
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

export const generateLlmsFiles = (
  options: GenerateLlmsOptions = {}
): readonly GeneratedLlmsFile[] => {
  const docsDir = options.docsDir ?? defaultDocsDir;
  const openApiPath = options.openApiPath ?? defaultOpenApiPath;
  const origin = (options.siteOrigin ?? defaultSiteOrigin).replace(/\/+$/u, "");

  const pages = scanEnglishDocs(docsDir);
  const openApiGroups = scanOpenApiOperations(openApiPath);

  const bySection = new Map<string, DocPageInfo[]>();

  for (const page of pages) {
    const list = bySection.get(page.section) ?? [];

    list.push(page);
    bySection.set(page.section, list);
  }

  const preferredSectionOrder = [
    "peal-creative",
    "peal-api",
    "guides",
    "platforms",
    "developers",
    "self-hosting",
    "changelog",
  ];

  const docSections = [
    ...preferredSectionOrder.filter((name) => bySection.has(name)),
    ...[...bySection.keys()].filter(
      (name) => name !== "overview" && !preferredSectionOrder.includes(name)
    ),
  ];

  const sectionFiles: GeneratedLlmsFile[] = [];
  const sectionIndexLinks: string[] = [];

  for (const section of docSections) {
    const sectionPages = bySection.get(section) ?? [];
    const relativePath = `${section}/llms.txt`;

    sectionFiles.push({
      content: renderSectionLlms(section, sectionPages, origin),
      relativePath,
    });
    sectionIndexLinks.push(
      `- [${humanize(section)}](${origin}/${relativePath}): ${sectionDescriptions.get(section) ?? `${sectionPages.length} documentation pages.`}`
    );
  }

  if (openApiGroups.length > 0) {
    sectionFiles.push({
      content: renderReferenceLlms(openApiGroups, origin),
      relativePath: "reference/llms.txt",
    });
    sectionIndexLinks.push(
      `- [API Reference](${origin}/reference/llms.txt): ${sectionDescriptions.get("reference") ?? "OpenAPI 3.1 endpoint reference."}`
    );
  }

  const startHere = pickStartHerePages(pages, origin);

  const overviewPages = (bySection.get("overview") ?? []).filter(
    (page) =>
      !startHere.some((item) => item.url === mdUrlOf(origin, page.route))
  );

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
      ...overviewPages.map(
        (page) =>
          `- [${page.title}](${mdUrlOf(origin, page.route)})${page.description === "" ? "" : `: ${page.description}`}`
      ),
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
    `- [Agent skill](${origin}/skill.md): Installable agent skill for Peal docs.`,
    `- [Sitemap](${origin}/sitemap.xml): XML sitemap of all indexable pages.`,
    ""
  );

  return [
    { content: rootLines.join("\n"), relativePath: "llms.txt" },
    ...sectionFiles,
  ];
};

const parseFlagValue = (
  args: readonly string[],
  flag: string
): string | undefined => {
  const prefix = `${flag}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));

  if (inline !== undefined) {
    return inline.slice(prefix.length);
  }

  const index = args.indexOf(flag);

  return index === -1 ? undefined : args[index + 1];
};

const main = () => {
  const args = process.argv.slice(2);
  const modeWrite = args.includes("--write");
  const modeCheck = args.includes("--check");
  const outDirFlag = parseFlagValue(args, "--out-dir");
  const docsDirFlag = parseFlagValue(args, "--docs-dir");

  const siteOrigin =
    parseFlagValue(args, "--site") ??
    process.env["DOCS_SITE_URL"]?.trim() ??
    defaultSiteOrigin;

  const outDir =
    outDirFlag === undefined ? defaultPublicDir : path.resolve(outDirFlag);

  const docsDir =
    docsDirFlag === undefined ? defaultDocsDir : path.resolve(docsDirFlag);

  const files = generateLlmsFiles({ docsDir, siteOrigin });

  if (!modeWrite && !modeCheck) {
    for (const file of files) {
      console.log(
        `[dry-run] ${file.relativePath} (${file.content.split("\n").length} lines)`
      );
    }

    return;
  }

  const stale: string[] = [];

  for (const file of files) {
    const target = path.join(outDir, file.relativePath);

    if (modeCheck) {
      const current = existsSync(target)
        ? readFileSync(target, "utf-8")
        : undefined;

      if (current !== file.content) {
        stale.push(file.relativePath);
      }

      continue;
    }

    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, file.content, "utf-8");
    console.log(`Wrote ${target}`);
  }

  if (modeCheck && stale.length > 0) {
    console.error(
      `Hierarchical llms.txt files are out of date:\n${stale.join("\n")}`
    );
    process.exitCode = 1;
  }
};

if (import.meta.main) {
  main();
}
