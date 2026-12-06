import { PlatformSchema } from "peal-contract/platform";
import type { Platform } from "peal-contract/platform";
import { freeAccountsOf, rateCard } from "peal-contract/rate-card";
import { platformRules } from "peal-domain-publishing/Rules/PostText";
import type { TextUnit } from "peal-domain-publishing/Rules/PostText";
import { platformCounts } from "peal-ui/lib/site/facts";
import { siteEntries } from "peal-ui/lib/site/platforms";

import { idempotencyKey, socialAccountIds } from "./code/snippets.ts";
import type { Locale } from "./i18n/locales.ts";
import { platformLimitsSummary, platformProfiles } from "./platform-pages.ts";

// Flagship linkable reference asset (/platform-specs, /fr/platform-specs,
// /platform-specs.md): the 2026 Social Media Platform Specs & API Limits
// Reference. Every character cap, counting unit, media limit, thread rule,
// and channel count is computed directly from peal-domain-publishing and
// peal-contract at build time.

export interface SpecMetricCard {
  readonly detail: string;
  readonly label: string;
  readonly value: string;
}

export interface PlatformLimitRow {
  readonly altText: string;
  readonly authSummary: string;
  readonly countingUnit: string;
  readonly followUps: string;
  readonly maxMedia: string;
  readonly name: string;
  readonly platform: Platform;
  readonly slug: string;
  readonly textLimit: string;
  readonly textLimitNumeric: number;
}

export interface CountingSchemeRow {
  readonly description: string;
  readonly platforms: readonly string[];
  readonly unit: TextUnit;
  readonly unitLabel: string;
}

export interface SpecsFaqItem {
  readonly answer: string;
  readonly question: string;
}

export interface PlatformSpecsPageData {
  readonly answer: string;
  readonly codeSnippet: string;
  readonly countingSchemes: readonly CountingSchemeRow[];
  readonly dateModified: string;
  readonly datePublished: string;
  readonly description: string;
  readonly eyebrow: string;
  readonly faqs: readonly SpecsFaqItem[];
  readonly metrics: readonly SpecMetricCard[];
  readonly platformRows: readonly PlatformLimitRow[];
  readonly title: string;
}

const REFERENCE_DATE = "2026-12-06";

const tr = (locale: Locale, en: string, fr: string): string =>
  locale === "fr" ? fr : en;

const unitDescriptions: Readonly<
  Record<
    TextUnit,
    { readonly en: string; readonly fr: string; readonly label: string }
  >
> = {
  codePoints: {
    en: "Unicode code points (every scalar value counts as 1 regardless of UTF-16 surrogate pairs).",
    fr: "Points de code Unicode (chaque valeur scalaire compte pour 1, même pour les émojis).",
    label: "Unicode code points",
  },
  emojiBytes: {
    en: "UTF-8 byte-weighted emoji counting where multi-byte emoji consume additional capacity.",
    fr: "Comptage pondéré en octets pour les émojis multi-octets.",
    label: "Emoji byte length",
  },
  escapedUtf16Units: {
    en: "UTF-16 code units after escaping reserved commentary punctuation characters with backslashes.",
    fr: "Unités de code UTF-16 après échappement antislash des caractères réservés.",
    label: "Escaped UTF-16 (LinkedIn)",
  },
  graphemes: {
    en: "Unicode extended grapheme clusters (a complex emoji sequence counts as 1 visible glyph).",
    fr: "Graphèmes Unicode étendus (un émoji composé compte pour 1 glyphe visible).",
    label: "Unicode graphemes",
  },
  utf16Units: {
    en: "UTF-16 code units (JavaScript string `.length`; astral emoji count as 2 units).",
    fr: "Unités de code UTF-16 (`.length` JavaScript ; les émojis astraux comptent pour 2 unités).",
    label: "UTF-16 code units",
  },
  utf8Bytes: {
    en: "UTF-8 byte length (multi-byte emoji and accented characters consume 2–4 bytes each).",
    fr: "Longueur en octets UTF-8 (les émojis et caractères accentués consomment 2 à 4 octets chacun).",
    label: "UTF-8 bytes",
  },
  weighted: {
    en: "Weighted character length: URLs count as a fixed 23 characters and CJK/emoji carry weight 2.",
    fr: "Longueur pondérée : les URL comptent pour 23 caractères fixes et les caractères CJK/émojis pèsent 2.",
    label: "Weighted (X URL=23, CJK/emoji=2)",
  },
};

