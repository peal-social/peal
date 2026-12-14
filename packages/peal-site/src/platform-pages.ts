import { PlatformSchema } from "peal-contract/platform";
import type { Platform } from "peal-contract/platform";
import { freeAccountsOf, rateCard } from "peal-contract/rate-card";
import {
  maxFollowUps,
  maxMediaPerPost,
  platformRules,
  textLimitsOf,
} from "peal-domain-publishing/Rules/PostText";
import type {
  PlatformRules,
  TextLimit,
  TextUnit,
} from "peal-domain-publishing/Rules/PostText";
import { siteEntries } from "peal-ui/lib/site/platforms";

import { idempotencyKey, socialAccountIds } from "./code/snippets.ts";
import { localePaths } from "./i18n/locales.ts";
import type { Locale } from "./i18n/locales.ts";

// Platform-specific API & scheduling landing pages (/platforms and
// /platforms/<slug>, EN & FR, plus /platforms/<slug>.md), derived directly
// from peal-contract's PlatformSchema and peal-domain-publishing's PostText
// rules (the exact same source of truth as packages/peal-docs/platform-variables.ts).

export interface PlatformProfile {
  readonly analytics: { readonly en: string; readonly fr: string };
  readonly auth: { readonly en: string; readonly fr: string };
  readonly category: "chat" | "social";
  readonly inbox: { readonly en: string; readonly fr: string };
  readonly name: string;
  readonly notes: { readonly en: string; readonly fr: string };
  readonly platform: Platform;
  readonly slug: string;
  readonly webhooks: readonly string[];
}

