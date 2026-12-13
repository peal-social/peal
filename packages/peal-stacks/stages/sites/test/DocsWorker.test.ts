import { describe, expect, it } from "@effect/vitest";
import * as Predicate from "effect/Predicate";
import { handleDocsStatic, markdownPathFor, prefersMarkdown } from "../src/DocsWorker.ts";

const makeAssets = (files: Readonly<Record<string, string>>) => ({
  fetch: async (input: Request | string | URL): Promise<Response> => {
    let url: URL;
    if (Predicate.isString(input)) {
      url = new URL(input);
    } else if (input instanceof URL) {
      url = input;
    } else {
      url = new URL(input.url);
    }
    const resolved = url.pathname === "/" ? "/index.html" : url.pathname;
    const body = files[resolved];
    if (body === undefined) return new Response("Not found", { status: 404 });
    return new Response(body, {
      status: 200,
      headers: {
        "content-type": url.pathname.endsWith(".md") ? "text/markdown" : "text/html; charset=utf-8",
      },
    });
  },
});

describe("Docs static edge Worker", () => {
  it("blocks internal host-config files with 404", async () => {
    const assets = makeAssets({ "/_headers": "secret", "/blume-redirects.json": "[]" });
    for (const path of ["/_headers", "/_redirects", "/vercel.json", "/blume-redirects.json"]) {
      const res = await handleDocsStatic(new Request(`https://docs.peal.social${path}`), {
        ASSETS: assets,
      });
      expect(res.status).toBe(404);
      expect(res.headers.get("strict-transport-security")).toBe(
        "max-age=63072000; includeSubDomains",
      );
    }
  });

  it("negotiates Accept: text/markdown with Vary, X-Markdown-Tokens, Link, and security headers", async () => {
    const assets = makeAssets({
      "/index.html": "<html>Home</html>",
      "/index.md": "# Peal Docs\n\nWelcome to Peal.",
    });
    const res = await handleDocsStatic(
      new Request("https://docs.peal.social/", {
        headers: { accept: "text/markdown, text/html;q=0.8" },
      }),
      { ASSETS: assets },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(res.headers.get("vary")).toBe("Accept");
    expect(Number(res.headers.get("x-markdown-tokens"))).toBeGreaterThan(0);
    expect(res.headers.get("link")).toContain('</index.md>; rel="alternate"; type="text/markdown"');
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.text()).toContain("# Peal Docs");
  });

  it("serves HTML for normal browser requests while preserving Vary: Accept and security headers", async () => {
    const assets = makeAssets({ "/index.html": "<html>Home</html>", "/index.md": "# Home" });
    const res = await handleDocsStatic(
      new Request("https://docs.peal.social/", {
        headers: { accept: "text/html,application/xhtml+xml,*/*;q=0.8" },
      }),
      { ASSETS: assets },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("vary")).toBe("Accept");
    expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  });

  it("evaluates Accept quality values and maps clean paths to Markdown mirrors", () => {
    expect(prefersMarkdown("text/markdown")).toBe(true);
    expect(prefersMarkdown("text/html, text/markdown;q=0.9")).toBe(false);
    expect(prefersMarkdown("text/markdown;q=0")).toBe(false);
    expect(markdownPathFor("/")).toBe("/index.md");
    expect(markdownPathFor("/peal-api/cli/")).toBe("/peal-api/cli.md");
    expect(markdownPathFor("/_astro/app.js")).toBeUndefined();
    expect(markdownPathFor("/api/chat")).toBeUndefined();
    expect(markdownPathFor("/../secret")).toBeUndefined();
  });
});
