import type { SocialPlatform } from "@peal/shared/Platforms";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import type { PlanTier, XBillingMode } from "@peal/shared/Pricing";
import {
  extraSocialAccounts,
  monthlyPlanUsdCents,
  planRateCard,
  xApiCostCents,
} from "@peal/shared/Pricing";
import type { PealSelectOption } from "@peal/ui/app";
import {
  cx,
  formatInteger,
  formatUsdCents,
  initialsOf,
  pealActionMenu,
  pealBadge,
  pealButton,
  pealCallout,
  pealCopyButton,
  pealCopyField,
  pealEmptyState,
  pealIcons,
  pealInput,
  pealPlatformAvatar,
  pealSegmented,
  pealSelect,
  pealSettingsGroup,
  pealSettingsGroupItem,
  pealSettingsGroupRow,
  pealSwitch,
  pealTable,
  pealTableRowClass,
  pealTextarea,
  pealToolbar,
  socialPlatformMeta,
} from "@peal/ui/app";
import * as Array from "effect/Array";
import type { Html } from "effect/ui/html";
import { isMemberRole, parseLogTimestampMs, xPostingLimitsOf } from "../../app/AppHelpers.ts";
import { formatAuditAction, formatAuditActor, isOpaqueId } from "../../app/AuditCopy.ts";
import { isLongList } from "../../app/ListWindow.ts";
import { supportedTimeZonesForSelect, formatDateTimeInZone } from "../../app/ScheduleTime.ts";
import type { SectionNoticeContent } from "../../app/views/SectionNotice.ts";
import type {
  ConnectionHealth,
  SampleAuditLog,
  SampleConnection,
  SampleTeamMember,
  SampleWorkspace,
} from "../../state/WorkspaceData.ts";
import { accountLimitOnPlan, activeConnections } from "../../state/WorkspaceData.ts";
import { isPlanKnown } from "../../state/WorkspaceSections.ts";
import { settingsDisclosure } from "./SettingsDisclosure.ts";
import { settingsSaveRow } from "./SettingsSaveRow.ts";

type ConnectionsHealthFilter = "all" | ConnectionHealth;
type ConnectionsPlatformFilter = "all" | SocialPlatform;
type AuditCategoryFilter = "all" | SampleAuditLog["category"];

const memberRoleLabels: Readonly<Record<SampleTeamMember["role"], string>> = {
  approver: "Approver",
  editor: "Editor",
  owner: "Owner",
};

const memberRoleOptions: readonly PealSelectOption[] = [
  { label: "Owner", value: "owner" },
  { label: "Editor", value: "editor" },
  { label: "Approver", value: "approver" },
];

const cloudTiers: readonly PlanTier[] = ["free", "pro", "agency", "scale"];

export const planDisplayName: Readonly<Record<PlanTier, string>> = {
  agency: "Agency",
  free: "Free",
  pro: "Pro",
  scale: "Scale",
  selfHosted: "Self-hosted",
};

const workspaceLogoPresets: readonly { readonly color: string; readonly label: string }[] = [
  { color: "bg-[#415eee]", label: "Peal Blue" },
  { color: "bg-[#9278f5]", label: "Lavender" },
  { color: "bg-[#18181b]", label: "Obsidian" },
  { color: "bg-emerald-600", label: "Emerald" },
  { color: "bg-amber-700", label: "Amber" },
];

const healthLabel: Readonly<Record<ConnectionHealth, string>> = {
  connected: "Connected",
  expiringSoon: "Expiring soon",
  reconnectRequired: "Reconnect required",
};

const isConnectionHealthFilter = (value: string): value is ConnectionsHealthFilter =>
  value === "all" ||
  value === "connected" ||
  value === "expiringSoon" ||
  value === "reconnectRequired";

const isPlatformFilter = (value: string): value is ConnectionsPlatformFilter =>
  value === "all" || allSocialPlatforms.some((platform) => platform === value);

const isAuditCategoryFilter = (value: string): value is AuditCategoryFilter =>
  value === "all" ||
  value === "ads" ||
  value === "auth" ||
  value === "keys" ||
  value === "connections" ||
  value === "workspace";

const connectionPlatformLabel = (connection: SampleConnection): string => {
  if (connection.platform === "linkedin") {
    if (connection.loginKind === "linkedinPage") {
      return "LinkedIn Page";
    }

    if (connection.loginKind === "linkedinProfile") {
      return "LinkedIn Profile";
    }
  }

  return socialPlatformMeta[connection.platform].label;
};

/** What to say about an account that isn't simply working. */
const connectionNotice = (
  connection: SampleConnection,
): { readonly label: string; readonly tone: "danger" | "neutral" | "yellow" } | null => {
  if (connection.paused === true) {
    return { label: "Paused", tone: "neutral" };
  }

  if (connection.health === "connected") {
    return null;
  }

  if (connection.health === "expiringSoon" && connection.expiresInDays !== null) {
    return { label: `Expires in ${String(connection.expiresInDays)}d`, tone: "yellow" };
  }

  return { label: "Reconnect required", tone: "danger" };
};

const xAllowanceFeature = (included: number | null): string => {
  if (included === 0) {
    return "X posts with your own X app";
  }

  return `${included === null ? "Unlimited" : formatInteger(included)} X posts / mo`;
};

const resolveXUsageSummary = (input: {
  readonly byoXAppConfigured: boolean | undefined;
  readonly effectiveTier: PlanTier;
  readonly isSelfHosted: boolean;
  readonly xBillingMode: XBillingMode;
  readonly xIncluded: number | null;
  readonly xPostsUsedThisMonth: number;
}) => {
  const usesOwnXApp = input.isSelfHosted || input.xBillingMode === "byoApp";
  const planHasNoXPosts = input.xIncluded === 0;
  // No limit (own X app) and no allowance (Free) both draw an empty bar; `0 / 0` would be `NaN%`.
  const xPct =
    usesOwnXApp || input.xIncluded === null || input.xIncluded === 0
      ? 0
      : Math.min(100, Math.round((input.xPostsUsedThisMonth / input.xIncluded) * 100));

  let xUsageCaption: string;
  if (usesOwnXApp || input.xIncluded === null) {
    xUsageCaption = "Unlimited with your own X app";
  } else if (planHasNoXPosts) {
    xUsageCaption = `Not included in ${planDisplayName[input.effectiveTier]}`;
  } else {
    xUsageCaption = `${String(Math.max(0, input.xIncluded - input.xPostsUsedThisMonth))} remaining of ${String(input.xIncluded)}`;
  }

  // The server only accepts `byoApp` once credentials are saved, so the form has to be
  // reachable before the workspace is in that mode.
  const showByoXAppSection =
    input.xBillingMode === "byoApp" || (!input.isSelfHosted && input.byoXAppConfigured !== true);

  return { planHasNoXPosts, showByoXAppSection, xPct, xUsageCaption };
};

const xModeLabel = (mode: XBillingMode): string => {
  if (mode === "includedAllowance") {
    return "Peal's";
  }

  return "Your own";
};

interface WorkspaceGeneralViewOptions<M> {
  readonly copiedFieldId: string | null;
  readonly erasureCompleted: boolean;
  readonly hostPrefix?: string;
  readonly isLiveMode?: boolean;
  readonly logoColorDraft: string;
  readonly nameDraft: string;
  readonly onChangeLogoColorDraft: (color: string) => M;
  readonly onChangeNameDraft: (name: string) => M;
  readonly onChangeSlugDraft: (slug: string) => M;
  readonly onChangeTimezoneDraft: (timezone: string) => M;
  readonly onCopyWorkspaceId: M;
  readonly onOpenDeleteWorkspaceModal: M;
  readonly onSaveWorkspaceIdentity: M;
  readonly onSaveWorkspaceTimezone: M;
  readonly slugDraft: string;
  readonly timezoneDraft: string;
  readonly workspace: SampleWorkspace;
}

