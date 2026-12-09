import {
  accountsMonthly,
  defaultApiRequestsPerMinute,
  freeAccountsOf,
  rateCard,
} from "peal-contract/rate-card";

import type { Locale } from "./i18n/locales.ts";
import { messages } from "./i18n/messages.ts";
import type { PricingPage } from "./pricing.ts";

// Structured pricing summary, buyer FAQ, and SoftwareApplication/Offer/FAQPage
// JSON-LD for /pricing and /pricing.md. Every dollar amount, allowance, and
// worked example comes directly from peal-contract/rate-card and pricingPage.

export interface PricingFaqItem {
  readonly answer: string;
  readonly question: string;
}

const formatUsd = (locale: Locale, cents: number): string =>
  new Intl.NumberFormat(locale, {
    currency: "USD",
    maximumFractionDigits: 2,
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    style: "currency",
  }).format(cents / 100);

const formatCount = (locale: Locale, value: number): string =>
  new Intl.NumberFormat(locale).format(value);

/** One-sentence plain-language pricing summary derived from rateCard. */
export const pricingSummary = (locale: Locale, page: PricingPage): string => {
  const free = formatCount(locale, freeAccountsOf(rateCard));

  const perMonth = locale === "fr" ? "/mois" : "/mo";

  const paidBands = page.ladder
    .filter((row) => row.price !== null)
    .map((row) => `${row.price?.excluded ?? ""}${perMonth} (${row.accounts})`)
    .join(", ");

  if (locale === "fr") {
    return `Peal Cloud facture au compte social connecté et au jour en USD : vos ${free} premiers comptes sont gratuits sans carte bancaire, puis ${paidBands} HT, avec membres, espaces de travail et publications illimités — ou auto-hébergez Peal gratuitement sous licence AGPL-3.0.`;
  }

  return `Peal Cloud bills per connected social account per day in USD: your first ${free} accounts are free forever with no credit card required, then ${paidBands} excl. VAT, with unlimited team members, workspaces, and scheduled posts — or self-host Peal free under AGPL-3.0.`;
};

/** Concise meta description derived from rateCard for /pricing. */
export const pricingMetaDescription = (locale: Locale): string => {
  const free = formatCount(locale, freeAccountsOf(rateCard));
  const [, firstPaid] = rateCard.prices.usd.accounts.bands;
  const startRate = formatUsd(locale, firstPaid?.monthly ?? 0);
  const tenCost = formatUsd(locale, accountsMonthly(10));

  if (locale === "fr") {
    return `Tarifs Peal Cloud en USD : ${free} premiers comptes gratuits sans carte bancaire, puis dès ${startRate}/compte/mois (10 comptes = ${tenCost}/mois HT). Auto-hébergement AGPL-3.0 gratuit.`;
  }

  return `Peal Cloud pricing in USD: first ${free} connected accounts free with no credit card, then from ${startRate}/account/mo (10 accounts = ${tenCost}/mo excl. VAT). AGPL-3.0 self-hosting is free.`;
};

interface PricingFaqFacts {
  readonly adsLabel: string;
  readonly apiFree: string;
  readonly apiOnRequest: string;
  readonly apiPaid: string;
  readonly cost10: string;
  readonly cost100: string;
  readonly cost1000: string;
  readonly cost20: string;
  readonly cost5: string;
  readonly cost50: string;
  readonly dayRule: string;
  readonly free: string;
  readonly includedList: string;
  readonly ladderSummary: string;
  readonly outboundLabel: string;
  readonly partMonth: string;
  readonly xCeiling: string;
}

const meterLabel = (
  page: PricingPage,
  key: "managedAds" | "outboundMessages"
): string => {
  const row = page.meters.find((item) => item.meter === key);

  return row === undefined
    ? ""
    : `${row.name} (${row.allowance}, ${row.priceText ?? ""})`;
};

const pricingFaqFacts = (
  locale: Locale,
  page: PricingPage
): PricingFaqFacts => {
  const apiFree = formatCount(
    locale,
    rateCard.apiRequestsPerMinute.withoutPaymentMethod
  );

  const apiPaid = formatCount(locale, defaultApiRequestsPerMinute);

  const apiOnRequest = formatCount(
    locale,
    rateCard.apiRequestsPerMinute.onRequest
  );

  const freeLabel = messages(locale).pricing.ladder.free;

  const ladderSummary = page.ladder
    .map(
      (row) =>
        `${row.accounts}: ${row.price === null ? freeLabel : row.price.excluded}`
    )
    .join("; ");

  const includedList = page.rateCard.rows
    .filter((row) => row.check === true)
    .map((row) => row.name)
    .join(", ");

  return {
    adsLabel: meterLabel(page, "managedAds"),
    apiFree,
    apiOnRequest,
    apiPaid,
    cost10: formatUsd(locale, accountsMonthly(10)),
    cost100: formatUsd(locale, accountsMonthly(100)),
    cost1000: formatUsd(locale, accountsMonthly(1000)),
    cost20: formatUsd(locale, accountsMonthly(20)),
    cost5: formatUsd(locale, accountsMonthly(5)),
    cost50: formatUsd(locale, accountsMonthly(50)),
    dayRule: page.dayRule,
    free: formatCount(locale, freeAccountsOf(rateCard)),
    includedList,
    ladderSummary,
    outboundLabel: meterLabel(page, "outboundMessages"),
    partMonth: page.partMonth.text,
    xCeiling: page.x.ceiling,
  };
};

