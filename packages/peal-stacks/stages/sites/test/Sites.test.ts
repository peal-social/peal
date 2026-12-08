import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import { siteSettings } from "../src/Settings.ts";
import {
  blogSurfaceEnv,
  docsSurfaceEnv,
  emdashKeyOf,
  routeSpecsOf,
  siteSurfaceEnv,
} from "../src/Sites.ts";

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

  it("wires PostHog measurement, Crisp, and Discord on production surfaces and omits measurement on sandbox", () => {
    const extras = {
      posthogKey: Option.some("phc_syntheticToken123"),
      crispWebsiteId: Option.some("4d7aa8f1-6f97-4c6a-bcd8-79850beab6dc"),
      discordUrl: Option.some("https://discord.gg/VBZ5pPT9ss"),
    };

    expect(siteSurfaceEnv(siteSettings.production, extras)).toStrictEqual({
      SITE_DISCORD_URL: "https://discord.gg/VBZ5pPT9ss",
      SITE_CRISP_WEBSITE_ID: "4d7aa8f1-6f97-4c6a-bcd8-79850beab6dc",
      SITE_POSTHOG_KEY: "phc_syntheticToken123",
      SITE_POSTHOG_HOST: "/pulse/site",
      SITE_POSTHOG_COOKIE_DOMAIN: "peal.social",
      SITE_POSTHOG_ENVIRONMENT: "production",
    });

    expect(docsSurfaceEnv(siteSettings.production, extras)).toStrictEqual({
      DOCS_CRISP_WEBSITE_ID: "4d7aa8f1-6f97-4c6a-bcd8-79850beab6dc",
      DOCS_POSTHOG_KEY: "phc_syntheticToken123",
      DOCS_POSTHOG_HOST: "/pulse/site",
      DOCS_POSTHOG_COOKIE_DOMAIN: "peal.social",
      DOCS_POSTHOG_ENVIRONMENT: "production",
      DOCS_PRIVACY_URL: "https://peal.social/privacy/",
    });

    expect(blogSurfaceEnv(siteSettings.production, extras)).toStrictEqual({
      BLOG_DISCORD_URL: "https://discord.gg/VBZ5pPT9ss",
      BLOG_CRISP_WEBSITE_ID: "4d7aa8f1-6f97-4c6a-bcd8-79850beab6dc",
      BLOG_POSTHOG_KEY: "phc_syntheticToken123",
      BLOG_POSTHOG_HOST: "/pulse/site",
      BLOG_POSTHOG_COOKIE_DOMAIN: "peal.social",
      BLOG_POSTHOG_ENVIRONMENT: "production",
    });

    // Sandbox has siteMeasurement: false, so PostHog vars are omitted even if a key is present.
    expect(siteSurfaceEnv(siteSettings.sandbox, extras)).toStrictEqual({
      SITE_DISCORD_URL: "https://discord.gg/VBZ5pPT9ss",
      SITE_CRISP_WEBSITE_ID: "4d7aa8f1-6f97-4c6a-bcd8-79850beab6dc",
    });
    expect(docsSurfaceEnv(siteSettings.sandbox, extras)).toStrictEqual({
      DOCS_CRISP_WEBSITE_ID: "4d7aa8f1-6f97-4c6a-bcd8-79850beab6dc",
    });
    expect(blogSurfaceEnv(siteSettings.sandbox, extras)).toStrictEqual({
      BLOG_DISCORD_URL: "https://discord.gg/VBZ5pPT9ss",
      BLOG_CRISP_WEBSITE_ID: "4d7aa8f1-6f97-4c6a-bcd8-79850beab6dc",
    });
  });
});