export const platformProfiles: Readonly<Record<Platform, PlatformProfile>> = {
  bluesky: {
    analytics: {
      en: "Post likes, reposts, replies, quotes, and follower counts",
      fr: "Mentions J’aime, republications, réponses, citations et abonnés",
    },
    auth: {
      en: "AT Protocol OAuth or app password for any Bluesky handle or custom PDS",
      fr: "OAuth AT Protocol ou mot de passe d’application pour tout identifiant Bluesky ou PDS personnalisé",
    },
    category: "social",
    inbox: {
      en: "Post replies and direct messages (opt-in)",
      fr: "Réponses aux publications et messages privés (opt-in)",
    },
    name: "Bluesky",
    notes: {
      en: "Supports native multi-post threads, rich facets (links and mentions), and visible image alt text counted by Unicode graphemes.",
      fr: "Prend en charge les fils natifs, les liens/mentions enrichis et le texte alternatif visible, compté en graphèmes Unicode.",
    },
    platform: "bluesky",
    slug: "bluesky",
    webhooks: ["post.published", "post.failed", "post.unconfirmed"],
  },
  discord: {
    analytics: {
      en: "Write-only chat channel (no post impression metrics)",
      fr: "Canal de messagerie en écriture seule (pas de métriques d’impressions)",
    },
    auth: {
      en: "Channel webhook URL or bot credentials scoped to a Discord server channel",
      fr: "URL de webhook de salon ou jeton de bot limité à un salon Discord",
    },
    category: "chat",
    inbox: {
      en: "Write-only publishing channel (no inbox ingestion)",
      fr: "Publication en écriture seule (pas de boîte de réception)",
    },
    name: "Discord",
    notes: {
      en: "Enforces Discord's combined payload size cap per message part and delivers Markdown-formatted announcements with attachments.",
      fr: "Applique le plafond de taille combinée de Discord par message et diffuse des annonces Markdown avec pièces jointes.",
    },
    platform: "discord",
    slug: "discord",
    webhooks: ["post.published", "post.failed", "post.unconfirmed"],
  },
  facebook: {
    analytics: {
      en: "Facebook Page post reach, reactions, comments, shares, and Page insights",
      fr: "Portée, réactions, commentaires, partages et statistiques de Page Facebook",
    },
    auth: {
      en: "Meta Graph API OAuth 2.0 with Page-level publishing and insights tokens",
      fr: "OAuth 2.0 Meta Graph API avec jetons de publication et statistiques par Page",
    },
    category: "social",
    inbox: {
      en: "Page comments, private replies, and Messenger threads (subject to Meta App Review)",
      fr: "Commentaires de Page, réponses privées et fils Messenger (soumis à Meta App Review)",
    },
    name: "Facebook",
    notes: {
      en: "Supports Facebook Page feed posts, multi-photo carousels, video uploads, follow-up comments, and post boosting via Peal's Ads API.",
      fr: "Prend en charge les publications de Page, carrousels photo, vidéos, commentaires de suivi et le boost via l’API Ads de Peal.",
    },
    platform: "facebook",
    slug: "facebook",
    webhooks: ["post.published", "post.failed", "post.unconfirmed"],
  },
  googleBusiness: {
    analytics: {
      en: "Location update publishing status (insights subject to Google API access)",
      fr: "Statut des publications d’établissement (statistiques selon accès API Google)",
    },
    auth: {
      en: "Google Business Profile OAuth 2.0 per verified business location",
      fr: "OAuth 2.0 Google Business Profile par établissement vérifié",
    },
    category: "social",
    inbox: {
      en: "Customer reviews and owner replies (subject to Google API access)",
      fr: "Avis clients et réponses du propriétaire (selon accès API Google)",
    },
    name: "Google Business Profile",
    notes: {
      en: "Publishes local business updates, offers, and events directly to Google Search and Maps listings while centralizing review replies.",
      fr: "Publie des actualités, offres et événements sur Google Search et Maps tout en centralisant les réponses aux avis.",
    },
    platform: "googleBusiness",
    slug: "google-business",
    webhooks: ["post.published", "post.failed", "post.unconfirmed"],
  },
  instagram: {
    analytics: {
      en: "Impressions, reach, likes, comments, saves, shares, and Reels plays",
      fr: "Impressions, portée, mentions J’aime, commentaires, enregistrements, partages et lectures Reels",
    },
    auth: {
      en: "Instagram Business / Creator OAuth 2.0 via Meta Graph API or Instagram Login",
      fr: "OAuth 2.0 Instagram Business / Créateur via Meta Graph API ou connexion Instagram",
    },
    category: "social",
    inbox: {
      en: "Post comments, private replies, and DMs (subject to Meta App Review)",
      fr: "Commentaires, réponses privées et messages directs (soumis à Meta App Review)",
    },
    name: "Instagram",
    notes: {
      en: "Requires at least one image or video per post; handles async container creation, Reels/Story formats, carousels, and first comments automatically.",
      fr: "Exige au moins une image ou vidéo par publication ; gère automatiquement les conteneurs asynchrones, Reels, Stories, carrousels et premiers commentaires.",
    },
    platform: "instagram",
    slug: "instagram",
    webhooks: ["post.published", "post.failed", "post.unconfirmed"],
  },
  linkedin: {
    analytics: {
      en: "Company Page impressions, clicks, reactions, comments, shares, and follower stats",
      fr: "Impressions, clics, réactions, commentaires, partages et abonnés pour les Pages entreprise",
    },
    auth: {
      en: "LinkedIn OAuth 2.0 for personal profiles and organization Company Pages",
      fr: "OAuth 2.0 LinkedIn pour les profils personnels et les Pages entreprise",
    },
    category: "social",
    inbox: {
      en: "Company Page comments (subject to LinkedIn comment scopes)",
      fr: "Commentaires de Page entreprise (selon les scopes commentaires LinkedIn)",
    },
    name: "LinkedIn",
    notes: {
      en: "Supports multi-image posts, native video uploads, PDF carousel documents, and follow-up comments with exact escaped UTF-16 counting.",
      fr: "Prend en charge les carrousels photo, vidéos natives, documents PDF et commentaires de suivi avec comptage UTF-16 exact.",
    },
    platform: "linkedin",
    slug: "linkedin",
    webhooks: ["post.published", "post.failed", "post.unconfirmed"],
  },
  mastodon: {
    analytics: {
      en: "Favourites, boosts (reblogs), replies, and account follower counts",
      fr: "Favoris, partages (reblogs), réponses et nombre d’abonnés",
    },
    auth: {
      en: "Per-instance Mastodon OAuth 2.0 supporting any public or self-hosted ActivityPub server",
      fr: "OAuth 2.0 par instance Mastodon, compatible avec tout serveur ActivityPub public ou auto-hébergé",
    },
    category: "social",
    inbox: {
      en: "Mentions, replies, and direct messages (opt-in)",
      fr: "Mentions, réponses et messages privés (opt-in)",
    },
    name: "Mastodon",
    notes: {
      en: "Supports native threads, content warnings, visibility scopes, and visible image alt text across federated instances.",
      fr: "Prend en charge les fils natifs, avertissements de contenu, niveaux de visibilité et textes alternatifs sur toute instance fédérée.",
    },
    platform: "mastodon",
    slug: "mastodon",
    webhooks: ["post.published", "post.failed", "post.unconfirmed"],
  },
  pinterest: {
    analytics: {
      en: "Pin impressions, outbound clicks, saves, and pin click metrics",
      fr: "Impressions d’épingles, clics sortants, enregistrements et clics",
    },
    auth: {
      en: "Pinterest OAuth 2.0 with board selection per target",
      fr: "OAuth 2.0 Pinterest avec choix du tableau par cible",
    },
    category: "social",
    inbox: {
      en: "Publishing and analytics focused (no inbox ingestion)",
      fr: "Axé publication et analytique (pas de boîte de réception)",
    },
    name: "Pinterest",
    notes: {
      en: "Media is required on every Pin; supports destination URLs, board targeting, alt text, and video Pins.",
      fr: "Un média est obligatoire pour chaque épingle ; gère URL de destination, ciblage de tableau, texte alternatif et épingles vidéo.",
    },
    platform: "pinterest",
    slug: "pinterest",
    webhooks: ["post.published", "post.failed", "post.unconfirmed"],
  },
  slack: {
    analytics: {
      en: "Write-only chat channel (no impression analytics)",
      fr: "Canal de messagerie en écriture seule (pas de métriques)",
    },
    auth: {
      en: "Slack OAuth 2.0 app sign-in scoped to selected workspace channels",
      fr: "Connexion OAuth 2.0 Slack limitée aux canaux sélectionnés de l’espace",
    },
    category: "chat",
    inbox: {
      en: "Write-only publishing channel",
      fr: "Publication en écriture seule",
    },
    name: "Slack",
    notes: {
      en: "Schedules release notes, campaign updates, and threaded replies into Slack channels alongside external social posts.",
      fr: "Programme notes de version, annonces et réponses en fil dans vos canaux Slack en même temps que vos publications sociales.",
    },
    platform: "slack",
    slug: "slack",
    webhooks: ["post.published", "post.failed", "post.unconfirmed"],
  },
  snapchat: {
    analytics: {
      en: "Public profile publishing status tracking",
      fr: "Suivi d’état des publications sur profil public",
    },
    auth: {
      en: "Snapchat Public Profile OAuth 2.0",
      fr: "OAuth 2.0 Profil Public Snapchat",
    },
    category: "social",
    inbox: {
      en: "Publishing focused (no inbox ingestion)",
      fr: "Axé publication (pas de boîte de réception)",
    },
    name: "Snapchat",
    notes: {
      en: "Publishes vertical media Stories and Spotlight content to Snapchat Public Profiles with media validation prior to scheduling.",
      fr: "Publie Stories et contenus Spotlight verticaux sur les profils publics Snapchat avec validation média avant programmation.",
    },
    platform: "snapchat",
    slug: "snapchat",
    webhooks: ["post.published", "post.failed", "post.unconfirmed"],
  },
  telegram: {
    analytics: {
      en: "Write-only broadcast channel or group",
      fr: "Canal ou groupe de diffusion en écriture seule",
    },
    auth: {
      en: "Telegram Bot token paired with target channel or group chat ID",
      fr: "Jeton de bot Telegram associé à l’identifiant du canal ou du groupe",
    },
    category: "chat",
    inbox: {
      en: "Write-only publishing channel",
      fr: "Publication en écriture seule",
    },
    name: "Telegram",
    notes: {
      en: "Applies separate limits for text-only messages versus media captions and supports grouped photo/video albums.",
      fr: "Applique des limites distinctes entre messages texte seul et légendes de médias, et gère les albums photo/vidéo.",
    },
    platform: "telegram",
    slug: "telegram",
    webhooks: ["post.published", "post.failed", "post.unconfirmed"],
  },
  threads: {
    analytics: {
      en: "Views, likes, replies, reposts, quotes, and follower insights",
      fr: "Vues, mentions J’aime, réponses, republications, citations et abonnés",
    },
    auth: {
      en: "Meta Threads OAuth 2.0",
      fr: "OAuth 2.0 Meta Threads",
    },
    category: "social",
    inbox: {
      en: "Publishing and analytics focused",
      fr: "Axé publication et analytique",
    },
    name: "Threads",
    notes: {
      en: "Supports multi-post Threads chains, carousels, and accurate emoji-byte character counting before scheduling.",
      fr: "Prend en charge les fils Threads multi-parties, carrousels et le comptage précis des emojis en octets avant programmation.",
    },
    platform: "threads",
    slug: "threads",
    webhooks: ["post.published", "post.failed", "post.unconfirmed"],
  },
  tiktok: {
    analytics: {
      en: "Video views, likes, comments, shares, and creator follower metrics",
      fr: "Vues vidéo, mentions J’aime, commentaires, partages et abonnés",
    },
    auth: {
      en: "TikTok OAuth 2.0 with Content Posting API scopes",
      fr: "OAuth 2.0 TikTok avec les scopes Content Posting API",
    },
    category: "social",
    inbox: {
      en: "Publishing and analytics focused",
      fr: "Axé publication et analytique",
    },
    name: "TikTok",
    notes: {
      en: "Requires video or photo-carousel media; handles chunked upload, processing status polling, privacy levels, and UTF-16 caption limits.",
      fr: "Exige une vidéo ou un carrousel photo ; gère l’upload découpé, le suivi de traitement, la confidentialité et les limites UTF-16.",
    },
    platform: "tiktok",
    slug: "tiktok",
    webhooks: ["post.published", "post.failed", "post.unconfirmed"],
  },
  x: {
    analytics: {
      en: "Opt-in per workspace (daily reads passed through at X's published pay-per-use rates)",
      fr: "Optionnel par espace (lectures quotidiennes refacturées au tarif public de X sans marge)",
    },
    auth: {
      en: "X OAuth 2.0 with PKCE and automatic refresh token rotation",
      fr: "OAuth 2.0 X avec PKCE et rotation automatique des jetons",
    },
    category: "social",
    inbox: {
      en: "Publishing focused (X API calls passed through at X's published rates)",
      fr: "Axé publication (appels API X refacturés au tarif public de X sans marge)",
    },
    name: "X",
    notes: {
      en: "Supports multi-tweet threads, media uploads, X's weighted character counting (URLs = 23 chars), and transparent pass-through of X's pay-per-use API fees with a default spend ceiling.",
      fr: "Prend en charge les fils, médias, le comptage pondéré de X et la refacturation transparente à prix coûtant de l’API X avec plafond par défaut.",
    },
    platform: "x",
    slug: "x",
    webhooks: ["post.published", "post.failed", "post.unconfirmed"],
  },
  youtube: {
    analytics: {
      en: "Video views, likes, comments, and channel subscriber counts",
      fr: "Vues vidéo, mentions J’aime, commentaires et abonnés de chaîne",
    },
    auth: {
      en: "Google OAuth 2.0 for YouTube channels",
      fr: "OAuth 2.0 Google pour chaînes YouTube",
    },
    category: "social",
    inbox: {
      en: "Video comments in PealCreative (in-person human replies only; automated replies disabled)",
      fr: "Commentaires vidéo dans PealCreative (réponses humaines en personne uniquement ; réponses automatiques désactivées)",
    },
    name: "YouTube",
    notes: {
      en: "Publishes standard videos and YouTube Shorts with resumable video uploads, title/description UTF-8 byte validation, and explicit visibility controls. Any YouTube post created via API or MCP requires explicit human approval in PealCreative before uploading.",
      fr: "Publie vidéos classiques et YouTube Shorts avec upload résumable, validation octets UTF-8 et choix explicite de visibilité. Toute publication YouTube créée par API ou MCP requiert une approbation humaine explicite dans PealCreative avant la mise en ligne.",
    },
    platform: "youtube",
    slug: "youtube",
    webhooks: ["post.published", "post.failed", "post.unconfirmed"],
  },
};

