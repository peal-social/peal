import {
  marketingAdNetworks,
  marketingPlatformSpecs,
  marketingPricingCards,
  planRateCard,
} from "@peal/ui/marketing";

import { legalEntity } from "./legal-entity.ts";
import type { FaqEntry } from "./marketing-data.ts";
import { mcpToolCount } from "./marketing-data.ts";

const SITE_ORIGIN = "https://peal.social";

const DEFAULT_WEBSITE_DESCRIPTION =
  "Peal is the modern marketing infrastructure for teams and agents. Publish to eight social networks, manage Meta and Google Ads, and see what worked.";

const DEFAULT_OG_IMAGE_PATH = "/og-default.png";
const ORGANIZATION_LOGO_PATH = "/apple-touch-icon.png";
const ORGANIZATION_LOGO_SIZE = 180;
const AGPL_SPDX_URL = "https://spdx.org/licenses/AGPL-3.0-only.html";
const ONLINE_ONLY_AVAILABILITY = "https://schema.org/OnlineOnly";

const VERIFIED_SAME_AS: readonly string[] = [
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
];

const COUNTRY_CODE_MAP: ReadonlyMap<string, string> = new Map([
  ["France", "FR"],
  ["Germany", "DE"],
  ["United States", "US"],
]);

const ENGLISH_MONTH_MAP: ReadonlyMap<string, number> = new Map([
  ["apr", 3],
  ["april", 3],
  ["aug", 7],
  ["august", 7],
  ["dec", 11],
  ["december", 11],
  ["feb", 1],
  ["february", 1],
  ["jan", 0],
  ["january", 0],
  ["jul", 6],
  ["july", 6],
  ["jun", 5],
  ["june", 5],
  ["mar", 2],
  ["march", 2],
  ["may", 4],
  ["nov", 10],
  ["november", 10],
  ["oct", 9],
  ["october", 9],
  ["sep", 8],
  ["sept", 8],
  ["september", 8],
]);

const JSON_LD_ESCAPE_MAP: ReadonlyMap<string, string> = new Map([
  ["&", "\\u0026"],
  ["<", "\\u003c"],
  [">", "\\u003e"],
  ["\u2028", "\\u2028"],
  ["\u2029", "\\u2029"],
]);

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

const stripWhitespace = (value: string): string =>
  value.replaceAll(/\s+/gu, "");

const normalizeOrigin = (origin: string): string => new URL(origin).origin;

/**
 * Canonical URL formatter enforcing `trailingSlash: "never"`:
 * root `"/"` keeps its trailing slash (`https://peal.social/`), while every
 * non-root path drops trailing slashes, query parameters, and hash fragments.
 */
export const canonicalPageUrl = (
  pathname: string,
  origin = SITE_ORIGIN
): string => {
  const baseOrigin = normalizeOrigin(origin);
  const parsed = new URL(pathname, `${baseOrigin}/`);
  const stripped = parsed.pathname.replace(/\/+$/u, "");
  const normalizedPath = stripped.length === 0 ? "/" : stripped;

  return `${baseOrigin}${normalizedPath}`;
};

const normalizeUrlOrPath = (
  urlOrPath: string,
  origin = SITE_ORIGIN
): string => {
  if (/^https?:\/\//u.test(urlOrPath)) {
    const parsed = new URL(urlOrPath);

    return canonicalPageUrl(parsed.pathname, parsed.origin);
  }

  return canonicalPageUrl(urlOrPath, origin);
};

const resolveAssetUrl = (assetPathOrUrl: string, origin: string): string =>
  /^https?:\/\//u.test(assetPathOrUrl)
    ? assetPathOrUrl
    : `${normalizeOrigin(origin)}${assetPathOrUrl.startsWith("/") ? assetPathOrUrl : `/${assetPathOrUrl}`}`;

const formatJsonLdDate = (value: Date | string): string =>
  value instanceof Date ? value.toISOString() : value;

const formatUsdPrice = (cents: number): string =>
  cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);

export const ORG_ID = `${SITE_ORIGIN}/#organization`;
export const LOGO_ID = `${SITE_ORIGIN}/#logo`;
export const WEBSITE_ID = `${SITE_ORIGIN}/#website`;
export const SOFTWARE_ID = `${SITE_ORIGIN}/#software`;
export const BLOG_ID = `${SITE_ORIGIN}/blog#blog`;
export const DOCS_COLLECTION_ID = `${SITE_ORIGIN}/docs#collection`;
export const API_REF_COLLECTION_ID = `${SITE_ORIGIN}/docs/api-reference#collection`;

const orgIdFor = (origin: string): string =>
  `${normalizeOrigin(origin)}/#organization`;

const logoIdFor = (origin: string): string =>
  `${normalizeOrigin(origin)}/#logo`;

