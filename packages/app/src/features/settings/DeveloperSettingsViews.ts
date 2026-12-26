import type { PealCodeLang, PealFilterBarMenu } from "@peal/ui/app";
import {
  formatViewingCount,
  PealActionMenu,
  PealBadge,
  PealButton,
  PealCallout,
  PealCodeBlock,
  PealCopyButton,
  PealEmptyState,
  PealFilterSortBar,
  PealIcon,
  pealIcons,
  PealSettingsFormCard,
  PealSettingsListCard,
  PealTabs,
} from "@peal/ui/app";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Html } from "effect/ui/html";
import type { OAuthGrantRemote } from "../../api/PealBackendClient.ts";
import { formatUtcDateBucket, parseLogTimestampMs } from "../../app/AppHelpers.ts";
import type { SampleDeveloperLog, SampleWorkspace } from "../../state/WorkspaceData.ts";
import { ConnectedAppsCard } from "./ConnectedAppsCard.ts";
import { webhookEventLabel } from "./WebhookEventCatalog.ts";

type McpClientTab = "claude" | "cursor" | "codex" | "generic";
type DevLogKindFilter = "all" | SampleDeveloperLog["kind"];
type DevLogStatusFilter = "all" | "2xx" | "errors";
type DevLogSort = "newest" | "latency";

export const defaultDevLogsDisplayProps: readonly string[] = ["method", "duration"];

const devLogsPropertyLabels: readonly { readonly id: string; readonly label: string }[] = [
  { id: "method", label: "Method" },
  { id: "duration", label: "Duration" },
];

const devLogKindLabels: Readonly<Record<SampleDeveloperLog["kind"], string>> = {
  api: "API",
  webhook: "Webhooks",
};

const devLogStatusLabels: Readonly<Record<"2xx" | "errors", string>> = {
  "2xx": "2xx Success",
  errors: "4xx / 5xx Errors",
};

const decodeJsonPayload = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const formatJsonPayload = (raw: string): string => {
  const decoded = decodeJsonPayload(raw);

  return Option.isSome(decoded) ? JSON.stringify(decoded.value, null, 2) : raw;
};

const mcpEndpointUrl = "https://api.peal.social/api/mcp";

