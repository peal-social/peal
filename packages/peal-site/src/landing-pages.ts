import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { Schema } from "effect";
import { AdNetworkSchema } from "peal-contract/ad-network";
import {
  accountsMonthly,
  defaultApiRequestsPerMinute,
  freeAccountsOf,
  rateCard,
} from "peal-contract/rate-card";
import { siteEntries } from "peal-ui/lib/site/platforms";

import { skillDocument, skillsRoot } from "./agent-skills.ts";
import {
  idempotencyKey,
  socialAccountIds,
  workspaceId,
} from "./code/snippets.ts";
import type { Locale } from "./i18n/locales.ts";

// High-intent developer job and AI-agent surface landing pages for peal.social
// (EN & FR, plus build-time Markdown mirrors). Every endpoint count, free
// allowance, rate limit, meter allowance, and platform count comes from
// peal-contract and peal-ui rather than hand-typed prose.

export const landingSlugs = [
  "social-media-api",
  "scheduling-api",
  "unified-inbox-api",
  "ads-api",
  "analytics-api",
  "agents",
  "mcp",
  "cli",
  "n8n",
  "sdk",
] as const;

export type LandingSlug = (typeof landingSlugs)[number];

export interface LandingSpecRow {
  readonly label: string;
  readonly notes: string;
  readonly value: string;
}

export interface LandingHighlight {
  readonly body: string;
  readonly title: string;
}

export interface LandingFaq {
  readonly answer: string;
  readonly question: string;
}

export interface LandingPageData {
  readonly answer: string;
  readonly code: {
    readonly body: string;
    readonly caption: string;
    readonly label: string;
  };
  readonly description: string;
  readonly docsPath: string;
  readonly eyebrow: string;
  readonly faqs: readonly LandingFaq[];
  readonly highlights: readonly LandingHighlight[];
  readonly related: readonly LandingSlug[];
  readonly slug: LandingSlug;
  readonly specs: readonly LandingSpecRow[];
  readonly specsTitle: string;
  readonly title: string;
}

interface ContractStats {
  readonly adNetworkCount: number;
  readonly channelCount: number;
  readonly openApiOperations: number;
  readonly openApiPaths: number;
}

interface OpenApiCounts {
  readonly operations: number;
  readonly paths: number;
}

const OpenApiPathsSchema = Schema.Struct({
  paths: Schema.Record(
    Schema.String,
    Schema.Record(Schema.String, Schema.Unknown)
  ),
});

const httpMethods = new Set(["delete", "get", "patch", "post", "put"]);

const readOpenApiCounts = (): OpenApiCounts => {
  const candidates = [
    path.resolve(process.cwd(), "../peal-contract/out/openapi.json"),
    path.resolve(process.cwd(), "packages/peal-contract/out/openapi.json"),
  ];

  const found = candidates.find((candidate) => existsSync(candidate));

  if (found === undefined) {
    return { operations: 0, paths: 0 };
  }

  const parsed = Schema.decodeUnknownSync(OpenApiPathsSchema)(
    JSON.parse(readFileSync(found, "utf-8")),
    { onExcessProperty: "ignore" }
  );

  let operations = 0;

  for (const item of Object.values(parsed.paths)) {
    for (const method of Object.keys(item)) {
      if (httpMethods.has(method.toLowerCase())) {
        operations += 1;
      }
    }
  }

  return { operations, paths: Object.keys(parsed.paths).length };
};

let cachedStats: ContractStats | undefined;

export const contractStats = (): ContractStats => {
  if (cachedStats !== undefined) {
    return cachedStats;
  }

  const { operations, paths } = readOpenApiCounts();

  cachedStats = {
    adNetworkCount: AdNetworkSchema.literals.length,
    channelCount: siteEntries.filter((entry) => entry.group !== "ads").length,
    openApiOperations: operations,
    openApiPaths: paths,
  };

  return cachedStats;
};

const fmtCount = (locale: Locale, value: number): string =>
  new Intl.NumberFormat(locale).format(value);

const fmtUsd = (locale: Locale, cents: number): string =>
  new Intl.NumberFormat(locale, {
    currency: "USD",
    maximumFractionDigits: 2,
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    style: "currency",
  }).format(cents / 100);

const [firstAccount, secondAccount] = socialAccountIds;

const mcpSnippet = JSON.stringify(
  {
    mcpServers: {
      peal: {
        type: "http",
        url: "https://app.peal.social/api/mcp",
      },
    },
  },
  null,
  2
);

const sdkPublishSnippet = `import { createPeal, postsCreate } from "@peal-social/sdk";

const client = createPeal({ apiKey: process.env.PEAL_API_KEY ?? "" });

const { data, error } = await postsCreate({
  client,
  headers: { "idempotency-key": "${idempotencyKey}" },
  body: {
    content: { parts: [{ text: "Shipping release notes across every channel." }] },
    targets: [
      { socialAccountId: "${firstAccount}" },
      { socialAccountId: "${secondAccount}" },
    ],
    schedule: { type: "now" },
  },
});`;

const scheduleSnippet = `import { createPeal, postsCreate } from "@peal-social/sdk";

const client = createPeal({ apiKey: process.env.PEAL_API_KEY ?? "" });

await postsCreate({
  client,
  headers: { "idempotency-key": "${idempotencyKey}" },
  body: {
    content: {
      parts: [
        { text: "Part 1: announcing our Q2 roadmap." },
        { text: "Part 2: full changelog and migration notes." },
      ],
    },
    targets: [{ socialAccountId: "${firstAccount}" }],
    schedule: {
      type: "at",
      scheduledAt: "2026-12-15T14:00:00Z",
      timeZone: "Europe/Paris",
    },
  },
});`;

const inboxSnippet = `curl -X GET "https://app.peal.social/api/v1/inbox/items?limit=25" \\
  -H "Authorization: Bearer $PEAL_API_KEY"

curl -X POST "https://app.peal.social/api/v1/inbox/items/{itemId}/reply" \\
  -H "Authorization: Bearer $PEAL_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: ${idempotencyKey}" \\
  -d '{ "text": "Thanks for asking — docs are live at https://docs.peal.social" }'`;

const adsSnippet = `curl -X GET "https://app.peal.social/api/v1/ads/accounts" \\
  -H "Authorization: Bearer $PEAL_API_KEY"

curl -X GET "https://app.peal.social/api/v1/ads/insights?from=2026-11-01&to=2026-11-30" \\
  -H "Authorization: Bearer $PEAL_API_KEY"`;

const analyticsSnippet = `curl -X GET "https://app.peal.social/api/v1/analytics/overview?from=2026-11-01&to=2026-11-30" \\
  -H "Authorization: Bearer $PEAL_API_KEY"

curl -X GET "https://app.peal.social/api/v1/analytics/posts?sort=engagement&limit=20" \\
  -H "Authorization: Bearer $PEAL_API_KEY"`;

const cliSnippet = `npm install --global @peal-social/cli
# or: brew install peal-social/tap/peal

export PEAL_URL="https://app.peal.social"
export PEAL_API_KEY="peal_…"

peal social-accounts list --workspace ${workspaceId}
peal publishing list-posts --workspace ${workspaceId}`;

const n8nSnippet = `# Install the MIT community node in self-hosted n8n:
npm install @peal-social/n8n-nodes-peal

# Available triggers & actions inside n8n:
# - Trigger: Peal Webhook (post.published, post.failed, post.unconfirmed, inbox events)
# - Actions: Posts (create, schedule, queue, list, get), Media (upload), Accounts (list)`;

const agentSetupSnippet = `# Claude Code (remote MCP + OAuth 2.1 in browser)
claude mcp add --transport http peal https://app.peal.social/api/mcp
/plugin install peal --marketplace peal-social/peal

# Gemini CLI
gemini mcp add --transport http peal https://app.peal.social/api/mcp

# Agent Skill alone (any compatible coding agent)
npx skills add peal-social/peal`;

