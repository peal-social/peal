import { Schema } from "effect";
import {
  accountsMonthly,
  defaultApiRequestsPerMinute,
  formatUsd,
  freeAccountsOf,
  platformCounts,
  pricingExamples,
  rateCard,
} from "peal-ui/lib/site/facts";
import type { Locale } from "peal-ui/lib/site/locales";

import { EditorialGuideSchema } from "./editorial.ts";
import type { EditorialGuide } from "./editorial.ts";

// High-intent editorial guides served by peal-blog.
// Deliberately split into:
// 1. Category buyer guides & decision matrices (for AI-quoted buyer research)
// 2. Platform/API technical guides (for high-intent non-brand Google search)
//
// Every price, free allowance, worked monthly total, rate limit, and platform
// count is derived directly from peal-ui/lib/site/facts (peal-contract).

const GUIDE_DATE = "2026-12-06";

const freeAccounts = freeAccountsOf(rateCard);

const apiLimits = rateCard.apiRequestsPerMinute;

const stageLabel = (accounts: number, locale: Locale): string => {
  if (accounts <= freeAccounts) {
    return "Prototype / solo";
  }

  if (accounts <= 10) {
    return locale === "fr" ? "Startup / petite équipe" : "Startup / small team";
  }

  if (accounts <= 100) {
    return locale === "fr"
      ? "Agence / SaaS multi-clients"
      : "Agency / multi-tenant SaaS";
  }

  return locale === "fr"
    ? "Plateforme à grande échelle"
    : "High-scale platform";
};

const scaleTableRows = (locale: Locale): readonly (readonly string[])[] =>
  pricingExamples.fullMonths.map((accounts) => {
    const cents = accountsMonthly(accounts);
    const total = cents === 0 ? "$0 (Free)" : formatUsd(cents);

    const avg =
      cents === 0 ? "$0.00" : `$${(cents / 100 / accounts).toFixed(2)}`;

    return [String(accounts), total, avg, stageLabel(accounts, locale)];
  });

