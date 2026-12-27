import type { PealActionMenuItem, PealCodeLang } from "@peal/ui/app";
import {
  cx,
  PealActionMenu,
  PealBadge,
  PealButton,
  PealCallout,
  PealCodeBlock,
  PealCopyButton,
  PealCopyField,
  PealEmptyState,
  PealIcon,
  pealIcons,
  PealSettingsGroup,
  PealSettingsGroupItem,
  PealSettingsGroupRow,
  PealTable,
  pealTableRowClass,
  PealTabs,
  PealToolbar,
} from "@peal/ui/app";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Html } from "effect/ui/html";
import type { OAuthGrantRemote } from "../../api/PealBackendClient.ts";
import { parseLogTimestampMs } from "../../app/AppHelpers.ts";
import { formatDateTimeInZone } from "../../app/ScheduleTime.ts";
import type { SectionNoticeContent } from "../../app/views/SectionNotice.ts";
import type { SampleDeveloperLog, SampleWorkspace } from "../../state/WorkspaceData.ts";
import { ConnectedAppsCard } from "./ConnectedAppsCard.ts";
import { webhookEventLabel } from "./WebhookEventCatalog.ts";

type McpClientTab = "claude" | "cursor" | "codex" | "generic";
type DevLogKindFilter = "all" | SampleDeveloperLog["kind"];
type DevLogStatusFilter = "all" | "2xx" | "errors";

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

const isLogKindFilter = (value: string): value is DevLogKindFilter =>
  value === "all" || value === "api" || value === "webhook";

const isLogStatusFilter = (value: string): value is DevLogStatusFilter =>
  value === "all" || value === "2xx" || value === "errors";

interface DeveloperApiKeysViewOptions<M> {
  /** Shown instead of "No API keys yet" when the keys haven't loaded. */
  readonly notice?: SectionNoticeContent<M>;
  readonly onCloseMenus: M;
  readonly onOpenCreateApiKeyModal: M;
  readonly onRevokeApiKey: (keyId: string) => M;
  readonly onToggleRowMenu: (rowId: string) => M;
  readonly openRowMenuId: string | null;
  readonly workspace: SampleWorkspace;
}

const API_KEYS_GRID_CLASS = "md:grid-cols-[minmax(0,1fr)_11rem_7rem_2rem]";

