import type { PlanTier, XBillingMode } from "@peal/shared/Pricing";
import { planRateCard } from "@peal/shared/Pricing";
import {
  formatUsdCents,
  PealBadge,
  PealButton,
  PealCallout,
  PealCard,
  PealInput,
  PealMeter,
  PealSwitch,
  PealTabs,
  socialPlatformMeta,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import type { SampleWorkspace } from "../../state/WorkspaceData.ts";

export type SettingsTab = "workspace" | "connections" | "team" | "apiMcp" | "webhooks" | "billing";
export type ThemePreference = "system" | "light" | "dark";

export interface SettingsViewOptions<M> {
  readonly activeTab: SettingsTab;
  readonly erasureCompleted: boolean;
  readonly onCancelSubscription: M;
  readonly onChangePlanTier: (tier: PlanTier) => M;
  readonly onChangeTheme: (theme: ThemePreference) => M;
  readonly onChangeWorkspaceName: (name: string) => M;
  readonly onChangeXBillingMode: (mode: XBillingMode) => M;
  readonly onEraseWorkspace: M;
  readonly onOpenClientConnectLink: M;
  readonly onReconnectConnection: (connectionId: string) => M;
  readonly onRemovePaymentMethod: M;
  readonly onSelectTab: (tab: SettingsTab) => M;
  readonly onToggleXAnalyticsOptIn: (connectionId: string, enabled: boolean) => M;
  readonly theme: ThemePreference;
  readonly workspace: SampleWorkspace;
}

const cloudTiers: readonly PlanTier[] = ["free", "pro", "agency", "scale"];

const tierSummary = (tier: PlanTier): string => {
  const ent = planRateCard[tier];

  return `${String(ent.maxSocialAccounts ?? "Unlimited")} connections · ${String(ent.includedMonthlyStandardXPosts ?? "Unlimited")} X posts/mo`;
};

const xModeLabel = (mode: XBillingMode, capCents: number): string => {
  if (mode === "includedAllowance") {
    return "Included";
  }

  if (mode === "atCostCapped") {
    return `At-cost (${formatUsdCents(capCents)}/mo cap)`;
  }

  return "BYO X App";
};

const mcpSnippet = `{
  "mcpServers": {
    "peal": {
      "type": "http",
      "url": "https://app.peal.social/api/mcp"
    }
  }
}`;

/** Calm 6-tab Settings panel (`Workspace`, `Connections`, `Team`, `API & MCP`, `Webhooks`, `Billing`). */
export const SettingsView = <M>(h: Html.H<M>, options: SettingsViewOptions<M>) => {
  const { workspace } = options;
  const currentEntitlement = planRateCard[workspace.planTier];
  const expiringCount = workspace.connections.filter((c) => c.health !== "connected").length;

  return h.div.class("space-y-4").children(
    PealTabs(h, {
      active: options.activeTab,
      ariaLabel: "Workspace settings",
      items: [
        { id: "workspace", label: "Workspace" },
        {
          ...(expiringCount > 0 ? { badge: String(expiringCount) } : {}),
          id: "connections",
          label: "Connections",
        },
        { badge: String(workspace.members.length), id: "team", label: "Team" },
        { id: "apiMcp", label: "API & MCP" },
        { badge: String(workspace.webhooks.length), id: "webhooks", label: "Webhooks" },
        { id: "billing", label: "Billing" },
      ],
      onSelect: options.onSelectTab,
    }),

    // Tab 1: Workspace
    options.activeTab === "workspace" &&
      h.div.class("space-y-4").children(
        PealCard(h, {
          children: [
            h.div.class("space-y-4").children(
              PealInput(h, {
                id: "settings-workspace-name",
                label: "Name",
                onInput: options.onChangeWorkspaceName,
                value: workspace.name,
              }),
              h.div
                .class("flex flex-wrap items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400")
                .children(
                  PealBadge(h, { label: workspace.timezone, tone: "neutral" }),
                  PealBadge(h, { label: "English · USD", tone: "neutral" }),
                ),
            ),
          ],
          title: "General",
        }),
        PealCard(h, {
          children: [
            PealTabs(h, {
              active: options.theme,
              ariaLabel: "Appearance theme",
              items: [
                { id: "system", label: "System" },
                { id: "light", label: "Light" },
                { id: "dark", label: "Dark" },
              ],
              onSelect: options.onChangeTheme,
            }),
          ],
          description: "Matches your OS preference or forces light or dark mode.",
          title: "Appearance",
        }),
        PealCard(h, {
          children: [
            h.div.class("space-y-3").children(
              h.p
                .class("text-xs leading-relaxed text-zinc-600 dark:text-zinc-400")
                .children(
                  "Permanently removes posts, OAuth tokens, analytics profiles, and local cache.",
                ),
              options.erasureCompleted &&
                PealCallout(h, {
                  body: "Cache cleared and erasure queued.",
                  title: "Workspace erasure initiated",
                  tone: "success",
                }),
              PealButton(h, {
                children: ["Delete workspace"],
                onPress: options.onEraseWorkspace,
                size: "sm",
                variant: "danger",
              }),
            ),
          ],
          title: "Danger zone",
        }),
      ),

    // Tab 2: Connections
    options.activeTab === "connections" &&
      h.div.class("space-y-4").children(
        expiringCount > 0 &&
          PealCallout(h, {
            body: "Reconnect expiring OAuth tokens below to prevent scheduled publishing interruptions.",
            title: `${String(expiringCount)} connection token expiring soon`,
            tone: "warning",
          }),
        PealCallout(h, {
          action: [
            PealButton(h, {
              children: ["Preview connect link"],
              onPress: options.onOpenClientConnectLink,
              size: "sm",
              variant: "secondary",
            }),
          ],
          body: workspace.clientConnectLink,
          title: "Client connect link",
          tone: "info",
        }),
        h.div.class("grid grid-cols-1 gap-3 md:grid-cols-2").children(
          workspace.connections.map((connection) =>
            PealCard(h, {
              action: [
                PealBadge(h, {
                  label:
                    connection.health === "connected"
                      ? "Connected"
                      : `Expires in ${String(connection.expiresInDays ?? 0)}d`,
                  tone: connection.health === "connected" ? "success" : "yellow",
                }),
              ],
              children: [
                h.div.class("space-y-3").children(
                  h.p
                    .class("text-xs text-zinc-500 dark:text-zinc-400")
                    .children(
                      `${socialPlatformMeta[connection.platform].label} · ${connection.handle}`,
                    ),
                  connection.platform === "x" &&
                    PealSwitch(h, {
                      checked: connection.xAnalyticsOptIn,
                      description: "X analytics reads cost $0.005/call.",
                      label: "X analytics sync",
                      name: `x-analytics-${connection.id}`,
                      onToggle: (enabled) =>
                        options.onToggleXAnalyticsOptIn(connection.id, enabled),
                    }),
                  connection.health !== "connected" &&
                    PealButton(h, {
                      children: ["Reconnect"],
                      onPress: options.onReconnectConnection(connection.id),
                      size: "sm",
                      variant: "yellow",
                    }),
                ),
              ],
              key: connection.id,
              title: connection.name,
            }),
          ),
        ),
      ),

    // Tab 3: Team
    options.activeTab === "team" &&
      PealCard(h, {
        action: [PealBadge(h, { label: "Unlimited seats", tone: "neutral" })],
        children: [
          h.div.class("divide-y divide-zinc-100 dark:divide-zinc-800/80").children(
            workspace.members.map((member) =>
              h.div
                .key(member.id)
                .class(
                  "flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0",
                )
                .children(
                  h.div.children(
                    h.p
                      .class("text-[13px] font-medium text-zinc-950 dark:text-zinc-50")
                      .children(member.name),
                    h.p.class("text-xs text-zinc-500 dark:text-zinc-400").children(member.email),
                  ),
                  PealBadge(h, {
                    label: member.role.toUpperCase(),
                    tone: member.role === "owner" ? "blue" : "neutral",
                  }),
                ),
            ),
          ),
        ],
        description: "Owner, Editor, and Approver roles.",
        title: "Members",
      }),

    // Tab 4: API & MCP
    options.activeTab === "apiMcp" &&
      h.div.class("space-y-4").children(
        PealCard(h, {
          action: [PealBadge(h, { label: "OAuth 2.1", tone: "neutral" })],
          children: [
            h.div
              .class("space-y-3")
              .children(
                h.p
                  .class("text-xs text-zinc-500 dark:text-zinc-400")
                  .children("Ad approvals and destructive actions require human sign-off."),
                h.pre
                  .class(
                    "overflow-x-auto rounded-lg border border-zinc-200/80 bg-zinc-950 p-3.5 font-mono text-xs text-zinc-100 dark:border-zinc-800",
                  )
                  .children(mcpSnippet),
              ),
          ],
          description: "Streamable HTTP · Claude Desktop & Cursor",
          title: "MCP Server",
        }),
        PealCard(h, {
          children: [
            h.div.class("divide-y divide-zinc-100 dark:divide-zinc-800/80").children(
              workspace.apiKeys.map((apiKey) =>
                h.div
                  .key(apiKey.id)
                  .class(
                    "flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0",
                  )
                  .children(
                    h.div.children(
                      h.p
                        .class("text-[13px] font-medium text-zinc-950 dark:text-zinc-50")
                        .children(apiKey.name),
                      h.p
                        .class("font-mono text-xs text-zinc-500 dark:text-zinc-400")
                        .children(`${apiKey.prefix}•••• · ${apiKey.createdAt}`),
                    ),
                    h.div.class("flex flex-wrap gap-1").children(
                      apiKey.scopes.map((scope) =>
                        PealBadge(h, {
                          key: `${apiKey.id}-${scope}`,
                          label: scope,
                          tone: "neutral",
                        }),
                      ),
                    ),
                  ),
              ),
            ),
          ],
          description: "Set PEAL_API_KEY for the TypeScript SDK, Python SDK, or CLI.",
          title: "API Keys",
        }),
      ),

    // Tab 5: Webhooks
    options.activeTab === "webhooks" &&
      PealCard(h, {
        action: [PealBadge(h, { label: "HMAC-SHA256", tone: "neutral" })],
        children: [
          h.div.class("divide-y divide-zinc-100 dark:divide-zinc-800/80").children(
            workspace.webhooks.map((hook) =>
              h.div
                .key(hook.id)
                .class("space-y-2 py-3 first:pt-0 last:pb-0")
                .children(
                  h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                    h.p
                      .class("font-mono text-xs font-medium text-zinc-950 dark:text-zinc-100")
                      .children(hook.url),
                    PealBadge(h, {
                      label: hook.active ? "Active" : "Paused",
                      tone: hook.active ? "success" : "neutral",
                    }),
                  ),
                  h.p
                    .class("text-xs text-emerald-700 dark:text-emerald-400")
                    .children(hook.lastDeliveryStatus),
                  h.div.class("flex flex-wrap gap-1").children(
                    hook.events.map((eventName) =>
                      PealBadge(h, {
                        key: `${hook.id}-${eventName}`,
                        label: eventName,
                        tone: "neutral",
                      }),
                    ),
                  ),
                ),
            ),
          ),
        ],
        description: "Standard Webhooks signed deliveries.",
        title: "Endpoints",
      }),

    // Tab 6: Billing
    options.activeTab === "billing" &&
      h.div.class("space-y-4").children(
        PealCard(h, {
          action: [
            PealBadge(h, {
              label: workspace.billingCancelled
                ? "Cancelled (period end)"
                : `${workspace.planTier.toUpperCase()} · ${formatUsdCents(currentEntitlement.monthlyPriceUsdCents)}/mo`,
              tone: workspace.billingCancelled ? "yellow" : "blue",
            }),
          ],
          children: [
            h.div.class("grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4").children(
              cloudTiers.map((tier) => {
                const ent = planRateCard[tier];
                const isCurrent = workspace.planTier === tier;

                return h.div
                  .key(tier)
                  .class(
                    `flex flex-col justify-between rounded-xl border p-3.5 transition-colors ${
                      isCurrent
                        ? "border-zinc-900 bg-zinc-50/80 dark:border-zinc-100 dark:bg-zinc-800/70"
                        : "border-zinc-200/80 bg-white dark:border-zinc-800 dark:bg-zinc-950/60"
                    }`,
                  )
                  .children(
                    h.div
                      .class("space-y-1")
                      .children(
                        h.div
                          .class("flex items-center justify-between")
                          .children(
                            h.span
                              .class(
                                "text-[13px] font-medium capitalize text-zinc-950 dark:text-zinc-50",
                              )
                              .children(tier),
                            h.span
                              .class(
                                "font-mono text-[13px] font-semibold tabular-nums text-zinc-950 dark:text-zinc-50",
                              )
                              .children(`${formatUsdCents(ent.monthlyPriceUsdCents)}/mo`),
                          ),
                        h.p
                          .class("text-xs text-zinc-500 dark:text-zinc-400")
                          .children(tierSummary(tier)),
                      ),
                    h.div.class("mt-3").children(
                      PealButton(h, {
                        children: [isCurrent ? "Current" : `Switch to ${tier}`],
                        disabled: isCurrent,
                        onPress: options.onChangePlanTier(tier),
                        size: "sm",
                        variant: isCurrent ? "secondary" : "primary",
                      }),
                    ),
                  );
              }),
            ),
          ],
          description: "Flat monthly USD. Unlimited seats. Self-hosting is $0.",
          title: "Plan",
        }),
        PealCard(h, {
          children: [
            h.div.class("space-y-4").children(
              PealMeter(h, {
                key: "billing-x-allowance",
                label: "Monthly X posts ($0.20 link surcharge)",
                max: currentEntitlement.includedMonthlyStandardXPosts ?? 1000,
                value: workspace.xPostsUsedThisMonth,
                valueText: `${String(workspace.xPostsUsedThisMonth)} / ${String(currentEntitlement.includedMonthlyStandardXPosts ?? "Unlimited")}`,
              }),
              h.div.class("flex flex-wrap gap-1.5").children(
                (["includedAllowance", "atCostCapped", "byoApp"] as const).map((mode) =>
                  PealButton(h, {
                    children: [xModeLabel(mode, workspace.xMonthlyCapCents)],
                    key: `xmode-${mode}`,
                    onPress: options.onChangeXBillingMode(mode),
                    size: "sm",
                    variant: workspace.xBillingMode === mode ? "primary" : "secondary",
                  }),
                ),
              ),
            ),
          ],
          title: "X API usage",
        }),
        PealCard(h, {
          children: [
            h.div.class("flex flex-wrap items-center justify-between gap-3").children(
              h.div
                .class("space-y-1")
                .children(
                  h.p
                    .class("text-[13px] font-medium text-zinc-950 dark:text-zinc-50")
                    .children(
                      workspace.cardOnFile === null
                        ? "No payment method on file"
                        : workspace.cardOnFile,
                    ),
                  h.p
                    .class("text-xs text-zinc-500 dark:text-zinc-400")
                    .children(
                      workspace.billingCancelled
                        ? "Cancels at end of billing period."
                        : "Cancel or remove your card anytime.",
                    ),
                ),
              h.div.class("flex flex-wrap items-center gap-2").children(
                workspace.cardOnFile !== null &&
                  PealButton(h, {
                    children: ["Remove card"],
                    onPress: options.onRemovePaymentMethod,
                    size: "sm",
                    variant: "secondary",
                  }),
                !workspace.billingCancelled &&
                  workspace.planTier !== "free" &&
                  PealButton(h, {
                    children: ["Cancel plan"],
                    onPress: options.onCancelSubscription,
                    size: "sm",
                    variant: "danger",
                  }),
              ),
            ),
          ],
          title: "Payment & cancellation",
        }),
      ),
  );
};
