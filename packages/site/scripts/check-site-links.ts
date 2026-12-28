// Verifies built static site artifacts in packages/site/dist/:
//   (a) dist/dev does not exist
//   (b) every internal href="/..." and #anchor resolves to a built file + matching id="..."
//   (c) every local <img src="/..."> resolves to a file in dist/
//   (d) every internal URL in llms.txt, search-index.json, rss.xml, and blog/rss.xml exists in dist/
//
// Usage: bun packages/site/scripts/check-site-links.ts [--dist <dir>] [--site-origin <url>]
import { existsSync } from "node:fs";
import path from "node:path";

import { parseStrictFlags, readStringFlag } from "@peal/utils/cli";
import { Glob } from "bun";
import { Schema } from "effect";

export type SiteLinkViolationKind =
  | "missing-dist"
  | "dev-artifact"
  | "broken-href"
  | "broken-anchor"
  | "broken-image"
  | "broken-feed-url"
  | "invalid-feed";

export interface SiteLinkViolation {
  readonly file: string;
  readonly kind: SiteLinkViolationKind;
  readonly message: string;
  readonly target: string;
}

export interface SiteLinkCheckOptions {
  readonly distDir?: string;
  readonly siteOrigin?: string;
}

export interface SiteLinkCheckResult {
  readonly checkedFiles: number;
  readonly checkedTargets: number;
  readonly violations: readonly SiteLinkViolation[];
}

interface ResolvedTarget {
  readonly file: string | null;
  readonly htmlFile: string | null;
}

interface SplitTarget {
  readonly fragment: string;
  readonly pathname: string;
}

interface TargetCheckReport {
  readonly checkedTargets: number;
  readonly violations: readonly SiteLinkViolation[];
}

interface FeedCheckReport {
  readonly checkedFiles: number;
  readonly checkedTargets: number;
  readonly violations: readonly SiteLinkViolation[];
}

const DEFAULT_SITE_ORIGIN = "https://peal.social";

const SearchIndexSchema = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      href: Schema.String,
    })
  ),
});

const decodeSearchIndex = Schema.decodeUnknownSync(
  Schema.fromJsonString(SearchIndexSchema)
);

const ID_ATTR_RE = /\bid=(?:"(?<dq>[^"]+)"|'(?<sq>[^']+)')/giu;
const HREF_ATTR_RE = /\bhref=(?:"(?<dq>[^"]+)"|'(?<sq>[^']+)')/giu;
const IMG_TAG_RE = /<img\b[^>]*>/giu;
const SRC_ATTR_RE = /\bsrc=(?:"(?<dq>[^"]+)"|'(?<sq>[^']+)')/iu;

const XML_URL_TAG_RE =
  /<(?:link|guid)\b[^>]*>(?<url>[^<]+)<\/(?:link|guid)>/giu;