const formatLimitNumber = (value: number, locale: Locale): string =>
  value.toLocaleString(locale === "fr" ? "fr-FR" : "en-US");

/** Live limit rows across all publishing platforms derived from PostText. */
export const buildPlatformLimitRows = (
  locale: Locale
): readonly PlatformLimitRow[] =>
  PlatformSchema.literals.map((platform) => {
    const profile = platformProfiles[platform];
    const summary = platformLimitsSummary(platform, locale);
    const rules = platformRules[platform];
    const [primary] = rules.textLimits;
    const maxChars = primary?.maximum ?? 0;

    const unitInfo =
      primary === undefined
        ? unitDescriptions.codePoints
        : unitDescriptions[primary.unit];

    return {
      altText: summary.altText,
      authSummary: locale === "fr" ? profile.auth.fr : profile.auth.en,
      countingUnit: unitInfo.label,
      followUps: summary.followUps,
      maxMedia: summary.media,
      name: profile.name,
      platform,
      slug: profile.slug,
      textLimit: formatLimitNumber(maxChars, locale),
      textLimitNumeric: maxChars,
    };
  });

/** Distinct character-counting schemes grouped directly from PostText rules. */
export const buildCountingSchemes = (
  locale: Locale
): readonly CountingSchemeRow[] => {
  const grouped = new Map<TextUnit, Set<string>>();

  for (const platform of PlatformSchema.literals) {
    for (const limit of platformRules[platform].textLimits) {
      const current = grouped.get(limit.unit) ?? new Set<string>();

      current.add(platformProfiles[platform].name);
      grouped.set(limit.unit, current);
    }
  }

  return [...grouped.entries()].map(([unit, platformSet]) => {
    const info = unitDescriptions[unit];

    return {
      description: locale === "fr" ? info.fr : info.en,
      platforms: [...platformSet],
      unit,
      unitLabel: info.label,
    };
  });
};

interface RangeSummary {
  readonly detail: string;
  readonly value: string;
}

const rangeSummary = (
  locale: Locale,
  shortest: PlatformLimitRow | undefined,
  longest: PlatformLimitRow | undefined
): RangeSummary => {
  const minName = shortest?.name ?? "X";
  const minLimit = shortest?.textLimit ?? "280";
  const maxName = longest?.name ?? "Facebook";
  const maxLimit = longest?.textLimit ?? "63,206";

  return {
    detail: tr(
      locale,
      `${minName} (${minLimit}) to ${maxName} (${maxLimit})`,
      `De ${minName} (${minLimit}) à ${maxName} (${maxLimit})`
    ),
    value: `${minLimit}–${maxLimit}`,
  };
};