const builders = (
  locale: Locale
): Readonly<Record<LandingSlug, () => LandingPageData>> => {
  const tr = (frText: string, enText: string): string =>
    locale === "fr" ? frText : enText;

  const stats = contractStats();

  const free = fmtCount(locale, freeAccountsOf(rateCard));

  const apiFree = fmtCount(
    locale,
    rateCard.apiRequestsPerMinute.withoutPaymentMethod
  );

  const apiPaid = fmtCount(locale, defaultApiRequestsPerMinute);

  const apiOnRequest = fmtCount(
    locale,
    rateCard.apiRequestsPerMinute.onRequest
  );

  const msgAllow = fmtCount(
    locale,
    rateCard.meters.outboundMessages.allowanceWithout
  );

  const msgPrice = fmtUsd(
    locale,
    rateCard.prices.usd.meters.outboundMessages.cents
  );

  const msgPer = fmtCount(
    locale,
    rateCard.prices.usd.meters.outboundMessages.per
  );

  const adsAllow = fmtCount(
    locale,
    rateCard.meters.managedAds.allowanceWithout
  );

  const adsPrice = fmtUsd(locale, rateCard.prices.usd.meters.managedAds.cents);

  const tenCost = fmtUsd(locale, accountsMonthly(10));

  const ops = fmtCount(locale, stats.openApiOperations);

  const paths = fmtCount(locale, stats.openApiPaths);

  const channels = fmtCount(locale, stats.channelCount);

  const adNets = fmtCount(locale, stats.adNetworkCount);

  return {
    "ads-api": (): LandingPageData => ({
      answer: tr(
        `Peal expose une API publicitaire unifiée couvrant ${adNets} régies publicitaires pour lire les comptes, campagnes et résultats aux côtés de l’organique, et booster des publications dans les plafonds de dépense fixés par le propriétaire.`,
        `Peal provides a unified Ads API across ${adNets} ad networks to read ad accounts, campaigns, and performance insights alongside organic results, and boost published posts within owner-configured spend ceilings.`
      ),
      code: {
        body: adsSnippet,
        caption: tr(
          "Lire les comptes publicitaires et les résultats de campagne via l’API HTTP.",
          "Read connected ad accounts and campaign insights over the HTTP API."
        ),
        label: "curl",
      },
      description: tr(
        `API Ads unifiée Peal : lisez vos campagnes et boostez vos publications sur ${adNets} régies (${adsAllow} publicités actives incluses/mois, puis ${adsPrice}/pub).`,
        `Unified Social Ads API from Peal: read campaigns and boost posts across ${adNets} ad networks (${adsAllow} active managed ads/mo included, then ${adsPrice}/ad).`
      ),
      docsPath: "developers/ads",
      eyebrow: tr("API Publicité", "Ads API"),
      faqs: [
        {
          answer: tr(
            `Peal couvre ${adNets} régies publicitaires déclarées dans le contrat (Meta ads, Google Ads, LinkedIn Ads, TikTok Ads, Pinterest Ads, X Ads, Reddit Ads, Snapchat Ads et Microsoft Ads).`,
            `Peal defines ${adNets} ad networks in its public contract: Meta ads, Google Ads, LinkedIn Ads, TikTok Ads, Pinterest Ads, X Ads, Reddit Ads, Snapchat Ads, and Microsoft Ads.`
          ),
          question: tr(
            "Quelles régies publicitaires sont prises en charge ?",
            "Which ad networks does Peal's Ads API support?"
          ),
        },
        {
          answer: tr(
            `Chaque compte de facturation inclut ${adsAllow} publicités gérées actives par mois, puis ${adsPrice} par publicité active supplémentaire. Les plafonds de dépense ne peuvent être modifiés que par un propriétaire humain.`,
            `Every billing account includes ${adsAllow} active managed ads per month, then ${adsPrice} per active managed ad per month. Spend ceilings stay human-owner-only so agents cannot increase budgets.`
          ),
          question: tr(
            "Comment les publicités gérées sont-elles facturées et encadrées ?",
            "How are managed ads priced and safeguarded?"
          ),
        },
        {
          answer: tr(
            "Oui : le scope OAuth workspace:ads autorise un agent MCP ou une clé API à lire les campagnes et demander un boost dans les limites validées par un propriétaire.",
            "Yes. The workspace:ads OAuth scope lets an MCP agent or API key read campaign insights and request post boosts within the workspace's approved spend ceiling."
          ),
          question: tr(
            "Les agents IA peuvent-ils lire ou booster des publications via MCP ?",
            "Can AI agents read ad insights or boost posts over MCP?"
          ),
        },
      ],
      highlights: [
        {
          body: tr(
            "Comparez les résultats payants et organiques dans le même espace de travail, sans jongler entre neuf consoles publicitaires.",
            "Inspect paid campaign performance alongside organic post metrics inside the same workspace and API contract."
          ),
          title: tr(
            "Organique et payant réunis",
            "Organic and paid side by side"
          ),
        },
        {
          body: tr(
            "Les plafonds de dépense sont verrouillés par le propriétaire de l’espace : l’API et le serveur MCP refusent tout dépassement.",
            "Spend caps are enforced server-side by workspace owners; API keys and MCP agents can never raise spend limits."
          ),
          title: tr(
            "Plafonds de dépense stricts",
            "Owner-enforced spend ceilings"
          ),
        },
        {
          body: tr(
            "Déclenchez des webhooks signés lors de l’évolution des boosts et des règles publicitaires automatisées.",
            "Subscribe to signed webhooks for boost status transitions and automated ad-rule executions."
          ),
          title: tr("Webhooks et règles", "Webhooks and ad rules"),
        },
      ],
      related: ["analytics-api", "social-media-api", "mcp"],
      slug: "ads-api",
      specs: [
        {
          label: tr("Régies couvertes", "Supported ad networks"),
          notes: tr(
            "Issues de AdNetworkSchema",
            "Derived from AdNetworkSchema"
          ),
          value: adNets,
        },
        {
          label: tr("Quota inclus", "Included monthly allowance"),
          notes: tr("Par compte de facturation", "Per billing account"),
          value: `${adsAllow} active ads / mo`,
        },
        {
          label: tr("Au-delà du quota", "Overage rate"),
          notes: tr("HT en USD", "USD excl. VAT"),
          value: `${adsPrice} / active ad / mo`,
        },
        {
          label: tr("Scope OAuth / MCP", "OAuth / MCP scope"),
          notes: tr(
            "Combiné avec workspace:write / publish",
            "Combined with workspace:write or workspace:publish"
          ),
          value: "workspace:ads",
        },
      ],
      specsTitle: tr("Spécifications de l’API Ads", "Ads API specifications"),
      title: tr(
        "API Publicité sociale et Boost de posts",
        "Social Media Ads & Post Boosting API"
      ),
    }),

    agents: (): LandingPageData => ({
      answer: tr(
        `Peal donne aux agents IA (Claude Code, Cursor, Codex, ChatGPT, Gemini CLI, Hermes Agent) un accès sûr à ${channels} canaux sociaux, messageries et blogs via un serveur MCP distant OAuth 2.1, un CLI JSON et des Agent Skills — avec mode brouillon et journal d’audit complet.`,
        `Peal gives AI agents (Claude Code, Cursor, Codex, ChatGPT, Gemini CLI, Hermes Agent) safe access to ${channels} social, chat, and blog channels through a remote OAuth 2.1 MCP server, JSON CLI, and Agent Skills — with draft-only mode and full audit logging.`
      ),
      code: {
        body: agentSetupSnippet,
        caption: tr(
          "Connectez Claude Code, Gemini CLI ou n’importe quel agent compatible Agent Skills en une commande.",
          "Connect Claude Code, Gemini CLI, or any Agent Skills-compatible coding agent in one command."
        ),
        label: "shell",
      },
      description: tr(
        `Connectez Claude Code, Cursor et vos agents IA à ${channels} plateformes sociales avec Peal : MCP distant, scopes OAuth, mode brouillon et ${free} premiers comptes gratuits.`,
        `Connect Claude Code, Cursor, and AI agents to ${channels} social platforms with Peal: remote MCP server, scoped OAuth permissions, draft-only safety mode, and first ${free} accounts free.`
      ),
      docsPath: "developers/agents",
      eyebrow: tr("Agents IA", "AI Agents"),
      faqs: [
        {
          answer: tr(
            "Exécutez `claude mcp add --transport http peal https://app.peal.social/api/mcp` ou `/plugin install peal --marketplace peal-social/peal`. À la première requête, votre navigateur ouvre la page de consentement OAuth pour choisir l’espace de travail et les scopes.",
            "Run `claude mcp add --transport http peal https://app.peal.social/api/mcp` or `/plugin install peal --marketplace peal-social/peal`. On first use, your browser opens Peal's OAuth consent screen to choose one workspace and exact scopes."
          ),
          question: tr(
            "Comment connecter Claude Code ou Cursor à Peal ?",
            "How do I connect Claude Code or Cursor to Peal?"
          ),
        },
        {
          answer: tr(
            "Oui. Décochez le scope `workspace:publish` lors du consentement OAuth (ou utilisez une clé API de rôle éditeur sans droit de publication) : l’agent rédige et valide les brouillons, mais un humain publie.",
            "Yes. Leave `workspace:publish` unticked on the OAuth consent page (or issue a draft-only API key): the agent writes and validates drafts, while Peal rejects every schedule or publish call until a human approves."
          ),
          question: tr(
            "Puis-je restreindre un agent IA aux brouillons uniquement ?",
            "Can I restrict an AI agent to drafts only?"
          ),
        },
        {
          answer: tr(
            "Les suppressions, approbations humaines, confirmations de publications incertaines, dépenses/plafonds, déconnexions de comptes et secrets de webhooks ne sont jamais exposés en outil MCP.",
            "Deletions, approvals, confirming unconfirmed platform posts, spend cap changes, account disconnections, and webhook secrets are intentionally never exposed as MCP tools."
          ),
          question: tr(
            "Quelles actions restent strictement réservées aux humains ?",
            "Which actions stay strictly human-only?"
          ),
        },
      ],
      highlights: [
        {
          body: tr(
            "Peal publie son manifeste Agent Skills 0.2.0 sur `/.well-known/agent-skills/index.json` pour que tout agent découvre commandes, codes d’erreur et outils sans halluciner.",
            `Peal serves an Agent Skills 0.2.0 manifest at ${skillsRoot}/index.json and ${skillsRoot}/peal/${skillDocument} so agents follow verified commands and error handling.`
          ),
          title: tr("Agent Skills vérifiés en CI", "CI-verified Agent Skills"),
        },
        {
          body: tr(
            "Quatre scopes précis (`workspace:read`, `workspace:write`, `workspace:publish`, `workspace:ads`) limitent chaque agent à un seul espace de travail.",
            "Four granular OAuth scopes (workspace:read, workspace:write, workspace:publish, workspace:ads) confine each agent to a single workspace."
          ),
          title: tr(
            "Moindre privilège par espace",
            "Workspace-scoped least privilege"
          ),
        },
        {
          body: tr(
            "Chaque appel MCP, CLI ou API est tracé dans le journal d’audit avec sa surface, son acteur et sa clé d’idempotence anti-doublon (fenêtre 23 h).",
            "Every MCP, CLI, and API call is recorded in the workspace audit log with its surface, actor, idempotency key, and 23-hour duplicate guard."
          ),
          title: tr(
            "Journal d’audit et anti-doublon",
            "Audit log and duplicate guard"
          ),
        },
      ],
      related: ["mcp", "cli", "social-media-api"],
      slug: "agents",
      specs: [
        {
          label: tr("Serveur MCP distant", "Remote MCP endpoint"),
          notes: "Streamable HTTP (2025-11-25)",
          value: "https://app.peal.social/api/mcp",
        },
        {
          label: tr("Découverte Agent Skills", "Agent Skills discovery"),
          notes: "Agent Skills 0.2.0",
          value: `${skillsRoot}/index.json`,
        },
        {
          label: tr("Limite API / MCP", "API & MCP rate limit"),
          notes: tr(
            `${apiFree} sans carte · ${apiOnRequest} sur demande`,
            `${apiFree} without card · ${apiOnRequest} on request`
          ),
          value: `${apiPaid} req / min`,
        },
        {
          label: tr("Offre gratuite", "Free tier"),
          notes: tr("Sans carte bancaire", "No credit card required"),
          value: tr(
            `${free} premiers comptes gratuits`,
            `First ${free} accounts free`
          ),
        },
      ],
      specsTitle: tr(
        "Surface d’intégration pour agents IA",
        "AI agent integration surface"
      ),
      title: tr(
        "Infrastructure sociale pour agents IA (Claude Code, Cursor, MCP)",
        "Social Media Infrastructure for AI Agents (Claude Code, Cursor, MCP)"
      ),
    }),

    "analytics-api": (): LandingPageData => ({
      answer: tr(
        "L’API Analytics de Peal synchronise automatiquement les performances de vos publications (toutes les heures pendant 48 h, puis chaque jour pendant 30 jours) et l’évolution de vos comptes sur les plateformes connectées, avec exports JSON et CSV.",
        "Peal's Analytics API automatically syncs post metrics (hourly for 48 hours, then daily through day 30) and account performance across connected social networks, with clean JSON endpoints and CSV exports."
      ),
      code: {
        body: analyticsSnippet,
        caption: tr(
          "Récupérez les métriques globales et les meilleures publications sur une période.",
          "Fetch workspace overview metrics and top-performing posts over any date range."
        ),
        label: "curl",
      },
      description: tr(
        `API Analytics sociale unifiée Peal : vues, interactions, croissance de comptes et meilleures heures de publication sur vos réseaux, dès ${free} comptes gratuits.`,
        `Unified Social Media Analytics API from Peal: post impressions, engagement, follower growth, and best posting times across platforms, starting with ${free} free accounts.`
      ),
      docsPath: "guides/engage/analytics",
      eyebrow: tr("API Analytics", "Analytics API"),
      faqs: [
        {
          answer: tr(
            "Peal relève les compteurs de chaque publication toutes les heures pendant ses 48 premières heures, puis une fois par jour jusqu’à 30 jours.",
            "Peal polls each published post hourly for its first 48 hours, then daily until it is 30 days old, normalizing metrics into one consistent schema."
          ),
          question: tr(
            "À quelle fréquence Peal synchronise-t-il les métriques ?",
            "How often does Peal refresh post analytics?"
          ),
        },
        {
          answer: tr(
            "Oui : les lectures X étant facturées par appel par X, elles restent désactivées par défaut et s’activent espace par espace avec un plafond mensuel réglable.",
            "Yes. Because X bills every API read, X metrics polling is opt-in per workspace, runs at most once per UTC day, and respects a configurable monthly ceiling."
          ),
          question: tr(
            "Comment sont gérées les lectures analytiques sur X ?",
            "How are X analytics reads handled?"
          ),
        },
        {
          answer: tr(
            "Oui, l’analytique est incluse sur tous les paliers (y compris les comptes gratuits et la version auto-hébergée AGPL-3.0) sans surcoût.",
            "Yes. Analytics is included on every tier, including the free tier and AGPL-3.0 self-hosted deployments, with zero feature gating."
          ),
          question: tr(
            "L’API Analytics nécessite-t-elle un forfait supérieur ?",
            "Does the Analytics API require an enterprise plan?"
          ),
        },
      ],
      highlights: [
        {
          body: tr(
            "Interrogez un schéma unifié au lieu de maintenir un connecteur distinct par API sociale.",
            "Query one normalized metrics schema across Instagram, LinkedIn Pages, TikTok, YouTube, Pinterest, Threads, Facebook, Bluesky, and Mastodon."
          ),
          title: tr("Schéma normalisé", "Normalized cross-platform schema"),
        },
        {
          body: tr(
            "Identifiez les créneaux les plus performants par canal et alimentez directement vos files de programmation.",
            "Surface best-performing time slots per channel and feed them straight into scheduling queues or agent prompts."
          ),
          title: tr(
            "Boucle analytique vers programmation",
            "Closed-loop insights to scheduling"
          ),
        },
        {
          body: tr(
            "Accessible par API HTTP, TypeScript SDK, CLI JSON et outils MCP pour que vos agents analysent ce qui a fonctionné.",
            "Accessible via HTTP API, TypeScript SDK, JSON CLI, and MCP tools so agents can inspect what performed best."
          ),
          title: tr("Prêt pour les agents", "Agent-ready reporting"),
        },
      ],
      related: ["social-media-api", "ads-api", "scheduling-api"],
      slug: "analytics-api",
      specs: [
        {
          label: tr("Cadence de collecte", "Sync cadence"),
          notes: tr("Automatique après publication", "Automatic after publish"),
          value: "Hourly (48h) -> Daily (30d)",
        },
        {
          label: tr("Formats d’accès", "Access surfaces"),
          notes: tr("Inclus sur tous les paliers", "Included on every tier"),
          value: "REST API, SDK, CLI, MCP, CSV",
        },
        {
          label: tr("Limite de débit", "Rate limit"),
          notes: tr(
            `${apiFree} sans moyen de paiement`,
            `${apiFree} without payment method`
          ),
          value: `${apiPaid} req / min`,
        },
        {
          label: tr("Tarif", "Pricing"),
          notes: tr(
            `10 comptes = ${tenCost}/mois HT`,
            `10 accounts = ${tenCost}/mo excl. VAT`
          ),
          value: tr(`${free} comptes gratuits`, `First ${free} accounts free`),
        },
      ],
      specsTitle: tr(
        "Spécifications de l’API Analytics",
        "Analytics API specifications"
      ),
      title: tr(
        "API Analytics réseaux sociaux unifiée",
        "Unified Social Media Analytics API"
      ),
    }),

    cli: (): LandingPageData => ({
      answer: tr(
        `Le CLI Peal (@peal-social/cli) pilote vos espaces de travail, publications, médias, analytiques et journaux d’audit depuis votre terminal ou un agent shell, avec des réponses JSON structurées et 6 canaux d’installation natifs (Homebrew, npm, curl, PowerShell, Scoop, Docker).`,
        `The Peal CLI (@peal-social/cli) controls workspaces, posts, media uploads, analytics, and audit logs from your terminal or shell-capable AI agents, returning structured JSON across 6 native install channels (Homebrew, npm, curl, PowerShell, Scoop, Docker).`
      ),
      code: {
        body: cliSnippet,
        caption: tr(
          "Installez peal et listez vos comptes sociaux ou publications en JSON.",
          "Install the peal CLI and inspect social accounts or posts as JSON."
        ),
        label: "bash",
      },
      description: tr(
        "CLI open source Peal (@peal-social/cli) pour programmer et publier sur les réseaux sociaux depuis le terminal, CI/CD ou des agents IA. Réponses JSON.",
        "Open-source Peal CLI (@peal-social/cli) to schedule and publish social posts from your terminal, CI/CD pipelines, or shell agents with structured JSON output."
      ),
      docsPath: "developers/cli",
      eyebrow: "CLI",
      faqs: [
        {
          answer: tr(
            "Via `npm i -g @peal-social/cli`, `npx @peal-social/cli`, `brew install peal-social/tap/peal`, `scoop install peal/peal`, les scripts `curl`/`irm` sur `cli.peal.social` ou `docker run ghcr.io/peal-social/peal-cli`.",
            "Install via `npm i -g @peal-social/cli`, `npx @peal-social/cli`, `brew install peal-social/tap/peal`, `scoop install peal/peal`, `curl -fsSL https://cli.peal.social/install.sh | sh`, PowerShell, or `docker run ghcr.io/peal-social/peal-cli`."
          ),
          question: tr(
            "Comment installer le CLI Peal ?",
            "How can I install the Peal CLI?"
          ),
        },
        {
          answer: tr(
            "Utilisez `peal login` pour un poste développeur interactif, ou définissez `PEAL_API_KEY` (et `PEAL_URL` pour une instance auto-hébergée) en CI/CD ou dans un agent headless.",
            "Use `peal login` for interactive browser auth on a workstation, or set `PEAL_API_KEY` (plus `PEAL_URL` for a self-hosted server) in CI/CD and headless agent runs."
          ),
          question: tr(
            "Comment le CLI s’authentifie-t-il en CI/CD ?",
            "How does the CLI authenticate in CI/CD or headless agents?"
          ),
        },
        {
          answer: tr(
            "Oui : `peal` répond en JSON stable, accepte `--command-id` pour l’idempotence et inclut l’import CSV en lot jusqu’à 100 publications.",
            "Yes. Every subcommand outputs machine-readable JSON, supports `--command-id` for idempotent retries, and supports bulk CSV imports up to 100 posts."
          ),
          question: tr(
            "Le CLI est-il adapté aux scripts et agents shell ?",
            "Is the CLI designed for scripts and shell agents?"
          ),
        },
      ],
      highlights: [
        {
          body: tr(
            "Binaires natifs signés avec sommes de contrôle et attestations de provenance sur GitHub Releases, plus un bundle Node.js unique sur npm.",
            "Signed native binaries for macOS, Linux, and Windows with checksums and provenance attestations, plus a single-file Node.js package on npm."
          ),
          title: tr("6 canaux d’installation", "Six distribution channels"),
        },
        {
          body: tr(
            "Un sous-domaine par modèle métier (`publishing`, `social-accounts`, `media`, `analytics`, `inbox`, `ads`, `audit-logs`), entièrement inspectable avec `--help`.",
            "One subcommand per domain model (publishing, social-accounts, media, analytics, inbox, ads, audit-logs), self-documenting via `--help`."
          ),
          title: tr("JSON strict et découvrable", "Strict JSON output"),
        },
        {
          body: tr(
            "Pointez `PEAL_URL` vers votre propre serveur Peal auto-hébergé sans recompiler ni changer de syntaxe.",
            "Point `PEAL_URL` at your own self-hosted Peal deployment using the exact same commands and flags."
          ),
          title: tr("Cloud ou auto-hébergé", "Cloud or self-hosted"),
        },
      ],
      related: ["agents", "mcp", "sdk"],
      slug: "cli",
      specs: [
        {
          label: "npm",
          notes: "Node.js 22.19+",
          value: "npm install --global @peal-social/cli",
        },
        {
          label: "Homebrew",
          notes: "macOS & Linux",
          value: "brew install peal-social/tap/peal",
        },
        {
          label: tr("Script d’installation", "Shell installer"),
          notes: "Linux & macOS",
          value: "curl -fsSL https://cli.peal.social/install.sh | sh",
        },
        {
          label: "Docker",
          notes: "GHCR",
          value: "docker run ghcr.io/peal-social/peal-cli",
        },
      ],
      specsTitle: tr("Canaux d’installation du CLI", "CLI install channels"),
      title: tr(
        "CLI Peal : programmez vos réseaux sociaux depuis le terminal",
        "Peal CLI: Schedule & Publish Social Posts from the Terminal"
      ),
    }),

    "unified-inbox-api": (): LandingPageData => ({
      answer: tr(
        `L’API Boîte de réception unifiée de Peal rassemble commentaires, avis Google Business Profile, mentions et messages privés dans un flux unique avec réponses par API, webhooks, labels et ${msgAllow} messages sortants inclus par mois.`,
        `Peal's Unified Inbox API brings post comments, Google Business Profile reviews, mentions, and direct messages into one stream with programmatic replies, labels, webhooks, and ${msgAllow} outbound messages/month included.`
      ),
      code: {
        body: inboxSnippet,
        caption: tr(
          "Listez les éléments entrants et répondez de manière idempotente via l’API.",
          "List incoming inbox items and send an idempotent reply over HTTP."
        ),
        label: "curl",
      },
      description: tr(
        `API Boîte de réception sociale unifiée Peal : commentaires, avis et messages privés en un flux (${msgAllow} messages sortants/mois inclus, puis ${msgPrice}/${msgPer}).`,
        `Unified Social Inbox API from Peal: comments, Google Business Profile reviews, and direct messages in one API (${msgAllow} outbound messages/mo included, then ${msgPrice}/${msgPer}).`
      ),
      docsPath: "guides/engage/inbox",
      eyebrow: tr("API Boîte de réception", "Unified Inbox API"),
      faqs: [
        {
          answer: tr(
            `Chaque compte de facturation inclut ${msgAllow} messages ou réponses sortants par mois, puis ${msgPrice} par tranche de ${msgPer} messages (facturés au message réel).`,
            `Every billing account includes ${msgAllow} outbound inbox messages or comment replies per month, then ${msgPrice} per ${msgPer} messages (billed per message).`
          ),
          question: tr(
            "Combien coûtent les messages sortants de la boîte de réception ?",
            "How are outbound inbox replies priced?"
          ),
        },
        {
          answer: tr(
            "Les messages privés restent désactivés tant que l’opérateur ne les active pas, puis s’activent canal par canal par un propriétaire ou administrateur, avec une rétention de 30 jours.",
            "Direct messages stay off until enabled by the server operator and opted in per channel by a workspace owner or admin, with a 30-day message retention window."
          ),
          question: tr(
            "Comment la confidentialité des messages privés est-elle encadrée ?",
            "How is direct-message privacy controlled?"
          ),
        },
        {
          answer: tr(
            "Oui : les automatisations de commentaires, séquences, workflows et webhooks signés permettent de répondre automatiquement ou d’acheminer vers un agent IA.",
            "Yes. Comment automations, workflows, and signed webhooks let you auto-reply on keyword matches or route threads to an AI agent or support queue."
          ),
          question: tr(
            "Puis-je automatiser les réponses aux commentaires ?",
            "Can I automate comment replies and inbox triage?"
          ),
        },
      ],
      highlights: [
        {
          body: tr(
            "Centralisez commentaires sous publications, avis Google Business Profile, mentions et DM sans coder un client par plateforme.",
            "Unify post comments, Google Business Profile reviews, mentions, and direct messages behind one consistent API."
          ),
          title: tr("Un seul flux entrant", "One normalized inbox stream"),
        },
        {
          body: tr(
            "Organisez vos conversations avec contacts CRM, champs personnalisés, labels et règles d’automatisation.",
            "Enrich threads with CRM contacts, custom fields, labels, and keyword-triggered comment automations."
          ),
          title: tr(
            "Contacts, labels et règles",
            "Contacts, labels, and rules"
          ),
        },
        {
          body: tr(
            "Les agents MCP avec `workspace:read` résument les commentaires en attente ; `workspace:publish` autorise l’envoi de réponses.",
            "MCP agents with workspace:read can summarize unanswered threads; workspace:publish gates outbound replies."
          ),
          title: tr(
            "Triage assisté par agent IA",
            "Agent-assisted inbox triage"
          ),
        },
      ],
      related: ["social-media-api", "agents", "n8n"],
      slug: "unified-inbox-api",
      specs: [
        {
          label: tr("Quota sortant inclus", "Included outbound allowance"),
          notes: tr(
            "Messages et réponses aux commentaires",
            "Direct messages and comment replies"
          ),
          value: `${msgAllow} / mo`,
        },
        {
          label: tr("Au-delà du quota", "Overage rate"),
          notes: tr("Facturé au message", "Billed per message"),
          value: `${msgPrice} / ${msgPer} messages`,
        },
        {
          label: tr("Modération & automatisation", "Moderation & automation"),
          notes: tr(
            "Inclus dans le contrat public",
            "Built into public contract"
          ),
          value: "Comments, Reviews, Mentions, Labels, Automations",
        },
        {
          label: tr("Tarif comptes", "Connected accounts"),
          notes: tr("Sans carte bancaire", "No credit card required"),
          value: tr(`${free} premiers gratuits`, `First ${free} free`),
        },
      ],
      specsTitle: tr(
        "Spécifications de l’API Boîte de réception",
        "Unified Inbox API specifications"
      ),
      title: tr(
        "API Boîte de réception sociale unifiée (Commentaires, Avis, DM)",
        "Unified Social Inbox API (Comments, Reviews & DMs)"
      ),
    }),

    mcp: (): LandingPageData => ({
      answer: tr(
        `Le serveur MCP distant de Peal (https://app.peal.social/api/mcp) parle Streamable HTTP (révision 2025-11-25) avec authentification OAuth 2.1 ou clé API, exposant les outils métier de Peal pour rédiger, valider, programmer, analyser et modérer sur ${channels} canaux.`,
        `Peal's remote MCP server (https://app.peal.social/api/mcp) speaks Streamable HTTP (protocol revision 2025-11-25) with OAuth 2.1 or Bearer API key auth, exposing Peal's domain tools to draft, validate, schedule, analyze, and moderate across ${channels} channels.`
      ),
      code: {
        body: mcpSnippet,
        caption: tr(
          "Ajoutez le serveur MCP distant de Peal dans Cursor, VS Code, Claude ou tout client MCP.",
          "Add Peal's remote MCP server in Cursor, VS Code, Claude, or any MCP client."
        ),
        label: "mcp.json",
      },
      description: tr(
        `Serveur MCP distant open source pour les réseaux sociaux (https://app.peal.social/api/mcp) : Streamable HTTP, OAuth 2.1, scopes fins et ${free} comptes gratuits.`,
        `Open-source remote MCP server for social media (https://app.peal.social/api/mcp): Streamable HTTP, OAuth 2.1, workspace-scoped permissions, and first ${free} accounts free.`
      ),
      docsPath: "developers/mcp",
      eyebrow: "MCP Server",
      faqs: [
        {
          answer: tr(
            "Oui : Peal Cloud sert `https://app.peal.social/api/mcp` en Streamable HTTP (2025-11-25), sans aucun serveur local à installer. Une instance auto-hébergée l’expose sur `<votre-domaine>/api/mcp`.",
            "Yes. Peal Cloud hosts `https://app.peal.social/api/mcp` over Streamable HTTP (2025-11-25) with zero local server setup. Self-hosted servers expose the exact same endpoint at `<your-domain>/api/mcp`."
          ),
          question: tr(
            "Le serveur MCP Peal est-il hébergé en mode distant ?",
            "Is Peal's MCP server hosted remotely?"
          ),
        },
        {
          answer: tr(
            "Chaque outil suit la convention `<domaine>_<action>_<type>` (par exemple `publishing_Validation_ask`, `publishing_CreatePost_send`, `publishing_SendPost_send`, `social-accounts_Roster_get`).",
            "Every tool follows `<domain>_<operation>_<kind>` (for example `publishing_Validation_ask`, `publishing_CreatePost_send`, `publishing_SendPost_send`, and `social-accounts_Roster_get`)."
          ),
          question: tr(
            "Comment les outils MCP sont-ils nommés et structurés ?",
            "How are Peal's MCP tools named and structured?"
          ),
        },
        {
          answer: tr(
            "Oui : en mode headless, envoyez `Authorization: Bearer <PEAL_API_KEY>` dans les en-têtes MCP, borné au rôle de l’auteur de la clé dans son espace de travail.",
            "Yes. For headless or server-side agents, pass `Authorization: Bearer <PEAL_API_KEY>` in the MCP client headers; the key is scoped to its single workspace and role."
          ),
          question: tr(
            "Puis-je authentifier le serveur MCP avec une clé API ?",
            "Can I authenticate to the MCP server with an API key?"
          ),
        },
      ],
      highlights: [
        {
          body: tr(
            "Découverte OAuth 2.1 standard (RFC 9728 et RFC 8414 sous `/.well-known/`) pour une connexion en un clic dans Claude Code, Cursor, ChatGPT et VS Code.",
            "Standard OAuth 2.1 discovery (RFC 9728 & RFC 8414 under /.well-known/) for one-click sign-in from Claude Code, Cursor, ChatGPT, and VS Code."
          ),
          title: tr("OAuth 2.1 natif", "Zero-config OAuth 2.1"),
        },
        {
          body: tr(
            "Les outils MCP vérifient les limites de chaque plateforme (`publishing_Validation_ask`) avant d’écrire un brouillon ou d’envoyer une publication.",
            "Agents call `publishing_Validation_ask` to check character counts, media rules, and accounts before drafting or publishing."
          ),
          title: tr(
            "Validation avant publication",
            "Pre-flight platform validation"
          ),
        },
        {
          body: tr(
            "Chaque appel MCP est journalisé avec la surface `mcp` et ne peut jamais supprimer de données, modifier un plafond de dépense ou déconnecter un compte.",
            "Every call is logged under surface `mcp`, and destructive or billing-sensitive operations remain strictly human-only."
          ),
          title: tr("Garde-fous intégrés", "Built-in safety boundaries"),
        },
      ],
      related: ["agents", "cli", "social-media-api"],
      slug: "mcp",
      specs: [
        {
          label: tr("Point de terminaison", "Endpoint URL"),
          notes: tr(
            "Ou votre domaine auto-hébergé",
            "Or your self-hosted domain"
          ),
          value: "https://app.peal.social/api/mcp",
        },
        {
          label: tr("Protocole", "Transport & revision"),
          notes: tr(
            "Sans serveur local requis",
            "No local stdio process required"
          ),
          value: "Streamable HTTP (2025-11-25)",
        },
        {
          label: tr("Authentification", "Authentication"),
          notes: "RFC 9728 / RFC 8414",
          value: "OAuth 2.1 (browser) or Bearer API key",
        },
        {
          label: tr("Scopes", "OAuth scopes"),
          notes: tr("Par espace de travail", "Scoped to one workspace"),
          value: "workspace:read, write, publish, ads",
        },
      ],
      specsTitle: tr(
        "Spécifications du serveur MCP",
        "MCP server specifications"
      ),
      title: tr(
        "Serveur MCP Peal pour les réseaux sociaux",
        "Peal MCP Server for Social Media Scheduling & Publishing"
      ),
    }),

    n8n: (): LandingPageData => ({
      answer: tr(
        `Le nœud communautaire officiel Peal pour n8n (@peal-social/n8n-nodes-peal, licence MIT) permet de créer, programmer, mettre en file et publier des posts multi-plateformes sur ${channels} canaux et de déclencher vos workflows sur les webhooks signés de Peal.`,
        `Peal's official n8n community node (@peal-social/n8n-nodes-peal, MIT licensed) lets you draft, schedule, queue, upload media, and publish across ${channels} channels, and trigger n8n workflows from Peal's signed webhooks.`
      ),
      code: {
        body: n8nSnippet,
        caption: tr(
          "Installez @peal-social/n8n-nodes-peal dans n8n et déclenchez vos workflows sur les événements Peal.",
          "Install @peal-social/n8n-nodes-peal in n8n and trigger workflows from Peal events."
        ),
        label: "bash",
      },
      description: tr(
        `Automatisez vos réseaux sociaux dans n8n avec @peal-social/n8n-nodes-peal (MIT) : publication sur ${channels} canaux, files d’attente, médias et déclencheurs webhook.`,
        `Automate social media publishing in n8n with @peal-social/n8n-nodes-peal (MIT): post across ${channels} channels, upload media, use queues, and trigger workflows via webhooks.`
      ),
      docsPath: "developers/n8n",
      eyebrow: "n8n",
      faqs: [
        {
          answer: tr(
            "Oui : `@peal-social/n8n-nodes-peal` fonctionne aussi bien avec Peal Cloud qu’avec un serveur Peal auto-hébergé en renseignant votre URL de base et votre clé API dans les identifiants n8n.",
            "Yes. Configure your base URL and `PEAL_API_KEY` in the Peal credential inside n8n to target either Peal Cloud or a self-hosted Peal server."
          ),
          question: tr(
            "Le nœud n8n fonctionne-t-il avec un Peal auto-hébergé ?",
            "Does the n8n node work with self-hosted Peal?"
          ),
        },
        {
          answer: tr(
            "Le nœud gère les publications (brouillon, envoi immédiat, date, file d’attente), l’upload de médias, la lecture des comptes sociaux et les déclencheurs webhook (`post.published`, `post.failed`, `post.unconfirmed`).",
            "The node supports posts (draft, publish now, schedule, next queue slot), media uploads, social account lookups, and webhook triggers (`post.published`, `post.failed`, `post.unconfirmed`)."
          ),
          question: tr(
            "Quelles opérations et déclencheurs le nœud n8n propose-t-il ?",
            "Which actions and triggers are included in the n8n node?"
          ),
        },
        {
          answer: tr(
            `Le package \`@peal-social/n8n-nodes-peal\` est open source sous licence MIT. Peal Cloud démarre gratuitement jusqu’à ${free} comptes connectés, sans carte bancaire.`,
            `The \`@peal-social/n8n-nodes-peal\` package is free and MIT licensed. Peal Cloud starts free for your first ${free} connected accounts with no credit card required.`
          ),
          question: tr(
            "Le nœud n8n Peal est-il gratuit ?",
            "Is the Peal n8n node free?"
          ),
        },
      ],
      highlights: [
        {
          body: tr(
            "Remplacez des dizaines de connecteurs OAuth fragiles par un seul nœud Peal qui gère rafraîchissement de jetons, découpage média et reprises.",
            "Replace brittle per-network OAuth nodes with one Peal node that handles token refresh, chunked media uploads, and retries."
          ),
          title: tr(
            "Un seul nœud pour tous vos canaux",
            "One node for every network"
          ),
        },
        {
          body: tr(
            "Démarrez vos workflows n8n dès qu’une publication sort (`post.published`) ou échoue (`post.failed`) grâce aux webhooks signés.",
            "Start n8n workflows the instant a post goes live (`post.published`) or fails (`post.failed`) using verified HMAC webhooks."
          ),
          title: tr("Déclencheurs webhook natifs", "Native webhook triggers"),
        },
        {
          body: tr(
            "Combinez les nœuds IA de n8n avec le mode brouillon de Peal pour faire valider chaque post avant sa sortie.",
            "Pair n8n AI Agent nodes with Peal drafts and external review links so humans approve posts before publishing."
          ),
          title: tr(
            "Workflows IA avec validation humaine",
            "AI workflows with human approval"
          ),
        },
      ],
      related: ["scheduling-api", "agents", "social-media-api"],
      slug: "n8n",
      specs: [
        {
          label: tr("Package npm", "npm package"),
          notes: tr(
            "Nœud communautaire officiel",
            "Official n8n community node"
          ),
          value: "@peal-social/n8n-nodes-peal",
        },
        {
          label: tr("Licence", "License"),
          notes: tr("Code public sur GitHub", "Public source on GitHub"),
          value: "MIT",
        },
        {
          label: tr("Canaux pris en charge", "Supported channels"),
          notes: tr(
            "Réseaux sociaux, messageries et blogs",
            "Social networks, chats, and blogs"
          ),
          value: channels,
        },
        {
          label: tr("Coût de démarrage", "Free to start"),
          notes: tr("Sans carte bancaire", "No credit card required"),
          value: tr(`${free} comptes gratuits`, `First ${free} accounts free`),
        },
      ],
      specsTitle: tr(
        "Spécifications du nœud n8n",
        "n8n integration specifications"
      ),
      title: tr(
        "Automatisation réseaux sociaux avec n8n et Peal",
        "n8n Social Media Automation with Peal"
      ),
    }),

    "scheduling-api": (): LandingPageData => ({
      answer: tr(
        `L’API de programmation Peal planifie vos publications, fils et premiers commentaires sur ${channels} canaux par date précise, fuseau horaire ou file récurrente, avec validation préalable par plateforme, reprises automatiques et protection anti-doublon.`,
        `Peal's Scheduling API schedules posts, threads, and first comments across ${channels} channels by exact timestamp, time zone, or recurring queue slot — with pre-flight platform validation, automatic retries, and duplicate prevention.`
      ),
      code: {
        body: scheduleSnippet,
        caption: tr(
          "Programmez un fil multi-parties dans un fuseau horaire précis avec idempotence.",
          "Schedule a multi-part thread in a specific time zone with idempotency."
        ),
        label: "TypeScript",
      },
      description: tr(
        `API de programmation réseaux sociaux Peal : files d’attente, fils, fuseaux horaires, validation par plateforme et anti-doublon sur ${channels} canaux.`,
        `Social Media Scheduling API from Peal: recurring queues, threads, time zones, per-platform limit validation, and duplicate prevention across ${channels} channels.`
      ),
      docsPath: "developers/posting",
      eyebrow: tr("API Programmation", "Scheduling API"),
      faqs: [
        {
          answer: tr(
            "Peal réessaie automatiquement après 1, 5, 15, 60 et 60 minutes en cas d’erreur temporaire. Si la réponse d’une plateforme est perdue après envoi, Peal marque la cible `unconfirmed` plutôt que de risquer une double publication.",
            "Peal retries transient platform errors at 1, 5, 15, 60, and 60 minutes. If a platform accepts a request but the response is lost, Peal marks the target `unconfirmed` instead of blindly reposting duplicates."
          ),
          question: tr(
            "Comment Peal évite-t-il les doubles publications ?",
            "How does Peal prevent duplicate posts during network failures?"
          ),
        },
        {
          answer: tr(
            'Oui : créez des files d’attente hebdomadaires (`POST /api/v1/queues`) et passez `schedule: { type: "nextSlot", queueId }` pour placer chaque post sur le prochain créneau libre.',
            'Yes. Define weekly queues via `/api/v1/queues` and pass `schedule: { type: "nextSlot", queueId }` so Peal places each post on the next open slot automatically.'
          ),
          question: tr(
            "Peal gère-t-il les files d’attente récurrentes et le recyclage ?",
            "Does the Scheduling API support recurring queues?"
          ),
        },
        {
          answer: tr(
            "Oui : les publications programmées sont illimitées sur tous les paliers, y compris l’offre gratuite.",
            "Yes. Scheduled and published posts are unlimited on every tier, including the free tier and self-hosted deployments."
          ),
          question: tr(
            "Y a-t-il une limite mensuelle au nombre de posts programmés ?",
            "Is there a monthly cap on scheduled posts?"
          ),
        },
      ],
      highlights: [
        {
          body: tr(
            "Appelez `/api/v1/validate` avant de programmer pour détecter les textes trop longs, médias incompatibles ou comptes inactifs sur chaque réseau.",
            "Call `/api/v1/validate` before scheduling to catch over-limit text, invalid media ratios, or disconnected channels per platform."
          ),
          title: tr("Validation pré-vol exacte", "Pre-flight limit validation"),
        },
        {
          body: tr(
            "Écrivez un texte de base et surchargez texte, médias ou options spécifiques par cible dans la même requête.",
            "Write one canonical post and override text, media, or platform-specific options per target inside one request."
          ),
          title: tr("Surcharges par canal", "Per-channel overrides"),
        },
        {
          body: tr(
            "Mettez en pause, déplacez, passez en brouillon ou soumettez à une approbation client avant l’heure de sortie.",
            "Reschedule, revert to draft, cancel, or gate scheduled posts behind external client approval links before they go out."
          ),
          title: tr("Cycle de vie complet", "Full post lifecycle & approvals"),
        },
      ],
      related: ["social-media-api", "n8n", "analytics-api"],
      slug: "scheduling-api",
      specs: [
        {
          label: tr("Modes de planification", "Scheduling modes"),
          notes: tr("Avec fuseaux IANA", "With IANA time zones"),
          value: "now, at (ISO 8601), nextSlot (queues), staggered",
        },
        {
          label: tr("Posts programmés", "Scheduled posts limit"),
          notes: tr(
            "Gratuit, Cloud et auto-hébergé",
            "Free, Cloud, and self-hosted"
          ),
          value: tr("Illimités", "Unlimited"),
        },
        {
          label: tr("Anti-doublon", "Duplicate protection"),
          notes: tr(
            "Contournable avec allowDuplicate",
            "Overridable via allowDuplicate"
          ),
          value: "Idempotency-Key + 23h content guard",
        },
        {
          label: tr("Politique de reprise", "Retry backoff"),
          notes: tr(
            "Jamais de doublon sur résultat incertain",
            "Never reposts unconfirmed outcomes"
          ),
          value: "1, 5, 15, 60, 60 min",
        },
      ],
      specsTitle: tr(
        "Spécifications de l’API de programmation",
        "Scheduling API specifications"
      ),
      title: tr(
        "API de programmation réseaux sociaux (Files, Fils, Fuseaux)",
        "Social Media Scheduling API (Queues, Threads & Time Zones)"
      ),
    }),

    sdk: (): LandingPageData => ({
      answer: tr(
        `Le SDK TypeScript officiel de Peal (@peal-social/sdk) est généré directement depuis le document OpenAPI 3.1 (${ops} opérations sur ${paths} routes), sans aucune dépendance d’exécution, avec types complets et enveloppe d’erreur homogène.`,
        `Peal's official TypeScript SDK (@peal-social/sdk) is generated directly from the OpenAPI 3.1 contract (${ops} operations across ${paths} paths) with zero runtime dependencies, end-to-end TypeScript types, and structured error handling.`
      ),
      code: {
        body: sdkPublishSnippet,
        caption: tr(
          "Installez @peal-social/sdk et publiez sur plusieurs comptes sociaux avec typage strict.",
          "Install @peal-social/sdk and publish to multiple social accounts with full type safety."
        ),
        label: "TypeScript",
      },
      description: tr(
        `SDK TypeScript Peal (@peal-social/sdk) : client typé sans dépendance généré depuis OpenAPI 3.1 (${ops} opérations), Apache-2.0, compatible Peal Cloud et auto-hébergé.`,
        `Peal TypeScript SDK (@peal-social/sdk): zero-dependency typed client generated from OpenAPI 3.1 (${ops} operations), Apache-2.0, for Peal Cloud and self-hosted servers.`
      ),
      docsPath: "developers/sdks",
      eyebrow: "TypeScript SDK",
      faqs: [
        {
          answer: tr(
            "Non : le client Fetch est intégré dans `@peal-social/sdk`, donc le package n’ajoute aucune dépendance d’exécution et fonctionne sous Node.js, Bun, Deno et les runtimes edge.",
            "Zero. The Fetch client is bundled into `@peal-social/sdk`, so it adds no runtime dependencies and works in Node.js, Bun, Deno, and edge runtimes."
          ),
          question: tr(
            "Quelles dépendances le SDK TypeScript ajoute-t-il ?",
            "Does @peal-social/sdk add runtime dependencies?"
          ),
        },
        {
          answer: tr(
            'Passez `baseUrl: "https://peal.votre-domaine.com"` à `createPeal(...)` : le même SDK fonctionne sans modification avec une instance auto-hébergée.',
            'Pass `baseUrl: "https://peal.example.com"` to `createPeal(...)`. The exact same SDK works against any self-hosted Peal deployment.'
          ),
          question: tr(
            "Puis-je pointer le SDK vers un serveur Peal auto-hébergé ?",
            "Can I use the SDK with a self-hosted Peal server?"
          ),
        },
        {
          answer: tr(
            "Téléchargez `https://peal.social/openapi.json` (OpenAPI 3.1) et générez un client typé en Python, Go, Rust, Ruby, PHP ou Java avec n’importe quel générateur OpenAPI.",
            "Fetch `https://peal.social/openapi.json` (OpenAPI 3.1) to generate a typed client for Python, Go, Rust, Ruby, PHP, or Java with any standard OpenAPI generator."
          ),
          question: tr(
            "Comment utiliser l’API Peal depuis Python, Go ou un autre langage ?",
            "How do I use Peal from Python, Go, or another language?"
          ),
        },
      ],
      highlights: [
        {
          body: tr(
            "CI vérifie le SHA-256 du contrat OpenAPI à chaque changement : le SDK publié ne diverge jamais du serveur.",
            "CI verifies the OpenAPI SHA-256 on every change, guaranteeing `@peal-social/sdk` never drifts from the live API contract."
          ),
          title: tr("Synchronisé au contrat en CI", "Contract-locked in CI"),
        },
        {
          body: tr(
            "Chaque appel retourne `{ data, error }` avec l’enveloppe `_tag`, `code`, `message` et `requestId` (ou lève une exception avec `throwOnError: true`).",
            "Every operation returns `{ data, error }` with typed `_tag`, `code`, `message`, and `requestId` fields (or throws with `throwOnError: true`)."
          ),
          title: tr("Erreurs typées prévisibles", "Predictable typed errors"),
        },
        {
          body: tr(
            "Une fonction nommée par opération (`postsCreate`, `mediaCreate`, `socialAccountsList`…), entièrement tree-shakeable.",
            "One tree-shakeable function per operation (`postsCreate`, `mediaCreate`, `socialAccountsList`, …) for minimal client bundles."
          ),
          title: tr("Tree-shakeable", "Tree-shakeable ESM"),
        },
      ],
      related: ["social-media-api", "cli", "mcp"],
      slug: "sdk",
      specs: [
        {
          label: tr("Installation", "Install"),
          notes: "ESM + TypeScript declarations",
          value: "npm install @peal-social/sdk",
        },
        {
          label: tr("Opérations couvertes", "Covered operations"),
          notes: tr(
            `Sur ${paths} routes OpenAPI 3.1`,
            `Across ${paths} OpenAPI 3.1 paths`
          ),
          value: ops,
        },
        {
          label: tr("Dépendances d’exécution", "Runtime dependencies"),
          notes: tr("Basé sur Fetch standard", "Uses standard Fetch"),
          value: "0",
        },
        {
          label: tr("Spécification source", "OpenAPI source"),
          notes: "Apache-2.0",
          value: "https://peal.social/openapi.json",
        },
      ],
      specsTitle: tr(
        "Spécifications du SDK TypeScript",
        "TypeScript SDK specifications"
      ),
      title: tr(
        "SDK TypeScript Peal (@peal-social/sdk) & OpenAPI 3.1",
        "Peal TypeScript SDK (@peal-social/sdk) & OpenAPI 3.1"
      ),
    }),

    "social-media-api": (): LandingPageData => ({
      answer: tr(
        `Peal est une API réseaux sociaux open source (AGPL-3.0) unifiée exposant ${ops} opérations OpenAPI 3.1 pour publier sur ${channels} canaux (réseaux sociaux, messageries, blogs), lire l’analytique, gérer la boîte de réception et piloter ${adNets} régies publicitaires.`,
        `Peal is an open-source (AGPL-3.0) unified social media API exposing ${ops} OpenAPI 3.1 operations to publish across ${channels} social, chat, and blog channels, sync analytics, answer inbox items, and manage ${adNets} ad networks.`
      ),
      code: {
        body: sdkPublishSnippet,
        caption: tr(
          "Publiez sur plusieurs réseaux sociaux en un seul appel idempotent avec @peal-social/sdk.",
          "Publish to multiple social networks in one idempotent call with @peal-social/sdk."
        ),
        label: "TypeScript",
      },
      description: tr(
        `API réseaux sociaux open source Peal : ${ops} opérations OpenAPI 3.1 sur ${channels} canaux, SDK TypeScript, CLI, serveur MCP et ${free} premiers comptes gratuits.`,
        `Open-source Unified Social Media API from Peal: ${ops} OpenAPI 3.1 operations across ${channels} channels, TypeScript SDK, CLI, MCP server, and first ${free} accounts free.`
      ),
      docsPath: "developers",
      eyebrow: "PealAPI",
      faqs: [
        {
          answer: tr(
            `Peal prend en charge ${channels} canaux de publication (X, LinkedIn, Instagram, Facebook, TikTok, YouTube, Threads, Bluesky, Mastodon, Pinterest, Snapchat, Google Business Profile, Discord, Telegram, Slack, WhatsApp, WordPress, DEV, Hashnode) et ${adNets} régies publicitaires.`,
            `Peal supports ${channels} publishing channels (X, LinkedIn, Instagram, Facebook, TikTok, YouTube, Threads, Bluesky, Mastodon, Pinterest, Snapchat, Google Business Profile, Discord, Telegram, Slack, WhatsApp, WordPress, DEV, Hashnode) plus ${adNets} ad networks.`
          ),
          question: tr(
            "Quelles plateformes l’API Peal prend-elle en charge ?",
            "Which platforms does the Peal Social Media API support?"
          ),
        },
        {
          answer: tr(
            `Les ${free} premiers comptes connectés sont gratuits sans carte bancaire. Pour 10 comptes connectés tout le mois, la facture est de ${tenCost} HT. L’auto-hébergement (AGPL-3.0) est gratuit.`,
            `Your first ${free} connected accounts are free forever with no credit card required. Ten connected accounts cost ${tenCost}/month excl. VAT. Self-hosting under AGPL-3.0 is free with no account limits.`
          ),
          question: tr(
            "Combien coûte l’API réseaux sociaux Peal ?",
            "How much does the Peal Social Media API cost?"
          ),
        },
        {
          answer: tr(
            "Oui : le kit d’intégration (Partner API + Connect Links) vous permet de créer un espace de travail par client et d’envoyer un lien hébergé où ils connectent leurs comptes OAuth avant de revenir dans votre application.",
            "Yes. Partner workspaces and hosted Connect Links let SaaS products give each customer an isolated workspace and OAuth connection flow without maintaining 19 platform developer apps."
          ),
          question: tr(
            "Puis-je intégrer l’API Peal dans mon propre produit SaaS multi-tenant ?",
            "Can I embed Peal inside a multi-tenant SaaS product?"
          ),
        },
      ],
      highlights: [
        {
          body: tr(
            "OAuth, rafraîchissement des jetons, upload vidéo découpé en morceaux et attente du traitement plateforme sont gérés côté serveur.",
            "OAuth flows, token refresh, chunked video uploads, and async platform media processing are handled server-side."
          ),
          title: tr(
            "Médias et OAuth gérés de bout en bout",
            "End-to-end OAuth and chunked media"
          ),
        },
        {
          body: tr(
            "Écrivez dans les mêmes espaces que PealCreative : développeurs, agents IA et équipes marketing collaborent sur les mêmes brouillons et calendriers.",
            "API, CLI, MCP, and web app share the exact same workspaces, approvals, queues, and audit logs."
          ),
          title: tr(
            "Un espace partagé humains + agents",
            "Shared workspace for teams and agents"
          ),
        },
        {
          body: tr(
            "Démarrez sur Peal Cloud en quelques minutes et gardez la liberté d’auto-héberger le même code AGPL-3.0 sur Postgres + S3.",
            "Start on Peal Cloud in minutes and keep the option to self-host the exact same AGPL-3.0 codebase on Postgres + S3."
          ),
          title: tr(
            "Open source AGPL-3.0, sans verrouillage",
            "AGPL-3.0 open source, zero lock-in"
          ),
        },
      ],
      related: ["scheduling-api", "agents", "sdk"],
      slug: "social-media-api",
      specs: [
        {
          label: tr("Contrat OpenAPI 3.1", "OpenAPI 3.1 surface"),
          notes: "https://peal.social/openapi.json",
          value: `${paths} paths · ${ops} operations`,
        },
        {
          label: tr("Canaux & régies", "Channels & ad networks"),
          notes: tr(
            "Unifiés dans un seul contrat",
            "Unified under one contract"
          ),
          value: `${channels} channels · ${adNets} ad networks`,
        },
        {
          label: tr("Débit API & MCP", "API & MCP rate limit"),
          notes: tr(
            `${apiFree} sans carte · ${apiOnRequest} sur demande`,
            `${apiFree} without card · ${apiOnRequest} on request`
          ),
          value: `${apiPaid} req / min`,
        },
        {
          label: tr("Licence & tarif", "License & pricing"),
          notes: tr(
            `10 comptes = ${tenCost}/mois HT`,
            `10 accounts = ${tenCost}/mo excl. VAT`
          ),
          value: `AGPL-3.0 · First ${free} accounts free`,
        },
      ],
      specsTitle: tr("Spécifications de l’API Peal", "Peal API specifications"),
      title: tr(
        "API Réseaux Sociaux Unifiée et Open Source",
        "Open-Source Unified Social Media API"
      ),
    }),
  };
};

