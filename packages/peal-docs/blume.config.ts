import { defineConfig } from "blume";
import type { ComponentMarkdown } from "blume";
import { anthropic } from "blume/ai";
import { turnstile } from "blume/captcha";
import { node } from "blume/deploy";
import { memory } from "blume/ratelimit";
import { openapi } from "blume/reference";
import { Option, Schema } from "effect";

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
// build as a Node server rather than static files; the key is read when a
// question comes, from DOCS_ANTHROPIC_API_KEY, and never written into the
// build. Behind the proxy that answers for DOCS_SITE_URL, the rate limit
// counts each reader by the X-Forwarded-For that proxy sets.
const assistantModel = fromEnvironment("DOCS_ASSISTANT_MODEL");

// Turnstile asks a reader's browser, before a question, whether it is a
// script; the route checks the answer with TURNSTILE_SECRET_KEY.
const turnstileSiteKey = fromEnvironment("DOCS_TURNSTILE_SITE_KEY");

const deployment = () => {
  if (assistantModel === undefined) {
    return site === undefined ? {} : { site };
  }

  return node(
    site === undefined
      ? {}
      : { allowedDomains: [{ hostname: new URL(site).hostname }], site }
  );
};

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
  };

  return turnstileSiteKey === undefined
    ? settings
    : { ...settings, captcha: turnstile({ siteKey: turnstileSiteKey }) };
};

export default defineConfig({
  agents: {
    llmsTxt: {
      details:
        "Peal is an open-source social media scheduling platform: teams write a post once, schedule it across platforms and see how it performs. It can be self-hosted with Postgres and an S3-compatible store. The API reference lists every HTTP endpoint.",
      enabled: true,
    },
    markdownComponents: {
      Diagram: serializeDiagram,
    },
  },
  ai: { assistant: assistant() },
  deployment: deployment(),
  description:
    "Schedule social media posts across platforms, from one place. Guides, self-hosting and the HTTP API reference.",
  // The public repository, which the footer links to, and each page's
  // "Edit this page" link (dir is where the docs sit in it).
  github: { dir: "packages/peal-docs", owner: "peal-social", repo: "peal" },
  i18n: {
    defaultLocale: "en",
    locales: [
      { code: "en", label: "English" },
      { code: "fr", label: "Français" },
    ],
  },
  // Peal's dual-theme Shiki syntax palette driven by `--code-*` variables.
  markdown: {
    code: {
      theme: {
        dark: pealDarkCodeTheme,
        light: pealLightCodeTheme,
      },
    },
  },
  // The mark shows beside the title. Blume finds the favicon and the Apple
  // touch icon in public/ by their file names.
  logo: "/favicon.svg",
  // The assistant's route is the one the docs serve that a reader can
  // call (the playground is off, search is a static index): ten questions
  // each ten minutes, a third of Blume's default, as each one is a paid
  // model call. A reader is an IPv4 address or an IPv6 /64, which the
  // docs image's serve.ts writes into X-Forwarded-For. The count is the
  // server's own memory, exact as the image runs one process.
  rateLimit: memory({ requests: 10, window: 600 }),
  // One tab per reader, each a folder of docs/ (DESIGN.md, Docs): the
  // loose pages at the root are Get started.
  navigation: {
    // The changelog is the site's page, which every copy of the docs links
    // to: what Peal's releases bring is the same for a self-hosted Peal.
    // A header link has one address for every language (Blume localises
    // its label alone), so French readers land on the English page, which
    // links to its French version.
    actions: [
      {
        href: "https://peal.social/changelog",
        label: { en: "Changelog", fr: "Journal des modifications" },
      },
    ],
    // A section with pages of its own drills down, as the app's sidebar
    // does: its pages replace the list, under a link back.
    sidebar: { display: "page" },
    tabs: [
      {
        label: { en: "Get started", fr: "Démarrer" },
        path: "/",
        icon: "house",
      },
      {
        label: { en: "Guides", fr: "Guides" },
        path: "/guides",
        icon: "square-pen",
      },
      {
        label: { en: "Platforms", fr: "Plateformes" },
        path: "/platforms",
        icon: "layout-grid",
      },
      {
        label: { en: "Developers", fr: "Développeurs" },
        path: "/developers",
        icon: "code-xml",
      },
      {
        label: { en: "API reference", fr: "Référence de l’API" },
        path: "/reference",
        icon: "braces",
      },
      {
        label: { en: "Self-hosting", fr: "Auto-hébergement" },
        path: "/self-hosting",
        icon: "server",
      },
    ],
  },
  redirects,
  // Blume's search tells the page what readers look for (`blume:track`),
  // which the docs' measurement counts. Never the query's text: its length
  // alone, here as a second guard after the measurement's own allowlist.
  search: { analytics: { queries: false } },
  seo: {
    rss: {
      enabled: true,
      limit: 50,
      types: ["changelog"],
    },
  },
  reference: [
    // Written by `nx run peal-contract:generate`, which every docs target
    // depends on, so the reference always matches the contract. The overlay
    // adds the placeholder origin. Try it stays off: the origin is not a real
    // server, and the API answers no cross-origin requests from the docs.
    openapi({
      overlays: ["./overlays/public.yaml"],
      playground: false,
      spec: "../peal-contract/out/openapi.json",
    }),
  ],
  // Dual-theme (light + dark) in Peal's brand blue and Geist, matching DESIGN.md.
  theme: {
    accent: "#415EEE",
    fonts: { body: "geist", display: "geist", mono: "geist-mono" },
    mode: "system",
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