export const platformSlugs = PlatformSchema.literals.map(
  (platform) => platformProfiles[platform].slug
);

export const platformBySlug = (
  slug: string | undefined
): Platform | undefined =>
  PlatformSchema.literals.find(
    (platform) => platformProfiles[platform].slug === slug
  );

export const platformStaticPaths = () =>
  localePaths().flatMap(({ params }) =>
    PlatformSchema.literals.map((p) => ({
      params: { ...params, platform: platformProfiles[p].slug },
    }))
  );

const unitLabel = (locale: Locale, unit: TextUnit, name: string): string => {
  if (unit === "utf8Bytes") {
    return locale === "fr" ? "octets UTF-8" : "UTF-8 bytes";
  }

  if (unit === "graphemes" || unit === "codePoints") {
    return locale === "fr" ? "caractères" : "characters";
  }

  return locale === "fr"
    ? `caractères (comptage ${name})`
    : `characters (${name} counting)`;
};

const fmtNum = (locale: Locale, value: number): string =>
  new Intl.NumberFormat(locale).format(value);

const fmtLimit = (locale: Locale, name: string, limit: TextLimit): string =>
  `${fmtNum(locale, limit.maximum)} ${unitLabel(locale, limit.unit, name)}`;

const fmtMedia = (locale: Locale, rules: PlatformRules): string => {
  const maxFiles = Math.min(rules.maxMedia ?? maxMediaPerPost, maxMediaPerPost);

  const parts = [
    locale === "fr"
      ? `Jusqu’à ${maxFiles} fichiers`
      : `Up to ${maxFiles} files`,
  ];

  if (rules.media?.maxVideos === 1) {
    parts.push(locale === "fr" ? "1 vidéo max" : "max 1 video");
  }

  if (rules.mediaRequired) {
    parts.push(locale === "fr" ? "média obligatoire" : "media required");
  }

  return parts.join(", ");
};

