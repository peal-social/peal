import { describe, expect, it } from "bun:test";

import {
  marketingAdNetworks,
  marketingPlatformSpecs,
  marketingPricingCards,
  planRateCard,
} from "@peal/ui/marketing";

import {
  API_REF_COLLECTION_ID,
  articleId,
  BLOG_ID,
  breadcrumbId,
  buildApiReferenceNode,
  buildBlogPostingNode,
  buildBreadcrumbNode,
  buildFaqNode,
  buildItemListNode,
  buildJsonLdGraph,
  buildOrganizationNode,
  buildSoftwareApplicationNode,
  buildTechArticleNode,
  buildWebPageNode,
  buildWebSiteNode,
  canonicalPageUrl,
  DOCS_COLLECTION_ID,
  faqId,
  itemListId,
  LOGO_ID,
  ORG_ID,
  parseEnglishDateToIso,
  serializeJsonLd,
  SOFTWARE_ID,
  webpageId,
  WEBSITE_ID,
} from "../src/lib/json-ld.ts";
import { legalEntity } from "../src/lib/legal-entity.ts";
import { marketingFaqItems, mcpToolCount } from "../src/lib/marketing-data.ts";

const SITE_ORIGIN = "https://peal.social";

describe("canonicalPageUrl and ID helpers", () => {
  it("preserves trailing slash on root and strips trailing slash, query, and hash on non-root paths", () => {
    expect(canonicalPageUrl("/")).toBe("https://peal.social/");
    expect(canonicalPageUrl("")).toBe("https://peal.social/");
    expect(canonicalPageUrl("/?utm_source=test#hero")).toBe(
      "https://peal.social/"
    );
    expect(canonicalPageUrl("/pricing")).toBe("https://peal.social/pricing");
    expect(canonicalPageUrl("/pricing/")).toBe("https://peal.social/pricing");
    expect(canonicalPageUrl("/pricing///")).toBe("https://peal.social/pricing");
    expect(canonicalPageUrl("/pricing/?plan=pro#plans")).toBe(
      "https://peal.social/pricing"
    );
    expect(canonicalPageUrl("docs/guides/ads/")).toBe(
      "https://peal.social/docs/guides/ads"
    );
    expect(
      canonicalPageUrl("/blog/launch/", "https://staging.peal.social/")
    ).toBe("https://staging.peal.social/blog/launch");
  });

  it("derives deterministic @id anchors consistent with canonical URLs", () => {
    expect(ORG_ID).toBe(`${SITE_ORIGIN}/#organization`);
    expect(LOGO_ID).toBe(`${SITE_ORIGIN}/#logo`);
    expect(WEBSITE_ID).toBe(`${SITE_ORIGIN}/#website`);
    expect(SOFTWARE_ID).toBe(`${SITE_ORIGIN}/#software`);
    expect(BLOG_ID).toBe(`${SITE_ORIGIN}/blog#blog`);
    expect(DOCS_COLLECTION_ID).toBe(`${SITE_ORIGIN}/docs#collection`);
    expect(API_REF_COLLECTION_ID).toBe(
      `${SITE_ORIGIN}/docs/api-reference#collection`
    );

    expect(webpageId("/")).toBe("https://peal.social/#webpage");
    expect(webpageId("https://peal.social/pricing/")).toBe(
      "https://peal.social/pricing#webpage"
    );
    expect(breadcrumbId("/docs/")).toBe("https://peal.social/docs#breadcrumb");
    expect(articleId("/blog/hello/")).toBe(
      "https://peal.social/blog/hello#article"
    );
    expect(faqId("/pricing/")).toBe("https://peal.social/pricing#faq");
    expect(itemListId("/legal/")).toBe("https://peal.social/legal#itemlist");
  });
});

