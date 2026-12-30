import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { rehypeHeadingIds, unified } from "@astrojs/markdown-remark";
import mdx from "@astrojs/mdx";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, fontProviders } from "astro/config";
import rehypeAutolinkHeadings from "rehype-autolink-headings";

import { rehypeTableWrap } from "./src/lib/rehype-table-wrap.ts";

const siteDir = import.meta.dirname;
const buildLastmod = new Date().toISOString();

const FRONTMATTER_RE = /^---\r?\n(?<frontmatter>[\s\S]*?)\r?\n---/u;

const FRONTMATTER_UPDATED_RE =
  /^updatedAt:\s*["']?(?<value>[^\r\n"']+)["']?\s*$/mu;

const FRONTMATTER_PUBLISHED_RE =
  /^publishedAt:\s*["']?(?<value>[^\r\n"']+)["']?\s*$/mu;

const FRONTMATTER_CATEGORY_RE =
  /^category:\s*["']?(?<value>[^\r\n"']+)["']?\s*$/mu;

const LEGAL_LAST_UPDATED_RE = /\blastUpdated="(?<value>[^"]+)"/u;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:T|$)/u;

/**
 * Parses a frontmatter or human-readable date string into an ISO-8601 UTC timestamp.
 *
 * @param {string} raw - Raw date value from frontmatter or page props.
 * @returns {string | null} ISO-8601 UTC timestamp, or null when unparseable.
 */
const toIsoTimestamp = (raw) => {
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return null;
  }

  const normalized = ISO_DATE_RE.test(trimmed) ? trimmed : `${trimmed} UTC`;
  const parsedMs = Date.parse(normalized);

  if (Number.isNaN(parsedMs)) {
    return null;
  }

  return new Date(parsedMs).toISOString();
};

/**
 * Stores the newest ISO timestamp seen for a route path.
 *
 * @param {Map<string, string>} map - Path-to-timestamp index being populated.
 * @param {string} key - Normalized route pathname.
 * @param {string} candidate - Candidate ISO-8601 timestamp.
 */
const keepLatest = (map, key, candidate) => {
  const existing = map.get(key);

  if (existing === undefined || candidate > existing) {
    map.set(key, candidate);
  }
};

/**
 * Extracts a named capture group from a regex match, or returns null when absent.
 *
 * @param {RegExp} pattern - Regular expression with a named capture group.
 * @param {string} text - Source text to search.
 * @param {string} group - Capture group name.
 * @returns {string | null} Matched group text or null.
 */
const extractMatch = (pattern, text, group) => {
  const match = pattern.exec(text);

  return match === null ? null : (match.groups?.[group] ?? null);
};

/**
 * Lists filenames in a directory matching a predicate, returning an empty array if missing.
 *
 * @param {string} dirPath - Absolute directory path.
 * @param {(fileName: string) => boolean} predicate - Filename filter.
 * @returns {string[]} Matching filenames.
 */
const readDirEntries = (dirPath, predicate) =>
  existsSync(dirPath) ? readdirSync(dirPath).filter(predicate) : [];

/**
 * Parses the newest ISO timestamp from frontmatter (`updatedAt` preferred over `publishedAt`).
 *
 * @param {string} frontmatter - Raw YAML frontmatter block.
 * @returns {string | null} ISO-8601 UTC timestamp, or null when missing/unparseable.
 */
const parseFrontmatterDate = (frontmatter) => {
  const rawDate =
    extractMatch(FRONTMATTER_UPDATED_RE, frontmatter, "value") ??
    extractMatch(FRONTMATTER_PUBLISHED_RE, frontmatter, "value");

  return rawDate === null ? null : toIsoTimestamp(rawDate);
};

/**
 * Updates the category archive `<lastmod>` timestamp when frontmatter specifies a category.
 *
 * @param {Map<string, string>} lastmodByPath - Path-to-timestamp index being populated.
 * @param {string} routePrefix - Public URL prefix for collection entries.
 * @param {string} frontmatter - Raw YAML frontmatter block.
 * @param {string} iso - Entry ISO-8601 timestamp.
 */
