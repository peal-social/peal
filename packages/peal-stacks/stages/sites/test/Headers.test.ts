import { describe, expect, it } from "@effect/vitest";
import { docsStaticHeaders, securityHeaders, siteHeaders } from "../src/Headers.ts";

describe("Cloudflare Workers static asset headers", () => {
  it("applies HSTS (without preload), nosniff, and Referrer-Policy on both site and docs", () => {
    for (const headers of [siteHeaders, docsStaticHeaders]) {
      expect(headers).toContain(
        `Strict-Transport-Security: ${securityHeaders["Strict-Transport-Security"]}`,
      );
      expect(headers).not.toContain("preload");
      expect(headers).not.toContain("X-Robots-Tag");
      expect(headers).toContain("X-Content-Type-Options: nosniff");
      expect(headers).toContain("Referrer-Policy: strict-origin-when-cross-origin");
      expect(headers).toContain("Cache-Control: public, max-age=31536000, immutable");
      expect(headers).toContain("Content-Type: text/markdown; charset=utf-8");
      expect(headers).toContain("Access-Control-Allow-Origin: *");
    }
  });

  it("emits Link discovery and alternate Markdown headers without duplicate Link rules", () => {
    expect(siteHeaders).toContain('</index.md>; rel="alternate"; type="text/markdown"');
    expect(siteHeaders).toContain('</pricing.md>; rel="alternate"; type="text/markdown"');
    expect(siteHeaders).toContain('</agents.md>; rel="alternate"; type="text/markdown"');
    expect(siteHeaders).toContain("! Link");
    expect(siteHeaders).toContain("Content-Type: application/linkset+json");
  });
});