const MARKDOWN_LINK_RE = /\]\((?<url>\/[^)\s]+)\)/gu;
const TRAILING_PUNCT_RE = /[.,;)>`'"\]]+$/u;
const HTML_ENTITY_RE = /&(?:amp|apos|quot|#39|lt|gt);/gu;

const HTML_ENTITY_MAP: ReadonlyMap<string, string> = new Map([
  ["&#39;", "'"],
  ["&amp;", "&"],
  ["&apos;", "'"],
  ["&gt;", ">"],
  ["&lt;", "<"],
  ["&quot;", '"'],
]);

export const decodeEntities = (value: string): string =>
  value.replaceAll(
    HTML_ENTITY_RE,
    (entity) => HTML_ENTITY_MAP.get(entity) ?? entity
  );

const safeDecodeUriComponent = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const isHtmlTagBoundary = (ch: string | undefined): boolean =>
  ch === undefined ||
  ch === ">" ||
  ch === "/" ||
  ch === " " ||
  ch === "\t" ||
  ch === "\n" ||
  ch === "\r" ||
  ch === "\f";

const findRawTextEnd = (
  lowerHtml: string,
  from: number,
  tagName: "script" | "style"
): number => {
  const closeMarker = `</${tagName}`;
  let searchFrom = from;

  while (searchFrom < lowerHtml.length) {
    const closeIdx = lowerHtml.indexOf(closeMarker, searchFrom);

    if (closeIdx === -1) {
      return lowerHtml.length;
    }

    const afterName = closeIdx + closeMarker.length;

    if (isHtmlTagBoundary(lowerHtml[afterName])) {
      const gtIdx = lowerHtml.indexOf(">", afterName);

      return gtIdx === -1 ? lowerHtml.length : gtIdx + 1;
    }

    searchFrom = closeIdx + 2;
  }

  return lowerHtml.length;
};

const findHtmlCommentEnd = (html: string, from: number): number => {
  if (html.startsWith(">", from)) {
    return from + 1;
  }

  if (html.startsWith("->", from)) {
    return from + 2;
  }

  const stdEnd = html.indexOf("-->", from);
  const bangEnd = html.indexOf("--!>", from);

  if (stdEnd === -1 && bangEnd === -1) {
    return html.length;
  }

  if (stdEnd !== -1 && (bangEnd === -1 || stdEnd <= bangEnd)) {
    return stdEnd + 3;
  }

  return bangEnd + 4;
};

const findRawTextElementEnd = (
  html: string,
  lower: string,
  ltIdx: number,
  tagName: "script" | "style"
): number | null => {
  const prefix = `<${tagName}`;
  const afterName = ltIdx + prefix.length;

  if (
    !lower.startsWith(prefix, ltIdx) ||
    !isHtmlTagBoundary(lower[afterName])
  ) {
    return null;
  }

  const openEnd = html.indexOf(">", afterName);

  return openEnd === -1
    ? html.length
    : findRawTextEnd(lower, openEnd + 1, tagName);
};

const matchNonMarkupEnd = (
  html: string,
  lower: string,
  ltIdx: number
): number | null => {
  if (html.startsWith("<!--", ltIdx)) {
    return findHtmlCommentEnd(html, ltIdx + 4);
  }

  return (
    findRawTextElementEnd(html, lower, ltIdx, "script") ??
    findRawTextElementEnd(html, lower, ltIdx, "style")
  );
};

export const stripSkippedRanges = (
  input: string,
  matchEnd: (ltIdx: number) => number | null
): string => {
  const chunks: string[] = [];
  let cursor = 0;

  while (cursor < input.length) {
    const ltIdx = input.indexOf("<", cursor);

    if (ltIdx === -1) {
      chunks.push(input.slice(cursor));
      break;
    }

    chunks.push(input.slice(cursor, ltIdx));

    const skipTo = matchEnd(ltIdx);

    if (skipTo !== null) {
      cursor = skipTo;
      continue;
    }

    chunks.push("<");
    cursor = ltIdx + 1;
  }

  return chunks.join("");
};

export const stripNonMarkup = (html: string): string => {
  const asciiLower = html.replaceAll(/[A-Z]/gu, (ch) => ch.toLowerCase());

  return stripSkippedRanges(html, (ltIdx) =>
    matchNonMarkupEnd(html, asciiLower, ltIdx)
  );
};

export const extractHtmlIds = (html: string): ReadonlySet<string> => {
  const cleaned = stripNonMarkup(html);
  const ids = new Set<string>();

  for (const match of cleaned.matchAll(ID_ATTR_RE)) {
    const raw = match.groups?.["dq"] ?? match.groups?.["sq"];

    if (raw !== undefined && raw.length > 0) {
      ids.add(decodeEntities(raw));
    }
  }

  return ids;
};

export const extractHtmlHrefs = (html: string): readonly string[] => {
  const cleaned = stripNonMarkup(html);
  const hrefs: string[] = [];

  for (const match of cleaned.matchAll(HREF_ATTR_RE)) {
    const raw = match.groups?.["dq"] ?? match.groups?.["sq"];

    if (raw !== undefined) {
      hrefs.push(decodeEntities(raw.trim()));
    }
  }

  return hrefs;
};

export const extractImageSources = (html: string): readonly string[] => {
  const cleaned = stripNonMarkup(html);
  const sources: string[] = [];

  for (const tagMatch of cleaned.matchAll(IMG_TAG_RE)) {
    const srcMatch = SRC_ATTR_RE.exec(tagMatch[0]);
    const raw = srcMatch?.groups?.["dq"] ?? srcMatch?.groups?.["sq"];

    if (raw !== undefined) {
      sources.push(decodeEntities(raw.trim()));
    }
  }

  return sources;
};

const normalizeDistPath = (relativePath: string): string =>
  relativePath.replaceAll("\\", "/");

const hasPathTraversal = (pathname: string): boolean =>
  pathname.split("/").includes("..");

const resolveDistPath = (
  pathname: string,
  allFiles: ReadonlySet<string>,
  idsByHtmlFile: ReadonlyMap<string, ReadonlySet<string>>
): ResolvedTarget => {
  const decoded = safeDecodeUriComponent(pathname);

  if (hasPathTraversal(decoded)) {
    return { file: null, htmlFile: null };
  }

  const trimmed = decoded.replace(/^\/+/u, "").replace(/\/+$/u, "");

  if (trimmed.length === 0) {
    return allFiles.has("index.html")
      ? {
          file: "index.html",
          htmlFile: idsByHtmlFile.has("index.html") ? "index.html" : null,
        }
      : { file: null, htmlFile: null };
  }

  if (allFiles.has(trimmed)) {
    return {
      file: trimmed,
      htmlFile: idsByHtmlFile.has(trimmed) ? trimmed : null,
    };
  }

  const indexCandidate = `${trimmed}/index.html`;

  if (allFiles.has(indexCandidate)) {
    return {
      file: indexCandidate,
      htmlFile: idsByHtmlFile.has(indexCandidate) ? indexCandidate : null,
    };
  }

  const htmlCandidate = `${trimmed}.html`;

  if (allFiles.has(htmlCandidate)) {
    return {
      file: htmlCandidate,
      htmlFile: idsByHtmlFile.has(htmlCandidate) ? htmlCandidate : null,
    };
  }

  return { file: null, htmlFile: null };
};

const splitPathAndFragment = (target: string): SplitTarget => {
  const hashIndex = target.indexOf("#");
  const withoutHash = hashIndex === -1 ? target : target.slice(0, hashIndex);

  const fragment =
    hashIndex === -1 ? "" : safeDecodeUriComponent(target.slice(hashIndex + 1));

  const queryIndex = withoutHash.indexOf("?");

  const pathname =
    queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex);

  return { fragment, pathname };
};

const toInternalTarget = (href: string, siteOrigin: string): string | null => {
  if (href.startsWith("#")) {
    return href;
  }

  if (href.startsWith("/") && !href.startsWith("//")) {
    return href;
  }

  const normalizedOrigin = siteOrigin.replace(/\/+$/u, "");

  if (
    href === normalizedOrigin ||
    href.startsWith(`${normalizedOrigin}/`) ||
    href.startsWith(`${normalizedOrigin}#`) ||
    href.startsWith(`${normalizedOrigin}?`)
  ) {
    const remainder = href.slice(normalizedOrigin.length);

    return remainder.length === 0 ? "/" : remainder;
  }

  return null;
};

