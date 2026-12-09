import { defineConfig } from "blume";
import type { ComponentMarkdown } from "blume";
import { anthropic } from "blume/ai";
import { turnstile } from "blume/captcha";
import { cloudflare, node } from "blume/deploy";
import { cloudflare as cloudflareRateLimit, memory } from "blume/ratelimit";
import { openapi } from "blume/reference";
import { Option, Schema } from "effect";
import { socialAccounts } from "peal-ui/lib/site/links";

import { pealDarkCodeTheme, pealLightCodeTheme } from "./code-theme.ts";
import { diagramMarkdown } from "./components/diagram-data.ts";
import { platformVariables } from "./platform-variables.ts";
import { pricingVariables } from "./pricing-variables.ts";
import { redirects } from "./redirects.ts";
import { retentionVariables } from "./retention-variables.ts";

const DiagramPropsSchema = Schema.Struct({
  caption: Schema.optional(Schema.String),
  title: Schema.optional(Schema.String),
  variant: Schema.optional(Schema.String),
});

const decodeDiagramProps = Schema.decodeUnknownOption(DiagramPropsSchema);

const serializeDiagram: ComponentMarkdown = ({ props }) =>
  diagramMarkdown(Option.getOrElse(decodeDiagramProps(props), () => ({})));

// Values that differ per deployment come from the environment, so the same
// sources build anyone's copy of the docs. Each is optional: an unset or empty
// variable turns its feature off.
const fromEnvironment = (name: string): string | undefined => {
  const value = process.env[name]?.trim();

  return value === undefined || value === "" ? undefined : value;
};

// The public origin, such as https://docs.example.com. Blume needs it for
// absolute links in llms.txt and the agent skill, the sitemap and Open Graph
// images; without it the site still builds, with relative links.
const site = fromEnvironment("DOCS_SITE_URL");

// The assistant, a chat that answers from these pages, is on when a model is
// named, such as claude-haiku-5-5. It needs a server route, so the docs then
// build as a server (a Worker or a Node server) rather than static files; the
// key is read when a question comes, from DOCS_ANTHROPIC_API_KEY, and never
// written into the build.
const assistantModel = fromEnvironment("DOCS_ASSISTANT_MODEL");

// A server build also serves the docs' own MCP server at `/mcp`, which a
// static build has no route for.
const serverOutput = assistantModel !== undefined;

// Turnstile asks a reader's browser, before a question, whether it is a
// script; the route checks the answer with TURNSTILE_SECRET_KEY.
const turnstileSiteKey = fromEnvironment("DOCS_TURNSTILE_SITE_KEY");

// Deployment target: `"cloudflare"` builds a Cloudflare Workers bundle
// (`@astrojs/cloudflare` + Workers Rate Limiting); unset builds static files
// or the Node server when `DOCS_ASSISTANT_MODEL` is set.
const deployTarget = fromEnvironment("DOCS_DEPLOY_TARGET");

const deployment = () => {
  if (deployTarget === "cloudflare") {
    if (!serverOutput) {
      return cloudflare(
        site === undefined ? { output: "static" } : { output: "static", site }
      );
    }

    return cloudflare(
      site === undefined
        ? {}
        : { allowedDomains: [{ hostname: new URL(site).hostname }], site }
    );
  }

  if (!serverOutput) {
    return site === undefined ? {} : { site };
  }

  return node(
    site === undefined
      ? {}
      : { allowedDomains: [{ hostname: new URL(site).hostname }], site }
  );
};

const rateLimit = () =>
  deployTarget === "cloudflare"
    ? cloudflareRateLimit({
        namespaceId: "1001",
        requests: 10,
        window: 60,
      })
    : memory({ requests: 10, window: 600 });

const contactEmail = "hello@peal.social";
const supportEmail = "support@peal.social";
const repositoryUrl = "https://github.com/peal-social/peal";