const websiteIdFor = (origin: string): string =>
  `${normalizeOrigin(origin)}/#website`;

const softwareIdFor = (origin: string): string =>
  `${normalizeOrigin(origin)}/#software`;

const blogIdFor = (origin: string): string =>
  `${normalizeOrigin(origin)}/blog#blog`;

const docsCollectionIdFor = (origin: string): string =>
  `${normalizeOrigin(origin)}/docs#collection`;

const apiRefCollectionIdFor = (origin: string): string =>
  `${normalizeOrigin(origin)}/docs/api-reference#collection`;

export const webpageId = (url: string): string =>
  `${normalizeUrlOrPath(url)}#webpage`;

export const breadcrumbId = (url: string): string =>
  `${normalizeUrlOrPath(url)}#breadcrumb`;

export const articleId = (url: string): string =>
  `${normalizeUrlOrPath(url)}#article`;

export const faqId = (url: string): string => `${normalizeUrlOrPath(url)}#faq`;

export const itemListId = (url: string): string =>
  `${normalizeUrlOrPath(url)}#itemlist`;

interface JsonLdReference {
  readonly "@id": string;
}

interface ImageObjectNode {
  readonly "@id"?: string;
  readonly "@type": "ImageObject";
  readonly caption?: string;
  readonly contentUrl?: string;
  readonly height?: number;
  readonly url: string;
  readonly width?: number;
}

interface PostalAddressNode {
  readonly "@type": "PostalAddress";
  readonly addressCountry: string;
  readonly addressLocality: string;
  readonly postalCode: string;
  readonly streetAddress: string;
}

interface PersonNode {
  readonly "@type": "Person";
  readonly jobTitle?: string;
  readonly name: string;
  readonly url?: string;
  readonly worksFor?: JsonLdReference;
}

interface OrganizationAuthorNode {
  readonly "@type": "Organization";
  readonly name: string;
  readonly parentOrganization?: JsonLdReference;
  readonly url?: string;
}

type JsonLdAuthorNode = PersonNode | OrganizationAuthorNode;

interface ContactPointNode {
  readonly "@type": "ContactPoint";
  readonly availableLanguage: readonly string[];
  readonly contactType: string;
  readonly email: string;
  readonly telephone?: string;
}

interface OrganizationNode {
  readonly "@id": string;
  readonly "@type": "Organization";
  readonly address: PostalAddressNode;
  readonly contactPoint: readonly ContactPointNode[];
  readonly email: string;
  readonly founder: PersonNode;
  readonly image: JsonLdReference;
  readonly iso6523Code: string;
  readonly legalName: string;
  readonly logo: ImageObjectNode;
  readonly member: PersonNode;
  readonly name: string;
  readonly sameAs: readonly string[];
  readonly telephone: string;
  readonly url: string;
  readonly vatID: string;
}

interface WebSiteNode {
  readonly "@id": string;
  readonly "@type": "WebSite";
  readonly description: string;
  readonly inLanguage: "en";
  readonly name: string;
  readonly publisher: JsonLdReference;
  readonly url: string;
}

interface UnitPriceSpecificationNode {
  readonly "@type": "UnitPriceSpecification";
  readonly billingDuration?: number;
  readonly billingIncrement?: number;
  readonly price: string;
  readonly priceCurrency: "USD";
  readonly unitCode?: "MON";
  readonly valueAddedTaxIncluded?: boolean;
}

interface SoftwareOfferNode {
  readonly "@type": "Offer";
  readonly availability: typeof ONLINE_ONLY_AVAILABILITY;
  readonly category: "subscription" | "self-hosted";
  readonly description: string;
  readonly name: string;
  readonly price: string;
  readonly priceCurrency: "USD";
  readonly priceSpecification?: UnitPriceSpecificationNode;
  readonly url: string;
}

interface SoftwareAggregateOfferNode {
  readonly "@type": "AggregateOffer";
  readonly availability: typeof ONLINE_ONLY_AVAILABILITY;
  readonly highPrice: string;
  readonly lowPrice: string;
  readonly offerCount: number;
  readonly priceCurrency: "USD";
  readonly url: string;
}

interface SoftwareApplicationNode {
  readonly "@id": string;
  readonly "@type": readonly ["SoftwareApplication", "WebApplication"];
  readonly applicationCategory: "BusinessApplication";
  readonly applicationSubCategory: string;
  readonly author: JsonLdReference;
  readonly downloadUrl: string;
  readonly featureList: readonly string[];
  readonly isAccessibleForFree: true;
  readonly license: typeof AGPL_SPDX_URL;
  readonly name: string;
  readonly offers: readonly SoftwareOfferNode[] | SoftwareAggregateOfferNode;
  readonly operatingSystem: string;
  readonly publisher: JsonLdReference;
  readonly releaseNotes: string;
  readonly softwareHelp: {
    readonly "@type": "CreativeWork";
    readonly url: string;
  };
  readonly softwareVersion?: string;
  readonly url: string;
}

