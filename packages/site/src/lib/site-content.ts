import { readFileSync } from "node:fs";

import type { PealIconName } from "@peal/ui/tokens";
import { z } from "astro/zod";
import type { CollectionEntry } from "astro:content";
import { getCollection } from "astro:content";

import { listApiEndpoints, loadApiReference } from "./api-reference.ts";
import type { DocsNavSection, DocsSectionId } from "./docs-nav.ts";
import { docsHref, docsNav, docsTopTabs, pagesOfSection } from "./docs-nav.ts";
import { resolveRepoFile } from "./repo-file.ts";

export { resolveRepoFile } from "./repo-file.ts";

export type EditorialVisual =
  | "publishing"
  | "ads"
  | "mcp"
  | "media"
  | "self-host"
  | "agency";

export interface BlogAuthor {
  readonly avatar?: string | undefined;
  readonly bio: string;
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly url?: string | undefined;
}

export interface BlogPostSummary {
  readonly authors: readonly BlogAuthor[];
  readonly category: string;
  readonly description: string;
  readonly publishedAt: Date;
  readonly readingMinutes: number;
  readonly slug: string;
  readonly tags?: readonly string[] | undefined;
  readonly title: string;
  readonly visual?: EditorialVisual | undefined;
}

export type ApiEndpointMethod =
  | "GET"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE"
  | "SSE";

export interface ApiEndpointRequestTab {
  readonly code: string;
  readonly filename?: string;
  readonly id: string;
  readonly label: string;
  readonly lang: string;
}

export interface ParamRow {
  readonly defaultValue?: string;
  readonly description: string;
  readonly name: string;
  readonly redacted?: boolean;
  readonly required?: boolean;
  readonly type: string;
}

interface DocsSidebarItem {
  readonly badge?: string | undefined;
  readonly href: string;
  readonly icon?: PealIconName | undefined;
  readonly label: string;
  readonly method?: ApiEndpointMethod;
}

export interface DocsSidebarGroup {
  readonly defaultOpen?: boolean;
  readonly icon?: PealIconName;
  readonly items: readonly DocsSidebarItem[];
  readonly label: string;
}

export interface PaginationLink {
  readonly href: string;
  readonly label: string;
  readonly section?: string;
}

export interface PillNavItem {
  readonly active?: boolean;
  readonly count?: number;
  readonly href: string;
  readonly label: string;
}

export const SITE_ORIGIN = "https://peal.social";

const BLOG_CATEGORY_LABELS = new Map<string, string>([
  ["ads-control", "Ads"],
  ["ai-mcp", "Agents"],
  ["engineering", "Engineering"],
  ["guides", "Guides"],
  ["releases", "Releases"],
  ["self-hosting", "Self-hosting"],
]);