const validateResolvedTarget = (params: {
  readonly allFiles: ReadonlySet<string>;
  readonly currentHtmlFile: string | null;
  readonly idsByHtmlFile: ReadonlyMap<string, ReadonlySet<string>>;
  readonly kindForMissingPath: "broken-href" | "broken-feed-url";
  readonly sourceFile: string;
  readonly target: string;
}): SiteLinkViolation | null => {
  const {
    allFiles,
    currentHtmlFile,
    idsByHtmlFile,
    kindForMissingPath,
    sourceFile,
    target,
  } = params;

  if (target.startsWith("#")) {
    const fragment = safeDecodeUriComponent(target.slice(1));

    if (fragment.length === 0 || currentHtmlFile === null) {
      return null;
    }

    const pageIds = idsByHtmlFile.get(currentHtmlFile);

    if (pageIds === undefined || !pageIds.has(fragment)) {
      return {
        file: sourceFile,
        kind: "broken-anchor",
        message: `Anchor #${fragment} has no matching id="${fragment}" in ${currentHtmlFile}`,
        target,
      };
    }

    return null;
  }

  const { fragment, pathname } = splitPathAndFragment(target);
  const resolved = resolveDistPath(pathname, allFiles, idsByHtmlFile);

  if (resolved.file === null) {
    return {
      file: sourceFile,
      kind: kindForMissingPath,
      message: `Internal path ${pathname} does not resolve to any built file in dist/`,
      target,
    };
  }

  if (fragment.length > 0) {
    if (resolved.htmlFile === null) {
      return {
        file: sourceFile,
        kind: "broken-anchor",
        message: `Anchor #${fragment} targets non-HTML asset ${resolved.file}`,
        target,
      };
    }

    const targetIds = idsByHtmlFile.get(resolved.htmlFile);

    if (targetIds === undefined || !targetIds.has(fragment)) {
      return {
        file: sourceFile,
        kind: "broken-anchor",
        message: `Anchor #${fragment} has no matching id="${fragment}" in ${resolved.htmlFile}`,
        target,
      };
    }
  }

  return null;
};