export type WebPageType =
  | "WebPage"
  | "CollectionPage"
  | "AboutPage"
  | "ContactPage"
  | "FAQPage"
  | "ItemPage"
  | "ProfilePage"
  | "SearchResultsPage";

interface WebPageNode {
  readonly "@id": string;
  readonly "@type": WebPageType;
  readonly breadcrumb?: JsonLdReference;
  readonly dateModified?: string;
  readonly datePublished?: string;
  readonly description: string;
  readonly inLanguage: "en";
  readonly isPartOf: JsonLdReference;
  readonly mainEntity?: JsonLdReference;
  readonly name: string;
  readonly primaryImageOfPage?: ImageObjectNode;
  readonly url: string;
}

export interface BreadcrumbInputItem {
  readonly href?: string | undefined;
  readonly label: string;
}

interface BreadcrumbListItemNode {
  readonly "@type": "ListItem";
  readonly item?: string;
  readonly name: string;
  readonly position: number;
}

interface BreadcrumbListNode {
  readonly "@id": string;
  readonly "@type": "BreadcrumbList";
  readonly itemListElement: readonly BreadcrumbListItemNode[];
}

interface FaqQuestionNode {
  readonly "@type": "Question";
  readonly acceptedAnswer: {
    readonly "@type": "Answer";
    readonly text: string;
  };
  readonly name: string;
}

interface FaqPageNode {
  readonly "@id": string;
  readonly "@type": "FAQPage";
  readonly inLanguage: "en";
  readonly isPartOf: JsonLdReference;
  readonly mainEntity: readonly FaqQuestionNode[];
  readonly url: string;
}

interface CreativeWorkSeriesNode {
  readonly "@type": "CreativeWorkSeries";
  readonly name: string;
  readonly url?: string;
}

interface BlogAuthorInput {
  readonly id: string;
  readonly name: string;
  readonly role?: string | undefined;
  readonly type?: "Person" | "Organization" | undefined;
  readonly url?: string | undefined;
}

interface BlogSeriesInput {
  readonly order?: number | undefined;
  readonly slug?: string | undefined;
  readonly title: string;
  readonly url?: string | undefined;
}

interface BlogPostingNode {
  readonly "@id": string;
  readonly "@type": "BlogPosting";
  readonly articleSection: string;
  readonly author: readonly JsonLdAuthorNode[];
  readonly dateModified: string;
  readonly datePublished: string;
  readonly description: string;
  readonly headline: string;
  readonly image: string;
  readonly inLanguage: "en";
  readonly isPartOf:
    | JsonLdReference
    | readonly [JsonLdReference, CreativeWorkSeriesNode];
  readonly keywords?: readonly string[];
  readonly mainEntityOfPage: JsonLdReference;
  readonly position?: number;
  readonly publisher: JsonLdReference;
  readonly timeRequired?: string;
  readonly url: string;
}

interface TechArticleNode {
  readonly "@id": string;
  readonly "@type": "TechArticle";
  readonly about: JsonLdReference;
  readonly articleSection?: string;
  readonly author: JsonLdReference;
  readonly dateModified?: string;
  readonly datePublished?: string;
  readonly dependencies?: string;
  readonly description: string;
  readonly headline: string;
  readonly image?: string;
  readonly inLanguage: "en";
  readonly isPartOf: JsonLdReference;
  readonly keywords?: readonly string[];
  readonly mainEntityOfPage: JsonLdReference;
  readonly proficiencyLevel?: string;
  readonly publisher: JsonLdReference;
  readonly url: string;
  readonly version?: string;
}

interface ApiReferenceNode {
  readonly "@id": string;
  readonly "@type": "APIReference";
  readonly about: JsonLdReference;
  readonly alternateName: string;
  readonly articleSection: string;
  readonly author: JsonLdReference;
  readonly dateModified?: string;
  readonly description: string;
  readonly headline: string;
  readonly inLanguage: "en";
  readonly isPartOf: JsonLdReference;
  readonly keywords?: readonly string[];
  readonly mainEntityOfPage: JsonLdReference;
  readonly programmingModel: "REST" | "SSE";
  readonly publisher: JsonLdReference;
  readonly targetPlatform: "HTTP";
  readonly url: string;
}

interface ItemListEntryInput {
  readonly description?: string | undefined;
  readonly name: string;
  readonly url: string;
}

interface ItemListItemNode {
  readonly "@type": "ListItem";
  readonly description?: string;
  readonly name: string;
  readonly position: number;
  readonly url: string;
}