const indexCategoryLastmod = (lastmodByPath, routePrefix, frontmatter, iso) => {
  const category = extractMatch(FRONTMATTER_CATEGORY_RE, frontmatter, "value");

  if (category !== null && category.length > 0) {
    keepLatest(lastmodByPath, `${routePrefix}/category/${category}`, iso);
  }
};

/**
 * @typedef {{
 *   indexPath: string;
 *   relDir: string;
 *   routePrefix: string;
 *   trackCategories: boolean;
 * }} CollectionLastmodConfig
 */

/**
 * Indexes a single Markdown/MDX content entry into the sitemap `<lastmod>` map.
 *
 * @param {Map<string, string>} lastmodByPath - Path-to-timestamp index being populated.
 * @param {string} dirPath - Absolute collection directory path.
 * @param {string} fileName - Entry filename.
 * @param {CollectionLastmodConfig} config - Collection routing options.
 */
const indexEntryFile = (lastmodByPath, dirPath, fileName, config) => {
  const raw = readFileSync(path.join(dirPath, fileName), "utf-8");
  const frontmatter = extractMatch(FRONTMATTER_RE, raw, "frontmatter");

  if (frontmatter === null) {
    return;
  }

  const iso = parseFrontmatterDate(frontmatter);

  if (iso === null) {
    return;
  }

  const slug = fileName.replace(/\.(?:mdx|md)$/u, "");

  lastmodByPath.set(`${config.routePrefix}/${slug}`, iso);
  keepLatest(lastmodByPath, config.indexPath, iso);

  if (config.trackCategories) {
    indexCategoryLastmod(lastmodByPath, config.routePrefix, frontmatter, iso);
  }
};

/**
 * Checks whether a filename is a Markdown or MDX content entry.
 *
 * @param {string} fileName - Candidate filename.
 * @returns {boolean} True when the filename ends with `.md` or `.mdx`.
 */
const isMarkdownFile = (fileName) =>
  fileName.endsWith(".md") || fileName.endsWith(".mdx");

/**
 * Indexes a Markdown/MDX content collection directory by frontmatter date.
 *
 * @param {Map<string, string>} lastmodByPath - Path-to-timestamp index being populated.
 * @param {CollectionLastmodConfig} config - Collection routing options.
 */
const indexCollection = (lastmodByPath, config) => {
  const dirPath = path.join(siteDir, config.relDir);

  for (const fileName of readDirEntries(dirPath, isMarkdownFile)) {
    indexEntryFile(lastmodByPath, dirPath, fileName, config);
  }
};

/**
 * Checks whether a filename is a non-index legal Astro page.
 *
 * @param {string} fileName - Candidate filename.
 * @returns {boolean} True when the filename is a legal subpage.
 */
const isLegalPageFile = (fileName) =>
  fileName.endsWith(".astro") && fileName !== "index.astro";

/**
 * Indexes a single legal `.astro` page using its `lastUpdated` prop.
 *
 * @param {Map<string, string>} lastmodByPath - Path-to-timestamp index being populated.
 * @param {string} legalDir - Absolute legal pages directory path.
 * @param {string} fileName - Legal page filename.
 */
const indexLegalFile = (lastmodByPath, legalDir, fileName) => {
  const raw = readFileSync(path.join(legalDir, fileName), "utf-8");
  const rawDate = extractMatch(LEGAL_LAST_UPDATED_RE, raw, "value");

  if (rawDate === null) {
    return;
  }

  const iso = toIsoTimestamp(rawDate);

  if (iso === null) {
    return;
  }

  const slug = fileName.replace(/\.astro$/u, "");

  lastmodByPath.set(`/legal/${slug}`, iso);
  keepLatest(lastmodByPath, "/legal", iso);
};