export const landingPageData = (
  slug: LandingSlug,
  locale: Locale
): LandingPageData => builders(locale)[slug]();

export const landingSlugOf = (
  value: string | undefined
): LandingSlug | undefined => landingSlugs.find((slug) => slug === value);

// The licence of what each page presents: the SDK and the n8n nodes carry
// their own, everything else is under the repository's (README, Licensing).
const agplLicense = "https://www.gnu.org/licenses/agpl-3.0.html";

const landingLicenses: Readonly<Partial<Record<LandingSlug, string>>> = {
  n8n: "https://opensource.org/license/mit",
  sdk: "https://www.apache.org/licenses/LICENSE-2.0",
};

/** Schema.org SoftwareApplication + BreadcrumbList + FAQPage JSON-LD for landing pages. */
export const landingJsonLd = (
  locale: Locale,
  data: LandingPageData,
  origin: string
) => {
  const cleanOrigin = origin.replaceAll(/\/+$/gu, "");

  const pageUrl =
    locale === "en"
      ? `${cleanOrigin}/${data.slug}/`
      : `${cleanOrigin}/${locale}/${data.slug}/`;

  const homeUrl =
    locale === "en" ? `${cleanOrigin}/` : `${cleanOrigin}/${locale}/`;

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        applicationCategory: "DeveloperApplication",
        description: data.description,
        license: landingLicenses[data.slug] ?? agplLicense,
        name: `Peal — ${data.title}`,
        operatingSystem: "Web, macOS, Linux, Windows",
        url: pageUrl,
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          {
            "@type": "ListItem",
            item: homeUrl,
            name: "Peal",
            position: 1,
          },
          {
            "@type": "ListItem",
            item: pageUrl,
            name: data.title,
            position: 2,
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

export const landingJsonLdText = (
  locale: Locale,
  data: LandingPageData,
  origin: string
): string =>
  JSON.stringify(landingJsonLd(locale, data, origin)).replaceAll(
    "<",
    String.raw`\u003c`
  );

/** Clean Markdown mirror for any landing page (/<slug>.md). */
export const landingPageMarkdown = (
  slug: LandingSlug,
  origin: string
): string => {
  const cleanOrigin = origin.replaceAll(/\/+$/gu, "");
  const data = landingPageData(slug, "en");

  const specRows = data.specs.map(
    (row) => `| ${row.label} | ${row.value} | ${row.notes} |`
  );

  const highlightLines = data.highlights.flatMap((item) => [
    `### ${item.title}`,
    "",
    item.body,
    "",
  ]);

  const faqLines = data.faqs.flatMap((item) => [
    `### ${item.question}`,
    "",
    item.answer,
    "",
  ]);

  return [
    `# ${data.title}`,
    "",
    `> ${data.answer}`,
    "",
    `Canonical URL: ${cleanOrigin}/${data.slug}/`,
    `Documentation: https://docs.peal.social/${data.docsPath}`,
    `Pricing: ${cleanOrigin}/pricing.md`,
    "",
    `## ${data.specsTitle}`,
    "",
    "| Capability | Value | Notes |",
    "| --- | --- | --- |",
    ...specRows,
    "",
    `## Working Example (${data.code.label})`,
    "",
    data.code.caption,
    "",
    `\`\`\`${data.code.label.toLowerCase()}`,
    data.code.body,
    "```",
    "",
    "## Key Capabilities",
    "",
    ...highlightLines,
    "## Frequently Asked Questions",
    "",
    ...faqLines,
  ].join("\n");
};