interface ItemListNode {
  readonly "@id": string;
  readonly "@type": "ItemList";
  readonly itemListElement: readonly ItemListItemNode[];
  readonly name: string;
  readonly numberOfItems: number;
}

export type JsonLdGraphNode =
  | OrganizationNode
  | WebSiteNode
  | SoftwareApplicationNode
  | WebPageNode
  | BreadcrumbListNode
  | FaqPageNode
  | BlogPostingNode
  | TechArticleNode
  | ApiReferenceNode
  | ItemListNode;

interface JsonLdGraph {
  readonly "@context": "https://schema.org";
  readonly "@graph": readonly JsonLdGraphNode[];
}

const parsePostalAddress = (rawAddress: string): PostalAddressNode => {
  const parts = rawAddress.split(",").map((part) => part.trim());
  const streetAddress = parts[0] ?? rawAddress;
  const localityPart = parts[1] ?? "";
  const countryPart = parts[2] ?? "";

  const postalMatch = /^(?<postalCode>\d{4,6})\s+(?<locality>.+)$/u.exec(
    localityPart
  );

  const postalCode = postalMatch?.groups?.["postalCode"] ?? "";
  const addressLocality = postalMatch?.groups?.["locality"] ?? localityPart;
  const addressCountry = COUNTRY_CODE_MAP.get(countryPart) ?? countryPart;

  return {
    "@type": "PostalAddress",
    addressCountry,
    addressLocality,
    postalCode,
    streetAddress,
  };
};

export const buildOrganizationNode = (
  origin = SITE_ORIGIN
): OrganizationNode => {
  const baseOrigin = normalizeOrigin(origin);
  const logoUrl = `${baseOrigin}${ORGANIZATION_LOGO_PATH}`;
  const logoNodeId = logoIdFor(baseOrigin);

  const director: PersonNode = {
    "@type": "Person",
    jobTitle: legalEntity.directorRole,
    name: legalEntity.director,
  };

  return {
    "@id": orgIdFor(baseOrigin),
    "@type": "Organization",
    address: parsePostalAddress(legalEntity.registeredOffice),
    contactPoint: [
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
    ],
    email: legalEntity.email,
    founder: director,
    image: { "@id": logoNodeId },
    iso6523Code: `0009:${stripWhitespace(legalEntity.siret)}`,
    legalName: legalEntity.name,
    logo: {
      "@id": logoNodeId,
      "@type": "ImageObject",
      caption: legalEntity.name,
      contentUrl: logoUrl,
      height: ORGANIZATION_LOGO_SIZE,
      url: logoUrl,
      width: ORGANIZATION_LOGO_SIZE,
    },
    member: director,
    name: legalEntity.name,
    sameAs: VERIFIED_SAME_AS,
    telephone: legalEntity.phone,
    url: `${baseOrigin}/`,
    vatID: stripWhitespace(legalEntity.vatNumber),
  };
};

export const buildWebSiteNode = (origin = SITE_ORIGIN): WebSiteNode => {
  const baseOrigin = normalizeOrigin(origin);

  return {
    "@id": websiteIdFor(baseOrigin),
    "@type": "WebSite",
    description: DEFAULT_WEBSITE_DESCRIPTION,
    inLanguage: "en",
    name: legalEntity.name,
    publisher: { "@id": orgIdFor(baseOrigin) },
    url: `${baseOrigin}/`,
  };
};

interface BuildSoftwareApplicationOptions {
  readonly includeTierOffers?: boolean | undefined;
  readonly origin?: string | undefined;
  readonly softwareVersion?: string | undefined;
}

