import { describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  buildResponseHeaders,
  findDuplicatedHeaderValues,
  isNonProdNoindexHost,
  parseHeadersFile,
  runSmokeTest,
  SMOKE_ROUTES,
  startStaticSiteServer,
  validateHtmlDocument,
  validateXmlDocument,
} from "./smoke-test-site.ts";

const writeFile = (root: string, relPath: string, content: string): void => {
  const fullPath = path.join(root, relPath);

  mkdirSync(path.dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content, "utf-8");
};

const htmlPage = (title: string, slug: string): string => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${title}</title>
    <meta content="Description for ${title}" name="description" />
    <link href="https://peal.social${slug}" rel="canonical" />
  </head>
  <body>
    <main><h1>${title}</h1></main>
  </body>
</html>`;

const createCompleteDistFixture = (root: string): void => {
  writeFile(
    root,
    "_headers",
    [
      "/docs/*.md",
      "  Content-Type: text/markdown; charset=utf-8",
      "  X-Robots-Tag: noindex",
      "",
      "/llms.txt",
      "  Content-Type: text/plain; charset=utf-8",
    ].join("\n")
  );
  writeFile(root, "index.html", htmlPage("Peal", "/"));
  writeFile(root, "pricing/index.html", htmlPage("Pricing", "/pricing"));
  writeFile(
    root,
    "enterprise/index.html",
    htmlPage("Enterprise", "/enterprise")
  );
  writeFile(root, "changelog/index.html", htmlPage("Changelog", "/changelog"));
  writeFile(root, "blog/index.html", htmlPage("Blog", "/blog"));
  writeFile(root, "legal/index.html", htmlPage("Legal", "/legal"));
  writeFile(
    root,
    "legal/legal-notice/index.html",
    htmlPage("Legal Notice", "/legal/legal-notice")
  );
  writeFile(
    root,
    "legal/privacy-policy/index.html",
    htmlPage("Privacy Policy", "/legal/privacy-policy")
  );
  writeFile(
    root,
    "legal/terms-of-service/index.html",
    htmlPage("Terms of Service", "/legal/terms-of-service")
  );
  writeFile(
    root,
    "legal/dpa/index.html",
    htmlPage("Data Processing Agreement", "/legal/dpa")
  );
  writeFile(
    root,
    "legal/data-deletion/index.html",
    htmlPage("User Data Deletion Instructions", "/legal/data-deletion")
  );
  writeFile(
    root,
    "legal/cookie-policy/index.html",
    htmlPage("Cookie Policy", "/legal/cookie-policy")
  );
  writeFile(
    root,
    "legal/security/index.html",
    htmlPage("Security & Licensing", "/legal/security")
  );
  writeFile(root, "docs/index.html", htmlPage("Docs", "/docs"));
  writeFile(
    root,
    "docs/sdk-and-api/index.html",
    htmlPage("SDK & API", "/docs/sdk-and-api")
  );
  writeFile(
    root,
    "404.html",
    `<!doctype html><html><head><title>404</title><meta name="robots" content="noindex" /></head><body><h1>Not Found</h1></body></html>`
  );
  writeFile(root, "llms.txt", "# Peal\n");
  writeFile(root, "llms-full.txt", "# Peal Full\n");
  writeFile(
    root,
    "search-index.json",
    JSON.stringify({ items: [{ href: "/", title: "Home" }] })
  );
  writeFile(root, "docs/mcp.md", "# Remote MCP\n");
  writeFile(
    root,
    "rss.xml",
    `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Changelog</title></channel></rss>`
  );
  writeFile(
    root,
    "blog/rss.xml",
    `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Blog</title></channel></rss>`
  );
  writeFile(
    root,
    "changelog/feed.json",
    JSON.stringify({
      items: [{ id: "entry", title: "Entry" }],
      version: "https://jsonfeed.org/version/1.1",
    })
  );
  writeFile(
    root,
    "sitemap-index.xml",
    `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://peal.social/sitemap-0.xml</loc></sitemap></sitemapindex>`
  );
  writeFile(
    root,
    "robots.txt",
    "User-agent: *\nAllow: /\nSitemap: https://peal.social/sitemap-index.xml\n"
  );
};