const extractLlmsInternalTargets = (
  content: string,
  siteOrigin: string
): readonly string[] => {
  const targets: string[] = [];
  const normalizedOrigin = siteOrigin.replace(/\/+$/u, "");

  const escapedOrigin = normalizedOrigin.replaceAll(
    /[.*+?^${}()|[\]\\]/gu,
    "\\$&"
  );

  const originUrlRe = new RegExp(
    `${escapedOrigin}(?<rest>(?:/[^\\s)"'\`<>\\]]*)?)`,
    "gu"
  );

  for (const match of content.matchAll(originUrlRe)) {
    const rawRest = match.groups?.["rest"] ?? "";
    const cleaned = rawRest.replace(TRAILING_PUNCT_RE, "");

    targets.push(cleaned.length === 0 ? "/" : cleaned);
  }

  for (const match of content.matchAll(MARKDOWN_LINK_RE)) {
    const url = match.groups?.["url"];

    if (url !== undefined && !url.startsWith("//")) {
      targets.push(url.replace(TRAILING_PUNCT_RE, ""));
    }
  }

  return targets;
};

const extractXmlInternalTargets = (
  xml: string,
  siteOrigin: string
): readonly string[] => {
  const targets: string[] = [];

  for (const match of xml.matchAll(XML_URL_TAG_RE)) {
    const rawUrl = match.groups?.["url"]?.trim();

    if (rawUrl === undefined || rawUrl.length === 0) {
      continue;
    }

    const internal = toInternalTarget(decodeEntities(rawUrl), siteOrigin);

    if (internal !== null) {
      targets.push(internal);
    }
  }

  return targets;
};