describe("buildOrganizationNode", () => {
  it("grounds every legal, contact, and logo field strictly in legalEntity without fabrication", () => {
    const org = buildOrganizationNode();

    expect(org["@type"]).toBe("Organization");
    expect(org["@id"]).toBe(ORG_ID);
    expect(org.name).toBe(legalEntity.name);
    expect(org.legalName).toBe("Peal");
    expect(org.legalName).not.toBe("Peal SAS");
    expect(org.url).toBe("https://peal.social/");
    expect(org.email).toBe(legalEntity.email);
    expect(org.telephone).toBe(legalEntity.phone);
    expect(org.vatID).toBe(legalEntity.vatNumber.replaceAll(/\s+/gu, ""));
    expect(org.iso6523Code).toBe(
      `0009:${legalEntity.siret.replaceAll(/\s+/gu, "")}`
    );

    expect(org.logo).toStrictEqual({
      "@id": LOGO_ID,
      "@type": "ImageObject",
      caption: legalEntity.name,
      contentUrl: "https://peal.social/apple-touch-icon.png",
      height: 180,
      url: "https://peal.social/apple-touch-icon.png",
      width: 180,
    });
    expect(org.image).toStrictEqual({ "@id": LOGO_ID });

    expect(org.address).toStrictEqual({
      "@type": "PostalAddress",
      addressCountry: "FR",
      addressLocality: "La Garnache",
      postalCode: "85710",
      streetAddress: "15 rue Paul Verlaine",
    });

    expect(org.founder).toStrictEqual({
      "@type": "Person",
      jobTitle: legalEntity.directorRole,
      name: legalEntity.director,
    });
    expect(org.member).toStrictEqual(org.founder);

    expect(org.contactPoint).toHaveLength(3);
    expect(org.contactPoint).toStrictEqual([
      {
        "@type": "ContactPoint",
        availableLanguage: ["en", "fr"],
        contactType: "customer support",
        email: legalEntity.email,
        telephone: legalEntity.phone,
      },
      {
        "@type": "ContactPoint",
        availableLanguage: ["en", "fr"],
        contactType: "legal",
        email: legalEntity.legalEmail,
      },
      {
        "@type": "ContactPoint",
        availableLanguage: ["en", "fr"],
        contactType: "privacy",
        email: legalEntity.privacyEmail,
      },
    ]);

    expect(org.sameAs).toStrictEqual([
      "https://github.com/peal-social",
      "https://github.com/peal-social/peal",
      "https://github.com/peal-social/peal-typescript-sdk",
      "https://github.com/peal-social/peal-python-sdk",
      "https://github.com/peal-social/peal-n8n",
      "https://github.com/peal-social/peal-make",
      "https://github.com/peal-social/peal-zapier",
      "https://www.npmjs.com/package/@peal-social/sdk",
      "https://www.npmjs.com/package/@peal-social/cli",
      "https://pypi.org/project/peal-sdk/",
      "https://discord.gg/VBZ5pPT9ss",
    ]);

    expect("foundingDate" in org).toBe(false);
  });
});

describe("buildWebSiteNode", () => {
  it("emits WebSite linked to Organization with no SearchAction or potentialAction", () => {
    const site = buildWebSiteNode();

    expect(site["@type"]).toBe("WebSite");
    expect(site["@id"]).toBe(WEBSITE_ID);
    expect(site.url).toBe("https://peal.social/");
    expect(site.name).toBe("Peal");
    expect(site.inLanguage).toBe("en");
    expect(site.publisher).toStrictEqual({ "@id": ORG_ID });
    expect("potentialAction" in site).toBe(false);
  });
});

