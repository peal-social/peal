import { readFileSync } from "node:fs";

import { marketingPlatformSpecs } from "@peal/ui/marketing";
import type { PealIconName } from "@peal/ui/tokens";
import { z } from "astro/zod";

import type { FaqEntry } from "./marketing-data.ts";
import { mcpToolCount } from "./marketing-data.ts";
import { resolveRepoFile } from "./repo-file.ts";

interface PageLink {
  readonly href: string;
  readonly label: string;
}

const webhookContract = z.object({
  components: z.object({
    schemas: z.object({
      RegisterWebhookEndpointInput: z.object({
        properties: z.object({
          events: z.object({ items: z.object({ enum: z.array(z.string()) }) }),
        }),
      }),
    }),
  }),
});

/** Every event a webhook can subscribe to, from the committed OpenAPI document. */
export const webhookEvents: readonly string[] = webhookContract.parse(
  JSON.parse(
    readFileSync(
      resolveRepoFile("packages/sdk/fern/openapi/openapi.json"),
      "utf-8"
    )
  )
).components.schemas.RegisterWebhookEndpointInput.properties.events.items.enum;

export const enterpriseText =
  "Single sign-on, directory sync, scoped agent access, and an audit log, on Peal Cloud or your own server.";

export const enterpriseNumbers = [
  { label: "Social networks", value: marketingPlatformSpecs.length },
  { label: "MCP tools for your agents", value: mcpToolCount },
  { label: "Webhook events", value: webhookEvents.length },
] as const;

export const enterpriseSteps = [
  {
    text: "Add the DNS record Peal shows you, to prove the domain is yours.",
    title: "Verify your domain",
  },
  {
    text: "Enter your SAML provider's details, and turn on directory sync if you use SCIM.",
    title: "Turn on single sign-on",
  },
  {
    text: "Connect your ad accounts, then set a daily and a monthly limit for each one.",
    title: "Set your ad limits",
  },
  {
    text: "Create an API key for each agent, with only the scopes it needs.",
    title: "Add your agents",
  },
] as const;

export const enterpriseFacts: readonly {
  readonly icon: PealIconName;
  readonly link: PageLink;
  readonly text: string;
}[] = [
  {
    icon: "keyRound",
    link: { href: "/docs/agents/permissions", label: "Agent permissions" },
    text: "You can give an agent a key that writes drafts but can't schedule them.",
  },
  {
    icon: "shieldCheck",
    link: { href: "/docs/guides/ads", label: "Ad approvals" },
    text: "Only a signed-in owner can approve an ad change. Peal refuses an API key or an agent that tries.",
  },
  {
    icon: "users",
    link: { href: "/docs/guides/team-and-roles", label: "Directory sync" },
    text: "Deactivate a teammate in your directory, and Peal removes them from the workspace and signs them out.",
  },
];

/** What you get when you run Peal yourself, in three columns. */
export const selfHostingFacts = [
  [
    "Two containers",
    "PostgreSQL 18",
    "Unlimited accounts",
    "Unlimited teammates",
  ],
  [
    "SAML and directory sync",
    "MCP server for your agents",
    "Your own S3-compatible storage",
    "Your own network apps",
  ],
  [
    "Encrypted account tokens",
    "Signed builds, checked on update",
    "No usage data sent to Peal",
    "AGPL-3.0 source code",
  ],
] as const;

export const everyPlanFeatures = [
  [
    "Single sign-on with SAML",
    "Directory sync with SCIM",
    "Owner, editor, and approver roles",
    "Audit log",
    "Two-factor authentication",
  ],
  [
    "Unlimited teammates",
    "Scoped API keys",
    "Ad changes with owner approval",
    "Daily and monthly ad limits",
    "Signed webhooks",
  ],
] as const;

export const enterpriseFaqItems: readonly FaqEntry[] = [
  {
    answer:
      "No. SAML sign-in, directory sync, roles, and the audit log are on every plan, including Free. They're also there when you host Peal yourself.",
    link: { href: "/pricing#compare", label: "Compare the plans" },
    question: "Does single sign-on cost extra?",
  },
  {
    answer:
      "Peal signs people in with SAML 2.0, and syncs your directory with SCIM. You can't connect a provider that only supports OpenID Connect. SAML is an extra way to sign in, so members can still use a password, Google, or GitHub.",
    link: {
      href: "/docs/guides/team-and-roles",
      label: "Set up SAML and SCIM",
    },
    question: "Which identity providers can we connect?",
  },
  {
    answer:
      "Each API key has its own scopes. Reading, writing drafts, scheduling, and proposing ad changes are separate. No scope lets an agent approve an ad change, raise a limit, or invite people. You can revoke a key at any time.",
    link: { href: "/docs/agents/permissions", label: "Agent permissions" },
    question: "How do we limit what an agent can do?",
  },
  {
    answer:
      "Yes. Peal runs with Docker Compose as two containers, the app and a PostgreSQL database. It's free under AGPL-3.0, with no limits on accounts or teammates. You need your own developer app for each network except Bluesky, and S3-compatible storage for media.",
    link: { href: "/docs/self-hosting", label: "Self-hosting guide" },
    question: "Can we run Peal on our own servers?",
  },
  {
    answer:
      "Peal Cloud runs its servers and stores its database, media, and backups in the European Union. The servers, media, and encrypted backups are with Cloudflare, and the database and its automatic backups are with PlanetScale in Frankfurt. Both are US companies. Cloudflare's network also routes traffic worldwide, and some providers, such as the one that sends our emails, work outside the EU. The data processing agreement lists them all.",
    link: { href: "/legal/dpa", label: "Data processing agreement" },
    question: "Where is our data stored?",
  },
  {
    answer:
      "Tell us how many accounts and X posts you need, and we'll send you a price. If one of the listed plans is enough, you can start on it without talking to us.",
    link: { href: "/pricing", label: "See the listed plans" },
    question: "How does Enterprise pricing work?",
  },
];