const frenchPricingFaq = (f: PricingFaqFacts): readonly PricingFaqItem[] => [
  {
    answer: `Peal Cloud applique un barème progressif par compte connecté en USD HT : ${f.ladderSummary}. Pour un mois complet, 5 comptes coûtent ${f.cost5}, 10 comptes ${f.cost10}, 20 comptes ${f.cost20}, 50 comptes ${f.cost50}, 100 comptes ${f.cost100} et 1 000 comptes ${f.cost1000} HT.`,
    question: "Combien coûte Peal Cloud par mois ?",
  },
  {
    answer: `Oui. Vos ${f.free} premiers comptes connectés sont gratuits à vie, sans carte bancaire, avec toutes les fonctionnalités incluses, 1 Go de stockage média et ${f.apiFree} requêtes/minute sur l’API et le serveur MCP.`,
    question:
      "Peal est-il gratuit pour commencer ? Faut-il une carte bancaire ?",
  },
  {
    answer: `${f.dayRule} Exemple : ${f.partMonth}`,
    question: "Comment fonctionne la facturation au jour ?",
  },
  {
    answer: `Toutes les fonctionnalités sont disponibles sur chaque palier, y compris l’offre gratuite : ${f.includedList}. Les membres d’équipe, espaces de travail et publications programmées sont illimités.`,
    question: "Quelles fonctionnalités sont incluses dans chaque offre ?",
  },
  {
    answer: `Les compteurs d’usage incluent un quota mensuel par compte de facturation : ${f.outboundLabel} et ${f.adsLabel}. L’API de X est refacturée au tarif public de X sans marge (${f.xCeiling}). Limite API : ${f.apiFree} req/min sans moyen de paiement, ${f.apiPaid} req/min avec moyen de paiement, jusqu’à ${f.apiOnRequest} req/min sur demande.`,
    question:
      "Y a-t-il des frais d’usage pour la boîte de réception, les publicités ou l’API de X ?",
  },
  {
    answer:
      "Oui. Peal est open source sous licence AGPL-3.0. Vous pouvez l’auto-héberger gratuitement sur votre propre serveur avec Postgres et un stockage compatible S3, sans limite de comptes ni de fonctionnalités.",
    question: "Puis-je auto-héberger Peal gratuitement ?",
  },
];

const englishPricingFaq = (f: PricingFaqFacts): readonly PricingFaqItem[] => [
  {
    answer: `Peal Cloud uses a graduated per-connected-account ladder in USD excl. VAT: ${f.ladderSummary}. For a full month, 5 accounts cost ${f.cost5}, 10 accounts cost ${f.cost10}, 20 accounts cost ${f.cost20}, 50 accounts cost ${f.cost50}, 100 accounts cost ${f.cost100}, and 1,000 accounts cost ${f.cost1000} excl. VAT.`,
    question: "How much does Peal Cloud cost per month?",
  },
  {
    answer: `Yes. Your first ${f.free} connected social accounts are free forever with no credit card required, including every product feature, 1 GB of media storage, and ${f.apiFree} requests/minute on the HTTP API and MCP server.`,
    question: "Is Peal free to start, and do I need a credit card?",
  },
  {
    answer: `${f.dayRule} Worked example: ${f.partMonth}`,
    question: "How does daily per-account billing work?",
  },
  {
    answer: `Every feature is included on every tier, including the free tier: ${f.includedList}. Team members, workspaces, and scheduled or published posts are unlimited.`,
    question: "What features are included on every tier?",
  },
  {
    answer: `Usage meters include a monthly allowance per billing account: ${f.outboundLabel} and ${f.adsLabel}. X API calls are passed through at X's published rates with zero markup (${f.xCeiling}). API & MCP rate limits are ${f.apiFree} req/min without a payment method, ${f.apiPaid} req/min with a payment method, and up to ${f.apiOnRequest} req/min on request.`,
    question:
      "Are there usage charges for inbox messages, ads, or X API calls?",
  },
  {
    answer:
      "Yes. Peal is open source under the AGPL-3.0 license. You can self-host it for free on your own server with Postgres and S3-compatible storage, with every feature unlocked and no account limits.",
    question: "Can I self-host Peal for free?",
  },
];

