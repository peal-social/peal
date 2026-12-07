#!/usr/bin/env node
/**
 * Validate Peal's hierarchical llms.txt files, clean .md URLs, Accept: text/markdown
 * negotiation (in --url mode), valid /changelog/rss.xml RSS 2.0 XML, and HTML
 * <link rel="alternate" type="application/rss+xml"> autodiscovery.
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

/**
 * @typedef {object} Options
 * @property {boolean} allowNoRss - Skip RSS failure when built without DOCS_SITE_URL.
 * @property {string} dist - Path to built peal-docs output directory.
 * @property {number} sample - Maximum linked .md pages probed per index in URL mode.
 * @property {string[] | null} sections - Explicit section slugs or null for auto-detection.
 * @property {string | null} url - Optional live docs origin for HTTP checks.
 */

/**
 * @typedef {object} ReadResult
 * @property {string} body - Response text body.
 * @property {string} contentType - Content-Type header or inferred MIME type.
 * @property {boolean} ok - True when status is 2xx.
 * @property {number} status - HTTP status code.
 * @property {string} vary - Vary response header value.
 */

/**
 * @typedef {object} DocReader
 * @property {"dist" | "url"} mode - Backing source mode.
 * @property {string | null} origin - Origin URL in live mode, or null for dist.
 * @property {(routePath: string, headers?: Record<string, string>) => Promise<ReadResult>} read - Reads a route path.
 */

const USAGE = `Usage: check-llms-and-rss.mjs [options]

Validates root & section llms.txt indexes, linked .md endpoints, /changelog/rss.xml,
and HTML RSS autodiscovery against a built dist/ directory or a live local server.

Options:
  --dist <dir>       Built docs directory (default: packages/peal-docs/dist)
  --url <baseUrl>    Live local server origin (e.g. http://localhost:4322); also checks
                     Accept: text/markdown content negotiation and Vary: Accept
  --sections <csv>   Comma-separated section slugs to require (default: auto-detected
                     from root llms.txt, falling back to peal-creative,peal-api,reference,changelog)
  --sample <n>       Max linked .md pages to probe per index in live --url mode (default: 25)
  --allow-no-rss     Skip RSS failure when built without DOCS_SITE_URL
  -h, --help         Show this help message and exit
`;

const DEFAULT_SECTIONS = [
  "peal-creative",
  "peal-api",
  "reference",
  "changelog",
];

/**
 * Parse CLI arguments into validator options.
 * @param {string[]} argv - Raw CLI argument list.
 * @returns {Options} Parsed CLI options.
 */
const parseArgs = (argv) => {
  /** @type {Options} */
  const opts = {
    allowNoRss: false,
    dist: "packages/peal-docs/dist",
    sample: 25,
    sections: null,
    url: null,
  };

  let index = 0;

  while (index < argv.length) {
    const arg = argv[index] ?? "";

    if (arg === "-h" || arg === "--help") {
      process.stdout.write(USAGE);
      process.exit(0);
    } else if (arg === "--dist") {
      index += 1;
      opts.dist = argv[index] ?? opts.dist;
    } else if (arg === "--url") {
      index += 1;
      const rawUrl = argv[index] ?? "";

      opts.url = rawUrl === "" ? null : rawUrl.replace(/\/+$/u, "");
    } else if (arg === "--sections") {
      index += 1;
      opts.sections = (argv[index] ?? "")
        .split(",")
        .map((section) => section.trim().replaceAll(/^\/+|\/+$/gu, ""))
        .filter((section) => section.length > 0);
    } else if (arg === "--sample") {
      index += 1;
      opts.sample = Math.trunc(Number(argv[index] ?? "25"));
    } else if (arg === "--allow-no-rss") {
      opts.allowNoRss = true;
    } else {
      process.stderr.write(`Unknown argument: ${arg}\n\n${USAGE}`);
      process.exit(2);
    }

    index += 1;
  }

  return opts;
};

/**
 * Extract unique markdown link targets from a text document.
 * @param {string} text - Markdown source text.
 * @returns {string[]} Deduplicated link targets.
 */
const extractMarkdownLinks = (text) => {
  /** @type {string[]} */
  const links = [];
  const pattern = /\]\((?<target>[^)\s]+)\)/gu;
  let match = pattern.exec(text);

  while (match !== null) {
    const target = match.groups?.target;

    if (target !== undefined) {
      links.push(target);
    }

    match = pattern.exec(text);
  }

  return [...new Set(links)];
};

/**
 * Convert a relative or absolute URL string into a clean pathname.
 * @param {string} rawLink - Raw markdown link target.
 * @returns {string | null} Normalized pathname or null if unsupported.
 */