/** `/:workspace/settings`: name, address, logo, time zone, ID, and deletion. */
export const workspaceGeneralSettingsView = <M>(
  h: Html.H<M>,
  options: WorkspaceGeneralViewOptions<M>,
) => {
  const { workspace } = options;
  const isLive = options.isLiveMode === true;
  const name = options.nameDraft.trim();
  const slug = options.slugDraft.trim().toLowerCase();
  const nameDirty = name.length > 0 && name !== workspace.name;
  const slugDirty = !isLive && slug.length > 0 && slug !== workspace.slug;
  const logoDirty = options.logoColorDraft !== workspace.logoColor;

  return h.div.class("space-y-8").children(
    pealSettingsGroup(h, {
      children: [
        pealSettingsGroupItem(h, {
          children: [
            pealInput(h, {
              hideLabel: true,
              id: "ws-general-name",
              label: "Workspace name",
              maxLength: 48,
              onInput: options.onChangeNameDraft,
              value: options.nameDraft,
            }),
          ],
          title: "Name",
        }),
        !isLive &&
          pealSettingsGroupItem(h, {
            children: [
              pealInput(h, {
                hideLabel: true,
                id: "ws-general-slug",
                label: "Workspace slug",
                maxLength: 48,
                onInput: options.onChangeSlugDraft,
                value: options.slugDraft,
              }),
            ],
            description: `${options.hostPrefix ?? "app.peal.social/"}${slug}`,
            title: "Slug",
          }),
        pealSettingsGroupItem(h, {
          children: [
            h.div
              .attrs({ "aria-label": "Logo color", role: "group" })
              .class("flex items-center gap-3")
              .children(
                workspaceLogoPresets.map((preset) => {
                  const selected = options.logoColorDraft === preset.color;

                  return h.button
                    .key(preset.label)
                    .attrs({
                      "aria-label": preset.label,
                      "aria-pressed": selected ? "true" : "false",
                      title: preset.label,
                      type: "button",
                    })
                    .class(
                      cx(
                        "transition-fg h-6 w-6 cursor-pointer rounded-md border border-ui-border-base shadow-borders-base focus-visible:outline-none focus-visible:shadow-borders-interactive-with-focus pointer-coarse:h-8 pointer-coarse:w-8",
                        preset.color,
                        selected &&
                          "shadow-borders-interactive-with-focus ring-2 ring-ui-border-interactive ring-offset-2 ring-offset-ui-bg-base",
                      ),
                    )
                    .on("click", options.onChangeLogoColorDraft(preset.color));
                }),
              ),
          ],
          layout: "inline",
          title: "Logo color",
        }),
        settingsSaveRow(h, {
          dirty: nameDirty || slugDirty || logoDirty,
          key: "ws-identity-save",
          onSave: options.onSaveWorkspaceIdentity,
        }),
        pealSettingsGroupItem(h, {
          children: [
            pealSelect(h, {
              hideLabel: true,
              id: "ws-general-tz",
              label: "Time zone",
              onChange: options.onChangeTimezoneDraft,
              options: supportedTimeZonesForSelect([workspace.timezone, options.timezoneDraft]).map(
                (tz) => ({ label: tz, value: tz }),
              ),
              value: options.timezoneDraft,
            }),
          ],
          description: "For the calendar, the queue, and daily totals",
          title: "Time zone",
        }),
        settingsSaveRow(h, {
          dirty: options.timezoneDraft !== workspace.timezone,
          key: "ws-timezone-save",
          onSave: options.onSaveWorkspaceTimezone,
        }),
        pealSettingsGroupItem(h, {
          children: [
            pealCopyField(h, {
              copied: options.copiedFieldId === "ws-id",
              hideLabel: true,
              id: "ws-general-id",
              label: "Workspace ID",
              onCopy: options.onCopyWorkspaceId,
              value: workspace.id,
            }),
          ],
          description: "For the API, the CLI, and MCP",
          title: "Workspace ID",
        }),
      ],
      key: "ws-general-group",
    }),
    pealSettingsGroup(h, {
      children: [
        options.erasureCompleted
          ? pealSettingsGroupItem(h, {
              description: "The workspace and its data are being erased.",
              title: "Deletion started",
            })
          : pealSettingsGroupItem(h, {
              children: [
                pealButton(h, {
                  children: ["Delete"],
                  ariaLabel: "Delete workspace",
                  onPress: options.onOpenDeleteWorkspaceModal,
                  size: "sm",
                  variant: "danger",
                }),
              ],
              description: "Deletes its posts, accounts, and analytics. This can't be undone.",
              layout: "inline",
              title: "Delete workspace",
            }),
      ],
      key: "ws-danger-group",
      title: "Danger zone",
    }),
  );
};

interface WorkspaceConnectionsViewOptions<M> {
  readonly copiedFieldId?: string | null;
  readonly healthFilter: ConnectionsHealthFilter;
  /** Shown instead of "No connections yet" when the connections haven't loaded. */
  readonly notice?: SectionNoticeContent<M>;
  readonly onChangeHealthFilter: (filter: ConnectionsHealthFilter) => M;
  readonly onChangePlatformFilter: (filter: ConnectionsPlatformFilter) => M;
  readonly onChangeSearch: (query: string) => M;
  readonly onClearFilters: M;
  readonly onCloseMenus: M;
  readonly onCopyConnectLink?: (linkId: string, url: string) => M;
  readonly onDisconnectConnection: (connectionId: string) => M;
  readonly onOpenAddConnectionModal: M;
  readonly onReconnectConnection: (connectionId: string) => M;
  readonly onRevokeConnectLink?: (connectLinkId: string) => M;
  readonly onToggleRowMenu: (rowId: string) => M;
  readonly onToggleXAnalyticsOptIn: (connectionId: string, enabled: boolean) => M;
  readonly onResumeConnections: (connectionIds: readonly string[]) => M;
  readonly onSeePlans: M;
  readonly openRowMenuId: string | null;
  readonly platformFilter: ConnectionsPlatformFilter;
  readonly searchQuery: string;
  readonly serverBillingEnabled?: boolean | null;
  readonly workspace: SampleWorkspace;
}

/** Explains why accounts are paused, or why this Free workspace can't use any. */
const accountLimitNotice = (input: {
  readonly activeCount: number;
  readonly limit: number | null;
  readonly pausedCount: number;
  readonly workspace: SampleWorkspace;
}): { readonly body: string; readonly title: string } | null => {
  const { activeCount, limit, pausedCount, workspace } = input;

  if (limit === 0) {
    return {
      body: "Only one of your Free workspaces can use social accounts. Choose a paid plan to use them here.",
      title: "You already have a Free workspace",
    };
  }

  if (pausedCount === 0) {
    return null;
  }

  const title = `${String(pausedCount)} ${pausedCount === 1 ? "account is" : "accounts are"} paused`;
  if (limit !== null) {
    return {
      body: `${planDisplayName[workspace.planTier]} covers ${String(limit)}. Paused accounts stay connected but don't publish. Upgrade to bring them back, or disconnect an active one to make room.`,
      title,
    };
  }

  if (!isPlanKnown(workspace)) {
    return { body: "They stay connected but don't publish.", title };
  }

  const extraCents =
    monthlyPlanUsdCents(workspace.planTier, activeCount + pausedCount) -
    monthlyPlanUsdCents(workspace.planTier, activeCount);

  return {
    body:
      extraCents > 0
        ? `They stay connected but don't publish. Resuming all of them adds ${formatUsdCents(extraCents)} a month.`
        : "They stay connected but don't publish. Your plan covers them, so you can resume them now.",
    title,
  };
};

const filterAndSortConnections = <M>(
  options: WorkspaceConnectionsViewOptions<M>,
): readonly SampleConnection[] => {
  const query = options.searchQuery.trim().toLowerCase();

  return options.workspace.connections
    .filter((connection) => {
      if (options.platformFilter !== "all" && connection.platform !== options.platformFilter) {
        return false;
      }

      if (options.healthFilter !== "all" && connection.health !== options.healthFilter) {
        return false;
      }

      if (query.length > 0) {
        const haystack = `${connection.name} ${connection.handle} ${connectionPlatformLabel(connection)}`;

        return haystack.toLowerCase().includes(query);
      }

      return true;
    })
    .toSorted((left, right) => left.name.localeCompare(right.name));
};

const renderConnectionsPausedCallout = <M>(
  h: Html.H<M>,
  options: WorkspaceConnectionsViewOptions<M>,
  {
    activeCount,
    canResumeAll,
    limit,
    paused,
  }: {
    readonly activeCount: number;
    readonly canResumeAll: boolean;
    readonly limit: number | null;
    readonly paused: readonly SampleConnection[];
  },
) => {
  const notice = accountLimitNotice({
    activeCount,
    limit,
    pausedCount: paused.length,
    workspace: options.workspace,
  });
  if (notice === null) {
    return false;
  }

  return pealCallout(h, {
    action: [
      canResumeAll && Array.isReadonlyArrayNonEmpty(paused)
        ? pealButton(h, {
            children: ["Resume all"],
            onPress: options.onResumeConnections(paused.map((connection) => connection.id)),
            size: "sm",
            variant: "primary",
          })
        : pealButton(h, {
            children: ["See plans"],
            onPress: options.onSeePlans,
            size: "sm",
            variant: "primary",
          }),
    ],
    body: notice.body,
    key: "account-limit-notice",
    title: notice.title,
    tone: "warning",
  });
};

