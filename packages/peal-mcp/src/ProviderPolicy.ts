import * as McpServer from "effect/ai/McpServer";
import * as Effect from "effect/Effect";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as Option from "effect/Option";
import { type ToolCategory, type ToolTier, toolMeta } from "./ToolCatalog.ts";

/**
 * Recognized MCP client providers with distinct regulatory or product limits.
 *
 * - `claude`: Anthropic Claude Connectors / Plugins Directory (Software Directory Policy:
 *   no AI media generation, no financial/ad spend, no arbitrary webhook execution, token-frugal).
 * - `openai`: OpenAI ChatGPT Apps & Codex (strict tool annotations, no ad spend/financial tools,
 *   compact schemas, aligns with submitted positive/negative test cases).
 * - `cursor`: Cursor IDE & Marketplace (hard <= 40 active MCP tool budget).
 * - `default`: Unidentified clients and automated directory scanners; enforces the strict
 *   intersection of `claude`, `openai`, and `cursor` (<= 35 core tools) so scans pass by default.
 * - `hermes` / `openclaw` / `full`: Full safe catalog (core + extended safe tools; still excludes
 *   prohibited AI media generation, person-only, command-line-only, delete, and ad-spend/webhook
 *   automation creation tools).
 */
export type McpProvider =
  | "default"
  | "claude"
  | "openai"
  | "cursor"
  | "hermes"
  | "openclaw"
  | "full";

export const mcpProviders: ReadonlyArray<McpProvider> = [
  "default",
  "claude",
  "openai",
  "cursor",
  "hermes",
  "openclaw",
  "full",
];

/** Header allowing an explicit provider profile override (e.g. `x-peal-mcp-provider: full`). */
export const providerHeader = "x-peal-mcp-provider";

/** Query parameter allowing an explicit provider profile override (e.g. `?provider=claude`). */
export const providerQueryParam = "provider";

/** Declarative per-provider visibility rule. Any individual tool can be exposed or hidden here. */
export interface ProviderPolicy {
  readonly maxTools: number;
  readonly allowTiers: ReadonlyArray<ToolTier>;
  readonly denyCategories: ReadonlyArray<ToolCategory>;
  readonly allowTools?: ReadonlyArray<string>;
  readonly denyTools?: ReadonlyArray<string>;
}

const strictDirectoryPolicy: ProviderPolicy = {
  maxTools: 40,
  allowTiers: ["core"],
  denyCategories: ["ads", "automations", "billing", "webhooks", "audit-logs", "blogs"],
};

const fullSafePolicy: ProviderPolicy = {
  maxTools: 140,
  allowTiers: ["core", "extended"],
  denyCategories: [],
};

/** Per-provider regulatory and capability visibility policies. */
export const providerPolicies: Readonly<Record<McpProvider, ProviderPolicy>> = {
  default: strictDirectoryPolicy,
  claude: strictDirectoryPolicy,
  openai: strictDirectoryPolicy,
  cursor: strictDirectoryPolicy,
  hermes: fullSafePolicy,
  openclaw: fullSafePolicy,
  full: fullSafePolicy,
};

const isMcpProvider = (value: string): value is McpProvider =>
  (mcpProviders as ReadonlyArray<string>).includes(value);

const parseExplicitProvider = (value: string | undefined): McpProvider | undefined => {
  if (value === undefined) return undefined;
  const normalized = value.trim().toLowerCase();
  return isMcpProvider(normalized) ? normalized : undefined;
};

const matchAgentString = (value: string | undefined): McpProvider | undefined => {
  if (value === undefined || value === "") return undefined;
  if (/claude|anthropic/iu.test(value)) return "claude";
  if (/chatgpt|openai|codex/iu.test(value)) return "openai";
  if (/cursor/iu.test(value)) return "cursor";
  if (/hermes/iu.test(value)) return "hermes";
  if (/openclaw/iu.test(value)) return "openclaw";
  return undefined;
};

const queryParamOf = (url: string, key: string): string | undefined => {
  const index = url.indexOf("?");
  if (index === -1) return undefined;
  return new URLSearchParams(url.slice(index + 1)).get(key) ?? undefined;
};

/**
 * Resolves the active provider profile for an incoming MCP request:
 * 1. Explicit `?provider=<name>` query parameter
 * 2. Explicit `x-peal-mcp-provider` HTTP header
 * 3. MCP `initialize` `clientInfo.name`
 * 4. HTTP `User-Agent` header
 * 5. `"default"` (strict directory-compliant core set)
 */
export const detectProvider = (options: {
  readonly url?: string | undefined;
  readonly headers?: Readonly<Record<string, string | undefined>> | undefined;
  readonly clientName?: string | undefined;
}): McpProvider => {
  const fromQuery =
    options.url === undefined
      ? undefined
      : parseExplicitProvider(queryParamOf(options.url, providerQueryParam));
  if (fromQuery !== undefined) return fromQuery;

  const fromHeader = parseExplicitProvider(options.headers?.[providerHeader]);
  if (fromHeader !== undefined) return fromHeader;

  const fromClient = matchAgentString(options.clientName);
  if (fromClient !== undefined) return fromClient;

  const fromUserAgent = matchAgentString(options.headers?.["user-agent"]);
  if (fromUserAgent !== undefined) return fromUserAgent;

  return "default";
};

/** Whether `toolName` is permitted for `provider` under {@link providerPolicies}. */
export const isToolAllowedForProvider = (provider: McpProvider, toolName: string): boolean => {
  const meta = toolMeta[toolName];
  if (meta === undefined) return false;
  const policy = providerPolicies[provider];
  if (policy.denyTools?.includes(toolName) === true) return false;
  if (policy.allowTools?.includes(toolName) === true) return true;
  if (policy.denyCategories.includes(meta.category)) return false;
  return policy.allowTiers.includes(meta.tier);
};

/**
 * Global Effect `McpServer.visibility` gate enforcing per-provider tool regulations on both
 * `tools/list` and `tools/call`. Hidden tools are omitted from discovery and rejected as not found.
 */
export const ProviderVisibility = McpServer.visibility(
  ({ headers, method, requestContext, target }) => {
    if (method !== "tools/list" && method !== "tools/call") {
      return Effect.succeed(true);
    }
    return Effect.map(Effect.serviceOption(HttpServerRequest), (request) => {
      const provider = detectProvider({
        url: request.pipe(
          Option.map((r) => r.url),
          Option.getOrUndefined,
        ),
        headers,
        clientName: requestContext.clientInfo?.name,
      });
      return isToolAllowedForProvider(provider, target);
    });
  },
  { global: true },
);