const buildSoftwareOffers = (
  baseOrigin: string,
  includeTierOffers: boolean
): readonly SoftwareOfferNode[] | SoftwareAggregateOfferNode => {
  const pricingUrl = canonicalPageUrl("/pricing", baseOrigin);

  if (!includeTierOffers) {
    const monthlyPrices = marketingPricingCards.map(
      (card) => planRateCard[card.tier].monthlyPriceUsdCents
    );

    const lowCents = Math.min(...monthlyPrices);
    const highCents = Math.max(...monthlyPrices);

    return {
      "@type": "AggregateOffer",
      availability: ONLINE_ONLY_AVAILABILITY,
      highPrice: formatUsdPrice(highCents),
      lowPrice: formatUsdPrice(lowCents),
      offerCount: marketingPricingCards.length,
      priceCurrency: "USD",
      url: pricingUrl,
    };
  }

  return marketingPricingCards.map((card): SoftwareOfferNode => {
    const monthlyCents = planRateCard[card.tier].monthlyPriceUsdCents;
    const price = formatUsdPrice(monthlyCents);
    const isSelfHosted = card.tier === "selfHosted";
    const isPaid = monthlyCents > 0;

    const offerUrl = isSelfHosted
      ? canonicalPageUrl(card.ctaHref, baseOrigin)
      : pricingUrl;

    if (isSelfHosted) {
      return {
        "@type": "Offer",
        availability: ONLINE_ONLY_AVAILABILITY,
        category: "self-hosted",
        description: card.description,
        name: card.name,
        price,
        priceCurrency: "USD",
        url: offerUrl,
      };
    }

    const priceSpecification: UnitPriceSpecificationNode = isPaid
      ? {
          "@type": "UnitPriceSpecification",
          billingDuration: 1,
          billingIncrement: 1,
          price,
          priceCurrency: "USD",
          unitCode: "MON",
          valueAddedTaxIncluded: false,
        }
      : {
          "@type": "UnitPriceSpecification",
          billingDuration: 1,
          billingIncrement: 1,
          price,
          priceCurrency: "USD",
          unitCode: "MON",
        };

    return {
      "@type": "Offer",
      availability: ONLINE_ONLY_AVAILABILITY,
      category: "subscription",
      description: card.description,
      name: card.name,
      price,
      priceCurrency: "USD",
      priceSpecification,
      url: offerUrl,
    };
  });
};

export const buildSoftwareApplicationNode = (
  options: BuildSoftwareApplicationOptions = {}
): SoftwareApplicationNode => {
  const baseOrigin = normalizeOrigin(options.origin ?? SITE_ORIGIN);
  const includeTierOffers = options.includeTierOffers ?? true;
  const orgRef: JsonLdReference = { "@id": orgIdFor(baseOrigin) };

  const socialLabels = marketingPlatformSpecs
    .map((spec) => spec.label)
    .join(", ");

  const adLabels = marketingAdNetworks
    .map((network) => network.label)
    .join(" and ");

  const featureList: readonly string[] = [
    `Social publishing across ${String(marketingPlatformSpecs.length)} networks: ${socialLabels}`,
    `Paid ads control and guardrails for ${adLabels}`,
    `Model Context Protocol (MCP) server with ${String(mcpToolCount)} tools for AI agents`,
    "Unified organic and paid analytics",
    "Client review links and account connect links",
    "REST API, TypeScript SDK, Python SDK, and CLI",
    "Open-source AGPL-3.0-only self-hosting with Docker Compose",
  ];

  const version = options.softwareVersion?.trim();

  const node: Mutable<SoftwareApplicationNode> = {
    "@id": softwareIdFor(baseOrigin),
    "@type": ["SoftwareApplication", "WebApplication"],
    applicationCategory: "BusinessApplication",
    applicationSubCategory:
      "Social Media Management and Paid Ads Control Plane",
    author: orgRef,
    downloadUrl: "https://github.com/peal-social/peal",
    featureList,
    isAccessibleForFree: true,
    license: AGPL_SPDX_URL,
    name: legalEntity.name,
    offers: buildSoftwareOffers(baseOrigin, includeTierOffers),
    operatingSystem: "Web, Linux, macOS, Windows",
    publisher: orgRef,
    releaseNotes: canonicalPageUrl("/changelog", baseOrigin),
    softwareHelp: {
      "@type": "CreativeWork",
      url: canonicalPageUrl("/docs", baseOrigin),
    },
    url: `${baseOrigin}/`,
  };

  if (version !== undefined && version.length > 0) {
    node.softwareVersion = version;
  }

  return node;
};

interface BuildWebPageOptions {
  readonly breadcrumbId?: string | undefined;
  readonly dateModified?: Date | string | undefined;
  readonly datePublished?: Date | string | undefined;
  readonly description: string;
  readonly isPartOfId?: string | undefined;
  readonly mainEntityId?: string | undefined;
  readonly name: string;
  readonly origin?: string | undefined;
  readonly pageType?: WebPageType | undefined;
  readonly primaryImageUrl?: string | undefined;
  readonly url: string;
}

export const buildWebPageNode = (options: BuildWebPageOptions): WebPageNode => {
  const baseOrigin = normalizeOrigin(options.origin ?? SITE_ORIGIN);
  const canonicalUrl = normalizeUrlOrPath(options.url, baseOrigin);

  const node: Mutable<WebPageNode> = {
    "@id": webpageId(canonicalUrl),
    "@type": options.pageType ?? "WebPage",
    description: options.description,
    inLanguage: "en",
    isPartOf: { "@id": options.isPartOfId ?? websiteIdFor(baseOrigin) },
    name: options.name,
    url: canonicalUrl,
  };

  if (options.breadcrumbId !== undefined) {
    node.breadcrumb = { "@id": options.breadcrumbId };
  }

  if (options.dateModified !== undefined) {
    node.dateModified = formatJsonLdDate(options.dateModified);
  }

  if (options.datePublished !== undefined) {
    node.datePublished = formatJsonLdDate(options.datePublished);
  }

  if (options.mainEntityId !== undefined) {
    node.mainEntity = { "@id": options.mainEntityId };
  }

  if (options.primaryImageUrl !== undefined) {
    node.primaryImageOfPage = {
      "@type": "ImageObject",
      url: resolveAssetUrl(options.primaryImageUrl, baseOrigin),
    };
  }

  return node;
};