describe("buildSoftwareApplicationNode", () => {
  it("derives USD tier offers strictly from planRateCard and marketingPricingCards with AGPL license and no ratings", () => {
    const app = buildSoftwareApplicationNode({
      includeTierOffers: true,
      softwareVersion: "0.14.0",
    });

    expect(app["@id"]).toBe(SOFTWARE_ID);
    expect(app["@type"]).toStrictEqual([
      "SoftwareApplication",
      "WebApplication",
    ]);
    expect(app.applicationCategory).toBe("BusinessApplication");
    expect(app.applicationSubCategory).toBe(
      "Social Media Management and Paid Ads Control Plane"
    );
    expect(app.operatingSystem).toBe("Web, Linux, macOS, Windows");
    expect(app.softwareVersion).toBe("0.14.0");
    expect(app.license).toBe("https://spdx.org/licenses/AGPL-3.0-only.html");
    expect(app.isAccessibleForFree).toBe(true);
    expect(app.publisher).toStrictEqual({ "@id": ORG_ID });
    expect(app.author).toStrictEqual({ "@id": ORG_ID });
    expect(app.softwareHelp).toStrictEqual({
      "@type": "CreativeWork",
      url: "https://peal.social/docs",
    });
    expect(app.releaseNotes).toBe("https://peal.social/changelog");
    expect(app.downloadUrl).toBe("https://github.com/peal-social/peal");

    expect("aggregateRating" in app).toBe(false);
    expect("review" in app).toBe(false);

    const joinedFeatures = app.featureList.join(" | ");

    for (const spec of marketingPlatformSpecs) {
      expect(joinedFeatures).toContain(spec.label);
    }

    for (const network of marketingAdNetworks) {
      expect(joinedFeatures).toContain(network.label);
    }

    expect(joinedFeatures).toContain(`${String(mcpToolCount)} tools`);

    expect("@type" in app.offers).toBe(false);

    if ("@type" in app.offers) {
      return;
    }

    const tierOffers = app.offers;

    expect(tierOffers).toHaveLength(marketingPricingCards.length);

    for (const [index, card] of marketingPricingCards.entries()) {
      const offer = tierOffers[index];
      const rate = planRateCard[card.tier];
      const expectedPrice = String(rate.monthlyPriceUsdCents / 100);

      expect(offer).toBeDefined();

      if (offer === undefined) {
        continue;
      }

      expect(offer["@type"]).toBe("Offer");
      expect(offer.name).toBe(card.name);
      expect(offer.price).toBe(expectedPrice);
      expect(offer.priceCurrency).toBe("USD");
      expect(offer.availability).toBe("https://schema.org/OnlineOnly");

      if (rate.monthlyPriceUsdCents > 0) {
        expect(offer.priceSpecification).toStrictEqual({
          "@type": "UnitPriceSpecification",
          billingDuration: 1,
          billingIncrement: 1,
          price: expectedPrice,
          priceCurrency: "USD",
          unitCode: "MON",
          valueAddedTaxIncluded: false,
        });
      } else if (card.tier === "free") {
        expect(offer.priceSpecification?.unitCode).toBe("MON");
        expect(offer.priceSpecification?.valueAddedTaxIncluded).toBeUndefined();
      } else {
        expect(offer.category).toBe("self-hosted");
        expect(offer.url).toBe("https://peal.social/docs/self-hosting");
      }
    }
  });

  it("emits AggregateOffer when includeTierOffers is false and omits softwareVersion when blank", () => {
    const app = buildSoftwareApplicationNode({
      includeTierOffers: false,
      softwareVersion: "   ",
    });

    expect("softwareVersion" in app).toBe(false);
    expect("@type" in app.offers).toBe(true);

    if (!("@type" in app.offers)) {
      return;
    }

    expect(app.offers).toStrictEqual({
      "@type": "AggregateOffer",
      availability: "https://schema.org/OnlineOnly",
      highPrice: String(planRateCard.scale.monthlyPriceUsdCents / 100),
      lowPrice: "0",
      offerCount: marketingPricingCards.length,
      priceCurrency: "USD",
      url: "https://peal.social/pricing",
    });
  });
});

