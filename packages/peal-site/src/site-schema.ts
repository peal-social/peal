import { freeAccountsOf, rateCard } from "peal-contract/rate-card";
import type { FaqGroup } from "peal-ui/effect/site-types";
import { socialAccounts } from "peal-ui/lib/site/links";
import { repository } from "peal-ui/lib/site/navigation";

import type { Locale } from "./i18n/locales.ts";

// Structured data (@graph) for the home page: Organization, WebSite,
// SoftwareApplication, and FAQPage. Every social link, license, and free
// allowance comes from shared code constants rather than prose copies.

export const homeJsonLd = (
  locale: Locale,
  origin: string,
  description: string,
  groups: readonly FaqGroup[]
) => {
  const cleanOrigin = origin.replaceAll(/\/+$/gu, "");

  const pageUrl =
    locale === "en" ? `${cleanOrigin}/` : `${cleanOrigin}/${locale}/`;

  const orgId = `${cleanOrigin}/#organization`;
  const free = freeAccountsOf(rateCard);

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@id": orgId,
        "@type": "Organization",
        logo: `${cleanOrigin}/favicon.svg`,
        name: "Peal",
        sameAs: [repository, ...socialAccounts.map((account) => account.href)],
        url: cleanOrigin,
      },
      {
        "@type": "WebSite",
        inLanguage: locale,
        name: "Peal",
        publisher: { "@id": orgId },
        url: pageUrl,
      },
      {
        "@type": "SoftwareApplication",
        applicationCategory: "BusinessApplication",
        description,
        license: "https://www.apache.org/licenses/LICENSE-2.0",
        name: "Peal",
        offers: {
          "@type": "Offer",
          description: `First ${free} connected accounts free forever; self-hosted Apache-2.0 free.`,
          price: "0.00",
          priceCurrency: "USD",
          url: `${cleanOrigin}/pricing/`,
        },
        operatingSystem: "Web, macOS, Linux, Windows",
        publisher: { "@id": orgId },
        url: pageUrl,
      },
      {
        "@type": "FAQPage",
        mainEntity: groups.flatMap((group) =>
          group.questions.map(({ answer, question }) => ({
            "@type": "Question",
            acceptedAnswer: { "@type": "Answer", text: answer },
            name: question,
          }))
        ),
      },
    ],
  };
};

export const homeJsonLdText = (
  locale: Locale,
  origin: string,
  description: string,
  groups: readonly FaqGroup[]
): string =>
  JSON.stringify(homeJsonLd(locale, origin, description, groups)).replaceAll(
    "<",
    String.raw`\u003c`
  );