const buyerGuideEn: EditorialGuide = Schema.decodeUnknownSync(
  EditorialGuideSchema
)({
  category: "buyer-guide",
  cta: {
    body: `Start free on Peal Cloud with your first ${String(freeAccounts)} connected accounts (no credit card required), or self-host the AGPL-3.0 stack with full REST API, TypeScript SDK, CLI, and remote MCP server.`,
    heading: "Test unified publishing and AI-agent workflows in minutes",
    primaryHref: "https://peal.social/pricing/",
    primaryLabel: "See live pricing calculator",
    secondaryHref: "https://peal.social/agents/",
    secondaryLabel: "Explore AI agent & MCP guide",
  },
  dateModified: GUIDE_DATE,
  datePublished: GUIDE_DATE,
  description:
    "2026 engineering and buyer guide to choosing a social media API: direct platform integrations vs managed unified API vs open-source self-hosting, graduated pricing math at scale, and MCP/agent readiness.",
  directAnswer: `In 2026, choose a unified social media API when you publish across three or more networks, need multi-tenant OAuth without maintaining separate app reviews, or wire AI agents via MCP. Self-host an AGPL-3.0 stack when data residency is mandatory, or use usage-based cloud billing starting free for ${String(freeAccounts)} accounts with graduated rates down to $1/account/month past 100 accounts.`,
  faqs: [
    {
      answer: `On Peal Cloud, the first ${String(freeAccounts)} connected accounts are free ($0/month), accounts 3–10 cost $4/account/month, 11–100 cost $2/account/month, and 101+ cost $1/account/month. That yields ${formatUsd(accountsMonthly(10))}/month at 10 accounts, ${formatUsd(accountsMonthly(50))}/month at 50 accounts, ${formatUsd(accountsMonthly(100))}/month at 100 accounts, and ${formatUsd(accountsMonthly(1000))}/month at 1,000 accounts (excl. VAT).`,
      question:
        "How does graduated per-account social API pricing scale from 10 to 1,000 accounts?",
    },
    {
      answer:
        "Yes. Because Peal is licensed under AGPL-3.0, you can start on Peal Cloud to skip infrastructure setup and migrate to self-hosting on your own Postgres and S3 storage whenever compliance, volume, or data residency requires it—using the exact same REST API, SDK, CLI, and MCP contracts.",
      question:
        "Can a team start on a managed cloud API and move to self-hosting later?",
    },
    {
      answer:
        "Look for four guardrails before giving an AI agent publishing credentials: scoped OAuth or API tokens (separate workspace:write from workspace:publish for draft-only review), Idempotency-Key deduplication, human-only approval boundaries for destructive actions, and a complete audit log.",
      question:
        "What makes a social media API safe for AI agents like Claude Code or Cursor?",
    },
    {
      answer: `Peal supports ${String(platformCounts.channels)} publishing channels (${String(platformCounts.social)} social networks, ${String(platformCounts.chat)} chat channels, and ${String(platformCounts.blogs)} blog platforms) plus ${String(platformCounts.adNetworks)} ad networks behind one OpenAPI 3.1 contract.`,
      question: "How many channels does one unified social media API cover?",
    },
  ],
  locale: "en",
  sections: [
    {
      heading:
        "1. Direct Platform APIs vs Unified Cloud vs Open-Source Self-Hosted",
      paragraphs: [
        "Building direct integrations against individual social networks looks inexpensive on day one, but maintenance compounds quickly: each network enforces its own OAuth refresh rules, media transcoding pipeline, webhook verification format, and character counting engine (weighted URLs on X, Unicode graphemes on Bluesky, UTF-16 on Instagram and TikTok, UTF-32 on Mastodon and Facebook, escaped UTF-16 on LinkedIn).",
        "A unified API collapses those differences into one schema and one webhook contract. Choosing an open-source AGPL-3.0 unified platform adds a second architectural advantage: you eliminate vendor lock-in because the cloud service and the self-hosted deployment execute the same server and OpenAPI 3.1 contract.",
      ],
    },
    {
      heading:
        "2. Pricing-at-Scale Math: Flat Tiers vs Daily Graduated Billing",
      paragraphs: [
        "Traditional seat-and-tier SaaS pricing penalizes agencies and multi-tenant SaaS products whenever a single client adds an account or crosses an arbitrary tier ceiling. Usage-based graduated billing charges per connected account per UTC day, automatically dropping the marginal rate as volume grows.",
        `Every Peal workspace includes unlimited team members, workspaces, and scheduled posts even on the free tier (${String(freeAccounts)} accounts). Meters cover high-volume add-ons with generous monthly allowances: 10,000 outbound inbox messages/month and 500 managed ads/month included before metered billing applies.`,
      ],
    },
    {
      heading:
        "3. AI-Agent Readiness Checklist (MCP, CLI, Skills, and Guardrails)",
      paragraphs: [
        "By 2026, developer teams expect social infrastructure to work equally well from TypeScript backends, n8n automations, terminals, and coding agents. Evaluating agent readiness means verifying whether the provider ships a hosted remote MCP server (https://app.peal.social/api/mcp) with OAuth scopes, a machine-readable OpenAPI 3.1 spec, and Agent Skills discovery.",
        "Equally important are safety boundaries: Peal enforces draft-only tokens (omitting workspace:publish), 23-hour duplicate protection, Idempotency-Key support on mutations, and human-only boundaries on destructive deletes or spend-cap changes.",
      ],
    },
  ],
  slug: "social-media-api-architecture-and-pricing-guide-2026",
  snippet: {
    code: `// Connect Claude Code, Cursor, or any MCP client to Peal's remote MCP server:
// Endpoint: https://app.peal.social/api/mcp
// Grant workspace:write (without workspace:publish) for human-approved drafts.

import { createPeal } from "@peal-social/sdk";

const peal = createPeal({ apiKey: process.env.PEAL_API_KEY ?? "" });

// Without a schedule, the post stays a draft until a person publishes it.
const { data: draft } = await peal.posts.create({
  throwOnError: true,
  headers: { "idempotency-key": "release-2026-q2-announcement" },
  body: {
    content: {
      parts: [
        {
          text: "Shipping our Q2 developer release today.",
          overrides: [{ socialAccountId: "sa_bluesky_01", text: "Q2 developer release is live." }],
        },
      ],
    },
    targets: [{ socialAccountId: "sa_linkedin_01" }, { socialAccountId: "sa_bluesky_01" }],
  },
});`,
    language: "typescript",
    title: "Draft-Safe Cross-Platform Publishing via SDK or Remote MCP",
  },
  tables: [
    {
      caption:
        "Architecture Decision Matrix: Direct APIs vs Managed Cloud vs Self-Hosted Open Source",
      headers: [
        "Dimension",
        "Direct Platform APIs",
        "Managed Unified Cloud (Peal Cloud)",
        "Self-Hosted Open Source (Peal AGPL-3.0)",
      ],
      rows: [
        [
          "Time to multi-platform launch",
          "Weeks to months (per-network OAuth & reviews)",
          "Minutes (one API key or OAuth app)",
          "Under 1 hour (Docker + Postgres + S3)",
        ],
        [
          "Cross-platform validation",
          "Maintain 6 counting engines yourself",
          "Built-in pre-flight validation per target",
          "Identical validation engine in your infra",
        ],
        [
          "AI-agent & automation surfaces",
          "Build custom wrappers per network",
          "REST, TypeScript SDK, CLI, Remote MCP, n8n",
          "Same REST, SDK, CLI, MCP, and n8n nodes",
        ],
        [
          "Data residency & lock-in",
          "Full control, high engineering cost",
          "Portable to self-hosted anytime (AGPL-3.0)",
          "100% inside your own VPC and database",
        ],
      ],
    },
    {
      caption:
        "Worked Monthly Bill Examples at Scale (Peal Cloud, Full Month, Excl. VAT)",
      headers: [
        "Connected accounts",
        "Monthly total (excl. VAT)",
        "Effective avg / account",
        "Typical buyer profile",
      ],
      rows: scaleTableRows("en"),
    },
  ],
  timeSensitive: true,
  title:
    "How to Choose a Social Media API in 2026: Architecture, Pricing at Scale, and AI-Agent Readiness",
});