/** Exact buyer pricing Q&As answered directly from rateCard and pricingPage. */
export const pricingFaq = (
  locale: Locale,
  page: PricingPage
): readonly PricingFaqItem[] => {
  const facts = pricingFaqFacts(locale, page);

  return locale === "fr" ? frenchPricingFaq(facts) : englishPricingFaq(facts);
};

/** Schema.org SoftwareApplication + Offer + FAQPage JSON-LD for /pricing. */
export const pricingJsonLd = (
  locale: Locale,
  page: PricingPage,
  faq: readonly PricingFaqItem[],
  origin: string
) => {
  const cleanOrigin = origin.replaceAll(/\/+$/gu, "");

  const pageUrl =
    locale === "en"
      ? `${cleanOrigin}/pricing/`
      : `${cleanOrigin}/${locale}/pricing/`;

  const bandOffers = rateCard.prices.usd.accounts.bands.map((band, index) => {
    const from = (rateCard.prices.usd.accounts.bands[index - 1]?.upTo ?? 0) + 1;

    const label =
      band.upTo === null
        ? `Accounts ${from}+`
        : `Accounts ${from}–${band.upTo}`;

    return {
      "@type": "Offer",
      availability: "https://schema.org/InStock",
      description:
        band.monthly === 0
          ? `${label}: Free forever, no credit card required.`
          : `${label}: $${(band.monthly / 100).toFixed(2)} per connected account per month (excl. VAT), billed daily.`,
      name: `Peal Cloud — ${label}`,
      price: (band.monthly / 100).toFixed(2),
      priceCurrency: "USD",
      priceSpecification: {
        "@type": "UnitPriceSpecification",
        billingDuration: "P1M",
        price: (band.monthly / 100).toFixed(2),
        priceCurrency: "USD",
        unitText: "connected account per month",
        valueAddedTaxIncluded: false,
      },
      url: pageUrl,
    };
  });

  const selfHostedOffer = {
    "@type": "Offer",
    availability: "https://schema.org/InStock",
    description:
      "Self-hosted Peal under AGPL-3.0: free with all features and no account limits.",
    name: "Peal Self-Hosted (AGPL-3.0)",
    price: "0.00",
    priceCurrency: "USD",
    url: "https://docs.peal.social/peal-api/self-hosting",
  };

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        applicationCategory: "BusinessApplication",
        description: pricingSummary(locale, page),
        license: "https://www.gnu.org/licenses/agpl-3.0.html",
        name: "Peal",
        offers: [...bandOffers, selfHostedOffer],
        operatingSystem: "Web, macOS, Linux, Windows",
        url: cleanOrigin,
      },
      {
        "@type": "FAQPage",
        mainEntity: faq.map(({ answer, question }) => ({
          "@type": "Question",
          acceptedAnswer: {
            "@type": "Answer",
            text: answer,
          },
          name: question,
        })),
      },
    ],
  };
};

/** Labels and included-feature list for pricing.astro, keeping all figures in code. */
export const pricingPageSections = (locale: Locale, page: PricingPage) => {
  const free = formatCount(locale, freeAccountsOf(rateCard));
  const vatRate = formatCount(locale, rateCard.displayVatRate);

  const included = page.rateCard.rows
    .filter((row) => row.check === true)
    .map((row) => ({
      name: row.name,
      note: row.note,
      value: row.values[0] ?? "",
    }));

  const labels =
    locale === "fr"
      ? {
          bandHeader: "Tranche de comptes",
          exclVat: "Mensuel HT",
          faqTitle: "Questions fréquentes sur les tarifs",
          freeHook: `Démarrez gratuitement avec vos ${free} premiers comptes connectés — sans carte bancaire, toutes les fonctionnalités incluses.`,
          inclVat: `TTC (TVA FR ${vatRate} %)`,
          includedEyebrow: "Inclus sur chaque palier",
          includedTitle:
            "Aucune fonctionnalité réservée aux offres supérieures",
          markdownLabel: "Voir ce tarif en Markdown (/pricing.md)",
          rateHeader: "Tarif / compte / mois",
        }
      : {
          bandHeader: "Connected account band",
          exclVat: "Monthly bill (excl. VAT)",
          faqTitle: "Pricing FAQ",
          freeHook: `Start free with your first ${free} connected accounts — no credit card required, every feature unlocked.`,
          inclVat: `Incl. ${vatRate}% French VAT`,
          includedEyebrow: "Included on every tier",
          includedTitle: "No feature gating on free or paid accounts",
          markdownLabel: "Read this pricing in Markdown (/pricing.md)",
          rateHeader: "Rate per account / month",
        };

  return { included, labels };
};

/** Safe serialized JSON-LD string for inline <script type="application/ld+json">. */
export const pricingJsonLdText = (
  locale: Locale,
  page: PricingPage,
  faq: readonly PricingFaqItem[],
  origin: string
): string =>
  JSON.stringify(pricingJsonLd(locale, page, faq, origin)).replaceAll(
    "<",
    String.raw`\u003c`
  );