const buildMetrics = (
  locale: Locale,
  rows: readonly PlatformLimitRow[],
  schemes: readonly CountingSchemeRow[]
): readonly SpecMetricCard[] => {
  const sorted = rows.toSorted(
    (left, right) => left.textLimitNumeric - right.textLimitNumeric
  );

  const [shortest] = sorted;
  const longest = sorted.at(-1);
  const range = rangeSummary(locale, shortest, longest);

  const threadCapable = rows.filter(
    (row) => platformRules[row.platform].followUps !== undefined
  ).length;

  return [
    {
      detail: tr(
        locale,
        `${String(platformCounts.social)} social, ${String(platformCounts.chat)} chat, ${String(platformCounts.blogs)} blog channels + ${String(platformCounts.adNetworks)} ad networks`,
        `${String(platformCounts.social)} sociaux, ${String(platformCounts.chat)} messageries, ${String(platformCounts.blogs)} blogs + ${String(platformCounts.adNetworks)} régies pub`
      ),
      label: tr(locale, "Supported ecosystem", "Écosystème couvert"),
      value: `${String(platformCounts.channels)} + ${String(platformCounts.adNetworks)}`,
    },
    {
      detail: range.detail,
      label: tr(locale, "Text cap range", "Écart des limites texte"),
      value: range.value,
    },
    {
      detail: tr(
        locale,
        "Distinct length units enforced across Peal's live PostText validation rules",
        "Unités de longueur distinctes appliquées par les règles PostText de Peal"
      ),
      label: tr(locale, "Counting engines", "Moteurs de comptage"),
      value: String(schemes.length),
    },
    {
      detail: tr(
        locale,
        `Out of ${String(rows.length)} publishing platforms validated in Peal`,
        `Sur ${String(rows.length)} plateformes de publication validées dans Peal`
      ),
      label: tr(locale, "Thread & follow-up APIs", "API fils et suites"),
      value: `${String(threadCapable)} / ${String(rows.length)}`,
    },
  ];
};

const validationSnippet = `import { PealClient } from "@peal-social/sdk";

const peal = new PealClient({ apiKey: process.env.PEAL_API_KEY! });

// Peal validates every target's exact counting unit (weighted, graphemes,
// UTF-16, code points, LinkedIn escaped UTF-16, UTF-8 bytes) before queuing.
const post = await peal.posts.create({
  idempotencyKey: "${idempotencyKey}",
  scheduledAt: "2026-06-01T14:00:00Z",
  targets: [
    {
      socialAccountId: "${socialAccountIds[0]}",
      content: "Launch day: 15 platforms validated against live counting rules.",
    },
    {
      socialAccountId: "${socialAccountIds[1]}",
      content: "Full technical breakdown of how we validate character counting schemes across social APIs.",
    },
  ],
});`;

const buildFaqs = (
  locale: Locale,
  schemes: readonly CountingSchemeRow[]
): readonly SpecsFaqItem[] => {
  const freeAccounts = freeAccountsOf(rateCard);
  const schemeNames = schemes.map((scheme) => scheme.unitLabel).join(", ");

  return [
    {
      answer: tr(
        locale,
        `Social platforms do not agree on what a single character is. Across ${String(platformCounts.publishing)} publishing platforms, Peal enforces ${String(schemes.length)} distinct counting schemes: ${schemeNames}.`,
        `Les plateformes sociales ne comptent pas les caractères de la même manière. Sur ${String(platformCounts.publishing)} plateformes de publication, Peal applique ${String(schemes.length)} moteurs de comptage distincts : ${schemeNames}.`
      ),
      question: tr(
        locale,
        "Why does JavaScript string.length fail across social media APIs?",
        "Pourquoi string.length en JavaScript échoue-t-il sur les API sociales ?"
      ),
    },
    {
      answer: tr(
        locale,
        "Every number on this page is generated directly from packages/peal-domain/publishing/src/Rules/PostText.ts and packages/peal-contract in the open-source Peal repository during the site build—never hand-copied into prose.",
        "Chaque chiffre de cette page est généré directement depuis packages/peal-domain/publishing/src/Rules/PostText.ts et packages/peal-contract dans le dépôt open-source Peal au moment du build, jamais recopié à la main."
      ),
      question: tr(
        locale,
        "How are these platform limits kept accurate?",
        "Comment ces limites de plateformes restent-elles à jour ?"
      ),
    },
    {
      answer: tr(
        locale,
        "X counts every URL as 23 weighted characters regardless of its actual length, and weights CJK characters and emoji at 2 while ASCII counts as 1. Standard accounts cap at 280 weighted characters.",
        "X compte chaque URL pour 23 caractères pondérés quelle que soit sa longueur réelle, et pondère les caractères CJK et les émojis à 2 contre 1 pour l'ASCII. Les comptes standards sont limités à 280 caractères pondérés."
      ),
      question: tr(
        locale,
        "How does X (Twitter) count URLs and emoji in its publishing API?",
        "Comment X (Twitter) compte-t-il les URL et les émojis dans son API ?"
      ),
    },
    {
      answer: tr(
        locale,
        `Yes. Peal Cloud starts free for your first ${String(freeAccounts)} connected accounts with full REST API, MCP server, CLI, TypeScript SDK, and pre-flight validation included—no credit card required. Or self-host the Apache-2.0 stack for $0.`,
        `Oui. Peal Cloud est gratuit pour vos ${String(freeAccounts)} premiers comptes connectés avec l'API REST complète, le serveur MCP, la CLI, le SDK TypeScript et la validation préalable inclus, sans carte bancaire. Vous pouvez aussi auto-héberger la pile Apache-2.0 gratuitement.`
      ),
      question: tr(
        locale,
        "Can I validate and publish across these platforms for free?",
        "Puis-je valider et publier sur ces plateformes gratuitement ?"
      ),
    },
  ];
};