describe("buildBlogPostingNode", () => {
  it("types peal-team as Organization and named humans as Person, handles series and omits empty keywords", () => {
    const post = buildBlogPostingNode({
      articleSection: "Engineering",
      authors: [
        {
          id: "peal-team",
          name: "The Peal team",
          role: "Maintainers",
          type: "Organization",
          url: "https://github.com/peal-social/peal",
        },
        {
          id: "maxime",
          name: "Maxime Bourmaud",
          role: "Founder",
          url: "https://peal.social",
        },
      ],
      dateModified: new Date("2026-12-26T10:00:00.000Z"),
      datePublished: new Date("2026-12-20T09:00:00.000Z"),
      description: "How Peal validates social posts before scheduling.",
      headline: "Validating posts for eight networks",
      readingMinutes: 6,
      series: {
        order: 2,
        slug: "publishing-internals",
        title: "Publishing internals",
        url: "/blog/category/engineering/",
      },
      tags: ["   "],
      url: "/blog/validating-posts/",
    });

    expect(post["@type"]).toBe("BlogPosting");
    expect(post["@id"]).toBe(
      "https://peal.social/blog/validating-posts#article"
    );
    expect(post.url).toBe("https://peal.social/blog/validating-posts");
    expect(post.mainEntityOfPage).toStrictEqual({
      "@id": "https://peal.social/blog/validating-posts#webpage",
    });
    expect(post.publisher).toStrictEqual({ "@id": ORG_ID });
    expect(post.image).toBe("https://peal.social/og-default.png");
    expect(post.timeRequired).toBe("PT6M");
    expect(post.inLanguage).toBe("en");
    expect(post.position).toBe(2);
    expect("keywords" in post).toBe(false);

    expect(post.author).toStrictEqual([
      {
        "@type": "Organization",
        name: "The Peal team",
        parentOrganization: { "@id": ORG_ID },
        url: "https://github.com/peal-social/peal",
      },
      {
        "@type": "Person",
        jobTitle: "Founder",
        name: "Maxime Bourmaud",
        url: "https://peal.social",
        worksFor: { "@id": ORG_ID },
      },
    ]);

    expect(post.isPartOf).toStrictEqual([
      { "@id": BLOG_ID },
      {
        "@type": "CreativeWorkSeries",
        name: "Publishing internals",
        url: "https://peal.social/blog/category/engineering",
      },
    ]);
  });

  it("treats peal-team as Organization even when type is omitted and includes non-empty keywords and custom ogImage", () => {
    const post = buildBlogPostingNode({
      articleSection: "Releases",
      authors: [{ id: "peal-team", name: "The Peal team" }],
      datePublished: "2026-12-25",
      description: "Release notes.",
      headline: "Peal 0.14",
      ogImage: "/images/release-014.png",
      tags: ["mcp", "ads"],
      url: "/blog/peal-0-14",
    });

    expect(post.author[0]?.["@type"]).toBe("Organization");
    expect(post.image).toBe("https://peal.social/images/release-014.png");
    expect(post.keywords).toStrictEqual(["mcp", "ads"]);
    expect(post.dateModified).toBe("2026-12-25");
    expect(post.isPartOf).toStrictEqual({ "@id": BLOG_ID });
  });
});