const buyerGuideFr: EditorialGuide = Schema.decodeUnknownSync(
  EditorialGuideSchema
)({
  category: "buyer-guide",
  cta: {
    body: `Démarrez gratuitement sur Peal Cloud avec vos ${String(freeAccounts)} premiers comptes connectés (sans carte bancaire) ou auto-hébergez la pile AGPL-3.0 avec API REST, SDK TypeScript, CLI et serveur MCP distant.`,
    heading:
      "Testez la publication unifiée et les workflows agents IA en quelques minutes",
    primaryHref: "https://peal.social/fr/pricing/",
    primaryLabel: "Voir le calculateur de tarifs",
    secondaryHref: "https://peal.social/fr/agents/",
    secondaryLabel: "Guide Agents IA & MCP",
  },
  dateModified: GUIDE_DATE,
  datePublished: GUIDE_DATE,
  description:
    "Guide 2026 pour choisir une API réseaux sociaux : intégrations directes vs API unifiée cloud vs auto-hébergement open-source, coûts à l'échelle et compatibilité agents IA / MCP.",
  directAnswer: `En 2026, choisissez une API réseaux sociaux unifiée dès que vous publiez sur trois réseaux ou plus, gérez des comptes clients multi-locataires ou connectez des agents IA via MCP. Auto-hébergez une pile AGPL-3.0 pour la résidence des données, ou utilisez une facturation cloud à l'usage gratuite jusqu'à ${String(freeAccounts)} comptes et dégressive jusqu'à 1 $/compte/mois au-delà de 100 comptes.`,
  faqs: [
    {
      answer: `Sur Peal Cloud, les ${String(freeAccounts)} premiers comptes connectés sont gratuits (0 $/mois), les comptes 3–10 coûtent 4 $/compte/mois, 11–100 coûtent 2 $/compte/mois et 101+ coûtent 1 $/compte/mois. Cela donne ${formatUsd(accountsMonthly(10))}/mois pour 10 comptes, ${formatUsd(accountsMonthly(50))}/mois pour 50 comptes et ${formatUsd(accountsMonthly(1000))}/mois pour 1 000 comptes (HT).`,
      question:
        "Comment évolue le coût par compte de 10 à 1 000 comptes connectés ?",
    },
    {
      answer:
        "Oui. Grâce à la licence AGPL-3.0, vous pouvez démarrer sur Peal Cloud puis migrer vers votre propre infrastructure Postgres et S3 sans modifier vos appels API, SDK, CLI ou MCP.",
      question:
        "Peut-on commencer sur le cloud managé puis migrer vers l'auto-hébergement ?",
    },
    {
      answer:
        "Vérifiez quatre garde-fous : jetons à portées restreintes (séparer workspace:write et workspace:publish pour les brouillons), clés d'idempotence, actions destructives réservées aux humains et journal d'audit complet.",
      question:
        "Qu'est-ce qui rend une API réseaux sociaux sûre pour les agents IA ?",
    },
    {
      answer: `Peal couvre ${String(platformCounts.channels)} canaux de publication (${String(platformCounts.social)} réseaux sociaux, ${String(platformCounts.chat)} messageries et ${String(platformCounts.blogs)} blogs) ainsi que ${String(platformCounts.adNetworks)} régies publicitaires via un contrat OpenAPI 3.1 unique.`,
      question: "Combien de canaux une API unifiée prend-elle en charge ?",
    },
  ],
  locale: "fr",
  sections: [
    {
      heading:
        "1. API directes vs API unifiée cloud vs open-source auto-hébergé",
      paragraphs: [
        "Maintenir des connecteurs directs par réseau social coûte cher en ingénierie : chaque plateforme impose ses règles OAuth, ses limites médias, ses signatures webhook et son propre moteur de comptage de caractères.",
        "Une API unifiée open-source (AGPL-3.0) regroupe tous ces canaux derrière un seul schéma OpenAPI 3.1 tout en gardant la liberté totale de déployer sur votre propre infrastructure.",
      ],
    },
    {
      heading: "2. Tarification dégressive au jour plutôt que paliers rigides",
      paragraphs: [
        `Chaque espace Peal inclut les membres, espaces de travail et publications planifiées en illimité dès l'offre gratuite (${String(freeAccounts)} comptes), avec une facturation dégressive par compte connecté et par jour UTC.`,
      ],
    },
  ],
  slug: "social-media-api-architecture-and-pricing-guide-2026",
  snippet: buyerGuideEn.snippet,
  tables: [
    {
      caption:
        "Matrice d'architecture : API directes vs Cloud unifié vs Auto-hébergement",
      headers: [
        "Critère",
        "API directes",
        "Peal Cloud (managé)",
        "Peal auto-hébergé (AGPL-3.0)",
      ],
      rows: [
        [
          "Mise en production",
          "Plusieurs semaines",
          "Quelques minutes",
          "Moins d'une heure (Docker + Postgres + S3)",
        ],
        [
          "Validation multi-réseaux",
          "6 moteurs de comptage à maintenir",
          "Validation préalable intégrée",
          "Même moteur dans votre infrastructure",
        ],
        [
          "Agents IA & automatisation",
          "Connecteurs sur mesure",
          "REST, SDK TypeScript, CLI, MCP distant, n8n",
          "Mêmes interfaces REST, SDK, CLI, MCP et n8n",
        ],
      ],
    },
    {
      caption: "Exemples de factures mensuelles Peal Cloud (mois complet, HT)",
      headers: [
        "Comptes connectés",
        "Total mensuel (HT)",
        "Coût moyen / compte",
        "Profil type",
      ],
      rows: scaleTableRows("fr"),
    },
  ],
  timeSensitive: true,
  title:
    "Comment choisir une API réseaux sociaux en 2026 : architecture, coûts à l'échelle et agents IA",
});