export const buildBreadcrumbNode = (
  items: readonly BreadcrumbInputItem[],
  pageUrl: string,
  origin = SITE_ORIGIN
): BreadcrumbListNode | null => {
  if (items.length === 0) {
    return null;
  }

  const baseOrigin = normalizeOrigin(origin);
  const canonicalUrl = normalizeUrlOrPath(pageUrl, baseOrigin);
  const lastIndex = items.length - 1;

  const itemListElement: readonly BreadcrumbListItemNode[] = items.map(
    (item, index) => {
      const resolvedHref =
        index === lastIndex ? (item.href ?? pageUrl) : item.href;

      const listItem: Mutable<BreadcrumbListItemNode> = {
        "@type": "ListItem",
        name: item.label,
        position: index + 1,
      };

      if (resolvedHref !== undefined) {
        listItem.item = normalizeUrlOrPath(resolvedHref, baseOrigin);
      }

      return listItem;
    }
  );

  return {
    "@id": breadcrumbId(canonicalUrl),
    "@type": "BreadcrumbList",
    itemListElement,
  };
};

export const buildFaqNode = (
  items: readonly FaqEntry[],
  pageUrl: string,
  origin = SITE_ORIGIN
): FaqPageNode | null => {
  if (items.length === 0) {
    return null;
  }

  const baseOrigin = normalizeOrigin(origin);
  const canonicalUrl = normalizeUrlOrPath(pageUrl, baseOrigin);

  return {
    "@id": faqId(canonicalUrl),
    "@type": "FAQPage",
    inLanguage: "en",
    isPartOf: { "@id": webpageId(canonicalUrl) },
    mainEntity: items.map((item) => ({
      "@type": "Question",
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer,
      },
      name: item.question,
    })),
    url: canonicalUrl,
  };
};

const nonEmptyString = (value: string | undefined): string | undefined =>
  value !== undefined && value.length > 0 ? value : undefined;

const buildOrganizationAuthor = (
  author: BlogAuthorInput,
  baseOrigin: string,
  orgRef: JsonLdReference
): OrganizationAuthorNode => {
  const orgAuthor: Mutable<OrganizationAuthorNode> = {
    "@type": "Organization",
    name: author.name,
    url: nonEmptyString(author.url) ?? `${baseOrigin}/`,
  };

  if (author.id === "peal-team") {
    orgAuthor.parentOrganization = orgRef;
  }

  return orgAuthor;
};

const buildPersonAuthor = (
  author: BlogAuthorInput,
  orgRef: JsonLdReference
): PersonNode => {
  const person: Mutable<PersonNode> = {
    "@type": "Person",
    name: author.name,
    worksFor: orgRef,
  };

  const jobTitle = nonEmptyString(author.role);

  if (jobTitle !== undefined) {
    person.jobTitle = jobTitle;
  }

  const url = nonEmptyString(author.url);

  if (url !== undefined) {
    person.url = url;
  }

  return person;
};

const toJsonLdAuthor = (
  author: BlogAuthorInput,
  baseOrigin: string
): JsonLdAuthorNode => {
  const orgRef: JsonLdReference = { "@id": orgIdFor(baseOrigin) };

  const isOrganization =
    author.type === "Organization" || author.id === "peal-team";

  return isOrganization
    ? buildOrganizationAuthor(author, baseOrigin, orgRef)
    : buildPersonAuthor(author, orgRef);
};

interface BuildBlogPostingOptions {
  readonly articleSection: string;
  readonly authors: readonly BlogAuthorInput[];
  readonly dateModified?: Date | string | undefined;
  readonly datePublished: Date | string;
  readonly description: string;
  readonly headline: string;
  readonly ogImage?: string | undefined;
  readonly origin?: string | undefined;
  readonly readingMinutes?: number | undefined;
  readonly series?: BlogSeriesInput | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly url: string;
}

const buildSeriesNode = (
  series: BlogSeriesInput,
  baseOrigin: string
): CreativeWorkSeriesNode => {
  const seriesNode: Mutable<CreativeWorkSeriesNode> = {
    "@type": "CreativeWorkSeries",
    name: series.title,
  };

  if (series.url !== undefined) {
    seriesNode.url = normalizeUrlOrPath(series.url, baseOrigin);
  }

  return seriesNode;
};

