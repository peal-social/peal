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

export type SettingsTab = "workspace" | "channels" | "team" | "apiMcp" | "webhooks" | "billing";

export interface SettingsViewOptions<M> {
  readonly activeTab: SettingsTab;
  readonly erasureCompleted: boolean;
  readonly onCancelSubscription: M;
  readonly onChangePlanTier: (tier: PlanTier) => M;
  readonly onChangeWorkspaceName: (name: string) => M;
  readonly onChangeXBillingMode: (mode: XBillingMode) => M;
  readonly onEraseWorkspace: M;
  readonly onOpenClientConnectLink: M;
  readonly onReconnectChannel: (channelId: string) => M;
  readonly onRemovePaymentMethod: M;
  readonly onSelectTab: (tab: SettingsTab) => M;
  readonly onToggleXAnalyticsOptIn: (channelId: string, enabled: boolean) => M;
  readonly workspace: SampleWorkspace;
}

const cloudTiers: readonly PlanTier[] = ["free", "pro", "agency", "scale"];

const tierSummary = (tier: PlanTier): string => {
  const ent = planRateCard[tier];

  return `${String(ent.maxSocialAccounts ?? "Unlimited")} accounts · ${String(ent.includedMonthlyStandardXPosts ?? "Unlimited")} X posts/mo · API & MCP included`;
};

const xModeLabel = (mode: XBillingMode, capCents: number): string => {
  if (mode === "includedAllowance") {
    return "Included allowance";
  }

  if (mode === "atCostCapped") {
    return `At-cost capped (${formatUsdCents(capCents)}/mo)`;
  }

  return "Bring your own X App";
};

const mcpSnippet = `{
  "mcpServers": {
    "peal": {
      "type": "http",
      "url": "https://app.peal.social/api/mcp"
    }
  }
}`;

/**
 * Exact 6-tab Settings control panel (`Workspace`, `Channels`, `Team`, `API & MCP`, `Webhooks`, `Billing`)
 * featuring 1-click self-serve cancellation, card removal, workspace erasure, and zero feature meters.
 */
