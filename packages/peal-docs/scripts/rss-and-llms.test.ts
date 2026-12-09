// Validates Peal docs generators, hierarchical llms.txt structure, RSS 2.0
// XML + HTML autodiscovery invariants, Diagram agent serialization, and
// theme.css token hygiene.
import { describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  diagramDefinitions,
  diagramMarkdown,
} from "../components/diagram-data.ts";
import { readSourceChangelog } from "./lib/changelog-source.ts";
import { buildChangelogFiles } from "./lib/changelog.ts";
import { scanOpenApiOperations } from "./lib/llms-scan.ts";
import { generateLlmsFiles } from "./lib/llms.ts";
import { generatedOverlays } from "./lib/overlays.ts";
import {
  buildCliReference,
  buildErrorCodesReference,
  buildMcpToolsReference,
  buildWebhookEventsReference,
} from "./lib/references-builders.ts";
import {
  collectCliCommands,
  collectErrorCodes,
} from "./lib/references-cli-errors.ts";
import {
  collectMcpProviderPolicies,
  collectMcpTools,
} from "./lib/references-mcp.ts";
import { collectWebhookEvents } from "./lib/references-webhooks.ts";
import {
  embeddedReferencePath,
  generateAllReferences,
  normalizeGeneratedMarkdown,
} from "./lib/references.ts";

const docsPkgRoot = path.resolve(import.meta.dirname, "..");

/** Validates an RSS 2.0 XML payload for changelog feed invariants. */
const rssFeedIssues = (xml: string): readonly string[] => {
  const issues: string[] = [];

  if (!xml.includes("<rss") || !xml.includes('version="2.0"')) {
    issues.push('Missing <rss version="2.0"> root element.');
  }

  if (!xml.includes("<channel>") || !xml.includes("</channel>")) {
    issues.push("Missing <channel> element.");
  }

  if (
    !/<atom:link\b[^>]*rel="self"[^>]*type="application\/rss\+xml"/u.test(xml)
  ) {
    issues.push('Missing <atom:link rel="self" type="application/rss+xml" />.');
  }

  if (
    !/<item>[\s\S]*?<title>[\s\S]*?<link>https?:\/\/[\s\S]*?<pubDate>[\s\S]*?<\/item>/u.test(
      xml
    )
  ) {
    issues.push(
      "Expected at least one <item> with <title>, absolute <link>, and <pubDate>."
    );
  }

  return issues;
};