const toPathname = (rawLink) => {
  if (/^https?:\/\//u.test(rawLink)) {
    try {
      return new URL(rawLink).pathname;
    } catch {
      return null;
    }
  }

  if (rawLink.startsWith("/")) {
    const [withoutHash] = rawLink.split("#");
    const [pathname] = (withoutHash ?? "").split("?");

    return pathname ?? null;
  }

  return null;
};

/**
 * Determine whether a link points to a different HTTP origin.
 * @param {string} rawLink - Raw markdown link target.
 * @param {string | null} expectedOrigin - Origin expected for local links.
 * @returns {boolean} True when link targets another origin.
 */
const isExternalOrigin = (rawLink, expectedOrigin) => {
  if (!/^https?:\/\//u.test(rawLink) || expectedOrigin === null) {
    return false;
  }

  try {
    return new URL(rawLink).origin !== expectedOrigin;
  } catch {
    return true;
  }
};

/**
 * Validate structural RSS 2.0 XML requirements for /changelog/rss.xml.
 * @param {string} xml - Raw XML text of the feed.
 * @param {string[]} errors - Accumulator for validation errors.
 * @returns {void}
 */
const validateRssXml = (xml, errors) => {
  const trimmed = xml.trim();

  if (!trimmed.startsWith("<?xml") && !trimmed.startsWith("<rss")) {
    errors.push("/changelog/rss.xml does not start with XML or <rss> header");

    return;
  }

  if (!/<rss\b[^>]*version=["']2\.0["']/u.test(trimmed)) {
    errors.push('/changelog/rss.xml missing <rss version="2.0"> root element');
  }

  if (!/<channel\b[^>]*>[\s\S]*<\/channel>/u.test(trimmed)) {
    errors.push("/changelog/rss.xml missing balanced <channel>...</channel>");
  }

  for (const tag of ["title", "link", "description"]) {
    const pattern = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "u");

    if (!pattern.test(trimmed)) {
      errors.push(`/changelog/rss.xml missing required channel <${tag}>`);
    }
  }

  const items = [
    ...trimmed.matchAll(/<item\b[^>]*>(?<body>[\s\S]*?)<\/item>/gu),
  ];

  if (items.length === 0) {
    errors.push("/changelog/rss.xml contains 0 <item> entries");

    return;
  }

  const firstItemBody = items[0]?.groups?.body ?? "";

  for (const tag of ["title", "link", "pubDate"]) {
    const pattern = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, "u");

    if (!pattern.test(firstItemBody)) {
      errors.push(`/changelog/rss.xml first <item> missing <${tag}>`);
    }
  }
};

/**
 * Resolve a URL route to a built file inside a Blume dist/ directory.
 * @param {string} distRoot - Resolved dist directory path.
 * @param {string} routePath - Leading-slash route path.
 * @returns {string | null} Matching file path or null when missing.
 */
const resolveDistFile = (distRoot, routePath) => {
  const clean = routePath.replace(/^\/+/u, "");

  const candidates = [
    path.join(distRoot, clean),
    path.join(distRoot, clean, "index.html"),
    path.join(distRoot, "client", clean),
    path.join(distRoot, "client", clean, "index.html"),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }

  return null;
};

/**
 * Infer a MIME type for a built file path.
 * @param {string} filePath - File path on disk.
 * @returns {string} MIME content type.
 */
const contentTypeForFile = (filePath) => {
  if (filePath.endsWith(".md")) {
    return "text/markdown";
  }

  if (filePath.endsWith(".xml")) {
    return "application/rss+xml";
  }

  return "text/html";
};

/**
 * Create a dist-based or HTTP-based documentation reader.
 * @param {Options} opts - Parsed CLI options.
 * @returns {DocReader} Configured reader instance.
 */
const createReader = (opts) => {
  if (opts.url !== null) {
    const baseUrl = opts.url;
    const { origin } = new URL(baseUrl);

    return {
      mode: "url",
      origin,
      read: async (routePath, headers = {}) => {
        const res = await fetch(`${baseUrl}${routePath}`, { headers });
        const body = await res.text();

        return {
          body,
          contentType: res.headers.get("content-type") ?? "",
          ok: res.ok,
          status: res.status,
          vary: res.headers.get("vary") ?? "",
        };
      },
    };
  }

  const distRoot = path.resolve(opts.dist);

  if (!fs.existsSync(distRoot)) {
    throw new Error(
      `Dist directory not found: ${distRoot} (build peal-docs first)`
    );
  }

  return {
    mode: "dist",
    origin: null,
    read: async (routePath) => {
      const file = resolveDistFile(distRoot, routePath);

      if (file === null) {
        return {
          body: "",
          contentType: "",
          ok: false,
          status: 404,
          vary: "",
        };
      }

      const body = await fs.promises.readFile(file, "utf-8");

      return {
        body,
        contentType: contentTypeForFile(file),
        ok: true,
        status: 200,
        vary: "",
      };
    },
  };
};