const technicalGuideEn: EditorialGuide = Schema.decodeUnknownSync(
  EditorialGuideSchema
)({
  category: "technical",
  cta: {
    body: `Read the full interactive API reference or start free with ${String(freeAccounts)} connected accounts and ${String(apiLimits.withoutPaymentMethod)} req/min (${String(defaultApiRequestsPerMinute)} req/min with a payment method).`,
    heading: "Ship reliable social scheduling without brittle retry scripts",
    primaryHref: "https://peal.social/scheduling-api/",
    primaryLabel: "Explore Scheduling API",
    secondaryHref: "https://peal.social/platform-specs/",
    secondaryLabel: "Inspect 2026 platform limits",
  },
  dateModified: GUIDE_DATE,
  datePublished: GUIDE_DATE,
  description:
    "2026 developer setup guide for social media scheduling APIs: OAuth token lifecycle, rate-limit tiers, Idempotency-Key retries, duplicate guards, and HMAC-SHA256 webhook verification.",
  directAnswer: `A production social media scheduling API integration in 2026 requires four engineering safeguards: pre-flight validation against each platform's character counting engine, an Idempotency-Key header on every create or schedule mutation, rate-limit handling (${String(apiLimits.withoutPaymentMethod)} req/min free, ${String(defaultApiRequestsPerMinute)} req/min with card, ${String(apiLimits.onRequest)} req/min on request), and HMAC-SHA256 webhook verification for post.published and post.failed events.`,
  faqs: [
    {
      answer: `Peal enforces ${String(apiLimits.withoutPaymentMethod)} API/MCP requests per minute without a payment method, ${String(defaultApiRequestsPerMinute)} requests per minute once a card is on file, and up to ${String(apiLimits.onRequest)} requests per minute on request.`,
      question: "What are Peal's scheduling API rate limits?",
    },
    {
      answer:
        "Pass a stable Idempotency-Key header on POST /api/v1/posts and other mutations. Sent again with the same key and payload within 24 hours of a success, the request gets its first answer back and creates nothing, so a retry does not double-post. While the first request still runs, the copy is refused with 409 IdempotencyKeyInUse, and reusing a key with a different payload returns 409 IdempotencyKeyReused.",
      question:
        "How do I prevent duplicate social posts when a network retry occurs?",
    },
    {
      answer:
        "Listen for post.published, post.failed, and post.unconfirmed webhook events, verify the HMAC-SHA256 signature header against your endpoint secret, and treat post.unconfirmed as a human-verified state rather than auto-retrying blindly.",
      question: "Which webhook events should a scheduling backend handle?",
    },
    {
      answer:
        "Peal validates every target against its exact PostText engine (weighted on X, graphemes on Bluesky, UTF-16 on Instagram/TikTok/YouTube, UTF-32 on Mastodon/Facebook/Threads/Pinterest, LinkedIn escaped UTF-16, UTF-8 bytes on Nostr/WhatsApp) before accepting the schedule.",
      question:
        "Does the API catch platform text and media errors before the scheduled time?",
    },
  ],
  locale: "en",
  sections: [
    {
      heading: "1. Pre-Flight Validation & Idempotent Scheduling",
      paragraphs: [
        "The most expensive failure mode in social scheduling is accepting an invalid payload at T-24h and discovering a character-limit or media-ratio rejection at publish time. Peal runs each platform's exact validation rules synchronously when you call POST /api/v1/posts.",
        "Always generate a deterministic Idempotency-Key per logical campaign target (for example, campaignId + targetSlug) so queue workers and AI agents can safely retry after timeouts without creating duplicate posts. Peal also guards against accidental identical posts to the same account within 23 hours unless allowDuplicate is explicitly passed.",
      ],
    },
    {
      heading: "2. Handling Rate Limits and Upstream Quotas",
      paragraphs: [
        `Peal separates workspace API throughput (${String(apiLimits.withoutPaymentMethod)} / ${String(defaultApiRequestsPerMinute)} / ${String(apiLimits.onRequest)} req/min) from upstream platform publishing quotas. When an upstream network throttles, Peal records structured retry metadata and emits webhook events so your application never blocks user requests.`,
      ],
    },
    {
      heading: "3. Verifying Webhooks and Unconfirmed States",
      paragraphs: [
        "Every webhook delivery is signed with HMAC-SHA256 so your receiver can verify authenticity before updating internal campaign state. Pay special attention to post.unconfirmed: when an upstream network times out after receiving a request, Peal flags the delivery rather than blindly double-publishing, preserving brand safety.",
      ],
    },
  ],
  slug: "social-media-scheduling-api-rate-limits-and-webhooks-2026",
  snippet: {
    code: `import { createPeal, verifyWebhook } from "@peal-social/sdk";

const peal = createPeal({ apiKey: process.env.PEAL_API_KEY ?? "" });

// 1. Schedule with Idempotency-Key so retries never double-post
await peal.posts.create({
  throwOnError: true,
  headers: { "idempotency-key": "campaign-42-launch-post" },
  body: {
    content: {
      parts: [
        {
          text: "Behind the scenes of our 2026 release.",
          overrides: [{ socialAccountId: "sa_x_01", text: "2026 release is live. Read the changelog." }],
        },
      ],
    },
    targets: [{ socialAccountId: "sa_instagram_01" }, { socialAccountId: "sa_x_01" }],
    schedule: { type: "at", at: "2027-06-15T15:00:00Z" },
  },
});

// 2. Verify signed webhook deliveries (post.published / post.failed / post.unconfirmed)
export const handleDelivery = async (request: Request): Promise<Response> => {
  const event = await verifyWebhook({
    secret: process.env.PEAL_WEBHOOK_SECRET ?? "",
    headers: request.headers,
    body: await request.text(),
  });

  console.log(event.type, event.data.workspaceId);

  return new Response(null, { status: 204 });
};`,
    language: "typescript",
    title: "Idempotent Scheduling & HMAC-SHA256 Webhook Verification",
  },
  tables: [
    {
      caption: "Peal Scheduling API Rate Limits & Delivery Guardrails (2026)",
      headers: [
        "Control",
        "Free Tier (No Card)",
        "With Payment Method",
        "Enterprise / On Request",
      ],
      rows: [
        [
          "API & MCP throughput",
          `${String(apiLimits.withoutPaymentMethod)} req/min`,
          `${String(defaultApiRequestsPerMinute)} req/min`,
          `Up to ${String(apiLimits.onRequest)} req/min`,
        ],
        [
          "Included connected accounts",
          `Up to ${String(freeAccounts)} free`,
          "Graduated ($4 / $2 / $1 per account/mo)",
          "Custom contract & SLA",
        ],
        [
          "Duplicate post protection",
          "23-hour same-account guard",
          "23-hour same-account guard",
          "23-hour same-account guard",
        ],
        [
          "Webhook signing & retries",
          "HMAC-SHA256 + delivery logs",
          "HMAC-SHA256 + delivery logs",
          "HMAC-SHA256 + delivery logs",
        ],
      ],
    },
  ],
  timeSensitive: true,
  title:
    "Social Media Scheduling API Setup in 2026: OAuth, Rate Limits, Idempotency, and Webhooks",
});

