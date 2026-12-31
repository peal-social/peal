import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { stripNonMarkup } from "../scripts/check-site-links.ts";
import {
  consumerMediator,
  hostingProviders,
  legalEntity,
} from "../src/lib/legal-entity.ts";

const siteRoot = path.resolve(import.meta.dirname, "..");
const repoRoot = path.resolve(siteRoot, "../..");

const stripWhitespace = (value: string): string =>
  value.replaceAll(/\s+/gu, "");

const passesLuhn = (digits: string): boolean => {
  if (!/^\d+$/u.test(digits)) {
    return false;
  }

  let sum = 0;

  for (let offset = 0; offset < digits.length; offset += 1) {
    const rawDigit = Number(digits.at(digits.length - 1 - offset));
    const doubled = offset % 2 === 1 ? rawDigit * 2 : rawDigit;

    sum += doubled > 9 ? doubled - 9 : doubled;
  }

  return sum % 10 === 0;
};

const HTML_ENTITY_RE = /&(?:amp|apos|quot|#39|#x27|ldquo|rdquo|nbsp|lt|gt);/gu;

const HTML_ENTITY_MAP: ReadonlyMap<string, string> = new Map([
  ["&#39;", "'"],
  ["&#x27;", "'"],
  ["&amp;", "&"],
  ["&apos;", "'"],
  ["&gt;", ">"],
  ["&ldquo;", "\u201C"],
  ["&lt;", "<"],
  ["&nbsp;", " "],
  ["&quot;", '"'],
  ["&rdquo;", "\u201D"],
]);

const normalizeHtmlText = (html: string): string =>
  stripNonMarkup(html)
    .replaceAll(/<[^>]+>/gu, " ")
    .replaceAll(
      HTML_ENTITY_RE,
      (entity) => HTML_ENTITY_MAP.get(entity) ?? entity
    )
    .replaceAll(/\s+/gu, " ")
    .trim();

const readRepo = (relPath: string): string =>
  readFileSync(path.join(repoRoot, relPath), "utf-8");

describe("@peal/site legal operator identity", () => {
  it("keeps SIREN, SIRET, VAT number, and entity identity mutually consistent", () => {
    const siren = stripWhitespace(legalEntity.siren);
    const siret = stripWhitespace(legalEntity.siret);
    const vat = stripWhitespace(legalEntity.vatNumber);

    expect(legalEntity.name).toBe("Peal");
    expect(`tel:${stripWhitespace(legalEntity.phone)}`).toBe(
      legalEntity.phoneHref
    );

    expect(siren).toMatch(/^\d{9}$/u);
    expect(passesLuhn(siren)).toBe(true);
    expect(
      passesLuhn(
        `${siren.slice(0, -1)}${String((Number(siren.at(-1)) + 1) % 10)}`
      )
    ).toBe(false);

    expect(siret).toMatch(/^\d{14}$/u);
    expect(siret.startsWith(siren)).toBe(true);
    expect(passesLuhn(siret)).toBe(true);

    const vatMatch = /^FR(?<key>\d{2})(?<siren>\d{9})$/u.exec(vat);

    expect(vatMatch).not.toBeNull();
    expect(vatMatch?.groups?.["siren"]).toBe(siren);

    const expectedVatKey = (12 + 3 * (Number(siren) % 97)) % 97;

    expect(Number(vatMatch?.groups?.["key"])).toBe(expectedVatKey);
  });

  it("names the operator on every legal page that requires it", () => {
    if (!existsSync(path.join(siteRoot, "dist/index.html"))) {
      return;
    }

    const pages = [
      "dist/legal/legal-notice/index.html",
      "dist/legal/privacy-policy/index.html",
      "dist/legal/terms-of-service/index.html",
      "dist/legal/dpa/index.html",
      "dist/legal/cookie-policy/index.html",
      "dist/legal/data-deletion/index.html",
    ] as const;

    for (const relPath of pages) {
      const html = readFileSync(path.join(siteRoot, relPath), "utf-8");
      const text = normalizeHtmlText(html);

      expect(text, relPath).toContain(legalEntity.name);
      expect(text, relPath).toContain(legalEntity.registeredOffice);
      expect(text, relPath).toContain(legalEntity.siret);
      expect(text, relPath).toContain(legalEntity.vatNumber);
      expect(text, relPath).toContain(legalEntity.phone);
      expect(text, relPath).not.toMatch(/Peal SAS/iu);
    }
  });

  it("identifies the Peal app and defines we, us, and our in the opening section of Terms and Privacy Policy", () => {
    if (!existsSync(path.join(siteRoot, "dist/index.html"))) {
      return;
    }

    const docs = [
      {
        endHeading: "Who We Are",
        relPath: "dist/legal/terms-of-service/index.html",
        startHeading: "Acceptance of Terms",
      },
      {
        endHeading: "Who Is Responsible",
        relPath: "dist/legal/privacy-policy/index.html",
        startHeading: "Introduction",
      },
    ] as const;

    for (const doc of docs) {
      const html = readFileSync(path.join(siteRoot, doc.relPath), "utf-8");
      // The section list beside the document repeats every heading, so only the prose counts.
      const prose = html.slice(html.indexOf("editorial-prose"));
      const text = normalizeHtmlText(prose);
      const startIndex = text.indexOf(doc.startHeading);
      const endIndex = text.indexOf(doc.endHeading);

      expect(startIndex, doc.relPath).toBeGreaterThan(-1);
      expect(endIndex, doc.relPath).toBeGreaterThan(startIndex);

      const opening = text.slice(startIndex, endIndex);

      expect(opening, doc.relPath).toContain("Peal application");
      expect(opening, doc.relPath).toMatch(/["\u201C]we,?[\u201D"]/iu);
      expect(opening, doc.relPath).toMatch(/["\u201C]us,?[\u201D"]/iu);
      expect(opening, doc.relPath).toMatch(/["\u201C]our,?[\u201D"]/iu);
      expect(opening, doc.relPath).toContain(legalEntity.name);
      expect(opening, doc.relPath).toContain(legalEntity.registeredOffice);
      expect(opening, doc.relPath).toContain(legalEntity.siren);
    }
  });

  it("covers publisher, hosting, and consumer mediation duties on the legal notice", () => {
    if (!existsSync(path.join(siteRoot, "dist/index.html"))) {
      return;
    }

    const noticeHtml = readFileSync(
      path.join(siteRoot, "dist/legal/legal-notice/index.html"),
      "utf-8"
    );

    const noticeText = normalizeHtmlText(noticeHtml);

    expect(noticeText).toContain("Article 1-1");
    expect(noticeText).not.toContain("Article 6 III");
    expect(noticeText).toContain(legalEntity.director);
    expect(noticeText).toContain(legalEntity.directorRole);
    expect(noticeText).toContain(legalEntity.shareCapital);
    expect(noticeText).toContain(legalEntity.siren);
    expect(noticeText).toContain(legalEntity.registry);
    expect(noticeText).toContain(legalEntity.activityCode);

    for (const host of [
      hostingProviders.planetscale,
      hostingProviders.cloudflare,
      hostingProviders.hetzner,
    ]) {
      expect(noticeText).toContain(host.name);
      expect(noticeText).toContain(host.address);
      expect(noticeText).toContain(host.phone);
    }

    expect(noticeText).toContain("media.peal.social");
    expect(noticeText).toContain("status.peal.social");
    expect(noticeText).toContain("Digital Services Act");
    expect(noticeText).toContain("Article 11");
    expect(noticeText).toContain("Article 12");
    expect(noticeText).toContain("Article 16");
    expect(noticeText).toContain("French and English");
    expect(noticeText).toContain("/review/:token");
    expect(noticeHtml).toContain(`href="mailto:${legalEntity.legalEmail}"`);

    expect(noticeText).toContain(consumerMediator.name);
    expect(noticeText).toContain(consumerMediator.membership);
    expect(noticeText).toContain(consumerMediator.address);
    expect(noticeText).toContain(consumerMediator.email);

    expect(noticeHtml).toContain(`href="${legalEntity.phoneHref}"`);
    expect(noticeHtml).toContain(`href="mailto:${legalEntity.email}"`);
    expect(noticeHtml).toContain(`href="mailto:${legalEntity.privacyEmail}"`);
    expect(noticeHtml).toContain(`href="mailto:${consumerMediator.email}"`);
    expect(noticeHtml).toContain(`href="${consumerMediator.url}"`);

    const termsHtml = readFileSync(
      path.join(siteRoot, "dist/legal/terms-of-service/index.html"),
      "utf-8"
    );

    const termsText = normalizeHtmlText(termsHtml);

    expect(termsText).toContain(consumerMediator.name);
    expect(termsText).toContain(consumerMediator.membership);
    expect(termsText).toContain(consumerMediator.email);
    expect(termsHtml).toContain(`href="${consumerMediator.url}"`);
  });

  it("keeps legal notice hosting statements aligned with the Alchemy stacks", () => {
    const noticeSource = readFileSync(
      path.join(siteRoot, "src/pages/legal/legal-notice.astro"),
      "utf-8"
    );

    const euConfigSource = readFileSync(
      path.join(repoRoot, "packages/stacks/src/eu-config.ts"),
      "utf-8"
    );

    const siteStackSource = readFileSync(
      path.join(repoRoot, "packages/stacks/src/site.stack.ts"),
      "utf-8"
    );

    expect(noticeSource).toContain("European Union jurisdiction");
    expect(euConfigSource).toContain('cloudflareJurisdiction: "eu"');
    expect(siteStackSource).toContain("Cloudflare.Website");
  });

  it("describes cancellation and withdrawal exactly as the product performs them", () => {
    const terms = normalizeHtmlText(
      readRepo("packages/site/src/pages/legal/terms-of-service.astro")
    );

    const sectionText = (from: string, to: string): string =>
      terms.slice(terms.lastIndexOf(from), terms.lastIndexOf(to));

    const cancellation = sectionText(
      "Cancelling a Paid Plan",
      "14-Day Right of Withdrawal"
    );

    const withdrawal = sectionText(
      "14-Day Right of Withdrawal",
      "Connected Platform Rules"
    );

    // The button labels quoted to the reader are the ones the app renders.
    const billingView = readRepo(
      "packages/app/src/features/settings/WorkspaceSettingsViews.ts"
    );

    const modals = readRepo("packages/app/src/features/modals/AppModals.ts");

    expect(cancellation).toContain("Cancel plan");
    expect(billingView).toContain('children: ["Cancel plan"]');
    expect(cancellation).toContain("Confirm cancellation");
    expect(modals).toContain('children: ["Confirm cancellation"]');

    // Checkout never collects an express request to start during the 14 days, so
    // Article L221-25 leaves no amount to keep: the terms must promise a full refund.
    const billingRoutes = readRepo("packages/server/src/http/BillingRoutes.ts");

    expect(billingRoutes).not.toMatch(/consent_collection|custom_text/u);
    expect(withdrawal).toContain("refund everything you paid");
    expect(withdrawal).not.toMatch(/in proportion|pro[- ]rata/iu);

    // Online 14-day right-of-withdrawal function (French Consumer Code, Art. L221-21 & D221-5)
    expect(billingRoutes).toContain("/api/billing/:workspaceId/withdraw");
    expect(billingView).toContain('children: ["Withdraw from contract here"]');
    expect(modals).toContain('children: ["Confirm withdrawal"]');
    expect(withdrawal).toContain("Withdraw from contract here");
    expect(withdrawal).toContain("Confirm withdrawal");
    expect(withdrawal).toContain("timestamped acknowledgment");
    expect(withdrawal).toContain("{legalEntity.email}");
    expect(withdrawal).toContain("{legalEntity.registeredOffice}");

    // Affirmative clickwrap contract formation (French Code civil Art. 1119 & 1127-2, Art. L221-14)
    const authViews = readRepo("packages/app/src/features/auth/AuthViews.ts");
    expect(terms).not.toContain("By accessing peal.social or using Peal");
    expect(terms).toContain(
      "When you create a Peal Cloud account or subscribe to a paid plan, you accept these Terms of Service"
    );
    expect(authViews).not.toContain("By using Peal, you agree");
    expect(authViews).toContain("https://peal.social/legal/terms-of-service");
    expect(authViews).toContain("https://peal.social/legal/privacy-policy");
    expect(modals).toContain('children: ["Continue to payment"]');
    expect(modals).toContain("https://peal.social/legal/terms-of-service");
    expect(modals).toContain("https://peal.social/legal/privacy-policy");
  });

  it("makes the legal notice reachable from the homepage footer, legal hub, sitemap, llms.txt, and search index", () => {
    if (!existsSync(path.join(siteRoot, "dist/index.html"))) {
      return;
    }

    const indexHtml = readFileSync(
      path.join(siteRoot, "dist/index.html"),
      "utf-8"
    );

    const footerMatch = /<footer\b[\s\S]*?<\/footer>/u.exec(indexHtml);

    expect(footerMatch).not.toBeNull();
    expect(footerMatch?.[0] ?? "").toContain('href="/legal/legal-notice"');

    const legalHubHtml = readFileSync(
      path.join(siteRoot, "dist/legal/index.html"),
      "utf-8"
    );

    expect(legalHubHtml).toContain('href="/legal/legal-notice"');

    const sitemapXml = readFileSync(
      path.join(siteRoot, "dist/sitemap-0.xml"),
      "utf-8"
    );

    expect(sitemapXml).toContain(
      "<loc>https://peal.social/legal/legal-notice</loc>"
    );

    const llmsTxt = readFileSync(path.join(siteRoot, "dist/llms.txt"), "utf-8");

    expect(llmsTxt).toContain("https://peal.social/legal/legal-notice");

    const searchIndexRaw = readFileSync(
      path.join(siteRoot, "dist/search-index.json"),
      "utf-8"
    );

    expect(searchIndexRaw).toContain('"/legal/legal-notice"');
  });

  it("discloses all connected platforms, data-use limits, and revocation paths across legal pages", () => {
    const privacy = readRepo(
      "packages/site/src/pages/legal/privacy-policy.astro"
    );

    const terms = readRepo(
      "packages/site/src/pages/legal/terms-of-service.astro"
    );

    const deletion = readRepo(
      "packages/site/src/pages/legal/data-deletion.astro"
    );

    // Privacy Policy covers every supported platform, GDPR Art. 13 duties & truthful disclosures
    expect(privacy).toContain("Instagram");
    expect(privacy).toContain("Threads");
    expect(privacy).toContain("Meta Ads");
    expect(privacy).not.toContain("business_management");
    expect(privacy).toContain("TikTok");
    expect(privacy).not.toContain("avatar, and username");
    expect(privacy).toContain("including videos not published through Peal");
    expect(privacy).toContain("/v2/oauth/revoke/");
    expect(privacy).not.toContain("live edit");
    expect(privacy).toContain("LinkedIn");
    expect(privacy).toContain("X API");
    expect(privacy).toContain("X Ads API v12");
    expect(privacy).toContain("app-level Read and Write");
    expect(privacy).not.toContain("<code>ads.read</code>");
    expect(privacy).toContain("Bluesky");
    expect(privacy).toContain("GitHub");
    expect(privacy).toContain("https://myaccount.google.com/permissions");
    expect(privacy).toContain("Purposes &amp; GDPR Legal Bases");
    expect(privacy).toContain("International Data Transfers");
    expect(privacy).toContain('{ id: "legal-bases"');
    expect(privacy).toContain('{ id: "international-transfers"');
    expect(privacy).toContain("object to");
    expect(privacy).toContain("data portability");
    expect(privacy).toContain("Connected social and ad account");
    expect(privacy).toMatch(/GDPR Article\s+28/u);
    expect(privacy).toContain("Data Processing Agreement (DPA)");
    expect(privacy).toContain("media.peal.social");
    expect(privacy).toContain("status.peal.social");
    expect(privacy).toContain("Hetzner Online GmbH");
    expect(privacy).toContain("independent data controller");
    expect(privacy).toContain("Art. 13(1)(d)");
    expect(privacy).toContain("Art. 13(2)(e)");
    expect(privacy).toContain("Art. 13(2)(f)");
    expect(privacy).toContain("Article 22");
    expect(privacy).toContain("Art. 14");
    expect(privacy).toContain("Article 13(1)(f)");
    expect(privacy).toContain("Article 33");
    expect(privacy).toContain("Article 34");
    expect(privacy).toMatch(/72\s+hours/u);

    const security = readRepo("packages/site/src/pages/legal/security.astro");

    expect(security).toContain("X Ads");
    expect(security).toContain("GDPR Article 33");
    expect(security).toContain("GDPR Article 34");
    expect(security).toContain("72 hours");
    expect(security).toContain(
      "https://github.com/peal-social/peal/security/advisories/new"
    );

    const securityMd = readRepo("SECURITY.md");

    expect(securityMd).not.toContain(".env.example");

    // Terms of Service links upstream platform terms without YouTube edit contradictions
    expect(terms).toContain("https://www.youtube.com/t/terms");
    expect(terms).toContain("https://myaccount.google.com/permissions");
    expect(terms).not.toContain("scheduled publish, or edit");
    expect(terms).toContain("X Ads");
    expect(terms).toContain("Meta, Google, TikTok, or X");
    expect(terms).toContain(
      "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en"
    );
    expect(terms).toContain("https://www.tiktok.com/legal/bc-policy");

    // Data Deletion explains upstream revocation for non-Meta platforms too
    expect(deletion).toContain("https://myaccount.google.com/permissions");
    expect(deletion).toContain("https://bsky.app/settings/app-passwords");
    expect(deletion).toContain("TikTok");
    expect(deletion).toContain("LinkedIn");
    expect(deletion).toContain("X Ads");
    expect(deletion).toContain("GitHub");
  });

  it("includes mandatory French B2B CGV, Art. D211-4 box, EU Data Act switching, DSA Art. 14, CPC Art. 48, Link Buyer Terms, and footer cancel link", () => {
    const termsSource = readRepo(
      "packages/site/src/pages/legal/terms-of-service.astro"
    );

    const termsText = normalizeHtmlText(termsSource);

    // French Commercial Code Art. L441-1, L441-10, D441-5
    expect(termsText).toContain("L441-10");
    expect(termsText).toContain("D441-5");
    expect(termsText).toContain("€40");
    expect(termsText).toContain("40 euros");
    expect(termsText).toContain("10 percentage points");
    expect(termsText).toContain("early payment");

    // French Consumer Code Art. D211-4 statutory conformity box for continuously supplied digital services
    expect(termsSource).toContain('data-statutory-box="art-d211-4"');
    expect(termsText).toContain("Article D211-4");
    expect(termsText).toContain("L224-25-12");
    expect(termsText).toContain("1641");

    // EU Data Act Ch. VI (Reg. 2023/2854, Arts. 25-29) & $0 switching fees
    expect(termsText).toContain("2023/2854");
    expect(termsText).toContain("30 calendar days");
    expect(termsText).toContain("$0 in switching, export, or data-egress fees");

    // EU DSA Art. 14 & Art. 17 + EU AI Act Art. 50(4)
    expect(termsText).toContain("Digital Services Act");
    expect(termsText).toContain("statement of reasons");
    expect(termsSource).toContain('href="/legal/legal-notice"');
    expect(termsText).toContain("50(4)");
    expect(termsText).toContain("aiGenerated");
    expect(termsText).toContain("containsSyntheticMedia");
    expect(termsText).toContain("madeWithAi");

    // Narrow revocable User Content license (French CPI Art. L122-4) & minimum age
    expect(termsText).toContain("media.peal.social");
    expect(termsText).toContain("non-exclusive");
    expect(termsText).toContain("revocable");
    expect(termsText).toContain("15 years old");
    expect(termsText).toContain("18 years old");

    // Conspicuous CPC Art. 48 commercial-court clause limited to merchants
    expect(termsSource).toContain('data-jurisdiction-clause="cpc-art-48"');
    expect(termsText).toContain("Article 48");
    expect(termsText).toContain("commerçant");
    expect(termsText).toContain("Tribunal de commerce de La Roche-sur-Yon");

    // Link Buyer Terms & Stripe Managed Payments alignment
    expect(termsSource).toContain('href="https://link.com/terms"');
    expect(termsSource).toContain(
      'href="https://support.link.com/questions/requesting-a-refund-for-a-sold-through-link-payment"'
    );

    // Permanent footer "Cancel subscription" link (Art. D215-1)
    const footerSource = readRepo(
      "packages/site/src/components/site-footer.astro"
    );

    expect(footerSource).toContain("/legal/terms-of-service#cancellation");
    expect(footerSource).toContain("Cancel subscription");

    if (existsSync(path.join(siteRoot, "dist/index.html"))) {
      const builtIndexHtml = readFileSync(
        path.join(siteRoot, "dist/index.html"),
        "utf-8"
      );

      const builtFooter = /<footer\b[\s\S]*?<\/footer>/u.exec(builtIndexHtml);

      expect(builtFooter?.[0] ?? "").toContain(
        'href="/legal/terms-of-service#cancellation"'
      );
      expect(builtFooter?.[0] ?? "").toContain("Cancel subscription");
    }
  });

  it("publishes a GDPR Article 28 DPA with all mandatory clauses, truthful architecture details, and full site reachability", () => {
    const dpaSource = readRepo("packages/site/src/pages/legal/dpa.astro");
    const dpaText = normalizeHtmlText(dpaSource);

    // Every mandatory GDPR Art. 28(3)(a)-(h), Art. 28(2)/(4), Art. 32, Art. 33, and Ch. V clause
    for (const token of [
      "Article 28(3)(a)",
      "Article 28(3)(b)",
      "Article 28(3)(c)",
      "Article 28(2)",
      "28(3)(d)",
      "28(4)",
      "Article 28(3)(e)",
      "Article 28(3)(f)",
      "Article 28(3)(g)",
      "Article 28(3)(h)",
      "Article 32",
      "GDPR Article 33",
      "GDPR Chapter V",
      "Implementing Decision (EU) 2021/914",
      "48 hours",
      "72-hour",
      "30 days",
      "5-day lifecycle",
      "4-day immutable object lock",
      "every 12 hours",
      "point-in-time recovery",
      "2 days",
      "eu-central-1",
      "Cloudflare Containers",
      "AES-256-GCM",
      "PEAL_ENCRYPTION_KEY",
      "HumanSessionRequired",
      "media.peal.social",
      "80-bit",
      "PlanetScale, Inc.",
      "Cloudflare, Inc.",
      "Axiom EU",
      "Resend, Inc.",
      "PostHog EU",
      "Hetzner Online GmbH",
      "Sold through Link, LLC",
      "legal@peal.social",
      "French law",
    ]) {
      expect(dpaText, token).toContain(token);
    }

    // PlanetScale's own backups also hold synced analytics, so every page that describes
    // backups has to disclose them next to the encrypted exports in R2.
    for (const page of ["dpa", "privacy-policy", "security"]) {
      const text = normalizeHtmlText(
        readRepo(`packages/site/src/pages/legal/${page}.astro`)
      );

      expect(text, page).toContain("every 12 hours");
      expect(text, page).toContain("point-in-time recovery");
      expect(text, page).toContain("2 days");
      expect(text, page).toContain("every 6 hours");
    }

    if (!existsSync(path.join(siteRoot, "dist/index.html"))) {
      return;
    }

    const indexHtml = readFileSync(
      path.join(siteRoot, "dist/index.html"),
      "utf-8"
    );

    const footerMatch = /<footer\b[\s\S]*?<\/footer>/u.exec(indexHtml);

    expect(footerMatch).not.toBeNull();
    expect(footerMatch?.[0] ?? "").toContain('href="/legal/dpa"');

    const legalHubHtml = readFileSync(
      path.join(siteRoot, "dist/legal/index.html"),
      "utf-8"
    );

    expect(legalHubHtml).toContain('href="/legal/dpa"');

    const sitemapXml = readFileSync(
      path.join(siteRoot, "dist/sitemap-0.xml"),
      "utf-8"
    );

    expect(sitemapXml).toContain("<loc>https://peal.social/legal/dpa</loc>");

    const llmsTxt = readFileSync(path.join(siteRoot, "dist/llms.txt"), "utf-8");

    expect(llmsTxt).toContain("https://peal.social/legal/dpa");

    const searchIndexRaw = readFileSync(
      path.join(siteRoot, "dist/search-index.json"),
      "utf-8"
    );

    expect(searchIndexRaw).toContain('"/legal/dpa"');
  });

  it("discloses French Art. 85 post-mortem directives, UK GDPR/ICO, CCPA/CPRA, qualified youtube.force-ssl, pricing VAT calculation, and canonical Link refund URL", () => {
    const privacyRaw = readRepo(
      "packages/site/src/pages/legal/privacy-policy.astro"
    );

    const privacy = normalizeHtmlText(privacyRaw);

    const termsRaw = readRepo(
      "packages/site/src/pages/legal/terms-of-service.astro"
    );

    const pricing = readRepo(
      "packages/site/src/pages/pricing.astro"
    ).replaceAll(/\s+/gu, " ");

    const serverConfig = readRepo("packages/server/src/config/ServerConfig.ts");

    // French Data Protection Act Art. 85 post-mortem directives
    expect(privacy).toContain("Article 85 of the French Data Protection Act");
    expect(privacy).toContain("Loi Informatique et Libert");
    expect(privacy).toContain(
      "general or specific directives on the retention, erasure, and communication of your personal data after your death"
    );

    // UK GDPR and ICO complaint right
    expect(privacy).toContain("UK GDPR");
    expect(privacy).toContain("Data Protection Act 2018");
    expect(privacyRaw).toContain('href="https://ico.org.uk"');

    // CCPA / CPRA rights, no sale/sharing, GPC, and non-discrimination
    expect(privacy).toContain("CCPA/CPRA");
    expect(privacy).toContain("right to know");
    expect(privacy).toContain("correct inaccurate personal information");
    expect(privacy).toContain("delete their personal information");
    expect(privacy).toContain("do not sell personal information");
    expect(privacy).toContain("cross-context behavioral advertising");
    expect(privacy).toContain("Global Privacy Control (GPC)");
    expect(privacy).toContain("will not discriminate against you");

    // youtube.force-ssl is qualified to match ServerConfig default (false)
    expect(serverConfig).toMatch(
      /Config\.Boolean\("YOUTUBE_FIRST_COMMENT_ENABLED"\)\.pipe\(\s*Config\.withDefault\(false\)/u
    );
    expect(privacy).toContain("youtube.force-ssl");
    expect(privacy).toContain("omitted by default on Peal Cloud");
    expect(privacy).toContain("YOUTUBE_FIRST_COMMENT_ENABLED=true");

    // /pricing explains VAT calculation by billing address and tax-inclusive checkout total
    expect(pricing).toContain("Prices exclude any applicable tax");
    expect(pricing).toContain("billing address");
    expect(pricing).toContain("20% VAT for French consumers");
    expect(pricing).toContain("tax-inclusive total is shown at checkout");

    // Canonical Link refund URL (no redirect)
    expect(termsRaw).toContain(
      "https://support.link.com/questions/requesting-a-refund-for-a-sold-through-link-payment"
    );
    expect(termsRaw).not.toContain(
      "https://support.link.com/questions/sold-through-link-refunds"
    );
  });

  it("documents the exact AGPL-3.0-only vs Apache-2.0 package boundary in Terms and Security", () => {
    const terms = readRepo(
      "packages/site/src/pages/legal/terms-of-service.astro"
    );

    const security = readRepo("packages/site/src/pages/legal/security.astro");

    for (const [name, content] of [
      ["terms-of-service.astro", terms],
      ["security.astro", security],
    ] as const) {
      expect(content, name).not.toContain("@peal/skills");
      expect(content, name).toContain("@peal-social/skills");
      expect(content, name).toContain("@peal-social/cli");
      expect(content, name).toContain("@peal/shared");
      expect(content, name).toContain("packages/sdk/fern/custom");
      expect(content, name).toContain("AGPL-3.0-only");
      expect(content, name).toContain("Apache-2.0");
      expect(content, name).toContain("NOTICE");
    }
  });
});