/**
 * Verify that each linked .md path exists and serves non-HTML Markdown.
 * @param {DocReader} reader - Documentation reader.
 * @param {string} sourceName - Human label for the index referencing these paths.
 * @param {string[]} mdPaths - Markdown paths to check.
 * @param {string[]} errors - Accumulator for validation errors.
 * @returns {Promise<number>} Count of Markdown paths checked.
 */
const checkMdPaths = async (reader, sourceName, mdPaths, errors) => {
  const results = await Promise.all(
    mdPaths.map(async (mdPath) => ({
      mdPath,
      res: await reader.read(mdPath),
    }))
  );

  for (const { mdPath, res } of results) {
    if (!res.ok || res.body.trim().length === 0) {
      errors.push(`${sourceName} broken .md link: ${mdPath} (${res.status})`);
    } else if (/^\s*<!doctype html/iu.test(res.body)) {
      errors.push(
        `${sourceName} target ${mdPath} returned HTML instead of Markdown`
      );
    }
  }

  return results.length;
};

/**
 * Verify one section-level llms.txt index and its linked .md pages.
 * @param {DocReader} reader - Documentation reader.
 * @param {string} section - Section slug without slashes.
 * @param {number} sampleLimit - Max .md pages checked in URL mode.
 * @param {string[]} errors - Accumulator for validation errors.
 * @returns {Promise<number>} Count of Markdown pages checked in this section.
 */
const checkSectionIndex = async (reader, section, sampleLimit, errors) => {
  const secPath = `/${section}/llms.txt`;
  const secRes = await reader.read(secPath);

  if (!secRes.ok || secRes.body.trim().length === 0) {
    errors.push(`Missing or empty section index: ${secPath}`);

    return 0;
  }

  if (!secRes.body.includes("llms.txt")) {
    errors.push(`${secPath} missing breadcrumb pointer to root llms.txt`);
  }

  const secMdLinks = extractMarkdownLinks(secRes.body)
    .filter((link) => !isExternalOrigin(link, reader.origin))
    .map(toPathname)
    .filter(
      /**
       * Keep non-null Markdown pathnames.
       * @param {string | null} pathname - Candidate pathname.
       * @returns {pathname is string} True when pathname ends with .md.
       */
      (pathname) => pathname !== null && pathname.endsWith(".md")
    );

  if (secMdLinks.length === 0) {
    errors.push(`${secPath} lists 0 .md pages`);

    return 0;
  }

  const slice =
    reader.mode === "url" ? secMdLinks.slice(0, sampleLimit) : secMdLinks;

  return await checkMdPaths(reader, secPath, slice, errors);
};

/**
 * Validate root /llms.txt, section indexes, and Accept: text/markdown negotiation.
 * @param {DocReader} reader - Documentation reader.
 * @param {Options} opts - Parsed CLI options.
 * @param {string[]} errors - Accumulator for validation errors.
 * @param {string[]} summary - Accumulator for summary lines.
 * @returns {Promise<void>} Resolves when all llms.txt checks complete.
 */