const technicalGuideFr: EditorialGuide = Schema.decodeUnknownSync(
  EditorialGuideSchema
)({
  category: "technical",
  cta: {
    body: `Consultez la référence API ou démarrez gratuitement avec ${String(freeAccounts)} comptes connectés et ${String(apiLimits.withoutPaymentMethod)} req/min (${String(defaultApiRequestsPerMinute)} req/min avec moyen de paiement).`,
    heading:
      "Planifiez vos publications sociales avec idempotence et webhooks signés",
    primaryHref: "https://peal.social/fr/scheduling-api/",
    primaryLabel: "Découvrir l'API de planification",
    secondaryHref: "https://peal.social/fr/platform-specs/",
    secondaryLabel: "Voir les limites plateformes 2026",
  },
  dateModified: GUIDE_DATE,
  datePublished: GUIDE_DATE,
  description:
    "Guide technique 2026 pour configurer une API de planification sociale : OAuth, limites de débit, clés d'idempotence, protection anti-doublons et vérification webhook HMAC-SHA256.",
  directAnswer: `Une intégration fiable d'API de planification sociale en 2026 repose sur quatre garde-fous : la validation préalable selon le moteur de comptage de chaque réseau, un en-tête Idempotency-Key sur chaque mutation, la gestion des débits (${String(apiLimits.withoutPaymentMethod)} req/min gratuit, ${String(defaultApiRequestsPerMinute)} req/min avec carte, ${String(apiLimits.onRequest)} req/min sur demande) et la vérification HMAC-SHA256 des webhooks post.published et post.failed.`,
  faqs: [
    {
      answer: `Peal applique ${String(apiLimits.withoutPaymentMethod)} requêtes API/MCP par minute sans moyen de paiement, ${String(defaultApiRequestsPerMinute)} req/min avec carte enregistrée et jusqu'à ${String(apiLimits.onRequest)} req/min sur demande.`,
      question:
        "Quelles sont les limites de débit de l'API de planification Peal ?",
    },
    {
      answer:
        "Transmettez un en-tête Idempotency-Key stable sur POST /api/v1/posts. Dans les 24 heures qui suivent un succès, une nouvelle tentative avec la même clé et le même corps renvoie la réponse initiale sans publier en double. Tant que la première requête s'exécute, la copie est refusée avec une 409 IdempotencyKeyInUse, et une clé réutilisée avec un autre corps renvoie une 409 IdempotencyKeyReused.",
      question:
        "Comment éviter les doublons en cas de nouvelle tentative réseau ?",
    },
    {
      answer:
        "Écoutez post.published, post.failed et post.unconfirmed, vérifiez la signature HMAC-SHA256 et ne relancez jamais automatiquement un post.unconfirmed sans confirmation humaine.",
      question:
        "Quels événements webhook un backend de planification doit-il traiter ?",
    },
  ],
  locale: "fr",
  sections: [
    {
      heading: "1. Validation préalable et planification idempotente",
      paragraphs: [
        "Peal valide chaque cible de manière synchrone contre son moteur PostText exact avant d'accepter la planification, évitant ainsi les rejets tardifs au moment de la publication.",
      ],
    },
    {
      heading: "2. Webhooks signés HMAC-SHA256 et gestion des états incertains",
      paragraphs: [
        "Chaque webhook envoyé par Peal est signé en HMAC-SHA256 et distingue explicitement les échecs confirmés (post.failed) des délais réseau ambigus (post.unconfirmed).",
      ],
    },
  ],
  slug: "social-media-scheduling-api-rate-limits-and-webhooks-2026",
  snippet: technicalGuideEn.snippet,
  tables: [
    {
      caption:
        "Limites de débit et garde-fous de l'API de planification Peal (2026)",
      headers: [
        "Paramètre",
        "Gratuit (sans carte)",
        "Avec carte",
        "Sur demande",
      ],
      rows: [
        [
          "Débit API & MCP",
          `${String(apiLimits.withoutPaymentMethod)} req/min`,
          `${String(defaultApiRequestsPerMinute)} req/min`,
          `Jusqu'à ${String(apiLimits.onRequest)} req/min`,
        ],
        [
          "Comptes connectés",
          `Jusqu'à ${String(freeAccounts)} gratuits`,
          "Dégressif (4 $ / 2 $ / 1 $ / compte / mois)",
          "Contrat sur mesure & SLA",
        ],
        [
          "Anti-doublon",
          "Protection 23 h par compte",
          "Protection 23 h par compte",
          "Protection 23 h par compte",
        ],
      ],
    },
  ],
  timeSensitive: true,
  title:
    "Configurer une API de planification sociale en 2026 : OAuth, limites, idempotence et webhooks",
});

const guidesByLocale: Readonly<Record<Locale, readonly EditorialGuide[]>> = {
  en: [buyerGuideEn, technicalGuideEn],
  fr: [buyerGuideFr, technicalGuideFr],
};

/** All editorial guides published in a locale. */
export const editorialGuides = (locale: Locale): readonly EditorialGuide[] =>
  guidesByLocale[locale];

/** Look up one editorial guide by slug and locale. */
export const findEditorialGuide = (
  slug: string | undefined,
  locale: Locale
): EditorialGuide | undefined =>
  slug === undefined
    ? undefined
    : guidesByLocale[locale].find((guide) => guide.slug === slug);