const renderConnectionsToolbar = <M>(h: Html.H<M>, options: WorkspaceConnectionsViewOptions<M>) =>
  pealToolbar(h, {
    filters: [
      {
        id: "conn-platform-filter",
        label: "Network",
        onChange: (value) =>
          options.onChangePlatformFilter(isPlatformFilter(value) ? value : "all"),
        options: [
          { label: "All networks", value: "all" },
          ...allSocialPlatforms.map((platform) => ({
            label: socialPlatformMeta[platform].label,
            value: platform,
          })),
        ],
        value: options.platformFilter,
      },
      {
        id: "conn-health-filter",
        label: "Status",
        onChange: (value) =>
          options.onChangeHealthFilter(isConnectionHealthFilter(value) ? value : "all"),
        options: [
          { label: "All statuses", value: "all" },
          { label: healthLabel.connected, value: "connected" },
          { label: healthLabel.expiringSoon, value: "expiringSoon" },
          { label: healthLabel.reconnectRequired, value: "reconnectRequired" },
        ],
        value: options.healthFilter,
      },
    ],
    search: {
      label: "Search accounts",
      onChange: options.onChangeSearch,
      value: options.searchQuery,
    },
  });

interface XStatsMenuItem {
  readonly disabled: boolean;
  readonly label: string;
}

/** X charges for its stats, so they are off until someone turns them on for an account. */
const xStatsMenuItem = (connection: SampleConnection, unavailable: boolean): XStatsMenuItem => {
  if (connection.xAnalyticsOptIn) {
    return { disabled: false, label: "Stop collecting X stats" };
  }

  return unavailable
    ? { disabled: true, label: "X stats need a paid plan or your own X app" }
    : { disabled: false, label: "Collect X stats" };
};

const renderConnectionRow = <M>(
  h: Html.H<M>,
  options: WorkspaceConnectionsViewOptions<M>,
  connection: SampleConnection,
  viewState: { readonly canResume: boolean; readonly xStatsUnavailable: boolean },
) => {
  const notice = connectionNotice(connection);
  const xStats = xStatsMenuItem(connection, viewState.xStatsUnavailable);

  return pealSettingsGroupItem(h, {
    children: [
      notice !== null && pealBadge(h, notice),
      connection.paused === true &&
        viewState.canResume &&
        pealButton(h, {
          ariaLabel: `Resume ${connection.name}`,
          children: ["Resume"],
          onPress: options.onResumeConnections([connection.id]),
          size: "sm",
          variant: "secondary",
        }),
      connection.health !== "connected" &&
        pealButton(h, {
          ariaLabel: `Reconnect ${connection.name}`,
          children: ["Reconnect"],
          onPress: options.onReconnectConnection(connection.id),
          size: "sm",
          variant: "secondary",
        }),
      pealActionMenu(h, {
        ariaLabel: `Actions for ${connection.name}`,
        key: `connection-menu-${connection.id}`,
        items: [
          ...(connection.platform === "x"
            ? [
                {
                  disabled: xStats.disabled,
                  id: "x-stats",
                  label: xStats.label,
                  onSelect: options.onToggleXAnalyticsOptIn(
                    connection.id,
                    !connection.xAnalyticsOptIn,
                  ),
                },
              ]
            : []),
          {
            id: "reconnect",
            label: "Reconnect",
            onSelect: options.onReconnectConnection(connection.id),
          },
          {
            danger: true,
            id: "disconnect",
            label: "Disconnect",
            onSelect: options.onDisconnectConnection(connection.id),
          },
        ],
        onClose: options.onCloseMenus,
        onToggle: options.onToggleRowMenu(`conn-${connection.id}`),
        open: options.openRowMenuId === `conn-${connection.id}`,
      }),
    ],
    description: `${connectionPlatformLabel(connection)} · ${connection.handle}`,
    key: connection.id,
    layout: "inline",
    leading: [pealPlatformAvatar(h, { platform: connection.platform })],
    title: connection.name,
  });
};

const renderConnectionsListBody = <M>(
  h: Html.H<M>,
  options: WorkspaceConnectionsViewOptions<M>,
  sorted: readonly SampleConnection[],
  viewState: { readonly canResume: boolean; readonly xStatsUnavailable: boolean },
) => {
  if (Array.isReadonlyArrayEmpty(sorted)) {
    const isEmpty = options.workspace.connections.length === 0;
    if (isEmpty && options.notice !== undefined && options.notice !== null) {
      return options.notice;
    }

    return pealEmptyState(h, {
      action: [
        isEmpty
          ? pealButton(h, {
              children: ["Add connection"],
              onPress: options.onOpenAddConnectionModal,
              variant: "secondary",
            })
          : pealButton(h, {
              children: ["Clear filters"],
              onPress: options.onClearFilters,
              variant: "secondary",
            }),
      ],
      ...(isEmpty ? { description: "Connect the accounts you want to publish to." } : {}),
      icon: pealIcons.link2,
      title: isEmpty ? "No connections yet" : "No matching connections",
    });
  }

  return pealSettingsGroup(h, {
    children: sorted.map((connection) => renderConnectionRow(h, options, connection, viewState)),
    key: "connections-group",
  });
};

const renderConnectLinksCard = <M>(h: Html.H<M>, options: WorkspaceConnectionsViewOptions<M>) => {
  const { workspace } = options;
  const connectLinks = workspace.connectLinks ?? [];
  if (connectLinks.length === 0) {
    return false;
  }

  return pealSettingsGroup(h, {
    children: connectLinks.map((link) => {
      const copyUrl =
        connectLinks.length === 1 && workspace.clientConnectLink.trim().length > 0
          ? workspace.clientConnectLink
          : null;

      return pealSettingsGroupItem(h, {
        children: [
          h.div.class("flex flex-wrap items-center gap-2").children(
            copyUrl !== null &&
              options.onCopyConnectLink !== undefined &&
              pealCopyButton(h, {
                ariaLabel: `Copy connect link for ${link.label}`,
                copied: options.copiedFieldId === `connect-link-${link.id}`,
                onCopy: options.onCopyConnectLink(link.id, copyUrl),
              }),
            options.onRevokeConnectLink !== undefined &&
              pealButton(h, {
                children: ["Revoke"],
                onPress: options.onRevokeConnectLink(link.id),
                size: "sm",
                variant: "secondary",
              }),
          ),
        ],
        description: `Used ${String(link.uses)} of ${String(link.maxUses)} times · Expires ${link.expiresAtLabel}`,
        key: `connect-link-${link.id}`,
        layout: "inline",
        title: link.label,
      });
    }),
    key: "active-connect-links-group",
    title: "Client links",
  });
};

/** `/:workspace/settings/connections`: the connected social accounts, and links for clients. */
export const workspaceConnectionsSettingsView = <M>(
  h: Html.H<M>,
  options: WorkspaceConnectionsViewOptions<M>,
) => {
  const { workspace } = options;
  // Reading X stats costs money, so it needs a plan with X posts or the workspace's own X app.
  const xStatsUnavailable = xPostingLimitsOf(
    workspace,
    options.serverBillingEnabled,
  ).postsUnavailable;
  const sorted = filterAndSortConnections(options);
  const paused = workspace.connections.filter((connection) => connection.paused === true);
  const activeCount = activeConnections(workspace).length;
  const planKnown = isPlanKnown(workspace);
  const limit = planKnown ? accountLimitOnPlan(workspace, workspace.planTier) : null;
  const canResume = limit === null || activeCount < limit;
  // Resuming can add to the bill, so "Resume all" waits for a plan that says by how much.
  const canResumeAll = planKnown && (limit === null || workspace.connections.length <= limit);

  return h.div.class("space-y-8").children(
    renderConnectionsPausedCallout(h, options, { activeCount, canResumeAll, limit, paused }),
    isLongList(workspace.connections.length) && renderConnectionsToolbar(h, options),
    renderConnectionsListBody(h, options, sorted, {
      canResume,
      xStatsUnavailable,
    }),
    renderConnectLinksCard(h, options),
    workspace.connections.some((connection) => connection.platform === "youtube") &&
      h.p.class("txt-small text-ui-fg-subtle").children(
        "You can also end Peal's access to YouTube in your ",
        h.a
          .attrs({
            href: "https://myaccount.google.com/permissions",
            rel: "noopener noreferrer",
            target: "_blank",
          })
          .class("transition-fg underline underline-offset-4 hover:text-ui-fg-base")
          .children("Google permissions"),
        ".",
      ),
  );
};