const checkLlmsIndexes = async (reader, opts, errors, summary) => {
  const rootRes = await reader.read("/llms.txt");

  if (!rootRes.ok || rootRes.body.trim().length === 0) {
    errors.push("Missing or empty /llms.txt");

    return;
  }

  const rootText = rootRes.body;

  if (!/^#\s+\S/mu.test(rootText)) {
    errors.push("/llms.txt missing top-level '# ' title");
  }

  if (!/^##\s+Start here\b/imu.test(rootText)) {
    errors.push("/llms.txt missing '## Start here' section");
  }

  const rootLinks = extractMarkdownLinks(rootText);

  const internalPaths = rootLinks
    .filter((link) => !isExternalOrigin(link, reader.origin))
    .map(toPathname)
    .filter(
      /**
       * Keep non-null local pathnames.
       * @param {string | null} pathname - Candidate pathname.
       * @returns {pathname is string} True when pathname is present.
       */
      (pathname) => pathname !== null
    );

  const sectionIndexPaths = internalPaths.filter(
    (pathname) => pathname !== "/llms.txt" && pathname.endsWith("/llms.txt")
  );

  const detectedSections = sectionIndexPaths.map((pathname) =>
    pathname.replaceAll(/^\/+|\/llms\.txt$/gu, "")
  );

  const expectedSections =
    opts.sections ??
    (detectedSections.length > 0 ? detectedSections : DEFAULT_SECTIONS);

  summary.push(
    `Root /llms.txt: ${rootLinks.length} links, ${expectedSections.length} section indexes`
  );

  const rootMdLinks = internalPaths.filter((pathname) =>
    pathname.endsWith(".md")
  );

  let checkedMd = await checkMdPaths(
    reader,
    "Root /llms.txt",
    rootMdLinks.slice(0, opts.sample),
    errors
  );

  if (reader.mode === "url" && rootMdLinks.length > 0) {
    const firstMd = rootMdLinks[0] ?? "";
    const htmlPath = firstMd.replace(/\.md$/u, "");

    const negRes = await reader.read(htmlPath, {
      Accept: "text/markdown, text/html;q=0.8",
    });

    if (
      !negRes.ok ||
      !negRes.contentType.toLowerCase().includes("text/markdown")
    ) {
      errors.push(
        `Accept: text/markdown on ${htmlPath} returned ${negRes.status} (${negRes.contentType || "no content-type"})`
      );
    } else {
      summary.push(
        `Accept: text/markdown on ${htmlPath}: OK (${negRes.contentType})`
      );
    }

    if (!negRes.vary.toLowerCase().includes("accept")) {
      errors.push(
        `Accept: text/markdown response on ${htmlPath} missing 'Vary: Accept' header`
      );
    }
  }

  const sectionCounts = await Promise.all(
    expectedSections.map(
      async (section) =>
        await checkSectionIndex(reader, section, opts.sample, errors)
    )
  );

  for (const count of sectionCounts) {
    checkedMd += count;
  }

  summary.push(`Verified ${checkedMd} .md pages`);
};

/**
 * Validate /changelog/rss.xml and HTML RSS autodiscovery links.
 * @param {DocReader} reader - Documentation reader.
 * @param {Options} opts - Parsed CLI options.
 * @param {string[]} errors - Accumulator for validation errors.
 * @param {string[]} summary - Accumulator for summary lines.
 * @returns {Promise<void>} Resolves when RSS checks complete.
 */
const checkRssAndAutodiscovery = async (reader, opts, errors, summary) => {
  const rssRes = await reader.read("/changelog/rss.xml");

  if (!rssRes.ok || rssRes.body.trim().length === 0) {
    if (opts.allowNoRss) {
      summary.push("RSS check skipped (--allow-no-rss)");

      return;
    }

    errors.push(
      "Missing /changelog/rss.xml (ensure DOCS_SITE_URL is set during build and changelog uses type: changelog)"
    );

    return;
  }

  validateRssXml(rssRes.body, errors);
  summary.push("/changelog/rss.xml: present and parsed");

  const htmlRoutes = ["/changelog", "/"];

  const htmlResults = await Promise.all(
    htmlRoutes.map(async (route) => ({
      res: await reader.read(route, { Accept: "text/html" }),
      route,
    }))
  );

  const match = htmlResults.find(
    ({ res }) =>
      res.ok &&
      /<link\b[^>]*rel=["']alternate["'][^>]*type=["']application\/rss\+xml["'][^>]*>/iu.test(
        res.body
      )
  );

  if (match === undefined) {
    errors.push(
      'Missing <link rel="alternate" type="application/rss+xml"> autodiscovery tag in HTML head'
    );
  } else {
    summary.push(`RSS autodiscovery <link> found on ${match.route}`);
  }
};

const main = async () => {
  const opts = parseArgs(process.argv.slice(2));
  /** @type {string[]} */
  const errors = [];
  /** @type {string[]} */
  const summary = [];
  const reader = createReader(opts);

  await checkLlmsIndexes(reader, opts, errors, summary);
  await checkRssAndAutodiscovery(reader, opts, errors, summary);

  for (const line of summary) {
    process.stdout.write(`OK  ${line}\n`);
  }

  if (errors.length > 0) {
    process.stderr.write(`\nFound ${errors.length} llms.txt / RSS issue(s):\n`);

    for (const err of errors) {
      process.stderr.write(`  - ${err}\n`);
    }

    process.exit(1);
  }

  process.stdout.write("All llms.txt, Markdown, and RSS checks passed.\n");
};

try {
  await main();
} catch (error) {
  process.stderr.write(
    `Error: ${error instanceof Error ? error.message : String(error)}\n`
  );
  process.exit(1);
}