const fmtFollowUps = (locale: Locale, rules: PlatformRules): string => {
  if (rules.followUps === undefined) {
    return locale === "fr" ? "Publication unique" : "Single post";
  }

  const count = Math.min(rules.followUps.maximum, maxFollowUps);

  if (rules.followUps.kind === "thread") {
    return locale === "fr"
      ? `Fil jusqu’à ${count} parties de plus`
      : `Thread up to ${count} follow-up parts`;
  }

  return locale === "fr"
    ? `Jusqu’à ${count} commentaires de suivi`
    : `Up to ${count} follow-up comments`;
};

const fmtPayload = (locale: Locale, rules: PlatformRules): string => {
  const maxBytes = rules.media?.maxTotalByteSize;

  if (maxBytes === undefined) {
    return locale === "fr"
      ? "Pas de plafond combiné propre"
      : "No combined request cap";
  }

  const mib = maxBytes / (1024 * 1024);

  return `${fmtNum(locale, mib)} ${locale === "fr" ? "Mio" : "MiB"}`;
};

const fmtFormats = (locale: Locale, rules: PlatformRules): string =>
  [
    locale === "fr" ? "Fil principal" : "Feed",
    ...Object.keys(rules.postFormats ?? {}),
  ].join(", ");

const fmtAlt = (locale: Locale, rules: PlatformRules): string => {
  if (rules.media?.showsAltText === true) {
    return locale === "fr" ? "Affiché" : "Shown";
  }

  return locale === "fr" ? "Non affiché" : "Not shown";
};

