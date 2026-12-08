import { describe, expect, it } from "@effect/vitest";
import { siteSettings } from "../src/Settings.ts";
import { routeSpecsOf } from "../src/Sites.ts";

describe("the Sites stack settings and routes", () => {
  it("routes /pulse/site/* to SitePulse and opts out /blog* and /_emdash* until blog moves to Workers", () => {
    const prodRoutes = routeSpecsOf(siteSettings.production);
    expect(prodRoutes).toStrictEqual([
      { id: "SitePulseSiteRoute", pattern: "peal.social/pulse/site/*", target: "sitePulse" },
      { id: "SitePulseDocsRoute", pattern: "docs.peal.social/pulse/site/*", target: "sitePulse" },
      { id: "BlogRootOptOutRoute", pattern: "peal.social/blog", target: "optOut" },
      { id: "BlogPathsOptOutRoute", pattern: "peal.social/blog/*", target: "optOut" },
      { id: "BlogAdminRootOptOutRoute", pattern: "peal.social/_emdash", target: "optOut" },
      { id: "BlogAdminPathsOptOutRoute", pattern: "peal.social/_emdash/*", target: "optOut" },
      { id: "SiteRoute", pattern: "peal.social/*", target: "site" },
      { id: "DocsRoute", pattern: "docs.peal.social/*", target: "docs" },
    ]);
  });

  it("keeps docs assistant and site measurement off on sandbox and on in production", () => {
    expect(siteSettings.sandbox.docsAssistant).toBe(false);
    expect(siteSettings.sandbox.siteMeasurement).toBe(false);
    expect(siteSettings.sandbox.siteHost).toBe("sandbox-site.peal.social");
    expect(siteSettings.sandbox.docsHost).toBe("sandbox-docs.peal.social");

    expect(siteSettings.production.docsAssistant).toBe(true);
    expect(siteSettings.production.siteMeasurement).toBe(true);
    expect(siteSettings.production.siteHost).toBe("peal.social");
    expect(siteSettings.production.docsHost).toBe("docs.peal.social");
  });
});