interface WorkspaceMembersViewOptions<M> {
  readonly copiedFieldId?: string | null;
  /** Shown instead of "No members yet" when the members haven't loaded. */
  readonly notice?: SectionNoticeContent<M>;
  readonly onChangeSearch: (query: string) => M;
  readonly onClearFilters: M;
  readonly onCloseMenus: M;
  readonly onCopyInviteLink: (invitationId: string, email: string) => M;
  readonly onOpenInviteModal: M;
  readonly onRemoveMember: (memberId: string) => M;
  readonly onRevokeInvitation: (invitationId: string) => M;
  readonly onToggleRowMenu: (rowId: string) => M;
  readonly onUpdateMemberRole: (memberId: string, role: SampleTeamMember["role"]) => M;
  readonly openRowMenuId: string | null;
  readonly searchQuery: string;
  readonly workspace: SampleWorkspace;
}

const MEMBERS_GRID_CLASS = "md:grid-cols-[minmax(0,1fr)_9rem_2rem]";

const renderPersonAvatar = <M>(h: Html.H<M>, name: string) =>
  h.span
    .attr("aria-hidden", "true")
    .class(
      "flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-ui-border-base bg-ui-bg-subtle txt-compact-xsmall-plus text-ui-fg-base",
    )
    .children(initialsOf(name));

const renderMemberRow = <M>(
  h: Html.H<M>,
  options: WorkspaceMembersViewOptions<M>,
  member: SampleTeamMember,
  isSoleOwner: boolean,
) =>
  h.div
    .key(member.id)
    .class(pealTableRowClass(MEMBERS_GRID_CLASS))
    .children(
      h.div
        .class("flex min-w-0 items-center gap-3 max-md:w-full")
        .children(
          renderPersonAvatar(h, member.name),
          h.div
            .class("min-w-0")
            .children(
              h.p.class("txt-compact-small-plus truncate text-ui-fg-base").children(member.name),
              h.p.class("txt-compact-small truncate text-ui-fg-subtle").children(member.email),
            ),
        ),
      isSoleOwner
        ? h.span
            .attr("title", "A workspace needs at least one owner")
            .class("txt-compact-small text-ui-fg-subtle")
            .children(memberRoleLabels[member.role])
        : pealSelect(h, {
            hideLabel: true,
            id: `member-role-${member.id}`,
            label: `Role for ${member.name}`,
            onChange: (value) =>
              options.onUpdateMemberRole(member.id, isMemberRole(value) ? value : member.role),
            options: memberRoleOptions,
            size: "sm",
            value: member.role,
          }),
      h.div.class("flex justify-end max-md:ml-auto").children(
        !isSoleOwner &&
          pealActionMenu(h, {
            ariaLabel: `Actions for ${member.name}`,
            key: `member-menu-${member.id}`,
            items: [
              {
                danger: true,
                id: "remove",
                label: "Remove member",
                onSelect: options.onRemoveMember(member.id),
              },
            ],
            onClose: options.onCloseMenus,
            onToggle: options.onToggleRowMenu(`member-${member.id}`),
            open: options.openRowMenuId === `member-${member.id}`,
          }),
      ),
    );

/** `/:workspace/settings/members`: who is in the workspace, then the invitations still open. */
export const workspaceMembersSettingsView = <M>(
  h: Html.H<M>,
  options: WorkspaceMembersViewOptions<M>,
) => {
  const { workspace } = options;
  const query = options.searchQuery.trim().toLowerCase();
  const ownerCount = workspace.members.filter((member) => member.role === "owner").length;
  const members = workspace.members
    .filter((member) => `${member.name} ${member.email}`.toLowerCase().includes(query))
    .toSorted((left, right) => left.name.localeCompare(right.name));

  return h.div.class("space-y-8").children(
    isLongList(workspace.members.length) &&
      pealToolbar(h, {
        search: {
          label: "Search members",
          onChange: options.onChangeSearch,
          value: options.searchQuery,
        },
      }),
    Array.match(members, {
      onEmpty: () =>
        options.notice ??
        pealEmptyState(h, {
          action: [
            workspace.members.length > 0
              ? pealButton(h, {
                  children: ["Clear search"],
                  onPress: options.onClearFilters,
                  variant: "secondary",
                })
              : pealButton(h, {
                  children: ["Invite member"],
                  onPress: options.onOpenInviteModal,
                  variant: "secondary",
                }),
          ],
          icon: pealIcons.users,
          title: workspace.members.length > 0 ? "No matching members" : "No members yet",
        }),
      onNonEmpty: () =>
        pealTable(h, {
          children: members.map((member) =>
            renderMemberRow(h, options, member, member.role === "owner" && ownerCount <= 1),
          ),
          columns: [{ label: "Name" }, { label: "Role" }, { label: "" }],
          gridClassName: MEMBERS_GRID_CLASS,
        }),
    }),
    workspace.invitations.length > 0 &&
      pealSettingsGroup(h, {
        children: workspace.invitations.map((invite) =>
          pealSettingsGroupItem(h, {
            children: [
              pealCopyButton(h, {
                ariaLabel: `Copy invite link for ${invite.email}`,
                copied: options.copiedFieldId === `invite-${invite.id}`,
                onCopy: options.onCopyInviteLink(invite.id, invite.email),
              }),
              pealButton(h, {
                ariaLabel: `Revoke invitation for ${invite.email}`,
                children: ["Revoke"],
                onPress: options.onRevokeInvitation(invite.id),
                size: "sm",
                variant: "secondary",
              }),
            ],
            description: `${memberRoleLabels[invite.role]} · ${invite.validity}`,
            key: invite.id,
            layout: "inline",
            title: invite.email,
          }),
        ),
        key: "invitations-group",
        title: "Invitations",
      }),
  );
};

interface WorkspaceBillingViewOptions<M> {
  readonly byoXClientIdDraft?: string;
  readonly byoXClientSecretDraft?: string;
  readonly byoXConnectionsOnOtherClient?: number;
  readonly onChangeByoXClientId?: (value: string) => M;
  readonly onChangeByoXClientSecret?: (value: string) => M;
  readonly onChangePlanTier: (tier: PlanTier) => M;
  readonly onChangeXBillingMode: (mode: XBillingMode) => M;
  readonly onOpenBillingPortal?: M;
  readonly onOpenCancelPlanModal: M;
  readonly onOpenConnectionsSettings?: M;
  readonly onOpenWithdrawModal?: M;
  readonly onRemoveByoXApp?: M;
  readonly onRemovePaymentMethod: M;
  readonly onSaveByoXApp?: M;
  readonly serverBillingEnabled?: boolean | null;
  readonly workspace: SampleWorkspace;
}

const byoXReconnectBannerCopy = (count: number) => ({
  body:
    count === 1
      ? "1 existing X account was connected with a different X app. Reconnect it in Settings → Connections so publishing uses your workspace's own X app."
      : `${String(count)} existing X accounts were connected with a different X app. Reconnect them in Settings → Connections so publishing uses your workspace's own X app.`,
  title:
    count === 1
      ? "Reconnect 1 existing X account"
      : `Reconnect ${String(count)} existing X accounts`,
});

const renderByoXReconnectNotice = <M>(
  h: Html.H<M>,
  options: {
    readonly configured: boolean;
    readonly hasConnectedXAccounts: boolean;
    readonly onOpenConnectionsSettings?: M;
    readonly otherClientCount: number;
  },
) => {
  if (options.configured && options.otherClientCount > 0) {
    const reconnectCopy = byoXReconnectBannerCopy(options.otherClientCount);

    return pealCallout(h, {
      ...(options.onOpenConnectionsSettings !== undefined
        ? {
            action: [
              pealButton(h, {
                children: ["Open Connections"],
                onPress: options.onOpenConnectionsSettings,
                size: "sm",
                variant: "secondary",
              }),
            ],
          }
        : {}),
      body: reconnectCopy.body,
      key: "byo-x-reconnect-other-client",
      title: reconnectCopy.title,
      tone: "warning",
    });
  }

  if (!options.configured && options.hasConnectedXAccounts) {
    return pealCallout(h, {
      body: "They stay on Peal's X app until you reconnect them in Connections.",
      key: "byo-x-existing-connections-info",
      title: "Your X accounts need reconnecting after this",
      tone: "info",
    });
  }

  return null;
};

const renderByoXChangeWarning = <M>(
  h: Html.H<M>,
  {
    configured,
    isChangingClientId,
  }: { readonly configured: boolean; readonly isChangingClientId: boolean },
) => {
  if (!configured) {
    return null;
  }

  return pealCallout(h, {
    body: isChangingClientId
      ? "Your X accounts stop publishing until you reconnect them in Connections. A new secret with the same client ID changes nothing for them."
      : "If you change the client ID or remove the app, reconnect your X accounts in Connections. A new secret changes nothing for them.",
    key: "byo-x-change-remove-warning",
    title: isChangingClientId
      ? "Changing the Client ID requires reconnecting X accounts"
      : "Changing the Client ID or removing this app requires reconnecting X accounts",
    tone: "warning",
  });
};