/** `/:workspace/settings/api-keys`: one row per key. The full key is shown once, when it's made. */
export const DeveloperApiKeysSettingsView = <M>(
  h: Html.H<M>,
  options: DeveloperApiKeysViewOptions<M>,
) =>
  options.workspace.apiKeys.length === 0
    ? (options.notice ??
      PealEmptyState(h, {
        action: [
          PealButton(h, {
            children: ["Create API key"],
            onPress: options.onOpenCreateApiKeyModal,
            variant: "secondary",
          }),
        ],
        description: "Keys work with the API, the CLI, and the SDKs.",
        icon: pealIcons.keyRound,
        title: "No API keys yet",
      }))
    : PealTable(h, {
        children: options.workspace.apiKeys.map((apiKey) =>
          h.div
            .key(apiKey.id)
            .class(pealTableRowClass(API_KEYS_GRID_CLASS))
            .children(
              h.div
                .class("min-w-0 max-md:w-full")
                .children(
                  h.p
                    .class("truncate font-medium text-gray-950 dark:text-white")
                    .children(apiKey.name),
                  h.p
                    .attr("title", apiKey.scopes.join(", "))
                    .class("truncate text-gray-500 dark:text-obsidian-400")
                    .children(apiKey.scopes.join(", ")),
                ),
              h.span
                .class("truncate font-mono text-xs text-gray-500 dark:text-obsidian-400")
                .children(apiKey.prefix.includes("•") ? apiKey.prefix : `${apiKey.prefix}••••`),
              h.span
                .class("tabular-nums text-gray-500 dark:text-obsidian-400")
                .children(apiKey.lastUsedAt),
              h.div.class("flex justify-end max-md:ml-auto").children(
                PealActionMenu(h, {
                  ariaLabel: `Actions for ${apiKey.name}`,
                  key: `api-key-menu-${apiKey.id}`,
                  items: [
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
        columns: [{ label: "Name" }, { label: "Key" }, { label: "Last used" }, { label: "" }],
        gridClassName: API_KEYS_GRID_CLASS,
      });

interface DeveloperOAuthAppsViewOptions<M> {
  /** Shown instead of "No OAuth apps yet" when the apps haven't loaded. */
  readonly notice?: SectionNoticeContent<M>;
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

const OAUTH_GRID_CLASS = "md:grid-cols-[minmax(0,1fr)_16rem_2rem]";

/** `/:workspace/settings/oauth-apps`: apps registered here, then the apps people let in. */
export const DeveloperOAuthAppsSettingsView = <M>(
  h: Html.H<M>,
  options: DeveloperOAuthAppsViewOptions<M>,
) =>
  h.div.class("space-y-8").children(
    options.workspace.oauthApps.length === 0
      ? (options.notice ??
          PealEmptyState(h, {
            action: [
              PealButton(h, {
                children: ["Register app"],
                onPress: options.onOpenRegisterOAuthModal,
                variant: "secondary",
              }),
            ],
            description: "For an app that signs people in to this workspace. MCP doesn't need one.",
            icon: pealIcons.appWindow,
            title: "No OAuth apps yet",
          }))
      : PealTable(h, {
          children: options.workspace.oauthApps.map((app) =>
            h.div
              .key(app.id)
              .class(pealTableRowClass(OAUTH_GRID_CLASS))
              .children(
                h.div
                  .class("min-w-0 max-md:w-full")
                  .children(
                    h.div
                      .class("flex items-center gap-2")
                      .children(
                        h.p
                          .class("truncate font-medium text-gray-950 dark:text-white")
                          .children(app.name),
                        app.status !== "active" && PealBadge(h, { label: "Revoked" }),
                      ),
                    h.p
                      .attr("title", app.scopes.join(", "))
                      .class("truncate text-gray-500 dark:text-obsidian-400")
                      .children(app.redirectUri),
                  ),
                h.div.class("flex min-w-0 items-center gap-1").children(
                  h.span
                    .class("truncate font-mono text-xs text-gray-500 dark:text-obsidian-400")
                    .children(app.clientId),
                  PealCopyButton(h, {
                    ariaLabel: `Copy client ID for ${app.name}`,
                    copied: options.copiedFieldId === `oauth-${app.id}`,
                    onCopy: options.onCopyClientId(app.id, app.clientId),
                  }),
                ),
                h.div.class("flex justify-end max-md:ml-auto").children(
                  PealActionMenu(h, {
                    ariaLabel: `Actions for ${app.name}`,
                    key: `oauth-app-menu-${app.id}`,
                    items: [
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
          columns: [{ label: "App" }, { label: "Client ID" }, { label: "" }],
          gridClassName: OAUTH_GRID_CLASS,
        }),
    options.connectedApps !== undefined &&
      ConnectedAppsCard(h, {
        emptyText: "No app or agent has access to this workspace.",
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

/** `/:workspace/settings/mcp`: the server address, and the setup for each client. */
export const DeveloperMcpSettingsView = <M>(h: Html.H<M>, options: DeveloperMcpViewOptions<M>) => {
  const endpointUrl = options.mcpUrl ?? mcpEndpointUrl;

  return PealSettingsGroup(h, {
    children: [
      PealSettingsGroupItem(h, {
        children: [
          PealCopyField(h, {
            copied: options.copiedFieldId === "mcp-endpoint",
            hideLabel: true,
            id: "mcp-endpoint",
            label: "MCP server URL",
            onCopy: options.onCopyEndpoint,
            value: endpointUrl,
          }),
        ],
        description: "Your client opens Peal so you can sign in.",
        title: "Server URL",
      }),
      PealSettingsGroupRow(h, {
        children: [
          h.div.class("flex items-center justify-between gap-2").children(
            h.div.class("min-w-0 overflow-x-auto").children(
              PealTabs(h, {
                active: options.activeClient,
                ariaLabel: "MCP client",
                items: [
                  { id: "claude", label: "Claude Desktop" },
                  { id: "cursor", label: "Cursor" },
                  { id: "codex", label: "Codex" },
                  { id: "generic", label: "cURL" },
                ],
                onSelect: options.onSelectClient,
              }),
            ),
            PealCopyButton(h, {
              ariaLabel: "Copy config",
              copied: options.copiedFieldId === "mcp-snippet",
              onCopy: options.onCopySnippet,
            }),
          ),
          PealCodeBlock(h, {
            className: "dark:bg-obsidian-950",
            code: buildMcpSnippets(endpointUrl)[options.activeClient],
            lang: mcpSnippetLangs[options.activeClient],
          }),
        ],
      }),
    ],
    key: "mcp-group",
  });
};

interface DeveloperWebhooksViewOptions<M> {
  /** Shown instead of "No webhooks yet" when the webhooks haven't loaded. */
  readonly notice?: SectionNoticeContent<M>;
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

const WEBHOOKS_GRID_CLASS = "md:grid-cols-[minmax(0,1fr)_12rem_2rem]";

const isFailedDelivery = (status: string): boolean =>
  /\b[45]\d\d\b|fail|error|timeout/iu.test(status);

const webhookEventsSummary = (events: readonly string[]): string => {
  const shown = events.slice(0, 2).map(webhookEventLabel).join(", ");

  return events.length > 2 ? `${shown}, +${String(events.length - 2)}` : shown;
};

const buildWebhookMenuItems = <M>(
  options: DeveloperWebhooksViewOptions<M>,
  hook: SampleWorkspace["webhooks"][number],
): readonly PealActionMenuItem<M>[] => [
  { id: "test", label: "Send test event", onSelect: options.onSendTestWebhook(hook.id) },
  ...(hook.signingSecret.length > 0
    ? [
        {
          id: "copy-secret",
          label: "Copy signing secret",
          onSelect: options.onCopySigningSecret(hook.id),
        },
      ]
    : []),
  { id: "rotate", label: "Rotate secret", onSelect: options.onRotateSigningSecret(hook.id) },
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
];

/** `/:workspace/settings/webhooks`: one row per endpoint, with how its last delivery went. */
export const DeveloperWebhooksSettingsView = <M>(
  h: Html.H<M>,
  options: DeveloperWebhooksViewOptions<M>,
) => {
  const { webhooks } = options.workspace;

  if (webhooks.length === 0) {
    return (
      options.notice ??
      PealEmptyState(h, {
        action: [
          PealButton(h, {
            children: ["Create webhook"],
            onPress: options.onOpenCreateWebhookModal,
            variant: "secondary",
          }),
        ],
        description: "Get a signed request when something happens in Peal.",
        icon: pealIcons.webhook,
        title: "No webhooks yet",
      })
    );
  }

  const table = PealTable(h, {
    children: webhooks.map((hook) =>
      h.div
        .key(hook.id)
        .class(pealTableRowClass(WEBHOOKS_GRID_CLASS))
        .children(
          h.div
            .class("min-w-0 max-md:w-full")
            .children(
              h.div
                .class("flex items-center gap-2")
                .children(
                  h.p
                    .attr("title", hook.url)
                    .class("truncate font-medium text-gray-950 dark:text-white")
                    .children(hook.url),
                  !hook.active && PealBadge(h, { label: "Paused" }),
                ),
              h.p
                .attr("title", hook.events.join(", "))
                .class("truncate text-gray-500 dark:text-obsidian-400")
                .children(webhookEventsSummary(hook.events)),
            ),
          h.p
            .attr("title", hook.lastDeliveryStatus)
            .class(
              isFailedDelivery(hook.lastDeliveryStatus)
                ? "min-w-0 truncate text-red-600 max-md:flex-1 dark:text-red-400"
                : "min-w-0 truncate text-gray-500 max-md:flex-1 dark:text-obsidian-400",
            )
            .children(
              hook.lastDeliveryStatus === "" ? "Nothing sent yet" : hook.lastDeliveryStatus,
            ),
          h.div.class("flex justify-end max-md:ml-auto").children(
            PealActionMenu(h, {
              ariaLabel: `Actions for ${hook.url}`,
              items: buildWebhookMenuItems(options, hook),
              // Two endpoints can share an address, and the label is the key otherwise.
              key: `webhook-menu-${hook.id}`,
              onClose: options.onCloseMenus,
              onToggle: options.onToggleRowMenu(`wh-${hook.id}`),
              open: options.openRowMenuId === `wh-${hook.id}`,
            }),
          ),
        ),
    ),
    columns: [{ label: "Endpoint" }, { label: "Last delivery" }, { label: "" }],
    gridClassName: WEBHOOKS_GRID_CLASS,
  });
  const replaced = webhooks.filter((hook) => hook.replaced === true);

  return h.div.class("space-y-6").children(
    ...replaced.map((hook) =>
      PealCallout(h, {
        action: [
          PealButton(h, {
            ariaLabel: `Delete the old endpoint for ${hook.url}`,
            children: ["Delete old endpoint"],
            onPress: options.onDeleteWebhook(hook.id),
            size: "sm",
            variant: "secondary",
          }),
        ],
        body: `Peal made a new secret for ${hook.url} but couldn't remove the old endpoint. It still gets events, signed with the old secret, until you delete it.`,
        key: `replaced-${hook.id}`,
        title: "The old endpoint is still active",
        tone: "warning",
      }),
    ),
    table,
  );
};

interface DeveloperLogsViewOptions<M> {
  /** Shown instead of "No logs yet" when the logs haven't loaded. */
  readonly notice?: SectionNoticeContent<M>;
  readonly copiedFieldId: string | null;
  readonly expandedLogId: string | null;
  readonly kindFilter: DevLogKindFilter;
  readonly onChangeKindFilter: (kind: DevLogKindFilter) => M;
  readonly onChangeSearch: (query: string) => M;
  readonly onChangeStatusFilter: (status: DevLogStatusFilter) => M;
  readonly onClearFilters: M;
  readonly onCloseMenus: M;
  readonly onCopyLogPayload: (fieldId: string, label: string, payload: string) => M;
  readonly onToggleExpandLog: (logId: string) => M;
  readonly searchQuery: string;
  readonly statusFilter: DevLogStatusFilter;
  readonly workspace: SampleWorkspace;
}

const LOGS_GRID_CLASS =
  "md:grid-cols-[minmax(0,1fr)_9rem_3rem_4rem_8.5rem_1rem] xl:grid-cols-[minmax(0,1fr)_10rem_4rem_5rem_10rem_1rem]";

/** `/:workspace/settings/logs`: API requests and webhook deliveries. A row opens its payloads. */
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

  const timestampById = new Map(
    filtered.map((entry) => [entry.id, parseLogTimestampMs(entry.timestamp)]),
  );
  const sorted = filtered.toSorted(
    (left, right) =>
      (timestampById.get(right.id) ?? 0) - (timestampById.get(left.id) ?? 0) ||
      right.id.localeCompare(left.id),
  );
  const hasLogs = options.workspace.developerLogs.length > 0;
  if (!hasLogs && options.notice !== undefined && options.notice !== null) {
    return options.notice;
  }

  return h.div.class("space-y-6").children(
    hasLogs &&
      PealToolbar(h, {
        filters: [
          {
            id: "dev-logs-kind",
            label: "Source",
            onChange: (value) => options.onChangeKindFilter(isLogKindFilter(value) ? value : "all"),
            options: [
              { label: "All sources", value: "all" },
              { label: "API requests", value: "api" },
              { label: "Webhooks", value: "webhook" },
            ],
            value: options.kindFilter,
          },
          {
            id: "dev-logs-status",
            label: "Status",
            onChange: (value) =>
              options.onChangeStatusFilter(isLogStatusFilter(value) ? value : "all"),
            options: [
              { label: "All statuses", value: "all" },
              { label: "Successful", value: "2xx" },
              { label: "Errors", value: "errors" },
            ],
            value: options.statusFilter,
          },
        ],
        search: {
          label: "Search logs",
          onChange: options.onChangeSearch,
          value: options.searchQuery,
        },
      }),
    sorted.length === 0
      ? PealEmptyState(h, {
          ...(hasLogs
            ? {
                action: [
                  PealButton(h, {
                    children: ["Clear filters"],
                    onPress: options.onClearFilters,
                    variant: "secondary",
                  }),
                ],
              }
            : { description: "API requests and webhook deliveries show up here." }),
          icon: pealIcons.scrollText,
          title: hasLogs ? "No matching logs" : "No logs yet",
        })
      : PealTable(h, {
          children: sorted.map((entry) => {
            const expanded = options.expandedLogId === entry.id;

            return h.div.key(entry.id).children(
              h.button
                .attrs({ "aria-expanded": expanded ? "true" : "false", type: "button" })
                .class(
                  cx(
                    pealTableRowClass(LOGS_GRID_CLASS),
                    "w-full cursor-pointer text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  ),
                )
                .on("click", options.onToggleExpandLog(entry.id))
                .children(
                  h.span
                    .class("truncate font-mono text-xs text-gray-950 max-md:w-full dark:text-white")
                    .children(entry.endpoint),
                  h.span
                    .class("truncate text-gray-500 dark:text-obsidian-400")
                    .children(entry.method),
                  h.span
                    .class(
                      entry.statusCode >= 400
                        ? "tabular-nums text-red-600 dark:text-red-400"
                        : "tabular-nums text-gray-500 dark:text-obsidian-400",
                    )
                    .children(String(entry.statusCode)),
                  h.span
                    .class("tabular-nums text-gray-500 dark:text-obsidian-400")
                    .children(`${String(entry.latencyMs)} ms`),
                  h.span
                    .class("flex flex-1 items-center justify-between gap-3 md:contents")
                    .children(
                      h.span
                        .class(
                          "whitespace-nowrap tabular-nums text-gray-500 md:text-right dark:text-obsidian-400",
                        )
                        .children(
                          formatDateTimeInZone(
                            entry.timestamp,
                            options.workspace.timezone,
                            entry.timestamp,
                          ),
                        ),
                      PealIcon(
                        h,
                        expanded ? pealIcons.chevronUp : pealIcons.chevronDown,
                        "h-4 w-4 shrink-0 text-gray-500 dark:text-obsidian-400",
                      ),
                    ),
                ),
              expanded &&
                h.div
                  .class(
                    "grid grid-cols-1 gap-3 border-t border-border bg-gray-50 p-4 md:grid-cols-2 dark:bg-obsidian-950/50",
                  )
                  .children(
                    h.div.class("min-w-0 space-y-1.5").children(
                      h.div.class("flex items-center justify-between gap-2").children(
                        h.p
                          .class("text-sm text-gray-500 dark:text-obsidian-400")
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
                          .class("text-sm text-gray-500 dark:text-obsidian-400")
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
          columns: [
            { label: "Endpoint" },
            { label: "Method" },
            { label: "Status" },
            { label: "Duration" },
            { align: "right", label: "Date" },
            { label: "" },
          ],
          gridClassName: LOGS_GRID_CLASS,
        }),
  );
};