export const buildMcpSnippets = (endpointUrl: string): Readonly<Record<McpClientTab, string>> => ({
  claude: `{
  "mcpServers": {
    "peal": {
      "type": "http",
      "url": "${endpointUrl}"
    }
  }
}`,
  codex: `[mcp_servers.peal]
url = "${endpointUrl}"
bearer_token_env_var = "PEAL_API_KEY"`,
  cursor: `{
  "mcpServers": {
    "peal": {
      "url": "${endpointUrl}",
      "transport": "streamable-http"
    }
  }
}`,
  generic: `curl -X POST ${endpointUrl} \\
  -H "Authorization: Bearer $PEAL_API_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
});

const mcpSnippetLangs: Readonly<Record<McpClientTab, PealCodeLang>> = {
  claude: "json",
  codex: "toml",
  cursor: "json",
  generic: "bash",
};

const mcpScopes: readonly {
  readonly access: string;
  readonly description: string;
  readonly scope: string;
}[] = [
  {
    access: "Read",
    description: "Read workspace connections, posts, queues, analytics, and media.",
    scope: "workspace:read",
  },
  {
    access: "Write",
    description: "Create/edit drafts, reserve media uploads, and submit review batches.",
    scope: "workspace:write",
  },
  {
    access: "Publish",
    description: "Schedule and publish posts across connected social accounts.",
    scope: "workspace:publish",
  },
  {
    access: "Read",
    description: "Inspect Meta and Google Ads accounts, campaigns, and ad proposals.",
    scope: "ads:read",
  },
  {
    access: "Propose-only",
    description: "Create Meta and Google Ads proposals (never approves).",
    scope: "ads:propose",
  },
];

const buildLogVolumeBars = (
  logs: readonly SampleDeveloperLog[],
  timestampById: ReadonlyMap<string, number>,
  alreadyNewestFirst: boolean,
): readonly {
  readonly errors: number;
  readonly label: string;
  readonly ok: number;
}[] => {
  if (logs.length === 0) {
    return [];
  }

  const chronological = alreadyNewestFirst
    ? logs.toReversed()
    : logs.toSorted(
        (left, right) => (timestampById.get(left.id) ?? 0) - (timestampById.get(right.id) ?? 0),
      );
  const buckets = new Map<string, { errors: number; ok: number }>();

  for (const entry of chronological) {
    const label = formatUtcDateBucket(entry.timestamp);
    const current = buckets.get(label) ?? { errors: 0, ok: 0 };

    if (entry.statusCode >= 400) {
      current.errors += 1;
    } else {
      current.ok += 1;
    }

    buckets.set(label, current);
  }

  return Array.from(buckets.entries(), ([label, counts]) => ({
    errors: counts.errors,
    label,
    ok: counts.ok,
  })).slice(-14);
};

const isLogKindFilter = (value: string): value is DevLogKindFilter =>
  value === "all" || value === "api" || value === "webhook";

const isLogStatusFilter = (value: string): value is DevLogStatusFilter =>
  value === "all" || value === "2xx" || value === "errors";

const isLogSort = (value: string): value is DevLogSort => value === "newest" || value === "latency";

const methodBadgeTone = (method: string): "blue" | "yellow" | "danger" | "neutral" => {
  if (method === "POST") {
    return "blue";
  }

  if (method === "PATCH" || method === "PUT") {
    return "yellow";
  }

  if (method === "DELETE") {
    return "danger";
  }

  return "neutral";
};

interface DeveloperApiKeysViewOptions<M> {
  readonly copiedFieldId: string | null;
  readonly onCloseMenus: M;
  readonly onCopyKeyPrefix: (keyId: string, prefix: string) => M;
  readonly onOpenCreateApiKeyModal: M;
  readonly onRevokeApiKey: (keyId: string) => M;
  readonly onToggleRowMenu: (rowId: string) => M;
  readonly openRowMenuId: string | null;
  readonly workspace: SampleWorkspace;
}

/** `/:workspace/settings/api-keys` — Clean column-header table for scoped `PEAL_API_KEY` tokens. */
export const DeveloperApiKeysSettingsView = <M>(
  h: Html.H<M>,
  options: DeveloperApiKeysViewOptions<M>,
) =>
  h.div.class("space-y-4").children(
    options.workspace.apiKeys.length === 0 &&
      PealEmptyState(h, {
        action: [
          PealButton(h, {
            children: ["Create API key"],
            onPress: options.onOpenCreateApiKeyModal,
            size: "sm",
            variant: "primary",
          }),
        ],
        description: "Create a key to call the Peal API, the CLI, or the SDKs.",
        icon: pealIcons.keyRound,
        title: "No API keys yet",
        variant: "tokens",
      }),
    options.workspace.apiKeys.length > 0 &&
      PealSettingsListCard(h, {
        children: options.workspace.apiKeys.map((apiKey) =>
          h.div
            .key(apiKey.id)
            .class(
              "flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3.5 text-[13px] transition-colors hover:bg-gray-50/60 dark:hover:bg-obsidian-800/40 md:grid md:grid-cols-12 md:items-center md:gap-4",
            )
            .children(
              h.div
                .class("w-full min-w-0 md:col-span-2 md:w-auto")
                .children(h.p.class("truncate font-medium text-foreground").children(apiKey.name)),
              h.div.class("flex flex-wrap items-center gap-1 md:col-span-3").children(
                apiKey.scopes.slice(0, 2).map((scope) =>
                  PealBadge(h, {
                    key: `${apiKey.id}-${scope}`,
                    label: scope,
                    tone: "neutral",
                  }),
                ),
                apiKey.scopes.length > 2 &&
                  PealBadge(h, {
                    label: `+${String(apiKey.scopes.length - 2)}`,
                    tone: "neutral",
                  }),
              ),
              h.span
                .class("text-xs tabular-nums text-muted-foreground md:col-span-2")
                .children(apiKey.createdAt),
              h.div.class("flex min-w-0 items-center gap-2 md:col-span-3").children(
                h.span
                  .class("truncate font-mono text-xs text-muted-foreground")
                  .children(apiKey.prefix.includes("•") ? apiKey.prefix : `${apiKey.prefix}••••`),
                PealCopyButton(h, {
                  ariaLabel: `Copy prefix for ${apiKey.name}`,
                  copied: options.copiedFieldId === `apikey-${apiKey.id}`,
                  onCopy: options.onCopyKeyPrefix(apiKey.id, apiKey.prefix),
                }),
              ),
              h.div.class("flex items-center justify-between gap-2 md:col-span-2").children(
                h.span
                  .class("text-xs tabular-nums text-muted-foreground")
                  .children(apiKey.lastUsedAt),
                PealActionMenu(h, {
                  ariaLabel: `Actions for ${apiKey.name}`,
                  items: [
                    {
                      id: "copy-prefix",
                      label: "Copy key prefix",
                      onSelect: options.onCopyKeyPrefix(apiKey.id, apiKey.prefix),
                    },
                    {
                      danger: true,
                      id: "revoke",
                      label: "Revoke key",
                      onSelect: options.onRevokeApiKey(apiKey.id),
                    },
                  ],
                  onClose: options.onCloseMenus,
                  onToggle: options.onToggleRowMenu(`key-${apiKey.id}`),
                  open: options.openRowMenuId === `key-${apiKey.id}`,
                }),
              ),
            ),
        ),
        columns: [
          { className: "md:col-span-2", label: "Name" },
          { className: "md:col-span-3", label: "Permissions" },
          { className: "md:col-span-2", label: "Created" },
          { className: "md:col-span-3", label: "Key" },
          { className: "md:col-span-2", label: "Last used" },
        ],
        footerText: formatViewingCount(
          options.workspace.apiKeys.length,
          options.workspace.apiKeys.length,
          "token",
        ),
        headerClassName: "md:grid-cols-12",
      }),
  );

interface DeveloperOAuthAppsViewOptions<M> {
  /** Undefined in the demo, which has no consent page. */
  readonly connectedApps?: {
    readonly error: string | null;
    readonly grants: readonly OAuthGrantRemote[] | null;
    readonly onRevoke: (grantId: string) => M;
  };
  readonly copiedFieldId: string | null;
  readonly onCloseMenus: M;
  readonly onCopyClientId: (appId: string, clientId: string) => M;
  readonly onDeleteOAuthApp: (appId: string) => M;
  readonly onOpenRegisterOAuthModal: M;
  readonly onRevokeOAuthApp: (appId: string) => M;
  readonly onToggleRowMenu: (rowId: string) => M;
  readonly openRowMenuId: string | null;
  readonly workspace: SampleWorkspace;
}

/** `/:workspace/settings/oauth-apps` — Registered OAuth 2.1 PKCE applications table. */
export const DeveloperOAuthAppsSettingsView = <M>(
  h: Html.H<M>,
  options: DeveloperOAuthAppsViewOptions<M>,
) =>
  h.div.class("space-y-4").children(
    options.workspace.oauthApps.length === 0 &&
      PealEmptyState(h, {
        action: [
          PealButton(h, {
            children: ["Register app"],
            onPress: options.onOpenRegisterOAuthModal,
            size: "sm",
            variant: "primary",
          }),
        ],
        description:
          "Register an OAuth 2.1 app that signs people in to this workspace. MCP clients don't need one.",
        icon: pealIcons.appWindow,
        title: "No OAuth apps yet",
        variant: "oauth",
      }),
    options.workspace.oauthApps.length > 0 &&
      PealSettingsListCard(h, {
        children: options.workspace.oauthApps.map((app) =>
          h.div
            .key(app.id)
            .class(
              "flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3.5 text-[13px] transition-colors hover:bg-gray-50/60 dark:hover:bg-obsidian-800/40 md:grid md:grid-cols-12 md:items-center md:gap-4",
            )
            .children(
              h.div
                .class("w-full min-w-0 md:col-span-4 md:w-auto")
                .children(
                  h.p.class("truncate font-medium text-foreground").children(app.name),
                  h.p
                    .class("truncate font-mono text-xs text-muted-foreground")
                    .children(app.redirectUri),
                ),
              h.div.class("flex items-center gap-1.5 md:col-span-3").children(
                h.span
                  .class("truncate font-mono text-xs text-muted-foreground")
                  .children(app.clientId),
                PealCopyButton(h, {
                  ariaLabel: `Copy client ID for ${app.name}`,
                  copied: options.copiedFieldId === `oauth-${app.id}`,
                  onCopy: options.onCopyClientId(app.id, app.clientId),
                }),
              ),
              h.div.class("md:col-span-2").children(
                PealBadge(h, {
                  label: app.status === "active" ? "Active" : "Revoked",
                  tone: app.status === "active" ? "success" : "neutral",
                }),
              ),
              h.div.class("flex items-center justify-between gap-2 md:col-span-3").children(
                h.div.class("flex flex-wrap items-center gap-1").children(
                  app.scopes.slice(0, 2).map((scope) =>
                    PealBadge(h, {
                      key: `${app.id}-${scope}`,
                      label: scope,
                      tone: "neutral",
                    }),
                  ),
                  app.scopes.length > 2 &&
                    PealBadge(h, {
                      label: `+${String(app.scopes.length - 2)}`,
                      tone: "neutral",
                    }),
                ),
                PealActionMenu(h, {
                  ariaLabel: `Actions for ${app.name}`,
                  items: [
                    {
                      id: "copy-id",
                      label: "Copy client ID",
                      onSelect: options.onCopyClientId(app.id, app.clientId),
                    },
                    ...(app.status === "active"
                      ? [
                          {
                            id: "revoke",
                            label: "Revoke access",
                            onSelect: options.onRevokeOAuthApp(app.id),
                          },
                        ]
                      : []),
                    {
                      danger: true,
                      id: "delete",
                      label: "Delete app",
                      onSelect: options.onDeleteOAuthApp(app.id),
                    },
                  ],
                  onClose: options.onCloseMenus,
                  onToggle: options.onToggleRowMenu(`oauth-${app.id}`),
                  open: options.openRowMenuId === `oauth-${app.id}`,
                }),
              ),
            ),
        ),
        columns: [
          { className: "md:col-span-4", label: "Application" },
          { className: "md:col-span-3", label: "Client ID" },
          { className: "md:col-span-2", label: "Status" },
          { className: "md:col-span-3", label: "Scopes" },
        ],
        footerText: formatViewingCount(
          options.workspace.oauthApps.length,
          options.workspace.oauthApps.length,
          "application",
        ),
        headerClassName: "md:grid-cols-12",
      }),
    options.connectedApps !== undefined &&
      ConnectedAppsCard(h, {
        description:
          "Apps and agents that act in this workspace. Owners see everyone's, other members see their own. Revoking access stops the app right away.",
        emptyText: "No app or agent is connected to this workspace.",
        error: options.connectedApps.error,
        grants: options.connectedApps.grants,
        key: "workspace-connected-apps",
        onRevoke: options.connectedApps.onRevoke,
        ownerLabel: (grant) => grant.memberEmail || "Deleted account",
      }),
  );

interface DeveloperMcpViewOptions<M> {
  readonly activeClient: McpClientTab;
  readonly copiedFieldId: string | null;
  readonly mcpUrl?: string;
  readonly onCopyEndpoint: M;
  readonly onCopySnippet: M;
  readonly onSelectClient: (client: McpClientTab) => M;
}

/** `/:workspace/settings/mcp` — Dedicated Streamable HTTP MCP configuration & scope guide. */
export const DeveloperMcpSettingsView = <M>(h: Html.H<M>, options: DeveloperMcpViewOptions<M>) => {
  const endpointUrl = options.mcpUrl ?? mcpEndpointUrl;
  const snippets = buildMcpSnippets(endpointUrl);

  return h.div.class("space-y-6").children(
    PealSettingsFormCard(h, {
      children: [
        h.div.class("space-y-3").children(
          h.div.class("flex flex-wrap items-center justify-between gap-2").children(
            PealTabs(h, {
              active: options.activeClient,
              ariaLabel: "MCP client config",
              items: [
                { id: "claude", label: "Claude Desktop" },
                { id: "cursor", label: "Cursor" },
                { id: "codex", label: "Codex" },
                { id: "generic", label: "cURL" },
              ],
              onSelect: options.onSelectClient,
            }),
            PealCopyButton(h, {
              ariaLabel: "Copy config (MCP JSON)",
              copied: options.copiedFieldId === "mcp-snippet",
              label: "Copy config",
              onCopy: options.onCopySnippet,
            }),
          ),
          PealCodeBlock(h, {
            code: snippets[options.activeClient],
            lang: mcpSnippetLangs[options.activeClient],
          }),
          h.p
            .class("min-w-0 break-all font-mono text-xs text-muted-foreground")
            .children(`Endpoint: ${endpointUrl} · 18 tools`),
        ),
      ],
      description:
        "Connect Claude Desktop, Cursor, Codex, or any Streamable HTTP MCP client over OAuth 2.1 or PEAL_API_KEY.",
      footerAction: [
        PealCopyButton(h, {
          ariaLabel: "Copy endpoint (MCP URL)",
          copied: options.copiedFieldId === "mcp-endpoint",
          label: "Copy endpoint",
          onCopy: options.onCopyEndpoint,
        }),
      ],
      footerHint: "18 tools available over Streamable HTTP.",
      fullWidth: true,
      headerAction: [
        PealBadge(h, { label: "Streamable HTTP", tone: "blue" }),
        PealBadge(h, { label: "OAuth 2.1", tone: "neutral" }),
      ],
      key: "mcp-config-card",
      title: "Remote MCP server",
    }),
    PealSettingsListCard(h, {
      children: mcpScopes.map((item) =>
        h.div
          .key(item.scope)
          .class("flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs")
          .children(
            h.div
              .class("flex flex-wrap items-center gap-2.5")
              .children(
                h.code
                  .class(
                    "rounded bg-muted px-2 py-0.5 font-mono text-[11px] font-medium text-foreground",
                  )
                  .children(item.scope),
                h.span.class("text-muted-foreground").children(item.description),
              ),
            PealBadge(h, {
              label: item.access,
              tone: item.scope === "ads:propose" ? "lavender" : "neutral",
            }),
          ),
      ),
      listHeader: "MCP OAuth 2.1 scopes",
      listHeaderMeta: "Grant only what a client needs",
    }),
  );
};

interface DeveloperWebhooksViewOptions<M> {
  readonly copiedFieldId: string | null;
  readonly isLiveMode?: boolean;
  readonly onCloseMenus: M;
  readonly onCopySigningSecret: (webhookId: string) => M;
  readonly onDeleteWebhook: (webhookId: string) => M;
  readonly onOpenCreateWebhookModal: M;
  readonly onRotateSigningSecret: (webhookId: string) => M;
  readonly onSendTestWebhook: (webhookId: string) => M;
  readonly onToggleRowMenu: (rowId: string) => M;
  readonly onToggleWebhookActive: (webhookId: string) => M;
  readonly openRowMenuId: string | null;
  readonly workspace: SampleWorkspace;
}

/** `/:workspace/settings/webhooks` — Standard Webhooks (`HMAC-SHA256`) endpoints table. */
export const DeveloperWebhooksSettingsView = <M>(
  h: Html.H<M>,
  options: DeveloperWebhooksViewOptions<M>,
) => {
  const webhooksUnavailable =
    options.isLiveMode === true && options.workspace.webhooksSynced !== true;

  return h.div.class("space-y-4").children(
    options.workspace.webhooks.length === 0 &&
      webhooksUnavailable &&
      PealCallout(h, {
        body: "Webhook endpoints could not be loaded. Only workspace owners can view them.",
        title: "Webhooks unavailable",
        tone: "info",
      }),
    options.workspace.webhooks.length === 0 &&
      !webhooksUnavailable &&
      PealEmptyState(h, {
        action: [
          PealButton(h, {
            children: ["Create webhook"],
            onPress: options.onOpenCreateWebhookModal,
            size: "sm",
            variant: "primary",
          }),
        ],
        description:
          "Webhooks deliver HMAC-SHA256 signed HTTP events for posts, reviews, social accounts, media, ad changes, and analytics.",
        icon: pealIcons.webhook,
        title: "No webhooks yet",
        variant: "webhooks",
      }),
    options.workspace.webhooks.length > 0 &&
      PealSettingsListCard(h, {
        children: options.workspace.webhooks.map((hook) =>
          h.div
            .key(hook.id)
            .class(
              "flex flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3.5 text-[13px] transition-colors hover:bg-gray-50/60 dark:hover:bg-obsidian-800/40 md:grid md:grid-cols-12 md:items-center md:gap-4",
            )
            .children(
              h.div.class("w-full min-w-0 md:col-span-5 md:w-auto").children(
                h.p
                  .class("truncate font-mono text-xs font-medium text-foreground")
                  .children(hook.url),
                hook.lastDeliveryStatus.trim().length > 0 &&
                  h.p
                    .class(
                      (() => {
                        const lower = hook.lastDeliveryStatus.toLowerCase();
                        if (
                          /\b[45]\d\d\b/u.test(lower) ||
                          lower.includes("fail") ||
                          lower.includes("error") ||
                          lower.includes("timeout")
                        ) {
                          return "mt-0.5 text-xs text-red-600 dark:text-red-400";
                        }

                        if (lower.includes("pending") || lower.includes("never")) {
                          return "mt-0.5 text-xs text-muted-foreground";
                        }

                        return "mt-0.5 text-xs text-emerald-700 dark:text-emerald-400";
                      })(),
                    )
                    .children(hook.lastDeliveryStatus),
              ),
              h.div.class("md:col-span-2").children(
                PealBadge(h, {
                  label: hook.active ? "Active" : "Paused",
                  tone: hook.active ? "success" : "neutral",
                }),
              ),
              h.div
                .attr("title", hook.events.join(", "))
                .class("flex flex-wrap gap-1 md:col-span-3")
                .children(
                  hook.events.slice(0, 3).map((eventName) =>
                    h.span
                      .key(`${hook.id}-${eventName}`)
                      .attr("title", webhookEventLabel(eventName))
                      .children(
                        PealBadge(h, {
                          className: "font-mono text-[11px]",
                          label: eventName,
                          tone: "neutral",
                        }),
                      ),
                  ),
                  hook.events.length > 3 &&
                    h.span.attr("title", hook.events.slice(3).join(", ")).children(
                      PealBadge(h, {
                        label: `+${String(hook.events.length - 3)}`,
                        tone: "neutral",
                      }),
                    ),
                ),
              h.div.class("flex items-center justify-end gap-1.5 md:col-span-2").children(
                hook.signingSecret.length > 0
                  ? PealCopyButton(h, {
                      ariaLabel: `Copy signing secret for ${hook.url}`,
                      copied: options.copiedFieldId === `wh-${hook.id}`,
                      onCopy: options.onCopySigningSecret(hook.id),
                    })
                  : h.span.class("text-xs text-muted-foreground").children("Hidden"),
                PealActionMenu(h, {
                  ariaLabel: `Actions for ${hook.url}`,
                  items: [
                    {
                      id: "test",
                      label: "Send test event",
                      onSelect: options.onSendTestWebhook(hook.id),
                    },
                    {
                      id: "rotate",
                      label: "Rotate secret",
                      onSelect: options.onRotateSigningSecret(hook.id),
                    },
                    ...(options.isLiveMode === true
                      ? []
                      : [
                          {
                            id: "toggle",
                            label: hook.active ? "Pause endpoint" : "Resume endpoint",
                            onSelect: options.onToggleWebhookActive(hook.id),
                          },
                        ]),
                    {
                      danger: true,
                      id: "delete",
                      label: "Delete endpoint",
                      onSelect: options.onDeleteWebhook(hook.id),
                    },
                  ],
                  onClose: options.onCloseMenus,
                  onToggle: options.onToggleRowMenu(`wh-${hook.id}`),
                  open: options.openRowMenuId === `wh-${hook.id}`,
                }),
              ),
            ),
        ),
        columns: [
          { className: "md:col-span-5", label: "Endpoint" },
          { className: "md:col-span-2", label: "Status" },
          { className: "md:col-span-3", label: "Events" },
          { align: "right", className: "md:col-span-2", label: "Secret" },
        ],
        footerText: formatViewingCount(
          options.workspace.webhooks.length,
          options.workspace.webhooks.length,
          "endpoint",
        ),
        headerClassName: "md:grid-cols-12",
      }),
  );
};

interface DeveloperLogsViewOptions<M> {
  readonly activeFilterCategory: string | null;
  readonly copiedFieldId: string | null;
  readonly displayProps: readonly string[];
  readonly expandedLogId: string | null;
  readonly filterQuery: string;
  readonly kindFilter: DevLogKindFilter;
  readonly onBackFilterCategory: M;
  readonly onChangeFilterQuery: (query: string) => M;
  readonly onChangeKindFilter: (kind: DevLogKindFilter) => M;
  readonly onChangeSearch: (query: string) => M;
  readonly onChangeSort: (sort: DevLogSort) => M;
  readonly onChangeStatusFilter: (status: DevLogStatusFilter) => M;
  readonly onClearFilters: M;
  readonly onCloseMenus: M;
  readonly onCopyLogPayload: (fieldId: string, label: string, payload: string) => M;
  readonly onOpenFilterCategory: (categoryId: string) => M;
  readonly onResetDisplay: M;
  readonly onToggleDisplayProp: (propId: string) => M;
  readonly onToggleExpandLog: (logId: string) => M;
  readonly onToggleFilterBarMenu: (menu: PealFilterBarMenu) => M;
  readonly onToggleVolumeChart: (show: boolean) => M;
  readonly openFilterBarMenu: PealFilterBarMenu | null;
  readonly searchQuery: string;
  readonly showVolumeChart: boolean;
  readonly sort: DevLogSort;
  readonly statusFilter: DevLogStatusFilter;
  readonly workspace: SampleWorkspace;
}

/** `/:workspace/settings/logs` — Mini request volume strip + plain column-header API & Webhook logs. */
export const DeveloperLogsSettingsView = <M>(
  h: Html.H<M>,
  options: DeveloperLogsViewOptions<M>,
) => {
  const query = options.searchQuery.trim().toLowerCase();

  const filtered = options.workspace.developerLogs.filter((entry) => {
    if (options.kindFilter !== "all" && entry.kind !== options.kindFilter) {
      return false;
    }

    if (options.statusFilter === "2xx" && (entry.statusCode < 200 || entry.statusCode >= 300)) {
      return false;
    }

    if (options.statusFilter === "errors" && entry.statusCode < 400) {
      return false;
    }

    if (query.length > 0) {
      const text = `${entry.method} ${entry.endpoint} ${entry.requestSummary} ${entry.responseSummary}`;

      if (!text.toLowerCase().includes(query)) {
        return false;
      }
    }

    return true;
  });

  const timestampById = new Map<string, number>();
  for (const entry of filtered) {
    timestampById.set(entry.id, parseLogTimestampMs(entry.timestamp));
  }

  const sorted = filtered.toSorted((left, right) => {
    if (options.sort === "latency") {
      return right.latencyMs - left.latencyMs;
    }

    return (
      (timestampById.get(right.id) ?? 0) - (timestampById.get(left.id) ?? 0) ||
      right.id.localeCompare(left.id)
    );
  });

  const volumeBars = options.showVolumeChart
    ? buildLogVolumeBars(sorted, timestampById, options.sort === "newest")
    : [];
  const volumeLabelStride = Math.max(1, Math.ceil(volumeBars.length / 5));
  const maxBar = Math.max(1, ...volumeBars.map((bar) => bar.ok + bar.errors));
  const showMethod = options.displayProps.includes("method");
  const showDuration = options.displayProps.includes("duration");
  const displayDirty =
    options.sort !== "newest" ||
    !options.showVolumeChart ||
    options.displayProps.length !== defaultDevLogsDisplayProps.length;

  const endpointColClass = (): string => {
    if (showMethod && showDuration) {
      return "md:col-span-5";
    }

    if (showMethod) {
      return "md:col-span-6";
    }

    if (showDuration) {
      return "md:col-span-7";
    }

    return "md:col-span-8";
  };

  const endpointSpan = endpointColClass();
  const kindCount = (kind: SampleDeveloperLog["kind"]): number =>
    options.workspace.developerLogs.filter((entry) => entry.kind === kind).length;
  const okCount = options.workspace.developerLogs.filter(
    (entry) => entry.statusCode >= 200 && entry.statusCode < 300,
  ).length;
  const errCount = options.workspace.developerLogs.filter(
    (entry) => entry.statusCode >= 400,
  ).length;

  const activeDisplayProps = new Set(options.displayProps);
  const displayProperties = devLogsPropertyLabels.map(({ id, label }) => ({
    active: activeDisplayProps.has(id),
    id,
    label,
    onToggle: options.onToggleDisplayProp(id),
  }));

  return h.div.class("space-y-4").children(
    PealFilterSortBar(h, {
      activeFilterCategory: options.activeFilterCategory,
      display: {
        isDirty: displayDirty,
        onReset: options.onResetDisplay,
        ordering: {
          id: "dev-logs-sort",
          label: "Ordering",
          onChange: (value) => options.onChangeSort(isLogSort(value) ? value : "newest"),
          options: [
            { label: "Most recent", value: "newest" },
            { label: "Slowest first", value: "latency" },
          ],
          value: options.sort,
        },
        properties: displayProperties,
        toggles: [
          {
            checked: options.showVolumeChart,
            id: "volume-chart",
            label: "Show volume chart",
            onToggle: options.onToggleVolumeChart,
          },
        ],
      },
      filterQuery: options.filterQuery,
      filters: [
        {
          ...(options.kindFilter !== "all"
            ? { activeLabel: devLogKindLabels[options.kindFilter] }
            : {}),
          icon: pealIcons.terminal,
          id: "dev-logs-kind",
          label: "Source",
          onChange: (value) => options.onChangeKindFilter(isLogKindFilter(value) ? value : "all"),
          onClear: options.onChangeKindFilter("all"),
          options: [
            { count: options.workspace.developerLogs.length, label: "All sources", value: "all" },
            { count: kindCount("api"), label: "API requests", value: "api" },
            { count: kindCount("webhook"), label: "Webhooks", value: "webhook" },
          ],
          value: options.kindFilter,
        },
        {
          ...(options.statusFilter !== "all"
            ? { activeLabel: devLogStatusLabels[options.statusFilter] }
            : {}),
          icon: pealIcons.circleCheck,
          id: "dev-logs-status",
          label: "Status",
          onChange: (value) =>
            options.onChangeStatusFilter(isLogStatusFilter(value) ? value : "all"),
          onClear: options.onChangeStatusFilter("all"),
          options: [
            { count: options.workspace.developerLogs.length, label: "All statuses", value: "all" },
            { count: okCount, dotClass: "bg-emerald-500", label: "2xx Success", value: "2xx" },
            {
              count: errCount,
              dotClass: "bg-red-500",
              label: "4xx / 5xx Errors",
              value: "errors",
            },
          ],
          value: options.statusFilter,
        },
      ],
      onBackFilterCategory: options.onBackFilterCategory,
      onChangeFilterQuery: options.onChangeFilterQuery,
      onChangeSearch: options.onChangeSearch,
      onClearAll: options.onClearFilters,
      onCloseMenu: options.onCloseMenus,
      onOpenFilterCategory: options.onOpenFilterCategory,
      onToggleMenu: options.onToggleFilterBarMenu,
      openMenu: options.openFilterBarMenu,
      searchAriaLabel: "Search developer logs",
      searchPlaceholder: "Search by endpoint or payload…",
      searchValue: options.searchQuery,
    }),
    // Calm compact stacked delivery volume chart
    options.showVolumeChart &&
      volumeBars.length > 0 &&
      (() => {
        const totalOk = volumeBars.reduce((sum, bar) => sum + bar.ok, 0);
        const totalErrors = volumeBars.reduce((sum, bar) => sum + bar.errors, 0);

        return h.div
          .attrs({
            "aria-label": `Delivery volume across ${String(volumeBars.length)} ${volumeBars.length === 1 ? "day" : "days"}: ${String(totalOk)} successful (2xx), ${String(totalErrors)} errors (4xx–5xx)`,
            role: "img",
          })
          .class("rounded-2xl border border-border bg-card px-5 py-4")
          .children(
            h.div
              .class("mb-3 flex flex-wrap items-center justify-between gap-2 text-xs")
              .children(
                h.span
                  .class("font-medium tabular-nums text-muted-foreground")
                  .children(`Peak ${String(maxBar)} / day`),
                h.div
                  .class("flex items-center gap-3 text-muted-foreground")
                  .children(
                    h.span
                      .class("inline-flex items-center gap-1.5")
                      .children(
                        h.span
                          .attr("aria-hidden", "true")
                          .class("h-2 w-2 rounded-full bg-emerald-500"),
                        "2xx",
                      ),
                    h.span
                      .class("inline-flex items-center gap-1.5")
                      .children(
                        h.span.attr("aria-hidden", "true").class("h-2 w-2 rounded-full bg-red-500"),
                        "4xx–5xx",
                      ),
                  ),
              ),
            h.div.class("flex h-20 items-end gap-2 border-b border-border").children(
              volumeBars.map((bar) => {
                const rawTotal = bar.ok + bar.errors;
                const totalHeight =
                  rawTotal > 0 ? Math.max(6, Math.round((rawTotal / maxBar) * 64)) : 0;
                const errHeight =
                  bar.errors > 0
                    ? Math.min(
                        totalHeight,
                        Math.max(4, Math.round((bar.errors / rawTotal) * totalHeight)),
                      )
                    : 0;
                const okHeight = bar.ok > 0 ? Math.max(0, totalHeight - errHeight) : 0;

                return h.div
                  .key(bar.label)
                  .class("flex flex-1 flex-col items-center justify-end gap-0.5")
                  .children(
                    errHeight > 0 &&
                      h.div
                        .attr("style", `height:${String(errHeight)}px`)
                        .class("w-full max-w-5 rounded-t-xs bg-red-500"),
                    okHeight > 0 &&
                      h.div
                        .attr("style", `height:${String(okHeight)}px`)
                        .class(
                          errHeight > 0
                            ? "w-full max-w-5 bg-emerald-500"
                            : "w-full max-w-5 rounded-t-xs bg-emerald-500",
                        ),
                  );
              }),
            ),
            h.div.class("mt-2 flex gap-2 text-[11px] tabular-nums text-muted-foreground").children(
              volumeBars.map((bar, index) =>
                h.span
                  .key(`vol-label-${bar.label}`)
                  .class("min-w-0 flex-1 text-center whitespace-nowrap")
                  .children(index % volumeLabelStride === 0 ? bar.label : ""),
              ),
            ),
          );
      })(),
    PealSettingsListCard(h, {
      children: [
        sorted.length === 0 &&
          h.div.class("flex flex-col items-center gap-3 px-5 py-8 text-center").children(
            h.p
              .class("text-xs text-muted-foreground")
              .children(
                options.workspace.developerLogs.length === 0
                  ? "No API or webhook logs yet."
                  : "No logs match the active filters.",
              ),
            options.workspace.developerLogs.length > 0 &&
              PealButton(h, {
                children: ["Clear filters"],
                onPress: options.onClearFilters,
                size: "sm",
                variant: "secondary",
              }),
          ),
        ...sorted.map((entry) => {
          const expanded = options.expandedLogId === entry.id;
          const isError = entry.statusCode >= 400;

          return h.div.key(entry.id).children(
            h.button
              .attrs({
                "aria-expanded": expanded ? "true" : "false",
                type: "button",
              })
              .class(
                "flex w-full flex-wrap items-center gap-x-3 gap-y-2 px-5 py-3 text-left text-xs transition-colors hover:bg-gray-50/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:hover:bg-obsidian-800/40 md:grid md:grid-cols-12 md:items-center md:gap-4 cursor-pointer",
              )
              .on("click", options.onToggleExpandLog(entry.id))
              .children(
                h.span
                  .class(`w-full truncate font-mono text-foreground md:w-auto ${endpointSpan}`)
                  .children(entry.endpoint),
                showMethod &&
                  h.div.class("md:col-span-2").children(
                    PealBadge(h, {
                      label: entry.method,
                      tone: methodBadgeTone(entry.method),
                    }),
                  ),
                h.div.class("md:col-span-1").children(
                  PealBadge(h, {
                    label: String(entry.statusCode),
                    tone: isError ? "danger" : "success",
                  }),
                ),
                showDuration &&
                  h.span
                    .class("tabular-nums text-muted-foreground md:col-span-1")
                    .children(`${String(entry.latencyMs)}ms`),
                h.div
                  .class(
                    "ml-auto flex items-center gap-2 tabular-nums text-muted-foreground md:col-span-3 md:ml-0 md:justify-end",
                  )
                  .children(
                    h.span.children(entry.timestamp),
                    PealIcon(
                      h,
                      expanded ? pealIcons.chevronUp : pealIcons.chevronDown,
                      "h-3.5 w-3.5 shrink-0",
                    ),
                  ),
              ),
            expanded &&
              h.div
                .class(
                  "grid grid-cols-1 gap-3 border-t border-border bg-sidebar px-5 py-3.5 md:grid-cols-2",
                )
                .children(
                  h.div.class("min-w-0 space-y-1.5").children(
                    h.div.class("flex items-center justify-between gap-2").children(
                      h.p
                        .class("text-xs font-medium text-muted-foreground")
                        .children("Request payload"),
                      PealCopyButton(h, {
                        ariaLabel: `Copy request payload for ${entry.id}`,
                        copied: options.copiedFieldId === `req-${entry.id}`,
                        onCopy: options.onCopyLogPayload(
                          `req-${entry.id}`,
                          "Request payload",
                          entry.requestSummary,
                        ),
                      }),
                    ),
                    PealCodeBlock(h, {
                      className: "rounded-md",
                      code: formatJsonPayload(entry.requestSummary),
                      lang: "json",
                      surface: "adaptive",
                    }),
                  ),
                  h.div.class("min-w-0 space-y-1.5").children(
                    h.div.class("flex items-center justify-between gap-2").children(
                      h.p
                        .class("text-xs font-medium text-muted-foreground")
                        .children("Response body"),
                      PealCopyButton(h, {
                        ariaLabel: `Copy response body for ${entry.id}`,
                        copied: options.copiedFieldId === `res-${entry.id}`,
                        onCopy: options.onCopyLogPayload(
                          `res-${entry.id}`,
                          "Response body",
                          entry.responseSummary,
                        ),
                      }),
                    ),
                    PealCodeBlock(h, {
                      className: "rounded-md",
                      code: formatJsonPayload(entry.responseSummary),
                      lang: "json",
                      surface: "adaptive",
                    }),
                  ),
                ),
          );
        }),
      ],
      columns: [
        { className: endpointSpan, label: "Endpoint" },
        ...(showMethod ? [{ className: "md:col-span-2", label: "Method" }] : []),
        { className: "md:col-span-1", label: "Status" },
        ...(showDuration ? [{ className: "md:col-span-1", label: "Duration" }] : []),
        { align: "right" as const, className: "md:col-span-3", label: "Time" },
      ],
      footerText: formatViewingCount(sorted.length, options.workspace.developerLogs.length, "log"),
      headerClassName: "md:grid-cols-12",
    }),
  );
};