describe("buildTechArticleNode, buildApiReferenceNode, buildWebPageNode, buildFaqNode, and buildItemListNode", () => {
  it("builds BreadcrumbList with canonical URLs and includes the final item URL when href is omitted", () => {
    expect(buildBreadcrumbNode([], "/docs")).toBeNull();

    const crumbs = buildBreadcrumbNode(
      [
        { href: "/", label: "Home" },
        { href: "/docs/", label: "Docs" },
        { label: "Quickstart" },
      ],
      "/docs/quickstart/"
    );

    expect(crumbs).toStrictEqual({
      "@id": "https://peal.social/docs/quickstart#breadcrumb",
      "@type": "BreadcrumbList",
      itemListElement: [
        {
          "@type": "ListItem",
          item: "https://peal.social/",
          name: "Home",
          position: 1,
        },
        {
          "@type": "ListItem",
          item: "https://peal.social/docs",
          name: "Docs",
          position: 2,
        },
        {
          "@type": "ListItem",
          item: "https://peal.social/docs/quickstart",
          name: "Quickstart",
          position: 3,
        },
      ],
    });
  });

  it("builds FAQPage verbatim from visible items and returns null when empty", () => {
    expect(buildFaqNode([], "/pricing")).toBeNull();

    const faq = buildFaqNode(marketingFaqItems, "/pricing/");

    expect(faq).not.toBeNull();

    if (faq === null) {
      return;
    }

    expect(faq["@id"]).toBe("https://peal.social/pricing#faq");
    expect(faq["@type"]).toBe("FAQPage");
    expect(faq.isPartOf).toStrictEqual({
      "@id": "https://peal.social/pricing#webpage",
    });
    expect(faq.mainEntity).toHaveLength(marketingFaqItems.length);
    expect(faq.mainEntity[0]).toStrictEqual({
      "@type": "Question",
      acceptedAnswer: {
        "@type": "Answer",
        text: marketingFaqItems[0]?.answer ?? "",
      },
      name: marketingFaqItems[0]?.question ?? "",
    });
  });

  it("builds TechArticle, APIReference, WebPage, and ItemList nodes with valid @id links", () => {
    const tech = buildTechArticleNode({
      articleSection: "Developers",
      datePublished: "2026-12-20",
      description: "Authenticate API requests.",
      headline: "Authentication",
      keywords: ["api-key", "bearer"],
      softwareVersion: "0.14.0",
      url: "/docs/developers/authentication/",
    });

    expect(tech["@type"]).toBe("TechArticle");
    expect(tech.isPartOf).toStrictEqual({ "@id": DOCS_COLLECTION_ID });
    expect(tech.about).toStrictEqual({ "@id": SOFTWARE_ID });
    expect(tech.version).toBe("0.14.0");

    const apiRef = buildApiReferenceNode({
      description: "Stream workspace events over SSE.",
      endpointPath: "/v1/events",
      groupLabel: "Events",
      headline: "Watch workspace events",
      httpMethod: "SSE",
      scope: "workspace:read",
      url: "/docs/api-reference/events/watch/",
    });

    expect(apiRef["@type"]).toBe("APIReference");
    expect(apiRef.programmingModel).toBe("SSE");
    expect(apiRef.alternateName).toBe("SSE /v1/events");
    expect(apiRef.isPartOf).toStrictEqual({ "@id": API_REF_COLLECTION_ID });
    expect(apiRef.keywords).toStrictEqual(["SSE", "Events", "workspace:read"]);

    const itemList = buildItemListNode(
      [
        {
          description: "Publisher details",
          name: "Legal notice",
          url: "/legal/legal-notice/",
        },
        { name: "Privacy policy", url: "/legal/privacy-policy" },
      ],
      "/legal/",
      "Legal documents"
    );

    expect(buildItemListNode([], "/legal", "Empty")).toBeNull();
    expect(itemList).toStrictEqual({
      "@id": "https://peal.social/legal#itemlist",
      "@type": "ItemList",
      itemListElement: [
        {
          "@type": "ListItem",
          description: "Publisher details",
          name: "Legal notice",
          position: 1,
          url: "https://peal.social/legal/legal-notice",
        },
        {
          "@type": "ListItem",
          name: "Privacy policy",
          position: 2,
          url: "https://peal.social/legal/privacy-policy",
        },
      ],
      name: "Legal documents",
      numberOfItems: 2,
    });

    const page = buildWebPageNode({
      breadcrumbId: breadcrumbId("/legal"),
      dateModified: "2026-12-25",
      description: "Peal legal documents.",
      mainEntityId: itemListId("/legal"),
      name: "Legal",
      pageType: "CollectionPage",
      primaryImageUrl: "/og-default.png",
      url: "/legal/",
    });

    expect(page).toStrictEqual({
      "@id": "https://peal.social/legal#webpage",
      "@type": "CollectionPage",
      breadcrumb: { "@id": "https://peal.social/legal#breadcrumb" },
      dateModified: "2026-12-25",
      description: "Peal legal documents.",
      inLanguage: "en",
      isPartOf: { "@id": WEBSITE_ID },
      mainEntity: { "@id": "https://peal.social/legal#itemlist" },
      name: "Legal",
      primaryImageOfPage: {
        "@type": "ImageObject",
        url: "https://peal.social/og-default.png",
      },
      url: "https://peal.social/legal",
    });
  });
});