export interface PlatformLimitsSummary {
  readonly altText: string;
  readonly followUps: string;
  readonly formats: string;
  readonly media: string;
  readonly mediaPayload: string;
  readonly text: string;
  readonly textWithMedia: string;
}

/** Exact limits for one platform, derived directly from PostText.platformRules. */
export const platformLimitsSummary = (
  platform: Platform,
  locale: Locale
): PlatformLimitsSummary => {
  const rules = platformRules[platform];
  const { name } = platformProfiles[platform];
  const sep = locale === "fr" ? " ; " : "; ";

  return {
    altText: fmtAlt(locale, rules),
    followUps: fmtFollowUps(locale, rules),
    formats: fmtFormats(locale, rules),
    media: fmtMedia(locale, rules),
    mediaPayload: fmtPayload(locale, rules),
    text: rules.textLimits
      .map((limit) => fmtLimit(locale, name, limit))
      .join(sep),
    textWithMedia: textLimitsOf(rules, true)
      .map((limit) => fmtLimit(locale, name, limit))
      .join(sep),
  };
};

export interface PlatformPageData {
  readonly answer: string;
  readonly code: {
    readonly mcp: string;
    readonly sdk: string;
  };
  readonly description: string;
  readonly docsUrl: string;
  readonly faqs: readonly {
    readonly answer: string;
    readonly question: string;
  }[];
  readonly limits: PlatformLimitsSummary;
  readonly profile: PlatformProfile;
  readonly title: string;
}

