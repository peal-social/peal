// Scans English MDX documentation pages and OpenAPI 3.1 operations to feed
// the hierarchical `llms.txt` index generator.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { Schema } from "effect";

import { unquoteYaml } from "./cli-utils.ts";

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

export interface OpenApiOperationSummary {
  readonly method: string;
  readonly path: string;
  readonly route: string;
  readonly summary: string;
}

export interface OpenApiTagGroup {
  readonly tag: string;
  readonly tagSlug: string;
  readonly description: string;
  readonly operations: readonly OpenApiOperationSummary[];
}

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

const specialNames = new Map(
  Object.entries({
    api: "API",
    changelog: "Changelog",
    cli: "CLI",
    developers: "Developers",
    guides: "Guides",
    mcp: "MCP",
    overview: "Overview",
    "peal-api": "PealAPI",
    "peal-creative": "PealCreative",
    platforms: "Platforms",
    reference: "API Reference",
    sdks: "SDKs",
    "self-hosting": "Self-hosting",
  })
);

const capitalizePart = (part: string): string =>
  part === "" ? "" : `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`;

export const humanize = (segment: string): string =>
  specialNames.get(segment) ?? segment.split("-").map(capitalizePart).join(" ");

export const sectionDescriptions = new Map<string, string>([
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

const extractScalar = (front: string, key: string): string | undefined => {
  const match = new RegExp(`^${key}:\\s*(?<val>.+)$`, "mu").exec(front);
  const val = match?.groups?.["val"];

  return val === undefined ? undefined : unquoteYaml(val);
};

const parseMdxMeta = (
  raw: string,
  route: string
): Omit<DocPageInfo, "route" | "section" | "subsection"> => {
  const normalized = raw.replaceAll("\r\n", "\n");

  const front =
    /^---\n(?<front>[\s\S]*?)\n---/u.exec(normalized)?.groups?.["front"] ?? "";

  const fallbackName = route.split("/").at(-1) ?? "overview";
  const orderText = /^\s+order:\s*(?<num>-?\d+)/mu.exec(front)?.groups?.["num"];

  return {
    aiExclude: /ai:\s*\n\s+exclude:\s*true/mu.test(front),
    description: extractScalar(front, "description") ?? "",
    draft: /^draft:\s*true$/mu.test(front),
    hidden:
      /^hidden:\s*true$/mu.test(front) || /^\s+hidden:\s*true$/mu.test(front),
    order: orderText === undefined ? 1000 : Number(orderText),
    title: extractScalar(front, "title") ?? humanize(fallbackName),
  };
};

const routeFromRelativeMdx = (rel: string): string => {
  const withoutExt = rel.replaceAll("\\", "/").replace(/\.mdx$/u, "");
  const trimmed = withoutExt.replace(/(?:^|\/)index$/u, "");

  return trimmed === "" ? "/" : `/${trimmed}`;
};

const shouldSkipDir = (dir: string, docsDir: string, name: string): boolean =>
  name.startsWith("_") || (dir === docsDir && name === "fr");

const walkMdxFiles = (dir: string, docsDir: string, acc: string[]): void => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      if (!shouldSkipDir(dir, docsDir, entry.name)) {
        walkMdxFiles(full, docsDir, acc);
      }

      continue;
    }

    if (entry.isFile() && entry.name.endsWith(".mdx")) {
      acc.push(full);
    }
  }
};

const toDocPageInfo = (
  docsDir: string,
  file: string
): DocPageInfo | undefined => {
  const rel = path.relative(docsDir, file);
  const route = routeFromRelativeMdx(rel);
  const segments = route.split("/").filter((part) => part !== "");
  const hasFolder = rel.includes(path.sep);
  const section = hasFolder ? (segments[0] ?? "overview") : "overview";
  const subsection = hasFolder ? (segments[1] ?? "general") : "general";
  const meta = parseMdxMeta(readFileSync(file, "utf-8"), route);

  if (meta.draft || meta.aiExclude || meta.hidden) {
    return undefined;
  }

  return { ...meta, route, section, subsection };
};