const renderByoXCredentialForm = <M>(
  h: Html.H<M>,
  options: {
    readonly clientIdValue: string;
    readonly clientSecretValue: string;
    readonly configured: boolean;
    readonly isChangingClientId: boolean;
    readonly onChangeClientId: (value: string) => M;
    readonly onChangeClientSecret: (value: string) => M;
    readonly onRemove?: M;
    readonly onSave: M;
  },
) => {
  const canSave =
    options.clientIdValue.trim().length >= 4 && options.clientSecretValue.trim().length >= 8;

  return h.div.class("space-y-4").children(
    renderByoXChangeWarning(h, {
      configured: options.configured,
      isChangingClientId: options.isChangingClientId,
    }),
    h.div.class("grid grid-cols-1 gap-4 sm:grid-cols-2").children(
      pealInput(h, {
        id: "byo-x-client-id",
        label: "X OAuth 2.0 Client ID",
        onInput: options.onChangeClientId,
        value: options.clientIdValue,
      }),
      pealInput(h, {
        autocomplete: "off",
        id: "byo-x-client-secret",
        label: "X OAuth 2.0 Client Secret",
        onInput: options.onChangeClientSecret,
        placeholder: "••••••••••••••••",
        type: "password",
        value: options.clientSecretValue,
      }),
    ),
    h.div.class("flex flex-wrap items-center justify-end gap-2").children(
      options.configured &&
        options.onRemove !== undefined &&
        pealButton(h, {
          children: ["Remove X app"],
          onPress: options.onRemove,
          size: "sm",
          variant: "ghost",
        }),
      pealButton(h, {
        children: ["Save X app"],
        disabled: !canSave,
        onPress: options.onSave,
        size: "sm",
        variant: "primary",
      }),
    ),
  );
};

const renderByoXAppSection = <M>(h: Html.H<M>, options: WorkspaceBillingViewOptions<M>) => {
  const { workspace } = options;
  const configured = workspace.byoXAppConfigured === true;
  const existingClientId = (workspace.byoXAppClientId ?? "").trim();
  const clientIdValue = options.byoXClientIdDraft ?? workspace.byoXAppClientId ?? "";
  const isChangingClientId =
    configured &&
    existingClientId.length > 0 &&
    clientIdValue.trim().length > 0 &&
    clientIdValue.trim() !== existingClientId;
  const formAvailable =
    options.onChangeByoXClientId !== undefined &&
    options.onChangeByoXClientSecret !== undefined &&
    options.onSaveByoXApp !== undefined;

  return settingsDisclosure(h, {
    children: [
      h.p
        .class("txt-small max-w-prose text-ui-fg-subtle")
        .children(
          "Posts go out through your X developer account, with links and without a Peal limit. X bills you directly.",
        ),
      renderByoXReconnectNotice(h, {
        configured,
        hasConnectedXAccounts: workspace.connections.some(
          (connection) => connection.platform === "x",
        ),
        ...(options.onOpenConnectionsSettings !== undefined
          ? { onOpenConnectionsSettings: options.onOpenConnectionsSettings }
          : {}),
        otherClientCount: Math.max(0, options.byoXConnectionsOnOtherClient ?? 0),
      }),
      formAvailable &&
        renderByoXCredentialForm(h, {
          clientIdValue,
          clientSecretValue: options.byoXClientSecretDraft ?? "",
          configured,
          isChangingClientId,
          onChangeClientId: options.onChangeByoXClientId,
          onChangeClientSecret: options.onChangeByoXClientSecret,
          ...(options.onRemoveByoXApp !== undefined ? { onRemove: options.onRemoveByoXApp } : {}),
          onSave: options.onSaveByoXApp,
        }),
    ],
    key: "byo-x-disclosure",
    open:
      workspace.xBillingMode === "byoApp" ||
      clientIdValue !== existingClientId ||
      (options.byoXClientSecretDraft ?? "").length > 0,
    title: configured ? `Your X app (${existingClientId})` : "Set up your own X app",
  });
};

const usageBarFillClass = (percent: number): string => {
  if (percent >= 100) {
    return "bg-red-500";
  }

  if (percent >= 80) {
    return "bg-amber-500";
  }

  return "bg-ui-bg-interactive";
};

const renderUsageStat = <M>(
  h: Html.H<M>,
  stat: {
    readonly caption: string;
    readonly label: string;
    readonly percent: number;
    readonly value: string;
  },
) =>
  h.div
    .class("txt-small")
    .children(
      h.p.class("txt-compact-small text-ui-fg-subtle").children(stat.label),
      h.p
        .class("mt-1 text-2xl font-medium tracking-tight tabular-nums text-ui-fg-base")
        .children(stat.value),
      h.div
        .class("mt-3 h-1.5 w-full overflow-hidden rounded-full bg-ui-bg-switch-off")
        .children(
          h.div
            .attr("style", `width:${String(stat.percent)}%`)
            .class(cx("transition-fg h-full rounded-full", usageBarFillClass(stat.percent))),
        ),
      h.p.class("mt-2 txt-compact-xsmall tabular-nums text-ui-fg-muted").children(stat.caption),
    );

const accountAllowanceFeature = (tier: PlanTier): string => {
  const { extraSocialAccountUsdCents, includedSocialAccounts } = planRateCard[tier];
  if (includedSocialAccounts === null) {
    return "Unlimited social accounts";
  }

  return extraSocialAccountUsdCents === null
    ? `${String(includedSocialAccounts)} social accounts`
    : `${String(includedSocialAccounts)} social accounts, then ${formatUsdCents(extraSocialAccountUsdCents)} each`;
};

const accountUsageCaption = (tier: PlanTier, connectedAccounts: number): string => {
  const { extraSocialAccountUsdCents, includedSocialAccounts } = planRateCard[tier];
  if (includedSocialAccounts === null) {
    return "Unlimited connected accounts";
  }

  const extraAccounts = extraSocialAccounts(tier, connectedAccounts);
  if (extraAccounts > 0 && extraSocialAccountUsdCents !== null) {
    return `${String(includedSocialAccounts)} included, ${String(extraAccounts)} extra for ${formatUsdCents(extraAccounts * extraSocialAccountUsdCents)}/mo`;
  }

  const remaining = `${String(Math.max(0, includedSocialAccounts - connectedAccounts))} remaining of ${String(includedSocialAccounts)}`;

  return extraSocialAccountUsdCents === null
    ? remaining
    : `${remaining}, then ${formatUsdCents(extraSocialAccountUsdCents)}/mo each`;
};

interface BillingPlanSummary {
  readonly effectiveTier: PlanTier;
  readonly isSelfHosted: boolean;
  readonly planHasNoXPosts: boolean;
  readonly showByoXAppSection: boolean;
  readonly xPct: number;
  readonly xUsageCaption: string;
}

const renderOverdueCallout = <M>(
  h: Html.H<M>,
  options: WorkspaceBillingViewOptions<M>,
  effectiveTier: PlanTier,
) =>
  pealCallout(h, {
    action: [
      options.onOpenBillingPortal !== undefined &&
        pealButton(h, {
          children: ["Update payment"],
          onPress: options.onOpenBillingPortal,
          size: "sm",
          variant: "primary",
        }),
    ],
    body: `Stripe will try again. Check your card to keep the ${planDisplayName[effectiveTier]} plan.`,
    key: "billing-overdue",
    title: "Your last payment didn't go through",
    tone: "warning",
  });

const renderBillingUsageGroup = <M>(
  h: Html.H<M>,
  options: WorkspaceBillingViewOptions<M>,
  plan: BillingPlanSummary,
) => {
  const { workspace } = options;
  const { effectiveTier, isSelfHosted, xPct, xUsageCaption } = plan;
  const current = planRateCard[effectiveTier];
  const connectedAccounts = activeConnections(workspace).length;
  const accountsPct =
    current.includedSocialAccounts === null
      ? 0
      : Math.min(100, Math.round((connectedAccounts / current.includedSocialAccounts) * 100));
  const price = `${formatUsdCents(monthlyPlanUsdCents(effectiveTier, connectedAccounts))}/mo`;

  return pealSettingsGroup(h, {
    children: [
      pealSettingsGroupRow(h, {
        children: [
          h.div.class("grid grid-cols-1 gap-x-12 gap-y-6 sm:grid-cols-2").children(
            renderUsageStat(h, {
              caption:
                accountLimitOnPlan(workspace, effectiveTier) === 0
                  ? "Your other Free workspace uses the Free accounts"
                  : accountUsageCaption(effectiveTier, connectedAccounts),
              label: "Accounts",
              percent: accountsPct,
              value: String(connectedAccounts),
            }),
            renderUsageStat(h, {
              caption: xUsageCaption,
              label: "X posts this month",
              percent: xPct,
              value: String(workspace.xPostsUsedThisMonth),
            }),
          ),
        ],
      }),
    ],
    description: isSelfHosted
      ? "Billing is disabled on this self-hosted Peal instance."
      : `${price}${workspace.billingCancelled ? ". Ends with the current billing period." : ""}`,
    key: "billing-usage-group",
    title: isSelfHosted ? "Self-hosted · $0" : `${planDisplayName[effectiveTier]} plan`,
  });
};