export const buildBlogPostingNode = (
  options: BuildBlogPostingOptions
): BlogPostingNode => {
  const baseOrigin = normalizeOrigin(options.origin ?? SITE_ORIGIN);
  const canonicalUrl = normalizeUrlOrPath(options.url, baseOrigin);
  const orgRef: JsonLdReference = { "@id": orgIdFor(baseOrigin) };
  const blogRef: JsonLdReference = { "@id": blogIdFor(baseOrigin) };

  const cleanedKeywords = (options.tags ?? []).flatMap((tag) => {
    const trimmed = tag.trim();

    return trimmed.length > 0 ? [trimmed] : [];
  });

  const isPartOf: BlogPostingNode["isPartOf"] =
    options.series === undefined
      ? blogRef
      : [blogRef, buildSeriesNode(options.series, baseOrigin)];

  const publishedIso = formatJsonLdDate(options.datePublished);

  const modifiedIso =
    options.dateModified === undefined
      ? publishedIso
      : formatJsonLdDate(options.dateModified);

  const node: Mutable<BlogPostingNode> = {
    "@id": articleId(canonicalUrl),
    "@type": "BlogPosting",
    articleSection: options.articleSection,
    author: options.authors.map((author) => toJsonLdAuthor(author, baseOrigin)),
    dateModified: modifiedIso,
    datePublished: publishedIso,
    description: options.description,
    headline: options.headline,
    image: resolveAssetUrl(
      options.ogImage ?? DEFAULT_OG_IMAGE_PATH,
      baseOrigin
    ),
    inLanguage: "en",
    isPartOf,
    mainEntityOfPage: { "@id": webpageId(canonicalUrl) },
    publisher: orgRef,
    url: canonicalUrl,
  };

  if (cleanedKeywords.length > 0) {
    node.keywords = cleanedKeywords;
  }

  if (options.series?.order !== undefined) {
    node.position = options.series.order;
  }

  if (options.readingMinutes !== undefined) {
    node.timeRequired = `PT${String(Math.max(1, Math.round(options.readingMinutes)))}M`;
  }

  return node;
};

interface BuildTechArticleOptions {
  readonly articleSection?: string | undefined;
  readonly dateModified?: Date | string | undefined;
  readonly datePublished?: Date | string | undefined;
  readonly dependencies?: string | undefined;
  readonly description: string;
  readonly headline: string;
  readonly image?: string | undefined;
  readonly isPartOfId?: string | undefined;
  readonly keywords?: readonly string[] | undefined;
  readonly origin?: string | undefined;
  readonly proficiencyLevel?: string | undefined;
  readonly softwareVersion?: string | undefined;
  readonly url: string;
}

export const buildTechArticleNode = (
  options: BuildTechArticleOptions
): TechArticleNode => {
  const baseOrigin = normalizeOrigin(options.origin ?? SITE_ORIGIN);
  const canonicalUrl = normalizeUrlOrPath(options.url, baseOrigin);
  const orgRef: JsonLdReference = { "@id": orgIdFor(baseOrigin) };

  const cleanedKeywords = (options.keywords ?? []).flatMap((keyword) => {
    const trimmed = keyword.trim();

    return trimmed.length > 0 ? [trimmed] : [];
  });

  const node: Mutable<TechArticleNode> = {
    "@id": articleId(canonicalUrl),
    "@type": "TechArticle",
    about: { "@id": softwareIdFor(baseOrigin) },
    author: orgRef,
    description: options.description,
    headline: options.headline,
    inLanguage: "en",
    isPartOf: {
      "@id": options.isPartOfId ?? docsCollectionIdFor(baseOrigin),
    },
    mainEntityOfPage: { "@id": webpageId(canonicalUrl) },
    publisher: orgRef,
    url: canonicalUrl,
  };

  if (options.articleSection !== undefined) {
    node.articleSection = options.articleSection;
  }

  if (options.dateModified !== undefined) {
    node.dateModified = formatJsonLdDate(options.dateModified);
  }

  if (options.datePublished !== undefined) {
    node.datePublished = formatJsonLdDate(options.datePublished);
  }

  if (options.dependencies !== undefined) {
    node.dependencies = options.dependencies;
  }

  if (options.image !== undefined) {
    node.image = resolveAssetUrl(options.image, baseOrigin);
  }

  if (cleanedKeywords.length > 0) {
    node.keywords = cleanedKeywords;
  }

  if (options.proficiencyLevel !== undefined) {
    node.proficiencyLevel = options.proficiencyLevel;
  }

  if (options.softwareVersion !== undefined) {
    node.version = options.softwareVersion;
  }

  return node;
};