const [firstAccount] = socialAccountIds;

const sdkExampleFor = (profile: PlatformProfile): string =>
  `import { createPeal } from "@peal-social/sdk";

const peal = createPeal({ apiKey: process.env.PEAL_API_KEY ?? "" });

const { data, error } = await peal.posts.create({
  headers: { "idempotency-key": "${idempotencyKey}" },
  body: {
    content: {
      parts: [{ text: "Scheduled update for ${profile.name} via Peal API." }],
    },
    targets: [{ socialAccountId: "${firstAccount}" }],
    schedule: { type: "now" },
  },
});`;

const mcpExampleFor = (profile: PlatformProfile): string =>
  `# Connect Claude Code or Cursor to Peal's remote MCP server:
claude mcp add --transport http peal https://app.peal.social/api/mcp

# Ask your agent:
# "Validate and schedule a ${profile.name} post for tomorrow at 09:00 UTC using my connected ${profile.name} account."`;

export const platformPageData = (
  platform: Platform,
  locale: Locale
): PlatformPageData => {
  const profile = platformProfiles[platform];
  const limits = platformLimitsSummary(platform, locale);
  const free = fmtNum(locale, freeAccountsOf(rateCard));
  const fr = locale === "fr";

  const docsUrl =
    locale === "en"
      ? `https://docs.peal.social/peal-creative/channels/platforms/${profile.slug}`
      : `https://docs.peal.social/peal-creative/channels/platforms/${profile.slug}`;

  const title = fr
    ? `API ${profile.name} et programmation — Peal`
    : `${profile.name} API & Scheduling Integration`;

  const description = fr
    ? `Publiez et programmez sur ${profile.name} via l’API OpenAPI 3.1, le SDK TypeScript, le CLI ou le serveur MCP de Peal. Limite texte : ${limits.text}. ${free} premiers comptes gratuits.`
    : `Schedule and publish to ${profile.name} via Peal's OpenAPI 3.1 REST API, TypeScript SDK, CLI, or MCP server. Text limit: ${limits.text}. First ${free} accounts free.`;

  const answer = fr
    ? `Peal connecte ${profile.name} (${profile.auth.fr}) à un seul contrat OpenAPI 3.1, un SDK TypeScript et un serveur MCP. Chaque publication est validée avant envoi contre les règles exactes de ${profile.name} (${limits.text}, ${limits.media.toLowerCase()}, ${limits.followUps.toLowerCase()}).`
    : `Peal connects ${profile.name} (${profile.auth.en}) behind one OpenAPI 3.1 API, TypeScript SDK, CLI, and remote MCP server. Every post is pre-validated against ${profile.name}'s exact publishing rules (${limits.text}; ${limits.media.toLowerCase()}; ${limits.followUps.toLowerCase()}).`;

  const faqs = fr
    ? [
        {
          answer: `Texte : ${limits.text} (avec média : ${limits.textWithMedia}). Médias : ${limits.media}. Formats : ${limits.formats}. Suites : ${limits.followUps}.`,
          question: `Quelles sont les limites de publication sur ${profile.name} avec Peal ?`,
        },
        {
          answer: `${profile.auth.fr}. Peal rafraîchit automatiquement les jetons et notifie votre serveur par webhook en cas d’expiration.`,
          question: `Comment connecter un compte ${profile.name} dans Peal ?`,
        },
        {
          answer: `Oui. Vos ${free} premiers comptes connectés (dont ${profile.name}) sont gratuits sans carte bancaire sur Peal Cloud, ou gratuits sans limite en auto-hébergement AGPL-3.0.`,
          question: `Puis-je publier sur ${profile.name} gratuitement via l’API ou MCP ?`,
        },
      ]
    : [
        {
          answer: `Text limit: ${limits.text} (with media: ${limits.textWithMedia}). Media: ${limits.media}. Formats: ${limits.formats}. Follow-ups: ${limits.followUps}.`,
          question: `What are ${profile.name}'s publishing limits in Peal?`,
        },
        {
          answer: `${profile.auth.en}. Peal handles token refresh server-side and emits webhook alerts if a channel requires reconnection.`,
          question: `How does ${profile.name} authentication work in Peal?`,
        },
        {
          answer: `Yes. Your first ${free} connected accounts (including ${profile.name}) are free forever on Peal Cloud with no credit card required, or unlimited when self-hosted under AGPL-3.0.`,
          question: `Can I schedule ${profile.name} posts for free via API or MCP?`,
        },
      ];

  return {
    answer,
    code: {
      mcp: mcpExampleFor(profile),
      sdk: sdkExampleFor(profile),
    },
    description,
    docsUrl,
    faqs,
    limits,
    profile,
    title,
  };
};