const renderBillingTerms = <M>(h: Html.H<M>) =>
  h.p.class("txt-xsmall max-w-prose text-ui-fg-muted").children(
    "Paid plans are billed monthly in USD (excl. tax). Sold through Link, LLC (merchant of record), which adds applicable sales tax or VAT at checkout. Consumers keep a 14-day right of withdrawal and free consumer mediation. See our ",
    h.a
      .attrs({
        href: "https://peal.social/legal/terms-of-service",
        rel: "noopener noreferrer",
        target: "_blank",
      })
      .class("transition-fg underline underline-offset-4 hover:text-ui-fg-base")
      .children("Terms of Service"),
    ", ",
    h.a
      .attrs({
        href: "https://peal.social/legal/privacy-policy",
        rel: "noopener noreferrer",
        target: "_blank",
      })
      .class("transition-fg underline underline-offset-4 hover:text-ui-fg-base")
      .children("Privacy Policy"),
    ", ",
    h.a
      .attrs({
        href: "https://peal.social/legal/legal-notice",
        rel: "noopener noreferrer",
        target: "_blank",
      })
      .class("transition-fg underline underline-offset-4 hover:text-ui-fg-base")
      .children("Legal Notice"),
    ", and ",
    h.a
      .attrs({
        href: "https://link.com/terms",
        rel: "noopener noreferrer",
        target: "_blank",
      })
      .class("transition-fg underline underline-offset-4 hover:text-ui-fg-base")
      .children("Link Buyer Terms"),
    ".",
  );

const renderBillingPlans = <M>(h: Html.H<M>, options: WorkspaceBillingViewOptions<M>) => {
  const { workspace } = options;

  return h.div.class("space-y-3").children(
    pealSettingsGroup(h, {
      children: cloudTiers.map((tier) => {
        const ent = planRateCard[tier];
        const isCurrent = workspace.planTier === tier;

        return pealSettingsGroupItem(h, {
          children: [
            h.span
              .class("txt-compact-small tabular-nums text-ui-fg-subtle")
              .children(
                `${formatUsdCents(ent.monthlyPriceUsdCents)}/mo${ent.monthlyPriceUsdCents > 0 ? " excl. tax" : ""}`,
              ),
            pealButton(h, {
              children: [isCurrent ? "Current plan" : `Switch to ${planDisplayName[tier]}`],
              className: "w-32",
              disabled: isCurrent,
              onPress: options.onChangePlanTier(tier),
              size: "sm",
              variant: "secondary",
            }),
          ],
          description: [
            accountAllowanceFeature(tier),
            xAllowanceFeature(ent.includedMonthlyStandardXPosts),
            ...(tier === "free" ? ["1 Free workspace per person"] : []),
          ].join(" · "),
          key: `plan-${tier}`,
          layout: "inline",
          title: planDisplayName[tier],
        });
      }),
      description: "Every plan has every feature and any number of members.",
      key: "billing-plans-group",
      title: "Plans",
    }),
    options.serverBillingEnabled === true && renderBillingTerms(h),
  );
};

const renderXPostsGroup = <M>(
  h: Html.H<M>,
  options: WorkspaceBillingViewOptions<M>,
  plan: BillingPlanSummary,
) => {
  const { workspace } = options;
  const { effectiveTier, planHasNoXPosts, showByoXAppSection } = plan;

  return pealSettingsGroup(h, {
    children: [
      pealSettingsGroupItem(h, {
        children: [
          pealSegmented(h, {
            ariaLabel: "How this workspace pays for X posts",
            items: (["includedAllowance", "byoApp"] as const).map((mode) => ({
              children: [xModeLabel(mode)],
              id: mode,
            })),
            onSelect: options.onChangeXBillingMode,
            value: workspace.xBillingMode === "byoApp" ? "byoApp" : "includedAllowance",
          }),
        ],
        description: planHasNoXPosts
          ? `${planDisplayName[effectiveTier]} doesn't include X posts. Upgrade, or use your own X app.`
          : `Posts through Peal's X app can't have links, because X charges ${formatUsdCents(xApiCostCents.linkPost, { showZeroDecimals: true })} for each one.`,
        layout: "inline",
        title: "X app",
      }),
      showByoXAppSection && renderByoXAppSection(h, options),
    ],
    key: "billing-x-mode-group",
    title: "X posts",
  });
};

const renderPaymentGroup = <M>(h: Html.H<M>, options: WorkspaceBillingViewOptions<M>) => {
  const { workspace } = options;

  return pealSettingsGroup(h, {
    children: [
      pealSettingsGroupItem(h, {
        children: [
          workspace.cardOnFile !== null &&
            pealButton(h, {
              children: ["Remove card"],
              onPress: options.onRemovePaymentMethod,
              size: "sm",
              variant: "ghost",
            }),
          options.onOpenBillingPortal !== undefined &&
            workspace.cardOnFile !== null &&
            pealButton(h, {
              children: ["Manage in Stripe"],
              onPress: options.onOpenBillingPortal,
              size: "sm",
              variant: "secondary",
            }),
        ],
        key: "billing-card",
        layout: "inline",
        title: workspace.cardOnFile ?? "No payment method",
      }),
      ...workspace.invoices.map((invoice) =>
        pealSettingsGroupItem(h, {
          children: [
            h.span
              .class("txt-compact-small-plus tabular-nums text-ui-fg-base")
              .children(formatUsdCents(invoice.amountCents)),
          ],
          description: invoice.status === "paid" ? invoice.date : `${invoice.date} · Upcoming`,
          key: invoice.id,
          layout: "inline",
          title: invoice.period,
        }),
      ),
    ],
    key: "billing-payment-group",
    title: "Payment",
  });
};

const renderEndPlanGroup = <M>(h: Html.H<M>, options: WorkspaceBillingViewOptions<M>) => {
  const { workspace } = options;

  return pealSettingsGroup(h, {
    children: [
      !workspace.billingCancelled &&
        pealSettingsGroupItem(h, {
          children: [
            pealButton(h, {
              children: ["Cancel plan"],
              onPress: options.onOpenCancelPlanModal,
              size: "sm",
              variant: "secondary",
            }),
          ],
          description: "Your plan runs to the end of the period you paid for.",
          key: "billing-cancel",
          layout: "inline",
          title: "Cancel plan",
        }),
      options.onOpenWithdrawModal !== undefined &&
        pealSettingsGroupItem(h, {
          ...(workspace.boughtAsBusiness === true
            ? {}
            : {
                children: [
                  pealButton(h, {
                    children: ["Withdraw from contract here"],
                    onPress: options.onOpenWithdrawModal,
                    size: "sm",
                    variant: "secondary",
                  }),
                ],
              }),
          description:
            workspace.boughtAsBusiness === true
              ? "This right is for consumers. You gave a business tax ID when you subscribed, so it doesn't apply to this plan. If you bought it as a consumer, email legal@peal.social."
              : "Consumers can withdraw within 14 days of subscribing for an immediate end and full refund with no fee (French Consumer Code, Art. L221-18 & L221-21).",
          key: "billing-withdraw",
          layout: "inline",
          title: "14-day right of withdrawal",
        }),
    ],
    key: "billing-end-group",
    title: "End your plan",
  });
};