const checkHtmlFiles = (params: {
  readonly allFiles: ReadonlySet<string>;
  readonly htmlContents: ReadonlyMap<string, string>;
  readonly idsByHtmlFile: ReadonlyMap<string, ReadonlySet<string>>;
  readonly siteOrigin: string;
}): TargetCheckReport => {
  const { allFiles, htmlContents, idsByHtmlFile, siteOrigin } = params;
  const violations: SiteLinkViolation[] = [];
  let checkedTargets = 0;

  for (const [htmlFile, html] of htmlContents) {
    const seenHrefs = new Set<string>();

    for (const href of extractHtmlHrefs(html)) {
      const internal = toInternalTarget(href, siteOrigin);

      if (internal === null || seenHrefs.has(internal)) {
        continue;
      }

      seenHrefs.add(internal);
      checkedTargets += 1;

      const violation = validateResolvedTarget({
        allFiles,
        currentHtmlFile: htmlFile,
        idsByHtmlFile,
        kindForMissingPath: "broken-href",
        sourceFile: htmlFile,
        target: internal,
      });

      if (violation !== null) {
        violations.push(violation);
      }
    }

    const seenImages = new Set<string>();

    for (const src of extractImageSources(html)) {
      if (!src.startsWith("/") || src.startsWith("//") || seenImages.has(src)) {
        continue;
      }

      seenImages.add(src);
      checkedTargets += 1;

      const { pathname } = splitPathAndFragment(src);
      const resolved = resolveDistPath(pathname, allFiles, idsByHtmlFile);

      if (resolved.file === null) {
        violations.push({
          file: htmlFile,
          kind: "broken-image",
          message: `Local image ${pathname} does not exist in dist/`,
          target: src,
        });
      }
    }
  }

  return { checkedTargets, violations };
};

const checkFeedFiles = async (params: {
  readonly allFiles: ReadonlySet<string>;
  readonly distDir: string;
  readonly idsByHtmlFile: ReadonlyMap<string, ReadonlySet<string>>;
  readonly siteOrigin: string;
}): Promise<FeedCheckReport> => {
  const { allFiles, distDir, idsByHtmlFile, siteOrigin } = params;
  const violations: SiteLinkViolation[] = [];
  let checkedFiles = 0;
  let checkedTargets = 0;

  const feedTargets = async (
    relativePath: string,
    extractor: (content: string) => readonly string[]
  ): Promise<void> => {
    const fullPath = path.join(distDir, relativePath);

    if (!allFiles.has(relativePath) || !existsSync(fullPath)) {
      violations.push({
        file: relativePath,
        kind: "invalid-feed",
        message: `Expected built artifact ${relativePath} is missing from dist/`,
        target: relativePath,
      });

      return;
    }

    checkedFiles += 1;
    const raw = await Bun.file(fullPath).text();

    let extracted: readonly string[];

    try {
      extracted = extractor(raw);
    } catch (error: unknown) {
      violations.push({
        file: relativePath,
        kind: "invalid-feed",
        message: `Failed to parse ${relativePath}: ${error instanceof Error ? error.message : String(error)}`,
        target: relativePath,
      });

      return;
    }

    const seen = new Set<string>();

    for (const target of extracted) {
      if (seen.has(target)) {
        continue;
      }

      seen.add(target);
      checkedTargets += 1;

      const violation = validateResolvedTarget({
        allFiles,
        currentHtmlFile: null,
        idsByHtmlFile,
        kindForMissingPath: "broken-feed-url",
        sourceFile: relativePath,
        target,
      });

      if (violation !== null) {
        violations.push(violation);
      }
    }
  };

  await Promise.all([
    feedTargets("llms.txt", (content) =>
      extractLlmsInternalTargets(content, siteOrigin)
    ),
    feedTargets("search-index.json", (content) => {
      const parsed = decodeSearchIndex(content);
      const internalTargets: string[] = [];

      for (const item of parsed.items) {
        const internal = toInternalTarget(item.href.trim(), siteOrigin);

        if (internal !== null) {
          internalTargets.push(internal);
        }
      }

      return internalTargets;
    }),
    feedTargets("rss.xml", (content) =>
      extractXmlInternalTargets(content, siteOrigin)
    ),
    feedTargets("blog/rss.xml", (content) =>
      extractXmlInternalTargets(content, siteOrigin)
    ),
  ]);

  return { checkedFiles, checkedTargets, violations };
};