/** Serves a complete site through an edge that answers 500 to the first `errors` requests of a route. */
const withSettlingEdge = async (
  errors: number,
  use: (edge: {
    readonly baseUrl: string;
    readonly requestsOf: (pathname: string) => number;
    readonly root: string;
  }) => Promise<void>
): Promise<void> => {
  const root = mkdtempSync(path.join(os.tmpdir(), "peal-smoke-edge-"));
  createCompleteDistFixture(root);
  const site = await startStaticSiteServer(root);
  const requests = new Map<string, number>();

  const edge = Bun.serve({
    fetch: async (request) => {
      const { pathname } = new URL(request.url);
      const count = (requests.get(pathname) ?? 0) + 1;
      requests.set(pathname, count);

      return count <= errors
        ? new Response("<html>Internal error</html>", { status: 500 })
        : await fetch(`${site.baseUrl}${pathname}`);
    },
    hostname: "127.0.0.1",
    port: 0,
  });

  try {
    await use({
      baseUrl: `http://127.0.0.1:${String(edge.port)}`,
      requestsOf: (pathname) => requests.get(pathname) ?? 0,
      root,
    });
  } finally {
    await edge.stop(true);
    await site.stop();
    rmSync(root, { force: true, recursive: true });
  }
};

describe("smoke-test-site", () => {
  it("parses Cloudflare _headers rules and applies matching response headers", () => {
    const rules = parseHeadersFile(
      [
        "# Comment line",
        "/docs/*.md",
        "  Content-Type: text/markdown; charset=utf-8",
        "  X-Robots-Tag: noindex",
      ].join("\n")
    );

    const headers = buildResponseHeaders("/docs/mcp.md", "/tmp/mcp.md", rules);

    expect(headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(headers.get("x-robots-tag")).toBe("noindex");
  });

  it("replicates Cloudflare greedy splats and comma-joins headers repeated by overlapping rules", () => {
    const rules = parseHeadersFile(
      [
        "/*.md",
        "  X-Robots-Tag: noindex",
        "",
        "/docs/*.md",
        "  X-Robots-Tag: noindex",
      ].join("\n")
    );

    const nested = buildResponseHeaders(
      "/docs/guides/mcp.md",
      "/tmp/mcp.md",
      rules
    );

    expect(nested.get("x-robots-tag")).toBe("noindex, noindex");
    expect(
      findDuplicatedHeaderValues("/docs/guides/mcp.md", nested, [
        "x-robots-tag",
      ]).map((failure) => failure.check)
    ).toStrictEqual(["duplicate-header"]);

    const root = buildResponseHeaders("/notes.md", "/tmp/notes.md", rules);

    expect(
      findDuplicatedHeaderValues("/notes.md", root, ["x-robots-tag"])
    ).toStrictEqual([]);
  });

  it("ships public/_headers where every markdown and llms route gets exactly one value per header", () => {
    const rules = parseHeadersFile(
      readFileSync(
        path.join(import.meta.dir, "..", "public", "_headers"),
        "utf-8"
      )
    );

    for (const route of [
      "/",
      "/legal/dpa",
      "/docs/mcp.md",
      "/blog/introducing-peal.md",
      "/changelog/v2.md",
      "/index.md",
      "/llms.txt",
      "/llms-full.txt",
    ]) {
      const headers = buildResponseHeaders(route, `/tmp${route}`, rules);

      expect(
        findDuplicatedHeaderValues(route, headers, [
          "content-type",
          "x-robots-tag",
          "x-frame-options",
          "x-content-type-options",
          "referrer-policy",
          "permissions-policy",
        ])
      ).toStrictEqual([]);

      expect(headers.get("x-frame-options")).toBe("DENY");
      expect(headers.get("x-content-type-options")).toBe("nosniff");
      expect(headers.get("referrer-policy")).toBe(
        "strict-origin-when-cross-origin"
      );
      expect(headers.get("permissions-policy")).toBe(
        "camera=(), microphone=(), geolocation=(), interest-cohort=()"
      );

      if (route.endsWith(".md")) {
        expect(headers.get("x-robots-tag")).toBe("noindex");
        expect(headers.get("content-type")?.startsWith("text/markdown")).toBe(
          true
        );
      }
    }
  });

  it("validates HTML document invariants (single h1, title, canonical, meta description)", () => {
    expect(
      validateHtmlDocument("/pricing", htmlPage("Pricing", "/pricing"))
    ).toStrictEqual([]);

    const htmlWithNonMarkupH1 = `<!doctype html>
<html>
  <head>
    <title>Docs</title>
    <meta name="description" content="Docs description" />
    <link rel="canonical" href="https://peal.social/docs" />
    <script>const tpl = "<h1>Fake</h1>";</script >
    <style>/* <h1>Fake</h1> */</style >
    <!-- <h1>Commented</h1> --!>
  </head>
  <body><main><h1>Docs</h1></main></body>
</html>`;

    expect(validateHtmlDocument("/docs", htmlWithNonMarkupH1)).toStrictEqual(
      []
    );

    const badHtml =
      "<html><head><title></title></head><body><h1>A</h1><h1>B</h1></body></html>";

    const failures = validateHtmlDocument("/bad", badHtml);

    expect(failures.map((item) => item.check).toSorted()).toStrictEqual([
      "canonical",
      "meta-description",
      "single-h1",
      "title",
    ]);

    expect(isNonProdNoindexHost("https://peal.social")).toBe(false);
    expect(isNonProdNoindexHost("http://127.0.0.1:4321")).toBe(false);
    expect(isNonProdNoindexHost("http://localhost:4321")).toBe(false);
    expect(isNonProdNoindexHost("https://staging.peal.social")).toBe(true);
    expect(isNonProdNoindexHost("https://pr-1333.peal.social")).toBe(true);

    const stagingNoindexHtml = `<!doctype html>
<html>
  <head>
    <title>Pricing · Peal</title>
    <meta name="description" content="Pricing description" />
    <meta name="robots" content="noindex" />
  </head>
  <body><main><h1>Pricing</h1></main></body>
</html>`;

    expect(
      validateHtmlDocument("/pricing", stagingNoindexHtml, {
        expectNoindex: true,
      })
    ).toStrictEqual([]);

    expect(
      validateHtmlDocument("/pricing", htmlPage("Pricing", "/pricing"), {
        expectNoindex: true,
      })
        .map((item) => item.check)
        .toSorted()
    ).toStrictEqual(["canonical", "noindex"]);
  });

  it("validates XML well-formedness and root element names", () => {
    expect(
      validateXmlDocument(
        "/rss.xml",
        `<?xml version="1.0"?><rss version="2.0"><channel><title><![CDATA[Peal & Ads]]></title></channel></rss>`,
        "rss"
      )
    ).toStrictEqual([]);

    expect(
      validateXmlDocument(
        "/rss.xml",
        `<?xml version="1.0"?><rss version="2.0"><channel></rss>`,
        "rss"
      ).map((item) => item.check)
    ).toStrictEqual(["xml-wellformed"]);

    expect(
      validateXmlDocument(
        "/sitemap-index.xml",
        `<?xml version="1.0"?><rss version="2.0"></rss>`,
        "sitemapindex"
      ).map((item) => item.check)
    ).toStrictEqual(["xml-root"]);

    for (const malformed of [
      "<rss></rss><!-- unclosed",
      "<rss></rss><![CDATA[unclosed",
      "<rss></rss><?unclosed",
    ]) {
      expect(
        validateXmlDocument("/rss.xml", malformed, "rss").map(
          (item) => item.check
        )
      ).toStrictEqual(["xml-wellformed"]);
    }
  });

  it("serves dist on an ephemeral port, replicates _headers and 404.html, and supports both local and --base-url modes", async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "peal-smoke-ok-"));

    try {
      createCompleteDistFixture(tempDir);

      // Local ephemeral server mode
      const localResult = await runSmokeTest({ distDir: tempDir });

      expect(localResult.failures).toStrictEqual([]);
      expect(localResult.checkedRoutes).toBe(SMOKE_ROUTES.length);

      // Explicit --base-url mode against an independent static server
      const server = await startStaticSiteServer(tempDir);

      try {
        expect(server.port).toBeGreaterThan(0);
        expect(server.port).not.toBe(4321);

        const mdResponse = await fetch(`${server.baseUrl}/docs/mcp.md`);

        expect(mdResponse.status).toBe(200);
        expect(mdResponse.headers.get("content-type")).toBe(
          "text/markdown; charset=utf-8"
        );
        expect(mdResponse.headers.get("x-robots-tag")).toBe("noindex");

        const remoteResult = await runSmokeTest({ baseUrl: server.baseUrl });

        expect(remoteResult.failures).toStrictEqual([]);
        expect(remoteResult.checkedRoutes).toBe(SMOKE_ROUTES.length);
      } finally {
        await server.stop();
      }
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("reports failures when an endpoint returns broken HTML, invalid JSON, or malformed XML", async () => {
    const tempDir = mkdtempSync(path.join(os.tmpdir(), "peal-smoke-fail-"));

    try {
      createCompleteDistFixture(tempDir);
      writeFile(
        tempDir,
        "pricing/index.html",
        "<html><head><title>Pricing</title></head><body><h1>A</h1><h1>B</h1></body></html>"
      );
      writeFile(tempDir, "search-index.json", "{not valid json");
      writeFile(tempDir, "rss.xml", "<rss><unclosed></rss>");

      const result = await runSmokeTest({ distDir: tempDir });

      const summary = result.failures.map(({ check, path: routePath }) => ({
        check,
        path: routePath,
      }));

      expect(summary).toContainEqual({ check: "single-h1", path: "/pricing" });
      expect(summary).toContainEqual({ check: "canonical", path: "/pricing" });
      expect(summary).toContainEqual({
        check: "meta-description",
        path: "/pricing",
      });
      expect(summary).toContainEqual({
        check: "json-valid",
        path: "/search-index.json",
      });
      expect(summary).toContainEqual({
        check: "xml-wellformed",
        path: "/rss.xml",
      });
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });

  it("waits for a new hostname to be served, and only when told to", async () => {
    await withSettlingEdge(3, async ({ baseUrl, requestsOf }) => {
      const impatient = await runSmokeTest({ baseUrl, pollMs: 1 });

      expect(impatient.failures).not.toEqual([]);
      expect(requestsOf("/pricing")).toBe(1);

      const patient = await runSmokeTest({
        baseUrl,
        pollMs: 1,
        waitMs: 60_000,
      });

      expect(patient.failures).toEqual([]);
    });
  });

  it("still fails when a route never answers as expected", async () => {
    await withSettlingEdge(
      Number.POSITIVE_INFINITY,
      async ({ baseUrl, requestsOf }) => {
        const { failures } = await runSmokeTest({
          baseUrl,
          pollMs: 1,
          waitMs: 50,
        });

        expect(failures.filter(({ check }) => check === "status")).toHaveLength(
          SMOKE_ROUTES.length
        );
        expect(requestsOf("/pricing")).toBeGreaterThan(1);
      }
    );
  });

  it("judges what a route serves once, however long it may wait", async () => {
    await withSettlingEdge(0, async ({ baseUrl, requestsOf, root }) => {
      writeFile(root, "pricing/index.html", "<html><body></body></html>");

      const { failures } = await runSmokeTest({
        baseUrl,
        pollMs: 1,
        waitMs: 60_000,
      });

      expect(failures.map((failure) => failure.path)).toContain("/pricing");
      expect(requestsOf("/pricing")).toBe(1);
    });
  });

  it("passes against the real built packages/site/dist when present", async () => {
    const realDist = path.join(import.meta.dir, "..", "dist");

    const targetDist = [realDist, path.join(realDist, "client")].find(
      (candidate) => existsSync(path.join(candidate, "index.html"))
    );

    if (targetDist === undefined) {
      return;
    }

    const result = await runSmokeTest({ distDir: targetDist });

    expect(result.failures).toStrictEqual([]);
    expect(result.checkedRoutes).toBe(SMOKE_ROUTES.length);
  });
});