/** `/:workspace/settings/billing`: usage, plans, the X app, payment, and ways to leave. */
export const workspaceBillingSettingsView = <M>(
  h: Html.H<M>,
  options: WorkspaceBillingViewOptions<M>,
) => {
  const { workspace } = options;
  const isSelfHosted =
    options.serverBillingEnabled === false || workspace.planTier === "selfHosted";
  const effectiveTier: PlanTier = isSelfHosted ? "selfHosted" : workspace.planTier;
  const xUsage = resolveXUsageSummary({
    byoXAppConfigured: workspace.byoXAppConfigured,
    effectiveTier,
    isSelfHosted,
    xBillingMode: workspace.xBillingMode,
    xIncluded: planRateCard[effectiveTier].includedMonthlyStandardXPosts,
    xPostsUsedThisMonth: workspace.xPostsUsedThisMonth,
  });

  const plan: BillingPlanSummary = { effectiveTier, isSelfHosted, ...xUsage };

  return h.div.class("space-y-8").children(
    !isSelfHosted &&
      workspace.billingOverdue === true &&
      renderOverdueCallout(h, options, effectiveTier),

    renderBillingUsageGroup(h, options, plan),

    !isSelfHosted && renderBillingPlans(h, options),

    (!isSelfHosted || plan.showByoXAppSection) && renderXPostsGroup(h, options, plan),

    !isSelfHosted && renderPaymentGroup(h, options),

    !isSelfHosted && workspace.planTier !== "free" && renderEndPlanGroup(h, options),
  );
};

interface WorkspaceSecurityViewOptions<M> {
  readonly auditCategory: AuditCategoryFilter;
  readonly auditSearch: string;
  readonly copiedFieldId: string | null;
  readonly onChangeAuditCategory: (category: AuditCategoryFilter) => M;
  readonly onChangeAuditSearch: (query: string) => M;
  readonly onChangeSamlCertificateDraft?: (cert: string) => M;
  readonly onChangeSamlDomainDraft?: (domain: string) => M;
  readonly onChangeSamlEntryPointDraft?: (url: string) => M;
  readonly onChangeSamlIssuerDraft?: (issuer: string) => M;
  readonly onChangeSamlMetadataUrlDraft: (url: string) => M;
  readonly onClearAuditFilters: M;
  readonly onCopySecurityValue: (copied: {
    readonly fieldId: string;
    readonly label: string;
    readonly value: string;
  }) => M;
  readonly onRotateScimToken: M;
  readonly onSaveSamlConfig: M;
  readonly onToggleSamlEnabled: (enabled: boolean) => M;
  readonly onToggleScimEnabled: (enabled: boolean) => M;
  readonly onVerifySamlDomain?: M;
  readonly samlCertificateDraft?: string;
  readonly samlDomainDraft?: string;
  readonly samlEntryPointDraft?: string;
  readonly samlIssuerDraft?: string;
  readonly samlMetadataUrlDraft: string;
  readonly samlVerifyingDomain?: boolean;
  readonly workspace: SampleWorkspace;
}

const AUDIT_GRID_CLASS = "md:grid-cols-[minmax(0,1fr)_11rem_12rem]";

interface SamlSettings {
  readonly certificate: string;
  readonly domain: string;
  readonly entryPoint: string;
  readonly issuer: string;
}

const isSamlDirty = <M>(
  options: WorkspaceSecurityViewOptions<M>,
  { drafts, saved }: { readonly drafts: SamlSettings; readonly saved: SamlSettings },
): boolean =>
  options.samlMetadataUrlDraft.trim() !== options.workspace.samlSso.metadataUrl ||
  drafts.domain.trim().toLowerCase() !== saved.domain ||
  drafts.entryPoint.trim() !== saved.entryPoint ||
  drafts.issuer.trim() !== saved.issuer ||
  drafts.certificate.trim() !== saved.certificate;

const samlDraftsOf = <M>(options: WorkspaceSecurityViewOptions<M>) => {
  const { samlSso } = options.workspace;
  const saved = {
    certificate: samlSso.certificate ?? "",
    domain: samlSso.domain,
    entryPoint: samlSso.entryPoint ?? "",
    issuer: samlSso.issuer ?? "",
  };
  const drafts = {
    certificate: options.samlCertificateDraft ?? saved.certificate,
    domain: options.samlDomainDraft ?? saved.domain,
    entryPoint: options.samlEntryPointDraft ?? saved.entryPoint,
    issuer: options.samlIssuerDraft ?? saved.issuer,
  };

  return { ...drafts, dirty: isSamlDirty(options, { drafts, saved }) };
};

const visibleAuditLogs = <M>(options: WorkspaceSecurityViewOptions<M>) => {
  const { workspace } = options;
  const query = options.auditSearch.trim().toLowerCase();
  const filteredLogs = workspace.auditLogs.filter((entry) => {
    if (options.auditCategory !== "all" && entry.category !== options.auditCategory) {
      return false;
    }

    if (query.length > 0) {
      const text = `${entry.actor} ${entry.action} ${entry.target} ${entry.ip}`.toLowerCase();

      if (!text.includes(query)) {
        return false;
      }
    }

    return true;
  });

  const timestampById = new Map(
    filteredLogs.map((entry) => [entry.id, parseLogTimestampMs(entry.timestamp)]),
  );

  return filteredLogs.toSorted(
    (left, right) =>
      (timestampById.get(right.id) ?? 0) - (timestampById.get(left.id) ?? 0) ||
      right.id.localeCompare(left.id),
  );
};

const renderDomainVerification = <M>(h: Html.H<M>, options: WorkspaceSecurityViewOptions<M>) => {
  const { workspace } = options;
  const hasDomain = workspace.samlSso.domain.trim().length > 0;
  const domainVerified = workspace.samlSso.domainVerified === true;
  const verificationToken = workspace.samlSso.verificationToken ?? "";
  const txtHost = hasDomain ? `_peal-sso-verify.${workspace.samlSso.domain}` : "";

  return (
    hasDomain &&
    !domainVerified &&
    verificationToken.length > 0 &&
    h.div
      .class(
        "space-y-4 rounded-lg border border-ui-tag-orange-border bg-ui-bg-subtle p-3 txt-small text-ui-fg-subtle sm:p-4",
      )
      .children(
        h.div.class("flex flex-wrap items-center justify-between gap-2").children(
          h.p
            .class("txt-compact-small-plus text-ui-tag-orange-text")
            .children("Add this TXT record to verify your domain"),
          options.onVerifySamlDomain !== undefined &&
            pealButton(h, {
              children: [options.samlVerifyingDomain === true ? "Checking DNS…" : "Verify DNS"],
              disabled: options.samlVerifyingDomain === true,
              onPress: options.onVerifySamlDomain,
              size: "sm",
              variant: "secondary",
            }),
        ),
        h.p
          .class("txt-small text-ui-fg-subtle")
          .children(
            "SAML sign-in and directory sync need it. Changing these settings asks for a new one.",
          ),
        h.div.class("grid grid-cols-1 gap-2 sm:grid-cols-2").children(
          pealCopyField(h, {
            copied: options.copiedFieldId === "saml-txt-host",
            id: "saml-txt-host",
            label: "TXT Host",
            onCopy: options.onCopySecurityValue({
              fieldId: "saml-txt-host",
              label: "DNS TXT Host",
              value: txtHost,
            }),
            value: txtHost,
          }),
          pealCopyField(h, {
            copied: options.copiedFieldId === "saml-txt-val",
            id: "saml-txt-val",
            label: "TXT Value",
            onCopy: options.onCopySecurityValue({
              fieldId: "saml-txt-val",
              label: "DNS TXT Value",
              value: verificationToken,
            }),
            value: verificationToken,
          }),
        ),
      )
  );
};

const renderSamlFields = <M>(
  h: Html.H<M>,
  options: WorkspaceSecurityViewOptions<M>,
  drafts: ReturnType<typeof samlDraftsOf>,
) => {
  const { workspace } = options;

  return [
    h.div.class("grid grid-cols-1 gap-4 sm:grid-cols-2").children(
      options.onChangeSamlDomainDraft !== undefined
        ? pealInput(h, {
            id: "saml-domain",
            label: "Company SSO domain",
            onInput: options.onChangeSamlDomainDraft,
            placeholder: "company.example",
            value: drafts.domain,
          })
        : pealCopyField(h, {
            copied: options.copiedFieldId === "saml-domain",
            id: "saml-domain",
            label: "Company SSO domain",
            onCopy: options.onCopySecurityValue({
              fieldId: "saml-domain",
              label: "SSO domain",
              value: workspace.samlSso.domain,
            }),
            value: workspace.samlSso.domain || "Not configured",
          }),
      pealInput(h, {
        id: "saml-metadata-url",
        label: "IdP Metadata URL",
        onInput: options.onChangeSamlMetadataUrlDraft,
        placeholder: "https://idp.company.example/metadata.xml",
        type: "url",
        value: options.samlMetadataUrlDraft,
      }),
    ),
    options.onChangeSamlEntryPointDraft !== undefined &&
      h.div.class("grid grid-cols-1 gap-4 sm:grid-cols-2").children(
        pealInput(h, {
          id: "saml-entry-point",
          label: "IdP SSO Entry Point URL",
          onInput: options.onChangeSamlEntryPointDraft,
          placeholder: "https://idp.company.example/sso/saml",
          type: "url",
          value: drafts.entryPoint,
        }),
        options.onChangeSamlIssuerDraft !== undefined &&
          pealInput(h, {
            id: "saml-issuer",
            label: "IdP Issuer (optional)",
            onInput: options.onChangeSamlIssuerDraft,
            placeholder: "https://idp.company.example",
            value: drafts.issuer,
          }),
      ),
    options.onChangeSamlCertificateDraft !== undefined &&
      pealTextarea(h, {
        id: "saml-certificate",
        label: "IdP X.509 Signing Certificate (PEM)",
        onInput: options.onChangeSamlCertificateDraft,
        placeholder: "-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----",
        rows: 3,
        value: drafts.certificate,
      }),
    h.div.class("grid grid-cols-1 gap-4 sm:grid-cols-2").children(
      pealCopyField(h, {
        copied: options.copiedFieldId === "saml-acs",
        id: "saml-acs-url",
        label: "ACS URL",
        onCopy: options.onCopySecurityValue({
          fieldId: "saml-acs",
          label: "ACS URL",
          value: workspace.samlSso.acsUrl,
        }),
        value: workspace.samlSso.acsUrl,
      }),
      pealCopyField(h, {
        copied: options.copiedFieldId === "saml-entity",
        id: "saml-entity-id",
        label: "Entity ID",
        onCopy: options.onCopySecurityValue({
          fieldId: "saml-entity",
          label: "Entity ID",
          value: workspace.samlSso.entityId,
        }),
        value: workspace.samlSso.entityId,
      }),
    ),
  ] as const;
};