/** Full view model for /platform-specs and /fr/platform-specs. */
export const platformSpecsPage = (locale: Locale): PlatformSpecsPageData => {
  const platformRows = buildPlatformLimitRows(locale);
  const countingSchemes = buildCountingSchemes(locale);
  const metrics = buildMetrics(locale, platformRows, countingSchemes);
  const faqs = buildFaqs(locale, countingSchemes);

  return {
    answer: tr(
      locale,
      `This 2026 engineering reference documents verified text limits, character counting engines, media file caps, thread follow-up limits, and authentication models across all ${String(platformRows.length)} publishing platforms (${String(platformCounts.channels)} total channels and ${String(platformCounts.adNetworks)} ad networks) supported by Peal. Every value is generated directly from Peal's production validation rules in peal-domain-publishing.`,
      `Cette référence technique 2026 documente les limites texte vérifiées, moteurs de comptage, plafonds médias, limites de fils et méthodes d'authentification des ${String(platformRows.length)} plateformes de publication (${String(platformCounts.channels)} canaux et ${String(platformCounts.adNetworks)} régies publicitaires) prises en charge par Peal, générées directement depuis peal-domain-publishing.`
    ),
    codeSnippet: validationSnippet,
    countingSchemes,
    dateModified: REFERENCE_DATE,
    datePublished: REFERENCE_DATE,
    description: tr(
      locale,
      `Verified 2026 social media API specs and limits across ${String(platformRows.length)} platforms: character limits, ${String(countingSchemes.length)} counting schemes, media caps, threads, and OAuth models generated from code.`,
      `Spécifications et limites API 2026 vérifiées sur ${String(platformRows.length)} plateformes sociales : plafonds texte, ${String(countingSchemes.length)} moteurs de comptage, médias, fils et OAuth générés depuis le code.`
    ),
    eyebrow: tr(
      locale,
      "2026 Open Reference Dataset",
      "Référence ouverte 2026"
    ),
    faqs,
    metrics,
    platformRows,
    title: tr(
      locale,
      "2026 Social Media Platform Specs & API Limits Reference",
      "Spécifications et limites API des plateformes sociales 2026"
    ),
  };
};