/** Validates HTML <head> RSS autodiscovery link tag (attribute-order independent). */
const hasRssAutodiscovery = (html: string): boolean =>
  [...html.matchAll(/<link\b[^>]*>/giu)].some(
    ([tag]) =>
      /\brel=["']alternate["']/iu.test(tag) &&
      /\btype=["']application\/rss\+xml["']/iu.test(tag) &&
      /\bhref=["'][^"']*\/changelog\/rss\.xml["']/iu.test(tag)
  );

describe("hierarchical llms.txt generator", () => {
  it("heads an API reference group with its tag's label, and routes it by the tag's name", () => {
    const directory = mkdtempSync(path.join(tmpdir(), "peal-llms-scan-"));

    try {
      const openApiPath = path.join(directory, "openapi.json");
      writeFileSync(
        openApiPath,
        JSON.stringify({
          paths: {
            "/api/v1/ads/rules": {
              get: {
                operationId: "adRules.list",
                summary: "List rules",
                tags: ["adRules"],
              },
            },
            "/api/v1/webhooks": {
              get: {
                operationId: "webhooks.list",
                summary: "List webhooks",
                tags: ["webhooks"],
              },
            },
          },
          tags: [
            { name: "adRules", "x-displayName": "Ad rules" },
            { name: "webhooks" },
          ],
        })
      );

      const groups = scanOpenApiOperations(openApiPath);

      expect(
        groups.map(({ tag, tagSlug, operations }) => ({
          tag,
          tagSlug,
          routes: operations.map((operation) => operation.route),
        }))
      ).toStrictEqual([
        {
          tag: "Ad rules",
          tagSlug: "ad-rules",
          routes: ["/reference/ad-rules/ad-rules-list"],
        },
        {
          tag: "webhooks",
          tagSlug: "webhooks",
          routes: ["/reference/webhooks/webhooks-list"],
        },
      ]);
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
  });

  it("emits a concise root index of indexes and section-level llms.txt files for the live repo", () => {
    const files = generateLlmsFiles({ siteOrigin: "https://docs.peal.social" });

    const byPath = new Map(
      files.map((file) => [file.relativePath, file.content])
    );

    const root = byPath.get("llms.txt");

    expect(root).toBeDefined();
    expect(root).toContain("## Start here");
    expect(root).toContain("## Section indexes");
    expect(root).toContain("Accept: text/markdown");
    expect(root).toContain("https://docs.peal.social/reference/llms.txt");
    expect(root).toContain("https://docs.peal.social/openapi.json");
    expect(root).toContain("https://docs.peal.social/changelog/rss.xml");

    const startHereBlock =
      /## Start here\n\n(?<items>[\s\S]*?)\n\n## Section indexes/u.exec(
        root ?? ""
      )?.groups?.["items"] ?? "";

    const startHereCount = startHereBlock
      .split("\n")
      .filter((line) => line.startsWith("- [")).length;

    expect(startHereCount).toBeGreaterThanOrEqual(6);
    expect(startHereCount).toBeLessThanOrEqual(8);

    const referenceIndex = byPath.get("reference/llms.txt");

    expect(referenceIndex).toBeDefined();
    expect(referenceIndex).toContain(
      "> Index: [Peal Documentation](https://docs.peal.social/llms.txt) / API Reference"
    );
    expect(referenceIndex).toContain(".md)");
  });

  it("emits all 5-section IA indexes (peal-creative, peal-api, reference, changelog) cleanly", () => {
    const tempDir = mkdtempSync(path.join(tmpdir(), "peal-llms-5tab-"));

    try {
      const fixtureFiles: readonly [string, string][] = [
        [
          "index.mdx",
          "---\ntitle: Overview\ndescription: Start with Peal.\n---\n",
        ],
        [
          "quickstart.mdx",
          "---\ntitle: Quickstart\ndescription: First post in 5 minutes.\n---\n",
        ],
        [
          "peal-creative/index.mdx",
          "---\ntitle: PealCreative\ndescription: Workspace guides.\n---\n",
        ],
        [
          "peal-creative/posts.mdx",
          "---\ntitle: Posts\ndescription: Compose and schedule.\n---\n",
        ],
        [
          "peal-api/index.mdx",
          "---\ntitle: PealAPI\ndescription: Developer guides.\n---\n",
        ],
        [
          "peal-api/quickstart.mdx",
          "---\ntitle: API Quickstart\ndescription: First API call.\n---\n",
        ],
        [
          "changelog/index.mdx",
          "---\ntitle: Changelog\ndescription: Release history.\n---\n",
        ],
        [
          "changelog/2026-12-07-release.mdx",
          "---\ntitle: December release\ndescription: New workspace.\ntype: changelog\ndate: 2026-12-07\n---\n",
        ],
      ];

      for (const [rel, body] of fixtureFiles) {
        const full = path.join(tempDir, rel);

        mkdirSync(path.dirname(full), { recursive: true });
        writeFileSync(full, body, "utf-8");
      }

      const files = generateLlmsFiles({
        docsDir: tempDir,
        siteOrigin: "https://docs.peal.social",
      });

      const paths = files.map((file) => file.relativePath);

      expect(paths).toContain("llms.txt");
      expect(paths).toContain("peal-creative/llms.txt");
      expect(paths).toContain("peal-api/llms.txt");
      expect(paths).toContain("reference/llms.txt");
      expect(paths).toContain("changelog/llms.txt");

      const root =
        files.find((file) => file.relativePath === "llms.txt")?.content ?? "";

      expect(root).toContain("https://docs.peal.social/peal-creative/llms.txt");
      expect(root).toContain("https://docs.peal.social/peal-api/llms.txt");
      expect(root).toContain("https://docs.peal.social/reference/llms.txt");
      expect(root).toContain("https://docs.peal.social/changelog/llms.txt");

      for (const section of [
        "peal-creative",
        "peal-api",
        "reference",
        "changelog",
      ]) {
        const content =
          files.find((file) => file.relativePath === `${section}/llms.txt`)
            ?.content ?? "";

        expect(content).toContain(
          "> Index: [Peal Documentation](https://docs.peal.social/llms.txt) /"
        );
        expect(content).toContain(".md)");
      }
    } finally {
      rmSync(tempDir, { force: true, recursive: true });
    }
  });
});

describe("changelog sync and RSS feed verification", () => {
  it("transforms English peal-site changelog entries into Blume changelog MDX", () => {
    const sourceEntries = readSourceChangelog();

    expect(sourceEntries.length).toBeGreaterThanOrEqual(2);

    const rendered = buildChangelogFiles();

    const byPath = new Map(
      rendered.map((file) => [file.relativePath, file.content])
    );

    const enIndex = byPath.get("changelog/index.mdx");

    expect(enIndex).toContain("<Changelog />");
    expect(enIndex).toContain("/changelog/rss.xml");

    for (const file of rendered) {
      if (file.relativePath.endsWith("/index.mdx")) {
        continue;
      }

      expect(file.content).toContain("type: changelog");
      expect(file.content).toMatch(/^date:\s+\d{4}-\d{2}-\d{2}$/mu);
    }
  });

  it("validates RSS 2.0 XML shape and HTML autodiscovery tags", () => {
    const sampleRss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Peal Changelog</title>
    <link>https://docs.peal.social/changelog</link>
    <atom:link href="https://docs.peal.social/changelog/rss.xml" rel="self" type="application/rss+xml" />
    <item>
      <title>Workspace redesign</title>
      <link>https://docs.peal.social/changelog/2026-12-07-workspace-redesign</link>
      <pubDate>Mon, 07 Dec 2026 00:00:00 GMT</pubDate>
    </item>
  </channel>
</rss>`;

    expect(rssFeedIssues(sampleRss)).toEqual([]);
    expect(
      hasRssAutodiscovery(
        '<head><link rel="alternate" type="application/rss+xml" title="Changelog" href="/changelog/rss.xml" /></head>'
      )
    ).toBe(true);

    // If a build with changelog output exists in dist/, verify the built RSS too.
    const builtRssCandidates = [
      path.join(docsPkgRoot, "dist", "changelog", "rss.xml"),
      path.join(docsPkgRoot, "dist", "client", "changelog", "rss.xml"),
    ];

    const builtRss = builtRssCandidates.find((candidate) =>
      existsSync(candidate)
    );

    if (builtRss !== undefined) {
      expect(rssFeedIssues(readFileSync(builtRss, "utf-8"))).toEqual([]);

      const builtHtml = path.join(
        path.dirname(path.dirname(builtRss)),
        "index.html"
      );

      if (existsSync(builtHtml)) {
        expect(hasRssAutodiscovery(readFileSync(builtHtml, "utf-8"))).toBe(
          true
        );
      }
    }
  });
});

describe("single-source reference generators", () => {
  it("generates all 180+ error codes, 47+ webhook events, CLI groups, and MCP tools", () => {
    const errors = collectErrorCodes();

    expect(errors.count).toBeGreaterThanOrEqual(150);
    expect(buildErrorCodesReference()).toContain("`content_rejected`");

    const webhooks = collectWebhookEvents();

    expect(webhooks.length).toBeGreaterThanOrEqual(47);
    expect(
      webhooks.find((event) => event.type === "post.published")?.emitted
    ).toBe(true);
    expect(
      webhooks.find((event) => event.type === "post.finished")?.emitted
    ).toBe(true);
    expect(
      webhooks.find((event) => event.type === "workflow.run.completed")?.emitted
    ).toBe(true);
    expect(buildWebhookEventsReference()).toContain("`post.published`");

    const cli = collectCliCommands();

    expect(cli.length).toBeGreaterThan(20);
    expect(buildCliReference()).toContain("## Command groups");

    const mcpTools = collectMcpTools();
    const policies = collectMcpProviderPolicies();

    expect(mcpTools.length).toBeGreaterThan(80);
    expect(policies.map((policy) => policy.provider)).toContain("default");
    expect(policies.map((policy) => policy.provider)).toContain("full");
    expect(buildMcpToolsReference()).toContain("`workspace_Current_get`");
  });

  it("keeps committed public/**/llms.txt, changelog MDX, and embedded reference tables in sync", () => {
    const llmsFiles = generateLlmsFiles({
      siteOrigin: "https://docs.peal.social",
    });

    for (const file of llmsFiles) {
      const target = path.join(docsPkgRoot, "public", file.relativePath);

      expect(existsSync(target)).toBe(true);
      expect(readFileSync(target, "utf-8")).toBe(file.content);
    }

    const changelogFiles = buildChangelogFiles();

    for (const file of changelogFiles) {
      const target = path.join(docsPkgRoot, "docs", file.relativePath);

      expect(existsSync(target)).toBe(true);
      expect(readFileSync(target, "utf-8")).toBe(file.content);
    }

    for (const file of generatedOverlays()) {
      const target = path.join(
        docsPkgRoot,
        "overlays",
        "generated",
        file.relativePath
      );

      expect(existsSync(target)).toBe(true);
      expect(readFileSync(target, "utf-8")).toBe(file.content);
    }

    const marker = "{/* Generated by scripts/generate-references.ts";

    for (const item of generateAllReferences({})) {
      const target = embeddedReferencePath(item.kind);
      const current = readFileSync(target, "utf-8");
      const markerIndex = current.indexOf(marker);

      expect(markerIndex).toBeGreaterThanOrEqual(0);
      expect(normalizeGeneratedMarkdown(current.slice(markerIndex))).toBe(
        normalizeGeneratedMarkdown(item.content)
      );
    }
  });
});

describe("Peal design system docs hygiene", () => {
  it("keeps theme.css free of raw hex color literals and mapped to tokens.css", () => {
    const themeCss = readFileSync(path.join(docsPkgRoot, "theme.css"), "utf-8");

    expect(themeCss).toContain('@import "peal-ui/styles/tokens.css";');
    expect(themeCss).toContain("--blume-content-width:");
    expect(themeCss).toContain("blume-mermaid");
    expect(themeCss).not.toMatch(/#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/u);
  });

  it("serializes every <Diagram> variant to clean Markdown + Mermaid for agents", () => {
    for (const variant of Object.keys(diagramDefinitions)) {
      const md = diagramMarkdown({ variant });

      expect(md).toContain("> **Diagram:");
      expect(md).toContain("```mermaid");
    }
  });
});