export const platformJsonLd = (
  locale: Locale,
  data: PlatformPageData,
  origin: string
) => {
  const cleanOrigin = origin.replaceAll(/\/+$/gu, "");

  const hubUrl =
    locale === "en"
      ? `${cleanOrigin}/platforms/`
      : `${cleanOrigin}/${locale}/platforms/`;

  const pageUrl = `${hubUrl}${data.profile.slug}/`;

  const homeUrl =
    locale === "en" ? `${cleanOrigin}/` : `${cleanOrigin}/${locale}/`;

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "TechArticle",
        description: data.description,
        headline: data.title,
        inLanguage: locale,
        publisher: {
          "@type": "Organization",
          name: "Peal",
          url: cleanOrigin,
        },
        url: pageUrl,
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", item: homeUrl, name: "Peal", position: 1 },
          {
            "@type": "ListItem",
            item: hubUrl,
            name: locale === "fr" ? "Plateformes" : "Platforms",
            position: 2,
          },
          {
            "@type": "ListItem",
            item: pageUrl,
            name: data.profile.name,
            position: 3,
          },
        ],
      },
      {
        "@type": "FAQPage",
        mainEntity: data.faqs.map(({ answer, question }) => ({
          "@type": "Question",
          acceptedAnswer: { "@type": "Answer", text: answer },
          name: question,
        })),
      },
    ],
  };
};

export const platformJsonLdText = (
  locale: Locale,
  data: PlatformPageData,
  origin: string
): string =>
  JSON.stringify(platformJsonLd(locale, data, origin)).replaceAll(
    "<",
    String.raw`\u003c`
  );

/** Clean Markdown mirror for /platforms/<slug>.md. */
export const platformPageMarkdown = (
  platform: Platform,
  origin: string
): string => {
  const cleanOrigin = origin.replaceAll(/\/+$/gu, "");
  const data = platformPageData(platform, "en");
  const { limits, profile } = data;

  return [
    `# ${data.title}`,
    "",
    `> ${data.answer}`,
    "",
    `Canonical URL: ${cleanOrigin}/platforms/${profile.slug}/`,
    `Full Documentation: ${data.docsUrl}`,
    `Pricing: ${cleanOrigin}/pricing.md`,
    "",
    "## Publishing Limits (From peal-domain-publishing)",
    "",
    "| Rule | Value |",
    "| --- | --- |",
    `| Text limit | ${limits.text} |`,
    `| Text limit with media | ${limits.textWithMedia} |`,
    `| Media files | ${limits.media} |`,
    `| Combined media payload | ${limits.mediaPayload} |`,
    `| Threads / follow-ups | ${limits.followUps} |`,
    `| Post formats | ${limits.formats} |`,
    `| Alt text visibility | ${limits.altText} |`,
    "",
    "## Authentication, Analytics, Inbox & Webhooks",
    "",
    `- **Authentication:** ${profile.auth.en}`,
    `- **Analytics:** ${profile.analytics.en}`,
    `- **Inbox:** ${profile.inbox.en}`,
    `- **Webhook events:** ${profile.webhooks.map((event) => `\`${event}\``).join(", ")}`,
    `- **Platform notes:** ${profile.notes.en}`,
    "",
    "## TypeScript SDK Example",
    "",
    "```typescript",
    data.code.sdk,
    "```",
    "",
    "## AI Agent / MCP Example",
    "",
    "```bash",
    data.code.mcp,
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

/** Summary counts for the /platforms hub derived from peal-contract and peal-ui. */
export const platformHubOverview = () => ({
  adNetworks: siteEntries.filter((entry) => entry.group === "ads"),
  blogs: siteEntries.filter((entry) => entry.group === "blog"),
  chats: siteEntries.filter((entry) => entry.group === "chat"),
  publishingPlatforms: PlatformSchema.literals.map(
    (platform) => platformProfiles[platform]
  ),
  socialNetworks: siteEntries.filter((entry) => entry.group === "social"),
});
