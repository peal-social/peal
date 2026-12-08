import { describe, expect, it } from "@effect/vitest";
import { siteSettings } from "../src/Settings.ts";
import { emdashKeyOf, routeSpecsOf } from "../src/Sites.ts";

describe("the Sites stack settings and routes", () => {
  it("routes /pulse/site/* to SitePulse and /blog* + /_emdash* to Blog when blogOnWorkers is enabled", () => {
    const prodRoutes = routeSpecsOf(siteSettings.production);
    expect(prodRoutes).toStrictEqual([
      { id: "SitePulseSiteRoute", pattern: "peal.social/pulse/site/*", target: "sitePulse" },
      { id: "SitePulseDocsRoute", pattern: "docs.peal.social/pulse/site/*", target: "sitePulse" },
      { id: "BlogRootOptOutRoute", pattern: "peal.social/blog", target: "blog" },
      { id: "BlogPathsOptOutRoute", pattern: "peal.social/blog/*", target: "blog" },
      { id: "BlogAdminRootOptOutRoute", pattern: "peal.social/_emdash", target: "blog" },
      { id: "BlogAdminPathsOptOutRoute", pattern: "peal.social/_emdash/*", target: "blog" },
      { id: "SiteRoute", pattern: "peal.social/*", target: "site" },
      { id: "DocsRoute", pattern: "docs.peal.social/*", target: "docs" },
    ]);
  });

  it("emits opt-out routes for /blog* and /_emdash* when blogOnWorkers is false", () => {
    const optOutRoutes = routeSpecsOf({ ...siteSettings.production, blogOnWorkers: false });
    expect(optOutRoutes.filter((route) => route.target === "optOut")).toStrictEqual([
      { id: "BlogRootOptOutRoute", pattern: "peal.social/blog", target: "optOut" },
      { id: "BlogPathsOptOutRoute", pattern: "peal.social/blog/*", target: "optOut" },
      { id: "BlogAdminRootOptOutRoute", pattern: "peal.social/_emdash", target: "optOut" },
      { id: "BlogAdminPathsOptOutRoute", pattern: "peal.social/_emdash/*", target: "optOut" },
    ]);
  });

  it("keeps docs assistant and site measurement off on sandbox and on in production", () => {
    expect(siteSettings.sandbox.docsAssistant).toBe(false);
    expect(siteSettings.sandbox.siteMeasurement).toBe(false);
    expect(siteSettings.sandbox.blogOnWorkers).toBe(true);
    expect(siteSettings.sandbox.siteHost).toBe("sandbox-site.peal.social");
    expect(siteSettings.sandbox.docsHost).toBe("sandbox-docs.peal.social");

    expect(siteSettings.production.docsAssistant).toBe(true);
    expect(siteSettings.production.siteMeasurement).toBe(true);
    expect(siteSettings.production.blogOnWorkers).toBe(true);
    expect(siteSettings.production.siteHost).toBe("peal.social");
    expect(siteSettings.production.docsHost).toBe("docs.peal.social");
  });

  it("encodes 32 random hex bytes into EmDash's base64url encryption key format", () => {
    const hex = "00".repeat(32);
    expect(emdashKeyOf(hex)).toBe(`emdash_enc_v1_${"A".repeat(43)}`);
  });
});