export const checkSiteLinks = async (
  options: SiteLinkCheckOptions = {}
): Promise<SiteLinkCheckResult> => {
  const siteDir = path.join(import.meta.dirname, "..");

  const distDir = options.distDir ?? path.join(siteDir, "dist");

  const siteOrigin = options.siteOrigin ?? DEFAULT_SITE_ORIGIN;
  const violations: SiteLinkViolation[] = [];

  if (!existsSync(distDir)) {
    return {
      checkedFiles: 0,
      checkedTargets: 0,
      violations: [
        {
          file: distDir,
          kind: "missing-dist",
          message:
            "Built site directory packages/site/dist does not exist. Run `bun run --filter @peal/site build` first.",
          target: distDir,
        },
      ],
    };
  }

  if (
    existsSync(path.join(distDir, "dev")) ||
    existsSync(path.join(distDir, "dev.html"))
  ) {
    violations.push({
      file: "dev",
      kind: "dev-artifact",
      message:
        "Dev-only workbench route (dist/dev) must never be emitted into production dist/",
      target: "/dev",
    });
  }

  const rawFiles = await Array.fromAsync(
    new Glob("**/*").scan({ cwd: distDir, dot: true, onlyFiles: true })
  );

  const allFiles = new Set(rawFiles.map(normalizeDistPath));

  const htmlFiles = [...allFiles]
    .filter((file) => file.endsWith(".html"))
    .toSorted();

  if (htmlFiles.length === 0) {
    violations.push({
      file: distDir,
      kind: "missing-dist",
      message: "No HTML files found inside built dist/ directory.",
      target: "*.html",
    });

    return { checkedFiles: 0, checkedTargets: 0, violations };
  }

  const loadedHtmlEntries = await Promise.all(
    htmlFiles.map(async (htmlFile): Promise<readonly [string, string]> => {
      const content = await Bun.file(path.join(distDir, htmlFile)).text();

      return [htmlFile, content];
    })
  );

  const htmlContents = new Map<string, string>(loadedHtmlEntries);
  const idsByHtmlFile = new Map<string, ReadonlySet<string>>();

  for (const [htmlFile, html] of htmlContents) {
    idsByHtmlFile.set(htmlFile, extractHtmlIds(html));
  }

  const htmlReport = checkHtmlFiles({
    allFiles,
    htmlContents,
    idsByHtmlFile,
    siteOrigin,
  });

  const feedReport = await checkFeedFiles({
    allFiles,
    distDir,
    idsByHtmlFile,
    siteOrigin,
  });

  violations.push(...htmlReport.violations, ...feedReport.violations);

  return {
    checkedFiles: htmlFiles.length + feedReport.checkedFiles,
    checkedTargets: htmlReport.checkedTargets + feedReport.checkedTargets,
    violations,
  };
};

interface MutableSiteLinkOptions {
  distDir?: string;
  siteOrigin?: string;
}

const parseCliArgs = (argv: readonly string[]): SiteLinkCheckOptions => {
  const flags = parseStrictFlags(argv, {
    dist: { type: "string" },
    "site-origin": { type: "string" },
  });

  const parsed: MutableSiteLinkOptions = {};
  const distDir = readStringFlag(flags, "dist");
  const siteOrigin = readStringFlag(flags, "site-origin");

  if (distDir !== undefined) {
    parsed.distDir = distDir;
  }

  if (siteOrigin !== undefined) {
    parsed.siteOrigin = siteOrigin;
  }

  return parsed;
};

if (import.meta.main) {
  const options = parseCliArgs(process.argv.slice(2));
  const result = await checkSiteLinks(options);

  if (result.violations.length > 0) {
    for (const violation of result.violations) {
      process.stderr.write(
        `[site-links] ${violation.kind} | ${violation.file} -> ${violation.target}: ${violation.message}\n`
      );
    }

    process.stderr.write(
      `[site-links] FAILED: ${String(result.violations.length)} violation(s) across ${String(result.checkedFiles)} file(s) (${String(result.checkedTargets)} targets checked).\n`
    );
    process.exitCode = 1;
  } else {
    process.stdout.write(
      `[site-links] OK: ${String(result.checkedFiles)} file(s), ${String(result.checkedTargets)} internal targets verified.\n`
    );
  }
}