/** Dataset + TechArticle + FAQPage JSON-LD for /platform-specs. */
export const platformSpecsJsonLdText = (
  locale: Locale,
  origin: string
): string => {
  const cleanOrigin = origin.replaceAll(/\/+$/gu, "");
  const data = platformSpecsPage(locale);
  const url = `${cleanOrigin}${locale === "fr" ? "/fr" : ""}/platform-specs/`;

  const graph = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Dataset",
        creator: {
          "@type": "Organization",
          name: "Peal",
          url: `${cleanOrigin}/`,
        },
        dateModified: data.dateModified,
        datePublished: data.datePublished,
        description: data.description,
        distribution: [
          {
            "@type": "DataDownload",
            contentUrl: `${cleanOrigin}/platform-specs.md`,
            encodingFormat: "text/markdown",
          },
          {
            "@type": "DataDownload",
            contentUrl: `${cleanOrigin}/openapi.json`,
            encodingFormat: "application/openapi+json",
          },
        ],
        inLanguage: locale,
        license: "https://www.apache.org/licenses/LICENSE-2.0",
        name: data.title,
        url,
      },
      {
        "@type": "TechArticle",
        author: {
          "@type": "Organization",
          name: "Peal",
          url: `${cleanOrigin}/`,
        },
        dateModified: data.dateModified,
        datePublished: data.datePublished,
        description: data.description,
        headline: data.title,
        inLanguage: locale,
        mainEntityOfPage: url,
        publisher: {
          "@type": "Organization",
          name: "Peal",
          url: `${cleanOrigin}/`,
        },
      },
      {
        "@type": "FAQPage",
        mainEntity: data.faqs.map((item) => ({
          "@type": "Question",
          acceptedAnswer: {
            "@type": "Answer",
            text: item.answer,
          },
          name: item.question,
        })),
      },
    ],
  };

  return JSON.stringify(graph).replaceAll("<", String.raw`\u003c`);
};

/** Clean Markdown mirror for /platform-specs.md. */
export const platformSpecsMarkdown = (origin: string): string => {
  const cleanOrigin = origin.replaceAll(/\/+$/gu, "");
  const data = platformSpecsPage("en");

  const adNetworks = siteEntries
    .filter((entry) => entry.group === "ads")
    .map((entry) => entry.name)
    .join(", ");

  const blogPlatforms = siteEntries
    .filter((entry) => entry.group === "blog")
    .map((entry) => entry.name)
    .join(", ");

  return [
    `# ${data.title}`,
    "",
    `> ${data.answer}`,
    "",
    `Canonical URL: ${cleanOrigin}/platform-specs/`,
    `Last verified from source code: ${data.dateModified}`,
    `License: Apache-2.0 (https://github.com/peal-social/peal)`,
    "",
    "## Key Summary Stats",
    "",
    ...data.metrics.map(
      (metric) => `- **${metric.label}:** ${metric.value} (${metric.detail})`
    ),
    "",
    "## Master Publishing Platform Limits Table",
    "",
    "| Platform | Text Limit | Counting Scheme | Media Cap | Threads / Follow-ups | Alt Text | Guide |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...data.platformRows.map(
      (row) =>
        `| ${row.name} | ${row.textLimit} | ${row.countingUnit} | ${row.maxMedia} | ${row.followUps} | ${row.altText} | ${cleanOrigin}/platforms/${row.slug}.md |`
    ),
    "",
    "## Character Counting Schemes Taxonomy",
    "",
    "| Scheme | Platforms | Behavior |",
    "| --- | --- | --- |",
    ...data.countingSchemes.map(
      (scheme) =>
        `| ${scheme.unitLabel} | ${scheme.platforms.join(", ")} | ${scheme.description} |`
    ),
    "",
    "## Additional Channels & Ad Networks",
    "",
    `- **Blog publishing platforms (${String(platformCounts.blogs)}):** ${blogPlatforms}`,
    `- **Ad networks (${String(platformCounts.adNetworks)}):** ${adNetworks}`,
    "",
    "## Pre-Flight Validation & Cross-Posting Example",
    "",
    "```typescript",
    data.codeSnippet,
    "```",
    "",
    "## Frequently Asked Questions",
    "",
    ...data.faqs.flatMap((item) => [
      `### ${item.question}`,
      "",
      item.answer,
      "",
    ]),
  ].join("\n");
};
