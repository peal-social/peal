import { HELP_LINKS } from "#lib/support";

export const PEAL_DEFAULT_MCP_URL = "https://app.peal.social/api/mcp";
export const PEAL_SKILL_INSTALL_CMD = "npx skills add peal-social/peal";
export const PEAL_CLI_INSTALL_CMD = "curl -fsSL https://cli.peal.social/install.sh | sh";
export const PEAL_AGENT_PROMPT = `Read ${HELP_LINKS.docs}/peal-api/mcp and connect the Peal MCP server to this workspace.`;
export const PEAL_APP_PROMPT = `Read ${HELP_LINKS.docs}/peal-api/sdk, install @peal-social/sdk, and wire it with my Peal workspace API key.`;

/**
 * Resolves the active Streamable HTTP MCP URL: uses the current HTTPS origin
 * for self-hosted deployments and falls back to Peal Cloud on localhost/tests.
 */
export const resolveMcpEndpoint = (provider?: string): string => {
  let base = PEAL_DEFAULT_MCP_URL;
  const loc = globalThis.location;
  if (
    loc !== undefined &&
    loc.protocol === "https:" &&
    loc.hostname !== "localhost" &&
    loc.hostname !== "127.0.0.1"
  ) {
    base = `${loc.origin}/api/mcp`;
  }
  return provider === undefined ? base : `${base}?provider=${provider}`;
};

export type IntegrationCategory = "agents" | "developer";

export interface IntegrationSpec {
  readonly id: string;
  readonly name: string;
  readonly category: IntegrationCategory;
  readonly featured: boolean;
  readonly authKind: "oauth" | "api-key";
  readonly summary: string;
  readonly quickstartHint?: string | undefined;
  readonly snippetLabel: string;
  readonly buildSnippet: () => string;
  readonly secondarySnippet?: {
    readonly label: string;
    readonly build: () => string;
  };
  readonly docsUrl: string;
}

/**
 * Source-of-truth catalog grounded in `packages/peal-skills`, `packages/peal-cli`,
 * `packages/peal-mcp`, `packages/peal-n8n`, and `packages/peal-sdk`.
 */
