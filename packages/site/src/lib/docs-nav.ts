import type { PealIconName } from "@peal/ui/tokens";

/**
 * Single source of truth for the documentation structure. The top tabs, the sidebar,
 * the previous/next links, `llms.txt`, and every section index derive from it.
 * `test/docs.test.ts` fails when a page is missing here or listed twice.
 */
export type DocsSectionId =
  | "get-started"
  | "guides"
  | "platforms"
  | "agents"
  | "developers"
  | "api-reference"
  | "self-hosting";

interface DocsNavPage {
  readonly icon?: PealIconName;
  /** Content collection id. `index` is served at `/docs`. */
  readonly id: string;
  /** Shorter sidebar label when the page title is too long. */
  readonly label?: string;
}

interface DocsNavGroup {
  readonly label: string;
  readonly pages: readonly DocsNavPage[];
}

export interface DocsNavSection {
  readonly groups: readonly DocsNavGroup[];
  readonly id: DocsSectionId;
  readonly label: string;
  /** One sentence used in `llms.txt` and the section index. */
  readonly summary: string;
}

export const docsNav: readonly DocsNavSection[] = [
  {
    groups: [
      {
        label: "Get started",
        pages: [
          { icon: "bookOpen", id: "index", label: "Introduction" },
          { icon: "zap", id: "quickstart", label: "Quickstart" },
          {
            icon: "bot",
            id: "agent-quickstart",
            label: "Quickstart for agents",
          },
          {
            icon: "code",
            id: "api-quickstart",
            label: "Quickstart for the API",
          },
          { icon: "layers", id: "concepts", label: "How Peal works" },
          { icon: "creditCard", id: "plans-and-limits" },
        ],
      },
    ],
    id: "get-started",
    label: "Get started",
    summary:
      "What Peal does, three quickstarts (app, agent, API), the core concepts, and plan limits.",
  },
  {
    groups: [
      {
        label: "Publishing",
        pages: [
          { icon: "link2", id: "guides/connect-accounts" },
          { icon: "share2", id: "guides/client-connect-links" },
          { icon: "calendar", id: "guides/write-and-schedule" },
          { icon: "image", id: "guides/media" },
          { icon: "check", id: "guides/review-and-approval" },
          { icon: "x", id: "guides/x-links-and-costs" },
        ],
      },
      {
        label: "Results and ads",
        pages: [
          { icon: "barChart3", id: "guides/analytics" },
          { icon: "megaphone", id: "guides/ads" },
        ],
      },
      {
        label: "Workspace",
        pages: [
          { icon: "users", id: "guides/team-and-roles" },
          { icon: "creditCard", id: "guides/billing" },
          { icon: "wrench", id: "guides/troubleshooting" },
        ],
      },
      {
        label: "Integrations",
        pages: [{ icon: "zap", id: "guides/zapier", label: "Zapier" }],
      },
    ],
    id: "guides",
    label: "Guides",
    summary:
      "Step-by-step guides to the Peal app: connecting accounts, scheduling, approvals, analytics, ads, roles, billing, and Zapier.",
  },
  {
    groups: [
      {
        label: "Overview",
        pages: [
          { icon: "globe", id: "platforms", label: "Limits at a glance" },
        ],
      },
      {
        label: "Social networks",
        pages: [
          { id: "platforms/linkedin", label: "LinkedIn" },
          { id: "platforms/x", label: "X" },
          { id: "platforms/instagram", label: "Instagram" },
          { id: "platforms/facebook", label: "Facebook" },
          { id: "platforms/tiktok", label: "TikTok" },
          { id: "platforms/youtube", label: "YouTube" },
          { id: "platforms/threads", label: "Threads" },
          { id: "platforms/bluesky", label: "Bluesky" },
        ],
      },
      {
        label: "Ad networks",
        pages: [
          { id: "platforms/meta-ads", label: "Meta Ads" },
          { id: "platforms/google-ads", label: "Google Ads" },
        ],
      },
    ],
    id: "platforms",
    label: "Platforms",
    summary:
      "What each network accepts: text limits, media formats and sizes, publishing options, and platform-specific rules.",
  },
  {
    groups: [
      {
        label: "AI agents",
        pages: [
          { icon: "bot", id: "mcp", label: "Connect with MCP" },
          { icon: "wrench", id: "agents/tools" },
          { icon: "shieldCheck", id: "agents/permissions" },
          {
            icon: "sparkles",
            id: "agents/skill",
            label: "Skill and docs for agents",
          },
        ],
      },
    ],
    id: "agents",
    label: "Agents",
    summary:
      "Connect an AI agent over MCP, every tool it gets, and the actions that always need a person.",
  },
  {
    groups: [
      {
        label: "The API",
        pages: [
          { icon: "code", id: "sdk-and-api", label: "Overview" },
          { icon: "keyRound", id: "developers/authentication" },
          { icon: "refreshCw", id: "developers/requests-and-retries" },
          { icon: "circleAlert", id: "developers/errors" },
        ],
      },
      {
        label: "Build with it",
        pages: [
          { icon: "calendar", id: "developers/publish-posts" },
          { icon: "upload", id: "developers/upload-media" },
          { icon: "users", id: "developers/customer-accounts" },
          { icon: "barChart3", id: "developers/sync-analytics" },
        ],
      },
      {
        label: "Real-time events",
        pages: [
          { icon: "webhook", id: "developers/webhooks" },
          { icon: "zap", id: "developers/live-updates" },
        ],
      },
      {
        label: "SDKs and CLI",
        pages: [
          { icon: "fileCode", id: "developers/typescript" },
          { icon: "fileCode", id: "developers/python" },
          { icon: "terminal", id: "developers/cli" },
        ],
      },
      {
        label: "Integrations",
        pages: [
          { icon: "package", id: "developers/n8n", label: "n8n" },
          { icon: "gitBranch", id: "developers/make", label: "Make" },
        ],
      },
    ],
    id: "developers",
    label: "Developers",
    summary:
      "Authentication, retries, errors, publishing, media uploads, webhooks, live updates, SDKs, the CLI, n8n, and Make.",
  },
  {
    groups: [],
    id: "api-reference",
    label: "API reference",
    summary:
      "One page per HTTP endpoint with parameters, scopes, and examples.",
  },
  {
    groups: [
      {
        label: "Self-hosting",
        pages: [
          { icon: "server", id: "self-hosting", label: "Install Peal" },
          { icon: "link2", id: "self-hosting/platform-apps" },
          { icon: "refreshCw", id: "self-hosting/operate" },
          { icon: "sliders", id: "environment-variables" },
        ],
      },
    ],
    id: "self-hosting",
    label: "Self-hosting",
    summary:
      "Run Peal on your own server with Docker Compose, register platform apps, back up, and upgrade.",
  },
];