export const SettingsView = <M>(h: Html.H<M>, options: SettingsViewOptions<M>) => {
  const { workspace } = options;
  const currentEntitlement = planRateCard[workspace.planTier];
  const expiringCount = workspace.channels.filter((c) => c.health !== "connected").length;

  return h.div.class("space-y-4").children(
    PealTabs(h, {
      active: options.activeTab,
      ariaLabel: "Workspace settings tabs",
      items: [
        { id: "workspace", label: "Workspace" },
        {
          ...(expiringCount > 0 ? { badge: String(expiringCount) } : {}),
          id: "channels",
          label: "Channels",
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
                label: "Workspace name",
                onInput: options.onChangeWorkspaceName,
                value: workspace.name,
              }),
              h.div
                .class("flex flex-wrap items-center gap-2 text-xs text-neutral-600")
                .children(
                  PealBadge(h, { label: `Timezone: ${workspace.timezone}`, tone: "neutral" }),
                  PealBadge(h, { label: "English · USD", tone: "blue" }),
                ),
            ),
          ],
          title: "General workspace settings",
        }),
        PealCard(h, {
          action: [PealBadge(h, { label: "GDPR / Self-serve", tone: "danger" })],
          children: [
            h.div.class("space-y-3").children(
              h.p
                .class("text-xs leading-relaxed text-neutral-600")
                .children(
                  "Deleting your workspace permanently erases scheduled posts, OAuth vault tokens, PostHog analytics person profiles, and local offline browser cache with zero support tickets required.",
                ),
              options.erasureCompleted &&
                PealCallout(h, {
                  body: "Offline browser cache cleared and erasure event queued for PostHog and vault cleanup.",
                  title: "Workspace erasure initiated",
                  tone: "success",
                }),
              PealButton(h, {
                children: ["Erase workspace & delete account"],
                onPress: options.onEraseWorkspace,
                size: "sm",
                variant: "danger",
              }),
            ),
          ],
          title: "1-click self-serve account & workspace erasure",
        }),
      ),

    // Tab 2: Channels
    options.activeTab === "channels" &&
      h.div.class("space-y-4").children(
        PealCallout(h, {
          action: [
            PealButton(h, {
              children: ["Preview client /connect/:token link"],
              onPress: options.onOpenClientConnectLink,
              size: "sm",
              variant: "primary",
            }),
          ],
          body: `Share ${workspace.clientConnectLink} so agency clients connect channels via OAuth with zero password sharing.`,
          title: "Zero-password client OAuth connect link",
          tone: "info",
        }),
        h.div.class("grid grid-cols-1 gap-3 md:grid-cols-2").children(
          workspace.channels.map((channel) =>
            PealCard(h, {
              action: [
                PealBadge(h, {
                  label:
                    channel.health === "connected"
                      ? "Connected"
                      : `Expires in ${String(channel.expiresInDays ?? 0)}d`,
                  tone: channel.health === "connected" ? "success" : "yellow",
                }),
              ],
              children: [
                h.div.class("space-y-3").children(
                  h.p
                    .class("text-xs text-neutral-600")
                    .children(`${socialPlatformMeta[channel.platform].label} · ${channel.handle}`),
                  channel.platform === "x" &&
                    PealSwitch(h, {
                      checked: channel.xAnalyticsOptIn,
                      description:
                        "X analytics reads cost $0.005/call via X API — disabled by default to protect flat pricing.",
                      label: "Opt in to X post analytics sync",
                      name: `x-analytics-${channel.id}`,
                      onToggle: (enabled) => options.onToggleXAnalyticsOptIn(channel.id, enabled),
                    }),
                  channel.health !== "connected" &&
                    PealButton(h, {
                      children: ["Reconnect OAuth token"],
                      onPress: options.onReconnectChannel(channel.id),
                      size: "sm",
                      variant: "yellow",
                    }),
                ),
              ],
              key: channel.id,
              title: channel.name,
            }),
          ),
        ),
      ),

    // Tab 3: Team (3 roles: owner, editor, approver)
    options.activeTab === "team" &&
      PealCard(h, {
        action: [PealBadge(h, { label: "Zero per-seat surcharges", tone: "success" })],
        children: [
          h.div.class("divide-y divide-neutral-100").children(
            workspace.members.map((member) =>
              h.div
                .key(member.id)
                .class(
                  "flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0",
                )
                .children(
                  h.div.children(
                    h.p.class("text-sm font-medium text-neutral-950").children(member.name),
                    h.p.class("text-xs text-neutral-500").children(member.email),
                  ),
                  PealBadge(h, {
                    label: member.role.toUpperCase(),
                    tone: member.role === "owner" ? "blue" : "neutral",
                  }),
                ),
            ),
          ),
        ],
        description:
          "Exact 3-role RBAC: Owner (billing & ad approvals), Editor (draft & schedule), Approver (review sign-off)",
        title: "Workspace members",
      }),

    // Tab 4: API & MCP
    options.activeTab === "apiMcp" &&
      h.div.class("space-y-4").children(
        PealCard(h, {
          action: [PealBadge(h, { label: "Included on Free $0/mo", tone: "lavender" })],
          children: [
            h.div
              .class("space-y-3")
              .children(
                h.p
                  .class("text-xs text-neutral-600")
                  .children(
                    "Generated directly from @peal/domain via @alchemy.run/domain/Ai. Human-only ad approvals and destructive workspace operations are structurally excluded.",
                  ),
                h.pre
                  .class(
                    "overflow-x-auto rounded-lg bg-neutral-950 p-3.5 font-mono text-xs text-neutral-100",
                  )
                  .children(mcpSnippet),
              ),
          ],
          description: "Streamable HTTP · RFC 9728 OAuth 2.1 discovery",
          title: "Remote MCP server (Claude Desktop & Cursor)",
        }),
        PealCard(h, {
          children: [
            h.div.class("divide-y divide-neutral-100").children(
              workspace.apiKeys.map((apiKey) =>
                h.div
                  .key(apiKey.id)
                  .class(
                    "flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0",
                  )
                  .children(
                    h.div.children(
                      h.p.class("text-sm font-medium text-neutral-950").children(apiKey.name),
                      h.p
                        .class("font-mono text-xs text-neutral-500")
                        .children(`${apiKey.prefix}•••• · created ${apiKey.createdAt}`),
                    ),
                    h.div.class("flex flex-wrap gap-1").children(
                      apiKey.scopes.map((scope) =>
                        PealBadge(h, {
                          key: `${apiKey.id}-${scope}`,
                          label: scope,
                          tone: "blue",
                        }),
                      ),
                    ),
                  ),
              ),
            ),
          ],
          description:
            "Use PEAL_API_KEY with @peal-social/sdk (TypeScript), peal-social (Python), or @peal-social/cli",
          title: "Scoped API keys",
        }),
      ),

    // Tab 5: Webhooks
    options.activeTab === "webhooks" &&
      PealCard(h, {
        action: [PealBadge(h, { label: "Standard Webhooks HMAC-SHA256", tone: "blue" })],
        children: [
          h.div.class("divide-y divide-neutral-100").children(
            workspace.webhooks.map((hook) =>
              h.div
                .key(hook.id)
                .class("space-y-2 py-3 first:pt-0 last:pb-0")
                .children(
                  h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                    h.p.class("font-mono text-xs font-medium text-neutral-950").children(hook.url),
                    PealBadge(h, {
                      label: hook.active ? "Active" : "Paused",
                      tone: hook.active ? "success" : "neutral",
                    }),
                  ),
                  h.p.class("text-xs text-emerald-700").children(hook.lastDeliveryStatus),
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
        description: "Signed with webhook-id, webhook-timestamp, and webhook-signature headers",
        title: "Outbound webhook endpoints",
      }),

    // Tab 6: Billing (Flat USD pricing + 1-click self-serve cancel & card removal)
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
                    `flex flex-col justify-between rounded-xl border p-3.5 ${
                      isCurrent ? "border-[#415eee] bg-[#eef1fe]/50" : "border-neutral-200 bg-white"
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
                              .class("text-sm font-semibold capitalize text-neutral-950")
                              .children(tier),
                            h.span
                              .class("font-mono text-sm font-bold text-neutral-950")
                              .children(`${formatUsdCents(ent.monthlyPriceUsdCents)}/mo`),
                          ),
                        h.p.class("text-xs text-neutral-600").children(tierSummary(tier)),
                      ),
                    h.div.class("mt-3").children(
                      PealButton(h, {
                        children: [isCurrent ? "Current plan" : `Switch to ${tier}`],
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
          description:
            "Flat transparent USD pricing — zero per-channel cliffs, zero per-seat fees, AGPL-3.0 self-hosting always $0",
          title: "Plan tiers",
        }),
        PealCard(h, {
          children: [
            h.div.class("space-y-4").children(
              PealMeter(h, {
                key: "billing-x-allowance",
                label: "Included monthly standard X posts (link posts carry $0.20 X API surcharge)",
                max: currentEntitlement.includedMonthlyStandardXPosts ?? 1000,
                value: workspace.xPostsUsedThisMonth,
                valueText: `${String(workspace.xPostsUsedThisMonth)} / ${String(currentEntitlement.includedMonthlyStandardXPosts ?? "Unlimited")}`,
              }),
              h.div.class("flex flex-wrap gap-2").children(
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
          title: "X API margin & $0.20 link-post guardrail",
        }),
        PealCard(h, {
          children: [
            h.div.class("flex flex-wrap items-center justify-between gap-3").children(
              h.div
                .class("space-y-1")
                .children(
                  h.p
                    .class("text-sm font-medium text-neutral-950")
                    .children(
                      workspace.cardOnFile === null
                        ? "No payment method stored on file"
                        : `Payment method: ${workspace.cardOnFile}`,
                    ),
                  h.p
                    .class("text-xs text-neutral-500")
                    .children(
                      workspace.billingCancelled
                        ? "Subscription is set to cancel cleanly at period end — no retention hurdles."
                        : "Cancel or detach your card in 1 click anytime.",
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
                    children: ["1-click Cancel subscription"],
                    onPress: options.onCancelSubscription,
                    size: "sm",
                    variant: "danger",
                  }),
              ),
            ),
          ],
          title: "1-click self-serve cancellation & card removal",
        }),
      ),
  );
};