export const PEAL_INTEGRATIONS: ReadonlyArray<IntegrationSpec> = [
  {
    id: "claude",
    name: "Claude",
    category: "agents",
    featured: true,
    authKind: "oauth",
    summary:
      "Connect Peal in Claude Code, Desktop, or web over Streamable HTTP MCP or install the official plugin.",
    quickstartHint: "Run in your terminal, then run /mcp in Claude Code to sign in.",
    snippetLabel: "Add remote MCP server (Claude Code)",
    buildSnippet: () => `claude mcp add --transport http peal ${resolveMcpEndpoint()}`,
    secondarySnippet: {
      label: "Or connect in Claude web / Desktop & plugin",
      build: () =>
        `${resolveMcpEndpoint()}\n\n/plugin marketplace add peal-social/peal\n/plugin install peal@peal`,
    },
    docsUrl: `${HELP_LINKS.docs}/peal-api/mcp`,
  },
  {
    id: "cursor",
    name: "Cursor",
    category: "agents",
    featured: true,
    authKind: "oauth",
    summary: "Install Peal from the Cursor plugin marketplace or add the remote MCP server.",
    quickstartHint: "Add to .cursor/mcp.json, then approve Peal OAuth on first tool call.",
    snippetLabel: "Cursor MCP configuration (.cursor/mcp.json)",
    buildSnippet: () =>
      JSON.stringify(
        {
          mcpServers: {
            peal: {
              url: resolveMcpEndpoint(),
            },
          },
        },
        null,
        2,
      ),
    docsUrl: `${HELP_LINKS.docs}/peal-api/mcp`,
  },
  {
    id: "codex",
    name: "Codex",
    category: "agents",
    featured: true,
    authKind: "oauth",
    summary: "Install the Peal Codex plugin or register the Streamable HTTP MCP server.",
    quickstartHint:
      "Installs the Peal skill for Codex; connect the MCP URL for live workspace actions.",
    snippetLabel: "Install Agent Skill for Codex",
    buildSnippet: () => PEAL_SKILL_INSTALL_CMD,
    secondarySnippet: {
      label: "Remote MCP endpoint",
      build: () => resolveMcpEndpoint(),
    },
    docsUrl: `${HELP_LINKS.docs}/peal-api/mcp`,
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    category: "agents",
    featured: true,
    authKind: "oauth",
    summary:
      "Connect Peal via OAuth 2.1 in ChatGPT connectors to draft, schedule, and inspect analytics.",
    quickstartHint: "Paste this URL under ChatGPT Connectors and sign in with OAuth 2.1.",
    snippetLabel: "Remote MCP endpoint",
    buildSnippet: () => resolveMcpEndpoint(),
    docsUrl: `${HELP_LINKS.docs}/peal-api/mcp`,
  },
  {
    id: "claude-duet",
    name: "Claude Duet",
    category: "agents",
    featured: true,
    authKind: "oauth",
    summary: "Connect Peal as a remote MCP server in Claude Duet using OAuth 2.1.",
    quickstartHint: "Paste this URL in Claude Duet connectors and authorize your workspace.",
    snippetLabel: "Remote MCP endpoint",
    buildSnippet: () => resolveMcpEndpoint(),
    docsUrl: `${HELP_LINKS.docs}/peal-api/mcp`,
  },
  {
    id: "grok-bot",
    name: "Grok Bot",
    category: "agents",
    featured: true,
    authKind: "oauth",
    summary: "Connect x.ai Grok Bot to Peal's Streamable HTTP MCP server with OAuth 2.1.",
    quickstartHint: "Add Peal's remote MCP URL to Grok Bot tools to schedule and monitor posts.",
    snippetLabel: "Remote MCP endpoint",
    buildSnippet: () => resolveMcpEndpoint(),
    docsUrl: `${HELP_LINKS.docs}/peal-api/mcp`,
  },
  {
    id: "openai-dots",
    name: "OpenAI Dots",
    category: "agents",
    featured: true,
    authKind: "oauth",
    summary: "Connect OpenAI Dots to your Peal workspace via Streamable HTTP MCP.",
    quickstartHint: "Attach Peal's MCP endpoint in OpenAI Dots to automate publishing workflows.",
    snippetLabel: "Remote MCP endpoint",
    buildSnippet: () => resolveMcpEndpoint(),
    docsUrl: `${HELP_LINKS.docs}/peal-api/mcp`,
  },
  {
    id: "muse",
    name: "Muse",
    category: "agents",
    featured: true,
    authKind: "oauth",
    summary: "Connect Meta Muse to Peal over Streamable HTTP MCP with OAuth 2.1.",
    quickstartHint: "Add this remote MCP URL in Muse to draft and publish across your channels.",
    snippetLabel: "Remote MCP endpoint",
    buildSnippet: () => resolveMcpEndpoint(),
    docsUrl: `${HELP_LINKS.docs}/peal-api/mcp`,
  },
  {
    id: "hermes",
    name: "Hermes",
    category: "agents",
    featured: true,
    authKind: "oauth",
    summary: "Connect Hermes Agent with OAuth 2.1 and the full 129-tool safe Peal MCP catalog.",
    quickstartHint: "Registers Peal with OAuth 2.1 and the full 129-tool safe catalog.",
    snippetLabel: "Register Peal MCP in Hermes",
    buildSnippet: () => `hermes mcp add peal --url "${resolveMcpEndpoint("hermes")}" --auth oauth`,
    docsUrl: `${HELP_LINKS.docs}/peal-api/mcp`,
  },
  {
    id: "openclaw",
    name: "OpenClaw",
    category: "agents",
    featured: true,
    authKind: "oauth",
    summary:
      "Add the remote MCP server with the full safe catalog or install the Peal skill bundle.",
    quickstartHint: "Paste this URL in OpenClaw for the full safe catalog over OAuth 2.1.",
    snippetLabel: "Remote MCP endpoint (full safe catalog)",
    buildSnippet: () => resolveMcpEndpoint("openclaw"),
    secondarySnippet: {
      label: "Install Agent Skill",
      build: () => PEAL_SKILL_INSTALL_CMD,
    },
    docsUrl: `${HELP_LINKS.docs}/peal-api/mcp`,
  },
  {
    id: "gemini",
    name: "Gemini",
    category: "agents",
    featured: true,
    authKind: "oauth",
    summary: "Register Peal's Streamable HTTP MCP server in Gemini & Gemini CLI with one command.",
    quickstartHint: "Run in your terminal to register Peal's Streamable HTTP MCP server.",
    snippetLabel: "Add remote MCP server",
    buildSnippet: () => `gemini mcp add --transport http peal ${resolveMcpEndpoint()}`,
    docsUrl: `${HELP_LINKS.docs}/peal-api/mcp`,
  },
  {
    id: "antigravity",
    name: "Antigravity",
    category: "agents",
    featured: true,
    authKind: "oauth",
    summary: "Connect Peal's Streamable HTTP MCP server directly inside Antigravity.",
    quickstartHint: "Add to Antigravity MCP servers config and sign in with OAuth 2.1.",
    snippetLabel: "Antigravity MCP configuration",
    buildSnippet: () =>
      JSON.stringify(
        {
          mcpServers: {
            peal: {
              serverUrl: resolveMcpEndpoint(),
            },
          },
        },
        null,
        2,
      ),
    docsUrl: `${HELP_LINKS.docs}/peal-api/mcp`,
  },
  {
    id: "n8n",
    name: "n8n",
    category: "developer",
    featured: false,
    authKind: "api-key",
    summary:
      "Automate posts, media uploads, and webhooks with the official Peal n8n community node.",
    snippetLabel: "Install community node package",
    buildSnippet: () => "npm install n8n-nodes-peal",
    docsUrl: `${HELP_LINKS.docs}/peal-api`,
  },
  {
    id: "sdk",
    name: "TypeScript SDK",
    category: "developer",
    featured: false,
    authKind: "api-key",
    summary:
      "Typed client generated from Peal's OpenAPI contract for backend apps and CI pipelines.",
    snippetLabel: "Install SDK",
    buildSnippet: () => "npm install @peal-social/sdk",
    docsUrl: `${HELP_LINKS.docs}/peal-api/sdk`,
  },
  {
    id: "http-api",
    name: "HTTP API & Webhooks",
    category: "developer",
    featured: false,
    authKind: "api-key",
    summary:
      "Call /api/v1 directly with a workspace Bearer API key and verify signed webhook events.",
    snippetLabel: "List scheduled posts",
    buildSnippet: () =>
      `curl -H "Authorization: Bearer $PEAL_API_KEY" https://app.peal.social/api/v1/posts`,
    docsUrl: `${HELP_LINKS.docs}/peal-api`,
  },
];

export const FEATURED_INTEGRATIONS: ReadonlyArray<IntegrationSpec> = PEAL_INTEGRATIONS.filter(
  (item) => item.featured,
);

export const findIntegrationById = (id: string | null): IntegrationSpec | null =>
  id === null ? null : (PEAL_INTEGRATIONS.find((item) => item.id === id) ?? null);
