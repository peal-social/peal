import { legalEntity } from "../../lib/legal-entity.ts";
import { hasReleases } from "../../lib/releases.ts";

export interface NavItem {
  readonly external?: boolean;
  readonly href: string;
  readonly label: string;
  /** Opens the support chat. `href` is the email address to use when the chat can't load. */
  readonly support?: boolean;
}

export interface NavColumn {
  readonly description: string;
  readonly heading: string;
  readonly items: readonly NavItem[];
}

interface NavMenu {
  readonly columns: readonly NavColumn[];
  readonly id: "product" | "resources";
  readonly label: string;
}

export const signUpHref = "https://app.peal.social/onboarding/welcome";
export const logInHref = "https://app.peal.social/login";
export const demoHref = "https://app.peal.social/demo";
export const gitHubHref = "https://github.com/peal-social/peal";
export const discordHref = "https://discord.gg/VBZ5pPT9ss";
export const statusHref = "https://status.peal.social";
export const mcpEndpoint = "https://api.peal.social/api/mcp";

export const discussionsLink: NavItem = {
  external: true,
  href: `${gitHubHref}/discussions`,
  label: "Discussions",
};

export const supportLink: NavItem = {
  href: `mailto:${legalEntity.email}`,
  label: "Chat with us",
  support: true,
};

export const navMenus: readonly NavMenu[] = [
  {
    columns: [
      {
        description: "One post for every network.",
        heading: "Publish",
        items: [
          {
            href: "/docs/guides/write-and-schedule",
            label: "Write and schedule",
          },
          {
            href: "/docs/guides/review-and-approval",
            label: "Review and approval",
          },
          { href: "/docs/guides/connect-accounts", label: "Connect accounts" },
          { href: "/docs/platforms", label: "Platform limits" },
          { external: true, href: demoHref, label: "View demo" },
        ],
      },
      {
        description: "An owner approves each change.",
        heading: "Ads",
        items: [
          { href: "/docs/guides/ads", label: "Ad approvals" },
          { href: "/docs/guides/ads#allow-changes", label: "Spend caps" },
          { href: "/docs/guides/ads#undo-it", label: "Rollback" },
          { href: "/docs/platforms/meta-ads", label: "Meta Ads" },
          { href: "/docs/platforms/google-ads", label: "Google Ads" },
        ],
      },
      {
        description: "Results for your posts and ads.",
        heading: "Analytics",
        items: [
          { href: "/docs/guides/analytics", label: "Post results" },
          {
            href: "/docs/guides/analytics#how-fresh-the-numbers-are",
            label: "Refresh times",
          },
          { href: "/docs/guides/analytics#export", label: "CSV export" },
          {
            href: "/docs/guides/x-links-and-costs#x-analytics",
            label: "X analytics",
          },
          { href: "/docs/developers/sync-analytics", label: "Sync analytics" },
        ],
      },
      {
        description: "Connect an agent or write code.",
        heading: "Agents and developers",
        items: [
          { href: "/docs/agent-quickstart", label: "Agent quickstart" },
          { href: "/docs/mcp", label: "MCP server" },
          { href: "/docs/agents/tools", label: "Agent tools" },
          { href: "/docs/sdk-and-api", label: "API and SDKs" },
          { href: "/docs/developers/cli", label: "Command line" },
        ],
      },
    ],
    id: "product",
    label: "Product",
  },
  {
    columns: [
      {
        description: "Start with the guide for you.",
        heading: "Solutions",
        items: [
          { href: "/docs/guides/team-and-roles", label: "Marketing teams" },
          { href: "/docs/guides/client-connect-links", label: "Agencies" },
          { href: "/docs/developers/customer-accounts", label: "Developers" },
          { href: "/docs/self-hosting/operate", label: "Self-hosters" },
        ],
      },
      {
        description: "Learn Peal, from first post to API.",
        heading: "Explore",
        items: [
          { href: "/blog", label: "Blog" },
          ...(hasReleases ? [{ href: "/changelog", label: "Changelog" }] : []),
          { href: "/docs/quickstart", label: "Quickstart" },
          { href: "/docs/platforms", label: "Platforms" },
          { href: "/docs/api-reference", label: "API reference" },
        ],
      },
      {
        description: "Ask us, or suggest an idea.",
        heading: "Community and help",
        items: [
          discussionsLink,
          { external: true, href: discordHref, label: "Discord" },
          { external: true, href: statusHref, label: "Status" },
          supportLink,
        ],
      },
    ],
    id: "resources",
    label: "Resources",
  },
];

export const navLinks: readonly NavItem[] = [
  { href: "/docs/self-hosting", label: "Self-hosting" },
  { href: "/pricing", label: "Pricing" },
  { href: "/docs", label: "Documentation" },
];