describe("buildJsonLdGraph and serializeJsonLd", () => {
  it("deduplicates nodes by @id, drops null/undefined entries, and resolves internal references", () => {
    const org = buildOrganizationNode();
    const site = buildWebSiteNode();

    const software = buildSoftwareApplicationNode({
      softwareVersion: "0.14.0",
    });

    const breadcrumbs = buildBreadcrumbNode(
      [{ href: "/", label: "Home" }, { label: "Pricing" }],
      "/pricing"
    );

    const faq = buildFaqNode(marketingFaqItems, "/pricing");

    const page = buildWebPageNode({
      breadcrumbId: breadcrumbs?.["@id"],
      description: "One price per workspace.",
      mainEntityId: SOFTWARE_ID,
      name: "Pricing",
      url: "/pricing",
    });

    const graph = buildJsonLdGraph([
      org,
      site,
      org,
      null,
      undefined,
      software,
      page,
      breadcrumbs,
      faq,
      page,
    ]);

    expect(graph["@context"]).toBe("https://schema.org");
    expect(graph["@graph"]).toHaveLength(6);

    const ids = new Set(graph["@graph"].map((node) => node["@id"]));

    expect(ids.size).toBe(6);
    expect(ids.has(ORG_ID)).toBe(true);
    expect(ids.has(WEBSITE_ID)).toBe(true);
    expect(ids.has(SOFTWARE_ID)).toBe(true);
    expect(ids.has(webpageId("/pricing"))).toBe(true);
    expect(ids.has(breadcrumbId("/pricing"))).toBe(true);
    expect(ids.has(faqId("/pricing"))).toBe(true);

    // Every internal @id reference on the pricing WebPage resolves to a node in @graph.
    expect(ids.has(page.isPartOf["@id"])).toBe(true);
    expect(ids.has(page.mainEntity?.["@id"] ?? "")).toBe(true);
    expect(ids.has(page.breadcrumb?.["@id"] ?? "")).toBe(true);
    expect(ids.has(site.publisher["@id"])).toBe(true);
    expect(ids.has(software.publisher["@id"])).toBe(true);
  });

  it("escapes </script>, <, >, &, U+2028, and U+2029 safely while round-tripping through JSON.parse", () => {
    const dangerousText =
      'Close </script><script>alert("x&y")</script>\u2028line\u2029sep';

    const page = buildWebPageNode({
      description: dangerousText,
      name: "Escape test",
      url: "/escape",
    });

    const graph = buildJsonLdGraph([page]);
    const serialized = serializeJsonLd(graph);

    expect(serialized).not.toContain("</script>");
    expect(serialized).not.toContain("<");
    expect(serialized).not.toContain(">");
    expect(serialized).not.toContain("&");
    expect(serialized).not.toContain("\u2028");
    expect(serialized).not.toContain("\u2029");
    expect(serialized).toContain("\\u003c/script\\u003e");
    expect(serialized).toContain("\\u0026");
    expect(serialized).toContain("\\u2028");
    expect(serialized).toContain("\\u2029");

    const parsed: unknown = JSON.parse(serialized);

    expect(parsed).toStrictEqual(graph);
  });
});

describe("parseEnglishDateToIso", () => {
  it("parses valid English calendar dates used on legal pages", () => {
    expect(parseEnglishDateToIso("December 25, 2026")).toBe("2026-12-25");
    expect(parseEnglishDateToIso("December 23, 2026")).toBe("2026-12-23");
    expect(parseEnglishDateToIso("January 5, 2027")).toBe("2027-01-05");
    expect(parseEnglishDateToIso("  Dec 15, 2026  ")).toBe("2026-12-15");
    expect(parseEnglishDateToIso("Feb 29, 2028")).toBe("2028-02-29");
  });

  it("returns undefined for non-dates and impossible calendar dates", () => {
    expect(parseEnglishDateToIso("February 30, 2026")).toBeUndefined();
    expect(parseEnglishDateToIso("February 29, 2026")).toBeUndefined();
    expect(parseEnglishDateToIso("December 0, 2026")).toBeUndefined();
    expect(parseEnglishDateToIso("Smarch 13, 2026")).toBeUndefined();
    expect(
      parseEnglishDateToIso("Last updated: December 25, 2026")
    ).toBeUndefined();
    expect(parseEnglishDateToIso("")).toBeUndefined();
  });
});