const renderSingleSignOnGroup = <M>(h: Html.H<M>, options: WorkspaceSecurityViewOptions<M>) => {
  const { workspace } = options;
  const drafts = samlDraftsOf(options);
  const hasDomain = workspace.samlSso.domain.trim().length > 0;
  const domainVerified = workspace.samlSso.domainVerified === true;

  return pealSettingsGroup(h, {
    children: [
      pealSettingsGroupRow(h, {
        children: [
          pealSwitch(h, {
            align: "right",
            checked: workspace.samlSso.enabled,
            description: "Members can still sign in with their other methods.",
            label: "Sign in with SAML",
            name: "saml-enabled",
            onToggle: options.onToggleSamlEnabled,
          }),
        ],
      }),
      settingsDisclosure(h, {
        children: [renderDomainVerification(h, options), ...renderSamlFields(h, options, drafts)],
        key: "saml-config",
        open: drafts.dirty || (hasDomain && !domainVerified),
        title: hasDomain
          ? `Identity provider (${workspace.samlSso.domain}${domainVerified ? "" : ", not verified"})`
          : "Set up your identity provider",
      }),
      settingsSaveRow(h, {
        dirty: drafts.dirty,
        key: "saml-save",
        onSave: options.onSaveSamlConfig,
      }),
    ],
    key: "security-saml-group",
    title: "Single sign-on",
  });
};

const renderDirectorySyncGroup = <M>(h: Html.H<M>, options: WorkspaceSecurityViewOptions<M>) => {
  const { workspace } = options;
  const scimHasToken = workspace.scim.tokenPrefix.trim().length > 0;
  let scimTokenDisplay = "No token generated yet";
  if (scimHasToken) {
    scimTokenDisplay = workspace.scim.tokenPrefix.includes("•")
      ? workspace.scim.tokenPrefix
      : `${workspace.scim.tokenPrefix}••••••••`;
  }

  return pealSettingsGroup(h, {
    children: [
      pealSettingsGroupRow(h, {
        children: [
          pealSwitch(h, {
            align: "right",
            checked: workspace.scim.enabled,
            description: workspace.scim.enabled
              ? `${String(workspace.scim.syncedGroups)} synced members · ${workspace.scim.lastSyncAt}`
              : "Your identity provider adds and removes members. Needs a verified domain.",
            label: "Sync members with SCIM",
            name: "scim-enabled",
            onToggle: options.onToggleScimEnabled,
          }),
        ],
      }),
      settingsDisclosure(h, {
        children: [
          pealCopyField(h, {
            copied: options.copiedFieldId === "scim-endpoint",
            id: "scim-endpoint",
            label: "SCIM endpoint",
            onCopy: options.onCopySecurityValue({
              fieldId: "scim-endpoint",
              label: "SCIM endpoint",
              value: workspace.scim.endpointUrl,
            }),
            value: workspace.scim.endpointUrl,
          }),
          h.div
            .class("flex flex-wrap items-center justify-between gap-3 txt-compact-small")
            .children(
              h.p
                .class("min-w-0 text-ui-fg-subtle")
                .children(
                  "Token ",
                  h.span
                    .class(scimHasToken ? "code-label text-ui-fg-base" : "text-ui-fg-muted")
                    .children(scimTokenDisplay),
                ),
              pealButton(h, {
                children: [scimHasToken ? "Rotate token" : "Create token"],
                onPress: options.onRotateScimToken,
                size: "sm",
                variant: "secondary",
              }),
            ),
        ],
        key: "scim-config",
        open: false,
        title: "Connection details",
      }),
    ],
    key: "security-scim-group",
    title: "Directory sync",
  });
};

const renderAuditLogRow = <M>(
  h: Html.H<M>,
  workspace: SampleWorkspace,
  entry: SampleWorkspace["auditLogs"][number],
) =>
  h.div
    .key(entry.id)
    .class(pealTableRowClass(AUDIT_GRID_CLASS))
    .children(
      h.div
        .class("min-w-0 max-md:w-full")
        .children(
          h.p
            .attr("title", `${entry.action} · ${entry.target}`)
            .class("txt-compact-small-plus truncate text-ui-fg-base")
            .children(formatAuditAction(entry.action)),
          !isOpaqueId(entry.target) &&
            h.p
              .attr("title", entry.target)
              .class("txt-compact-small truncate text-ui-fg-subtle")
              .children(entry.target),
        ),
      h.p
        .attr("title", entry.ip)
        .class("txt-compact-small min-w-0 truncate text-ui-fg-subtle max-md:flex-1")
        .children(formatAuditActor(entry.actor, workspace.members)),
      h.p
        .class("txt-compact-small tabular-nums text-ui-fg-muted max-md:ml-auto md:text-right")
        .children(formatDateTimeInZone(entry.timestamp, workspace.timezone, entry.timestamp)),
    );

const renderAuditLogSection = <M>(h: Html.H<M>, options: WorkspaceSecurityViewOptions<M>) => {
  const { workspace } = options;
  const sortedLogs = visibleAuditLogs(options);

  return h.section.class("space-y-3").children(
    h.h2.class("h2-core text-ui-fg-base").children("Audit log"),
    isLongList(workspace.auditLogs.length) &&
      pealToolbar(h, {
        filters: [
          {
            id: "audit-cat-filter",
            label: "Category",
            onChange: (value) =>
              options.onChangeAuditCategory(isAuditCategoryFilter(value) ? value : "all"),
            options: [
              { label: "Everything", value: "all" },
              { label: "Ads", value: "ads" },
              { label: "Connections", value: "connections" },
              { label: "API keys", value: "keys" },
              { label: "Sign-in", value: "auth" },
              { label: "Workspace", value: "workspace" },
            ],
            value: options.auditCategory,
          },
        ],
        search: {
          label: "Search the audit log",
          onChange: options.onChangeAuditSearch,
          value: options.auditSearch,
        },
      }),
    Array.match(sortedLogs, {
      onEmpty: () =>
        pealEmptyState(h, {
          ...(workspace.auditLogs.length > 0
            ? {
                action: [
                  pealButton(h, {
                    children: ["Clear filters"],
                    onPress: options.onClearAuditFilters,
                    variant: "secondary",
                  }),
                ],
              }
            : {}),
          icon: pealIcons.scrollText,
          title: workspace.auditLogs.length > 0 ? "No matching events" : "No events yet",
        }),
      onNonEmpty: () =>
        pealTable(h, {
          children: sortedLogs.map((entry) => renderAuditLogRow(h, workspace, entry)),
          columns: [{ label: "Event" }, { label: "By" }, { align: "right", label: "Date" }],
          gridClassName: AUDIT_GRID_CLASS,
        }),
    }),
  );
};

/** `/:workspace/settings/security`: single sign-on, directory sync, and the audit log. */
export const workspaceSecuritySettingsView = <M>(
  h: Html.H<M>,
  options: WorkspaceSecurityViewOptions<M>,
) =>
  h.div
    .class("space-y-8")
    .children(
      renderSingleSignOnGroup(h, options),
      renderDirectorySyncGroup(h, options),
      renderAuditLogSection(h, options),
    );