/**
 * Indexes all legal subpages and updates the `/legal` index timestamp.
 *
 * @param {Map<string, string>} lastmodByPath - Path-to-timestamp index being populated.
 */
const indexLegalFiles = (lastmodByPath) => {
  const legalDir = path.join(siteDir, "src/pages/legal");

  for (const fileName of readDirEntries(legalDir, isLegalPageFile)) {
    indexLegalFile(lastmodByPath, legalDir, fileName);
  }
};

/**
 * Builds a lookup table mapping site route pathnames to accurate ISO `<lastmod>` timestamps.
 *
 * @returns {Map<string, string>} Map of normalized pathnames to ISO-8601 timestamps.
 */
const buildSitemapLastmodIndex = () => {
  /** @type {Map<string, string>} */
  const lastmodByPath = new Map();

  indexCollection(lastmodByPath, {
    indexPath: "/blog",
    relDir: "src/content/blog",
    routePrefix: "/blog",
    trackCategories: true,
  });
  indexCollection(lastmodByPath, {
    indexPath: "/changelog",
    relDir: "src/content/changelog",
    routePrefix: "/changelog",
    trackCategories: false,
  });
  indexLegalFiles(lastmodByPath);

  return lastmodByPath;
};

const sitemapLastmodByPath = buildSitemapLastmodIndex();

/**
 * Normalizes a sitemap entry URL to a pathname without a trailing slash (except `/`).
 *
 * @param {string} url - Absolute sitemap entry URL.
 * @returns {string} Normalized pathname for `<lastmod>` lookup.
 */
const normalizePathname = (url) => {
  const { pathname } = new URL(url);

  return pathname.length > 1 && pathname.endsWith("/")
    ? pathname.slice(0, -1)
    : pathname;
};

export default defineConfig({
  fonts: [
    {
      cssVariable: "--font-peal-sans",
      display: "swap",
      fallbacks: [
        "ui-sans-serif",
        "system-ui",
        "-apple-system",
        "BlinkMacSystemFont",
        "Segoe UI",
        "sans-serif",
      ],
      name: "Geist",
      provider: fontProviders.fontsource(),
      styles: ["normal"],
      subsets: ["latin"],
      weights: [400, 500, 600],
    },
    {
      cssVariable: "--font-peal-mono",
      display: "swap",
      fallbacks: [
        "ui-monospace",
        "SFMono-Regular",
        "Menlo",
        "Monaco",
        "Consolas",
        "monospace",
      ],
      name: "JetBrains Mono",
      provider: fontProviders.fontsource(),
      styles: ["normal"],
      subsets: ["latin"],
      weights: [400, 500],
    },
  ],
  integrations: [
    mdx(),
    sitemap({
      filter: (page) => {
        const { pathname } = new URL(page);

        return pathname !== "/dev" && !pathname.startsWith("/dev/");
      },
      serialize: (item) => ({
        ...item,
        lastmod:
          sitemapLastmodByPath.get(normalizePathname(item.url)) ?? buildLastmod,
      }),
    }),
  ],
  markdown: {
    processor: unified({
      rehypePlugins: [
        rehypeHeadingIds,
        [
          rehypeAutolinkHeadings,
          {
            behavior: "append",
            content: {
              children: [],
              properties: {
                ariaHidden: "true",
                className: ["peal-heading-anchor-glyph"],
              },
              tagName: "span",
              type: "element",
            },
            properties: {
              ariaLabel: "Permalink to section",
              className: ["peal-heading-anchor"],
            },
            test: ["h2", "h3"],
          },
        ],
        rehypeTableWrap,
      ],
    }),
    shikiConfig: {
      defaultColor: false,
      themes: {
        dark: "github-dark-default",
        light: "github-light-default",
      },
    },
  },
  output: "static",
  site: "https://peal.social",
  trailingSlash: "never",
  vite: {
    plugins: [tailwindcss()],
  },
});