/** Deterministic human label for a blog category slug (preserves hyphens and acronyms). */
export const formatBlogCategory = (slug: string): string =>
  BLOG_CATEGORY_LABELS.get(slug) ??
  slug
    .split("-")
    .map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`)
    .join(" ");

/** Deterministic UTC YYYY-MM-DD formatter (zero Intl/ICU drift). */
export const formatIsoDate = (date: Date): string => {
  const year = String(date.getUTCFullYear());
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
};

/** Deterministic reading time estimate in whole minutes (minimum 1). */
const estimateReadingMinutes = (markdownBody: string): number => {
  const plain = markdownBody
    .replaceAll(/```[\s\S]*?```/gu, " ")
    .replaceAll(/<[^>]+>/gu, " ")
    .replaceAll(/[^\p{L}\p{N}\s]+/gu, " ")
    .trim();

  if (plain.length === 0) {
    return 1;
  }

  const words = plain.split(/\s+/u).length;

  return Math.max(1, Math.ceil(words / 220));
};

export const FALLBACK_BLOG_AUTHOR: BlogAuthor = {
  bio: "The team that builds Peal, the modern marketing infrastructure for teams and agents.",
  id: "peal-team",
  name: "The Peal team",
  role: "Maintainers",
};

interface LoadedBlogSummaries {
  readonly publishedPosts: readonly CollectionEntry<"blog">[];
  readonly summaries: readonly BlogPostSummary[];
}

const byPublishedAtDesc = <
  T extends { readonly data: { readonly publishedAt: Date } },
>(
  left: T,
  right: T
): number => right.data.publishedAt.getTime() - left.data.publishedAt.getTime();

export const getPublishedBlogEntries = async (): Promise<
  readonly CollectionEntry<"blog">[]
> => {
  const entries = await getCollection(
    "blog",
    (entry) => entry.data.draft !== true
  );

  return entries.toSorted(byPublishedAtDesc);
};

export const getSortedChangelogEntries = async (): Promise<
  readonly CollectionEntry<"changelog">[]
> => {
  const entries = await getCollection("changelog");

  return entries.toSorted(byPublishedAtDesc);
};

export const loadPublishedBlogSummaries =
  async (): Promise<LoadedBlogSummaries> => {
    const [publishedPosts, rawAuthors] = await Promise.all([
      getPublishedBlogEntries(),
      getCollection("authors"),
    ]);

    const authorById = new Map<string, BlogAuthor>(
      rawAuthors.map((author) => [author.id, author.data])
    );

    const summaries: readonly BlogPostSummary[] = publishedPosts.map(
      (entry) => {
        const resolvedAuthors = entry.data.authors
          .map((id) => authorById.get(id))
          .filter((author): author is BlogAuthor => author !== undefined);

        return {
          authors:
            resolvedAuthors.length > 0
              ? resolvedAuthors
              : [FALLBACK_BLOG_AUTHOR],
          category: entry.data.category,
          description: entry.data.description,
          publishedAt: entry.data.publishedAt,
          readingMinutes: estimateReadingMinutes(entry.body ?? ""),
          slug: entry.id,
          tags: entry.data.tags,
          title: entry.data.title,
          visual: entry.data.visual,
        };
      }
    );

    return { publishedPosts, summaries };
  };

interface DocsEntryLike {
  readonly data: { readonly title: string };
  readonly id: string;
}

const API_REFERENCE_HREF = "/docs/api-reference";

const sectionHref = (tab: DocsNavSection): string => {
  const [first] = pagesOfSection(tab);

  return first === undefined ? API_REFERENCE_HREF : docsHref(first.id);
};

export const buildDocsTopTabs = (
  activeSection: DocsSectionId
): readonly PillNavItem[] =>
  docsTopTabs.map((tab) => {
    const [first] = tab.sections;
    const landing = docsNav.find((section) => section.id === first);

    return {
      active: tab.sections.includes(activeSection),
      href: landing === undefined ? "/docs" : sectionHref(landing),
      label: tab.label,
    };
  });

/** Endpoints, grouped like the SDK. Only the group being read starts open. */
const buildEndpointGroups = (
  currentPath: string
): readonly DocsSidebarGroup[] => [
  {
    items: [
      { href: docsHref("sdk-and-api"), icon: "arrowLeft", label: "API guides" },
      { href: API_REFERENCE_HREF, icon: "bookOpen", label: "All endpoints" },
    ],
    label: "API reference",
  },
  ...loadApiReference().map((group) => ({
    defaultOpen: currentPath.startsWith(`${API_REFERENCE_HREF}/${group.slug}/`),
    items: group.endpoints.map((endpoint) => ({
      href: endpoint.href,
      label: endpoint.summary,
      method: endpoint.method,
    })),
    label: group.label,
  })),
];

/** The sidebar for the active tab. Later groups start closed until you're reading one. */
export const buildDocsSidebarGroups = (
  entries: readonly DocsEntryLike[],
  activeSection: DocsSectionId,
  currentPath: string
): readonly DocsSidebarGroup[] => {
  if (activeSection === "api-reference") {
    return buildEndpointGroups(currentPath);
  }

  const titleById = new Map(
    entries.map((entry) => [entry.id, entry.data.title])
  );

  const tab = docsTopTabs.find((candidate) =>
    candidate.sections.includes(activeSection)
  );

  const groups = docsNav
    .filter((section) => tab?.sections.includes(section.id) === true)
    .flatMap((section) => section.groups)
    .map((group) => ({
      items: group.pages.map((page) => ({
        href: docsHref(page.id),
        icon: page.icon,
        label: page.label ?? titleById.get(page.id) ?? page.id,
      })),
      label: group.label,
    }));

  const withState = groups.map((group, index) => ({
    ...group,
    defaultOpen:
      index < 2 || group.items.some((item) => item.href === currentPath),
  }));

  return activeSection === "developers"
    ? [
        {
          items: [
            {
              href: API_REFERENCE_HREF,
              icon: "bookOpen",
              label: "All endpoints",
            },
          ],
          label: "API reference",
        },
        ...withState,
      ]
    : withState;
};

interface DocsPagination {
  readonly next?: PaginationLink | undefined;
  readonly prev?: PaginationLink | undefined;
}

export const buildDocsPagination = (
  entries: readonly DocsEntryLike[],
  currentPath: string
): DocsPagination => {
  const titleById = new Map(
    entries.map((entry) => [entry.id, entry.data.title])
  );

  const ordered: readonly PaginationLink[] = docsNav.flatMap((tab) =>
    tab.id === "api-reference"
      ? [
          {
            href: API_REFERENCE_HREF,
            label: "All endpoints",
            section: tab.label,
          },
          ...listApiEndpoints().map((endpoint) => ({
            href: endpoint.href,
            label: endpoint.summary,
            section: endpoint.groupLabel,
          })),
        ]
      : pagesOfSection(tab).map((page) => ({
          href: docsHref(page.id),
          label: page.label ?? titleById.get(page.id) ?? page.id,
          section: tab.label,
        }))
  );

  const currentIndex = ordered.findIndex((item) => item.href === currentPath);

  return currentIndex === -1
    ? {}
    : { next: ordered[currentIndex + 1], prev: ordered[currentIndex - 1] };
};

const openApiOperationSchema = z.object({
  description: z.string().optional(),
  summary: z.string().optional(),
  "x-fern-sdk-group-name": z.string().optional(),
  "x-fern-sdk-method-name": z.string().optional(),
  "x-fern-streaming": z
    .union([z.boolean(), z.record(z.string(), z.unknown())])
    .optional(),
});

const openApiPathItemSchema = z.object({
  delete: openApiOperationSchema.optional(),
  get: openApiOperationSchema.optional(),
  patch: openApiOperationSchema.optional(),
  post: openApiOperationSchema.optional(),
  put: openApiOperationSchema.optional(),
});

const openApiSpecSchema = z.object({
  paths: z.record(z.string(), openApiPathItemSchema),
});

interface OpenApiNamespaceSummary {
  readonly group: string;
  readonly methods: readonly string[];
  readonly paths: readonly string[];
}

interface OpenApiIndexSummary {
  readonly endpointCount: number;
  readonly namespaces: readonly OpenApiNamespaceSummary[];
  readonly operations: readonly {
    readonly group: string;
    readonly method: ApiEndpointMethod;
    readonly path: string;
    readonly sdkMethod: string;
    readonly summary: string;
  }[];
}

export const loadOpenApiSummary = (): OpenApiIndexSummary => {
  const raw = readFileSync(
    resolveRepoFile("packages/sdk/fern/openapi/openapi.json"),
    "utf-8"
  );

  const parsed = openApiSpecSchema.parse(JSON.parse(raw));
  const groupedMethods = new Map<string, string[]>();
  const groupedPaths = new Map<string, string[]>();

  const operations: {
    readonly group: string;
    readonly method: ApiEndpointMethod;
    readonly path: string;
    readonly sdkMethod: string;
    readonly summary: string;
  }[] = [];

  for (const [routePath, item] of Object.entries(parsed.paths)) {
    const methodEntries: readonly (readonly [
      Exclude<ApiEndpointMethod, "SSE">,
      z.infer<typeof openApiOperationSchema> | undefined,
    ])[] = [
      ["GET", item.get],
      ["POST", item.post],
      ["PUT", item.put],
      ["PATCH", item.patch],
      ["DELETE", item.delete],
    ];

    for (const [httpMethod, op] of methodEntries) {
      if (op === undefined) {
        continue;
      }

      const method: ApiEndpointMethod =
        op["x-fern-streaming"] === undefined ? httpMethod : "SSE";

      const group = op["x-fern-sdk-group-name"] ?? "core";
      const sdkMethod = op["x-fern-sdk-method-name"] ?? routePath;
      const summary = op.summary ?? `${method} ${routePath}`;

      operations.push({
        group,
        method,
        path: routePath,
        sdkMethod,
        summary,
      });

      const methods = groupedMethods.get(group) ?? [];
      methods.push(sdkMethod);
      groupedMethods.set(group, methods);

      const paths = groupedPaths.get(group) ?? [];
      paths.push(routePath);
      groupedPaths.set(group, paths);
    }
  }

  const namespaces: OpenApiNamespaceSummary[] = [...groupedMethods.entries()]
    .toSorted(([left], [right]) => left.localeCompare(right))
    .map(([group, methods]) => ({
      group,
      methods: methods.toSorted((left, right) => left.localeCompare(right)),
      paths: (groupedPaths.get(group) ?? []).toSorted((left, right) =>
        left.localeCompare(right)
      ),
    }));

  return {
    endpointCount: operations.length,
    namespaces,
    operations,
  };
};