const assistant = () => {
  if (assistantModel === undefined) {
    return { enabled: false };
  }

  const settings = {
    enabled: true,
    instructions:
      "You are Peal's documentation assistant. Peal is a social media scheduling platform. Answer in the language of the question, in a few short paragraphs or a list, with the exact names the app and the API use. Name no other product or company. When the pages do not cover something, say so and point to the closest page.",
    provider: anthropic({
      apiKeyEnv: "DOCS_ANTHROPIC_API_KEY",
      model: assistantModel,
      // The pages carry the answer: little thinking, a quicker reply.
      reasoning: "low",
    }),
    suggestions: [
      { icon: "cable", label: "How do I connect an Instagram account?" },
      { icon: "calendar-days", label: "How do I schedule a post?" },
      { icon: "code-xml", label: "How do I publish a post with the API?" },
      { icon: "server", label: "What does a self-hosted Peal need?" },
    ],
    support: `mailto:${supportEmail}`,
  };

  return turnstileSiteKey === undefined
    ? settings
    : { ...settings, captcha: turnstile({ siteKey: turnstileSiteKey }) };
};

// Peal's accounts, the ones the site's footer links to, by the name Blume
// has an icon for. Mastodon has none, so it shows in `sameAs` alone.
const footerSocials = Object.fromEntries(
  socialAccounts.flatMap((account) => {
    const platform = (["bluesky", "linkedin", "x", "youtube"] as const).find(
      (name) => name === account.name.toLowerCase()
    );

    return platform === undefined ? [] : [[platform, account.href] as const];
  })
);