interface DocsTopTab {
  readonly label: string;
  readonly sections: readonly DocsSectionId[];
}

/** The top bar. Sections that belong together share a tab and a sidebar. */
export const docsTopTabs: readonly DocsTopTab[] = [
  { label: "Guides", sections: ["get-started", "guides"] },
  { label: "Platforms", sections: ["platforms"] },
  { label: "Agents", sections: ["agents"] },
  { label: "API", sections: ["developers", "api-reference"] },
  { label: "Self-hosting", sections: ["self-hosting"] },
];

export const docsHref = (id: string): string =>
  id === "index" ? "/docs" : `/docs/${id}`;

export const docsMarkdownHref = (id: string): string => `${docsHref(id)}.md`;

export const pagesOfSection = (
  section: DocsNavSection
): readonly DocsNavPage[] => section.groups.flatMap((group) => group.pages);

export const sectionOfPage = (id: string): DocsNavSection | undefined =>
  docsNav.find((section) =>
    pagesOfSection(section).some((page) => page.id === id)
  );

/** Every hand-listed page id in reading order. */
export const orderedPageIds: readonly string[] = docsNav.flatMap((section) =>
  pagesOfSection(section).map((page) => page.id)
);

/** Sorts collection entries in reading order. */
export const sortDocs = <T extends { readonly id: string }>(
  entries: readonly T[]
): readonly T[] =>
  entries.toSorted(
    (left, right) =>
      orderedPageIds.indexOf(left.id) - orderedPageIds.indexOf(right.id)
  );