const comparePages = (left: DocPageInfo, right: DocPageInfo): number =>
  left.order === right.order
    ? left.route.localeCompare(right.route)
    : left.order - right.order;

export const scanEnglishDocs = (docsDir: string): readonly DocPageInfo[] => {
  if (!existsSync(docsDir)) {
    return [];
  }

  const files: string[] = [];

  walkMdxFiles(docsDir, docsDir, files);

  return files
    .flatMap((file) => {
      const page = toDocPageInfo(docsDir, file);

      return page === undefined ? [] : [page];
    })
    .toSorted(comparePages);
};

const OpenApiOperationSchema = Schema.Struct({
  operationId: Schema.optional(Schema.String),
  summary: Schema.optional(Schema.String),
  tags: Schema.optional(Schema.Array(Schema.String)),
});

const OpenApiPathItemSchema = Schema.Struct({
  delete: Schema.optional(OpenApiOperationSchema),
  get: Schema.optional(OpenApiOperationSchema),
  patch: Schema.optional(OpenApiOperationSchema),
  post: Schema.optional(OpenApiOperationSchema),
  put: Schema.optional(OpenApiOperationSchema),
});

const OpenApiSpecSchema = Schema.Struct({
  paths: Schema.Record(Schema.String, OpenApiPathItemSchema),
  tags: Schema.optional(
    Schema.Array(
      Schema.Struct({
        description: Schema.optional(Schema.String),
        name: Schema.String,
        "x-displayName": Schema.optional(Schema.String),
      })
    )
  ),
});

type OpenApiOperation = Schema.Schema.Type<typeof OpenApiOperationSchema>;

type OpenApiPathItem = Schema.Schema.Type<typeof OpenApiPathItemSchema>;

const appendOperation = (
  grouped: Map<string, OpenApiOperationSummary[]>,
  routePath: string,
  method: string,
  op: OpenApiOperation
): void => {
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
};

const collectPathOperations = (
  grouped: Map<string, OpenApiOperationSummary[]>,
  routePath: string,
  item: OpenApiPathItem
): void => {
  const entries = [
    ["GET", item.get],
    ["POST", item.post],
    ["PUT", item.put],
    ["PATCH", item.patch],
    ["DELETE", item.delete],
  ] as const;

  for (const [method, op] of entries) {
    if (op !== undefined) {
      appendOperation(grouped, routePath, method, op);
    }
  }
};

export const scanOpenApiOperations = (
  openApiPath: string
): readonly OpenApiTagGroup[] => {
  if (!existsSync(openApiPath)) {
    return [];
  }

  const doc = Schema.decodeUnknownSync(
    Schema.fromJsonString(OpenApiSpecSchema)
  )(readFileSync(openApiPath, "utf-8"));

  const tags = doc.tags ?? [];

  const tagDescriptions = new Map(
    tags.map((tag) => [tag.name, tag.description ?? ""])
  );

  // A tag's label comes from the tag-label extension the docs renderer reads;
  // its routes still come from its name.
  const tagLabels = new Map(
    tags.map((tag) => [tag.name, tag["x-displayName"] ?? tag.name])
  );

  const tagOrder = tags.map((tag) => tag.name);
  const grouped = new Map<string, OpenApiOperationSummary[]>();

  for (const [routePath, item] of Object.entries(doc.paths)) {
    collectPathOperations(grouped, routePath, item);
  }

  const orderedTags = [
    ...tagOrder.filter((name) => grouped.has(name)),
    ...[...grouped.keys()].filter((name) => !tagOrder.includes(name)),
  ];

  return orderedTags.map((tag) => ({
    description: tagDescriptions.get(tag) ?? "",
    operations: grouped.get(tag) ?? [],
    tag: tagLabels.get(tag) ?? tag,
    tagSlug: slugOf(tag),
  }));
};