export default defineConfig({
  agents: {
    llmsTxt: {
      details:
        "Peal is an open-source social media scheduling platform: teams write a post once, schedule it across 15 platforms and 4 blog networks, manage inbox messages, edit video in Studio, and automate publishing through `/api/v1`, `@peal-social/sdk`, the `peal` CLI, and Streamable HTTP MCP. It can be self-hosted with Postgres and an S3-compatible store. The API reference lists every HTTP endpoint.",
      enabled: true,
    },
    markdownComponents: {
      Diagram: serializeDiagram,
    },
    mcp: {
      clients: ["claude-code", "codex", "cursor", "vscode"],
      enabled: serverOutput,
      instructions:
        "Search and read Peal's official documentation (PealCreative web app, PealAPI HTTP API, TypeScript SDK, CLI, MCP, webhooks, and self-hosting). This server reads documentation only; to operate a live Peal workspace, connect to https://app.peal.social/api/mcp.",
      name: "Peal Docs",
      route: "/mcp",
    },
    // The skill Peal publishes for agents (packages/peal-skills), listed in
    // /.well-known/agent-skills/ here too. It is named `peal`, as the page
    // map Blume would write from the docs (`skillMd`) is, so it takes that
    // one's place in the index, and no /skill.md is served.
    skillMd: false,
    skills: "../peal-skills/skills",
  },
  ai: {
    assistant: assistant(),
    openInChat: ["claude", "chatgpt", "cursor"],
  },
  changelog: {
    description:
      "Every PealCreative and PealAPI product, SDK, CLI, and HTTP API release, newest first, paired with the changelog RSS feed.",
    title: "Changelog",
  },
  dateFormat: {
    dateStyle: "long",
    timeZone: "UTC",
  },
  deployment: deployment(),
  description:
    "Schedule social media posts across platforms, from one place. Guides, self-hosting and the HTTP API reference.",
  // Each page prints clean, and saves as a PDF from the print dialog.
  export: { pdf: true },
  // "Was this page helpful?" at the foot of each page. The answer reaches
  // the docs' measurement as `docs_page_rated` (yes or no, never a text, so
  // the comment box stays off).
  feedback: true,
  footer: {
    copyright: "© 2026 Peal. Open source under AGPL-3.0.",
    links: [
      { href: "https://peal.social", label: "Website" },
      { href: "https://peal.social/pricing/", label: "Pricing" },
      { href: "https://status.peal.social", label: "Status" },
      { href: "/security", label: "Security" },
      { href: "/changelog", label: "Changelog" },
    ],
    socials: footerSocials,
  },
  // The public repository, which the footer links to, and each page's
  // "Edit this page" link (dir is where the docs sit in it).
  github: { dir: "packages/peal-docs", owner: "peal-social", repo: "peal" },
  // The mark shows beside the title. Blume finds the favicon and the Apple
  // touch icon in public/ by their file names.
  logo: "/favicon.svg",
  // Peal's dual-theme Shiki syntax palette driven by `--code-*` variables.
  markdown: {
    code: {
      theme: {
        dark: pealDarkCodeTheme,
        light: pealLightCodeTheme,
      },
    },
    externalLinks: true,
  },
  // Five-section IA, one top-level tab per journey: Overview (root pages),
  // PealCreative, PealAPI, API Reference, and Changelog.
  navigation: {
    // A section with pages of its own drills down, as the app's sidebar
    // does: its pages replace the list, under a link back.
    sidebar: { display: "page" },
    tabs: [
      {
        icon: "house",
        label: "Overview",
        path: "/",
      },
      {
        icon: "square-pen",
        label: "PealCreative",
        path: "/peal-creative",
      },
      {
        icon: "code-xml",
        label: "PealAPI",
        path: "/peal-api",
      },
      {
        icon: "braces",
        label: "API Reference",
        path: "/reference",
      },
      {
        icon: "history",
        label: "Changelog",
        path: "/changelog",
      },
    ],
  },
  // The assistant's route is the one the docs serve that a reader can
  // call (the playground is off, search is a static index): ten questions
  // each ten minutes, a third of Blume's default, as each one is a paid
  // model call. On Workers the count is Cloudflare's rate limiting binding
  // (BLUME_RATE_LIMIT, ten each minute, the longest period it takes); a
  // Node server counts in its own memory.
  rateLimit: rateLimit(),
  redirects,
  reference: [
    // Written by `nx run peal-contract:generate`, which every docs target
    // depends on, so the reference always matches the contract. Try it stays
    // off: the API answers no cross-origin requests from the docs.
    openapi({
      codeSamples: ["curl", "typescript", "python", "go", "php"],
      overlays: [
        "./overlays/public.yaml",
        "./overlays/generated/webhooks.yaml",
        "./overlays/generated/sdk-samples.yaml",
      ],
      playground: false,
      spec: "../peal-contract/out/openapi.json",
    }),
  ],
  // Blume's search tells the page what readers look for (`blume:track`),
  // which the docs' measurement counts. Never the query's text: its length
  // alone, here as a second guard after the measurement's own allowlist.
  search: {
    analytics: { queries: false },
    popular: [
      { href: "/quickstart", icon: "rocket", label: "Quickstart" },
      {
        href: "/peal-api/quickstart",
        icon: "terminal",
        label: "API quickstart",
      },
      {
        href: "/peal-creative/channels",
        icon: "cable",
        label: "Connect channels",
      },
      { href: "/peal-api/sdks", icon: "package", label: "TypeScript SDK" },
      { href: "/peal-api/webhooks", icon: "webhook", label: "Webhooks" },
      { href: "/peal-api/mcp", icon: "bot", label: "MCP & AI agents" },
      { href: "/peal-api/self-hosting", icon: "server", label: "Self-hosting" },
      { href: "/reference", icon: "braces", label: "API Reference" },
    ],
  },
  seo: {
    metatags: {
      "theme-color": "#415EEE",
    },
    og: {
      logo: "/favicon.svg",
      palette: {
        accent: "#415eee",
        background: "#090a0f",
        border: "#252836",
        foreground: "#f5f5f4",
        muted: "#a3a8bc",
      },
    },
    organization: {
      email: contactEmail,
      logo: "/favicon.svg",
      name: "Peal",
      sameAs: [repositoryUrl, ...socialAccounts.map((account) => account.href)],
      url: "https://peal.social",
    },
    rss: {
      enabled: true,
      limit: 50,
      types: ["changelog"],
    },
    software: {
      applicationCategory: "DeveloperApplication",
      license: "https://www.gnu.org/licenses/agpl-3.0.html",
      name: "Peal",
      operatingSystem: "Web, macOS, Linux, Windows",
      price: 0,
      priceCurrency: "USD",
      sameAs: [
        repositoryUrl,
        "https://www.npmjs.com/package/@peal-social/sdk",
        "https://www.npmjs.com/package/@peal-social/n8n-nodes-peal",
      ],
    },
    x: {
      handle: "@peal_social",
    },
  },
  // Dual-theme (light + dark) in Peal's AA-calibrated brand ink and Geist,
  // matching DESIGN.md and peal-ui/styles/tokens.css.
  theme: {
    accent: { dark: "#8da4ff", light: "#2f47c9" },
    action: "#415eee",
    background: { dark: "#090a0f", light: "#fafaf9" },
    fonts: { body: "geist", display: "geist", mono: "geist-mono" },
    mode: "system",
    radius: "md",
    toggle: true,
  },
  title: "Peal",
  // The plans' prices and limits, from the contract's catalogue, and the
  // retention periods, from its registry of what Peal does with data.
  variables: {
    ...platformVariables,
    ...pricingVariables,
    ...retentionVariables,
  },
});