interface BuildApiReferenceOptions {
  readonly dateModified?: Date | string | undefined;
  readonly description: string;
  readonly endpointPath: string;
  readonly groupLabel: string;
  readonly headline: string;
  readonly httpMethod: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "SSE";
  readonly origin?: string | undefined;
  readonly scope?: string | undefined;
  readonly url: string;
}

export const buildApiReferenceNode = (
  options: BuildApiReferenceOptions
): ApiReferenceNode => {
  const baseOrigin = normalizeOrigin(options.origin ?? SITE_ORIGIN);
  const canonicalUrl = normalizeUrlOrPath(options.url, baseOrigin);
  const orgRef: JsonLdReference = { "@id": orgIdFor(baseOrigin) };

  const keywords = [
    options.httpMethod,
    options.groupLabel,
    ...(options.scope !== undefined && options.scope.length > 0
      ? [options.scope]
      : []),
  ];

  const node: Mutable<ApiReferenceNode> = {
    "@id": articleId(canonicalUrl),
    "@type": "APIReference",
    about: { "@id": softwareIdFor(baseOrigin) },
    alternateName: `${options.httpMethod} ${options.endpointPath}`,
    articleSection: options.groupLabel,
    author: orgRef,
    description: options.description,
    headline: options.headline,
    inLanguage: "en",
    isPartOf: { "@id": apiRefCollectionIdFor(baseOrigin) },
    keywords,
    mainEntityOfPage: { "@id": webpageId(canonicalUrl) },
    programmingModel: options.httpMethod === "SSE" ? "SSE" : "REST",
    publisher: orgRef,
    targetPlatform: "HTTP",
    url: canonicalUrl,
  };

  if (options.dateModified !== undefined) {
    node.dateModified = formatJsonLdDate(options.dateModified);
  }

  return node;
};

export const buildItemListNode = (
  items: readonly ItemListEntryInput[],
  pageUrl: string,
  name: string,
  origin = SITE_ORIGIN
): ItemListNode | null => {
  if (items.length === 0) {
    return null;
  }

  const baseOrigin = normalizeOrigin(origin);
  const canonicalUrl = normalizeUrlOrPath(pageUrl, baseOrigin);

  return {
    "@id": itemListId(canonicalUrl),
    "@type": "ItemList",
    itemListElement: items.map((item, index) => {
      const listItem: Mutable<ItemListItemNode> = {
        "@type": "ListItem",
        name: item.name,
        position: index + 1,
        url: normalizeUrlOrPath(item.url, baseOrigin),
      };

      if (item.description !== undefined && item.description.length > 0) {
        listItem.description = item.description;
      }

      return listItem;
    }),
    name,
    numberOfItems: items.length,
  };
};

export const buildJsonLdGraph = (
  nodes: readonly (JsonLdGraphNode | null | undefined)[]
): JsonLdGraph => {
  const seenIds = new Set<string>();
  const graph: JsonLdGraphNode[] = [];

  for (const node of nodes) {
    if (node === null || node === undefined) {
      continue;
    }

    if (seenIds.has(node["@id"])) {
      continue;
    }

    seenIds.add(node["@id"]);
    graph.push(node);
  }

  return {
    "@context": "https://schema.org",
    "@graph": graph,
  };
};

export const serializeJsonLd = (graph: JsonLdGraph): string =>
  JSON.stringify(graph).replaceAll(
    /[<>&\u2028\u2029]/gu,
    (char) => JSON_LD_ESCAPE_MAP.get(char) ?? char
  );

/**
 * Parses an English date label (e.g. `"December 25, 2026"`) into an ISO-8601
 * calendar date (`"2026-12-25"`). Returns `undefined` if invalid.
 */
export const parseEnglishDateToIso = (label: string): string | undefined => {
  const match =
    /^(?<month>[A-Za-z]+)\s+(?<day>\d{1,2}),\s*(?<year>\d{4})$/u.exec(
      label.trim()
    );

  if (match === null) {
    return undefined;
  }

  const monthRaw = match.groups?.["month"]?.toLowerCase() ?? "";
  const monthIndex = ENGLISH_MONTH_MAP.get(monthRaw);
  const day = Number(match.groups?.["day"]);
  const year = Number(match.groups?.["year"]);

  if (
    monthIndex === undefined ||
    !Number.isInteger(day) ||
    !Number.isInteger(year)
  ) {
    return undefined;
  }

  const utcDate = new Date(Date.UTC(year, monthIndex, day));

  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== monthIndex ||
    utcDate.getUTCDate() !== day
  ) {
    return undefined;
  }

  const yearText = String(year).padStart(4, "0");
  const monthText = String(monthIndex + 1).padStart(2, "0");
  const dayText = String(day).padStart(2, "0");

  return `${yearText}-${monthText}-${dayText}`;
};
