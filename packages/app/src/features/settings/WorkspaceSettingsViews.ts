import type { SocialPlatform } from "@peal/shared/Platforms";
import { allSocialPlatforms } from "@peal/shared/Platforms";
import type { PlanTier, XBillingMode } from "@peal/shared/Pricing";
import {
  extraSocialAccounts,
  isXPostingUnavailableOnPlan,
  monthlyPlanUsdCents,
  planRateCard,
  xApiCostCents,
} from "@peal/shared/Pricing";
import type { PealFilterBarMenu, PealSelectOption } from "@peal/ui/app";
import {
  cx,
  formatInteger,
  formatUsdCents,
  formatViewingCount,
  initialsOf,
  PealActionMenu,
  PealBadge,
  PealButton,
  PealCallout,
  PealCopyButton,
  PealEmptyState,
  PealFilterSortBar,
  PealIcon,
  pealIcons,
  PealIdentitySettingsCard,
  PealInput,
  PealPlatformAvatar,
  PealSegmented,
  PealSelect,
  PealSettingsFormCard,
  PealSettingsGroup,
  PealSettingsGroupItem,
  PealSettingsListCard,
  PealSwitch,
  PealTabs,
  PealTextarea,
  socialPlatformMeta,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import { isMemberRole, parseLogTimestampMs } from "../../app/AppHelpers.ts";
import { supportedTimeZonesForSelect } from "../../app/ScheduleTime.ts";
import type {
  ConnectionHealth,
  SampleAuditLog,
  SampleConnection,
  SampleTeamMember,
  SampleWorkspace,
} from "../../state/WorkspaceData.ts";
import { accountLimitOnPlan, activeConnections } from "../../state/WorkspaceData.ts";

type ConnectionsHealthFilter = "all" | ConnectionHealth;
type ConnectionsPlatformFilter = "all" | SocialPlatform;
type ConnectionsSort = "name" | "expiry" | "platform";
type MembersTab = "members" | "invitations";
type MembersRoleFilter = "all" | SampleTeamMember["role"];
type MembersSort = "name" | "role";
type AuditCategoryFilter = "all" | SampleAuditLog["category"];
type AuditSort = "newest" | "actor";

export const defaultConnectionsDisplayProps: readonly string[] = ["handle", "renewal"];
export const defaultMembersDisplayProps: readonly string[] = ["email", "mfa"];
export const defaultAuditDisplayProps: readonly string[] = ["ip", "target"];

const memberRoleLabels: Readonly<Record<SampleTeamMember["role"], string>> = {
  approver: "Approver",
  editor: "Editor",
  owner: "Owner",
};

const auditCategoryLabels: Readonly<Record<SampleAuditLog["category"], string>> = {
  ads: "Ads",
  auth: "Auth",
  connections: "Connections",
  keys: "API Keys",
  workspace: "Workspace",
};

const healthDotClass: Readonly<Record<ConnectionHealth, string>> = {
  connected: "bg-emerald-500",
  expiringSoon: "bg-amber-500",
  reconnectRequired: "bg-red-500",
};

const connectionsPropertyLabels: readonly { readonly id: string; readonly label: string }[] = [
  { id: "handle", label: "Handle" },
  { id: "renewal", label: "Renewal info" },
];

const membersPropertyLabels: readonly { readonly id: string; readonly label: string }[] = [
  { id: "email", label: "Email" },
  { id: "mfa", label: "Enabled MFA" },
];

const auditPropertyLabels: readonly { readonly id: string; readonly label: string }[] = [
  { id: "ip", label: "IP address" },
  { id: "target", label: "Target" },
];

const memberRoleOptions: readonly PealSelectOption[] = [
  { label: "Owner", value: "owner" },
  { label: "Editor", value: "editor" },
  { label: "Approver", value: "approver" },
];

const cloudTiers: readonly PlanTier[] = ["free", "pro", "agency", "scale"];

/** Position in the cloud plan ladder, so only an upgrade reads as the primary choice. */
const planRank = (tier: PlanTier): number => cloudTiers.indexOf(tier);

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
  { color: "bg-zinc-900", label: "Obsidian" },
  { color: "bg-emerald-600", label: "Emerald" },
  { color: "bg-amber-700", label: "Amber" },
];

const healthLabel: Readonly<Record<ConnectionHealth, string>> = {
  connected: "Connected",
  expiringSoon: "Expiring soon",
  reconnectRequired: "Reconnect required",
};

const healthTone: Readonly<Record<ConnectionHealth, "success" | "yellow" | "danger">> = {
  connected: "success",
  expiringSoon: "yellow",
  reconnectRequired: "danger",
};

const isConnectionHealthFilter = (value: string): value is ConnectionsHealthFilter =>
  value === "all" ||
  value === "connected" ||
  value === "expiringSoon" ||
  value === "reconnectRequired";

const isPlatformFilter = (value: string): value is ConnectionsPlatformFilter =>
  value === "all" || allSocialPlatforms.some((platform) => platform === value);

const isConnectionsSort = (value: string): value is ConnectionsSort =>
  value === "name" || value === "expiry" || value === "platform";

const isMemberRoleFilter = (value: string): value is MembersRoleFilter =>
  value === "all" || isMemberRole(value);

const isMembersSort = (value: string): value is MembersSort => value === "name" || value === "role";

const isAuditCategoryFilter = (value: string): value is AuditCategoryFilter =>
  value === "all" ||
  value === "ads" ||
  value === "auth" ||
  value === "keys" ||
  value === "connections" ||
  value === "workspace";

const isAuditSort = (value: string): value is AuditSort => value === "newest" || value === "actor";

const expiryScore = (connection: SampleConnection): number => {
  if (connection.health === "reconnectRequired") {
    return -1;
  }

  return connection.expiresInDays ?? 9999;
};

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

const connectionBadgeLabel = (connection: SampleConnection): string => {
  if (connection.paused === true) {
    return "Paused";
  }

  if (connection.health === "connected") {
    return "Connected";
  }

  if (connection.expiresInDays !== null) {
    return `Expires in ${String(connection.expiresInDays)}d`;
  }

  return "Reconnect required";
};

const auditBadgeTone = (entry: SampleAuditLog): "lavender" | "blue" | "neutral" => {
  if (entry.actorKind === "agent") {
    return "lavender";
  }

  if (entry.category === "ads") {
    return "blue";
  }

  return "neutral";
};

const renderPlanCheck = <M>(h: Html.H<M>) =>
  PealIcon(h, pealIcons.check, "h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400", 2.1);

const renderMfaIndicator = <M>(h: Html.H<M>, enabled: boolean) =>
  h.span
    .attrs({
      "aria-label": enabled ? "MFA enabled" : "MFA disabled",
      role: "img",
      title: enabled ? "MFA enabled" : "MFA disabled",
    })
    .class(
      cx(
        "inline-flex h-5 w-5 items-center justify-center rounded-full border",
        enabled
          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
          : "border-border bg-sidebar text-muted-foreground",
      ),
    )
    .children(PealIcon(h, enabled ? pealIcons.check : pealIcons.x, "h-3 w-3", 2.2));

const renderReadonlyCopyField = <M>(
  h: Html.H<M>,
  options: {
    readonly copied: boolean;
    readonly disabled?: boolean;
    readonly id: string;
    readonly label: string;
    readonly onCopy: M;
    readonly value: string;
  },
) =>
  h.div.class("space-y-1.5").children(
    h.label
      .attr("for", options.id)
      .class("block text-[13px] font-medium text-gray-700 dark:text-obsidian-200")
      .children(options.label),
    h.div
      .class(
        "flex min-h-10 items-center gap-1.5 rounded-xl border border-border bg-gray-50/70 py-1 pr-1.5 pl-3.5 focus-within:border-blue-400 focus-within:ring-[3px] focus-within:ring-blue-500/15 dark:bg-obsidian-950/60",
      )
      .children(
        h.input
          .attrs({ id: options.id, name: options.id, readonly: "", type: "text" })
          .class(
            "min-w-0 flex-1 bg-transparent font-mono text-xs text-muted-foreground focus:outline-none",
          )
          .value(options.value),
        options.disabled !== true &&
          PealCopyButton(h, {
            ariaLabel: `Copy ${options.label}`,
            copied: options.copied,
            onCopy: options.onCopy,
          }),
      ),
  );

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
    xUsageCaption = "Unlimited under your own X Developer App";
  } else if (planHasNoXPosts) {
    xUsageCaption = `Not included in ${planDisplayName[input.effectiveTier]}`;
  } else {
    xUsageCaption = `${String(Math.max(0, input.xIncluded - input.xPostsUsedThisMonth))} remaining of ${String(input.xIncluded)}`;
  }

  const includedModeCopy = planHasNoXPosts
    ? `${planDisplayName[input.effectiveTier]} doesn't include X posts. Add your own X app below, or upgrade to Pro for ${String(planRateCard.pro.includedMonthlyStandardXPosts ?? 0)} standard X posts/mo.`
    : `Uses up to ${String(input.xIncluded ?? "Unlimited")} standard X posts/mo included in ${planDisplayName[input.effectiveTier]}. Outbound link posts (${formatUsdCents(xApiCostCents.linkPost, { showZeroDecimals: true })}) are blocked on Peal Cloud.`;

  // The server only accepts `byoApp` once credentials are saved, so the form has to be
  // reachable before the workspace is in that mode.
  const showByoXAppSection =
    input.xBillingMode === "byoApp" || (!input.isSelfHosted && input.byoXAppConfigured !== true);

  return { includedModeCopy, showByoXAppSection, xPct, xUsageCaption };
};

const xModeLabel = (mode: XBillingMode): string => {
  if (mode === "includedAllowance") {
    return "Included allowance";
  }

  return "BYO X App";
};

interface WorkspaceGeneralViewOptions<M> {
  readonly copiedFieldId: string | null;
  readonly erasureCompleted: boolean;
  readonly hostPrefix?: string;
  readonly isLiveMode?: boolean;
  readonly logoColorDraft: string;
  readonly logoMenuOpen: boolean;
  readonly nameDraft: string;
  readonly onChangeLogoColorDraft: (color: string) => M;
  readonly onChangeNameDraft: (name: string) => M;
  readonly onChangeSlugDraft: (slug: string) => M;
  readonly onChangeTimezoneDraft: (timezone: string) => M;
  readonly onCloseLogoMenu: M;
  readonly onCopyWorkspaceId: M;
  readonly onOpenDeleteWorkspaceModal: M;
  readonly onSaveWorkspaceIdentity: M;
  readonly onSaveWorkspaceTimezone: M;
  readonly onSelectLogoFile: (filename: string) => M;
  readonly onToggleLogoMenu: M;
  readonly slugDraft: string;
  readonly timezoneDraft: string;
  readonly workspace: SampleWorkspace;
}

/** `/:workspace/settings` — Unified Workspace identity card (Name, Slug, ID, Logo) + Regional & Danger cards. */
export const WorkspaceGeneralSettingsView = <M>(
  h: Html.H<M>,
  options: WorkspaceGeneralViewOptions<M>,
) => {
  const { workspace } = options;
  const isLive = options.isLiveMode === true;
  const nameDirty =
    options.nameDraft.trim().length > 0 && options.nameDraft.trim() !== workspace.name;
  const slugClean = options.slugDraft.trim().toLowerCase();
  const slugDirty = !isLive && slugClean.length > 0 && slugClean !== workspace.slug;
  const logoDirty = options.logoColorDraft !== workspace.logoColor;
  const identityDirty = nameDirty || slugDirty || logoDirty;
  const timezoneDirty = options.timezoneDraft !== workspace.timezone;
  const availableTimezones = supportedTimeZonesForSelect([
    workspace.timezone,
    options.timezoneDraft,
  ]);

  const logoPresetButtons = workspaceLogoPresets.map((preset) => {
    const selected = options.logoColorDraft === preset.color;

    return h.button
      .key(preset.label)
      .attrs({
        "aria-label": `Select ${preset.label} logo background`,
        "aria-pressed": selected ? "true" : "false",
        type: "button",
      })
      .class(
        cx(
          "h-7 w-7 rounded-full border border-black/10 transition-transform dark:border-white/15 cursor-pointer",
          preset.color,
          selected
            ? "ring-2 ring-foreground ring-offset-2 ring-offset-card"
            : "opacity-80 hover:opacity-100",
        ),
      )
      .on("click", options.onChangeLogoColorDraft(preset.color));
  });

  const liveWorkspaceIdentityCard = PealSettingsFormCard(h, {
    children: [
      h.div.class("flex flex-wrap items-center justify-between gap-4").children(
        h.div.class("min-w-0 flex-1 max-w-md space-y-1.5").children(
          h.label
            .attr("for", "ws-general-name")
            .class("block text-[13px] font-medium text-foreground")
            .children("Workspace name"),
          h.input
            .attrs({
              "data-slot": "input",
              id: "ws-general-name",
              name: "ws-general-name",
              placeholder: "Acme Studio",
              type: "text",
            })
            .class(
              "block h-9.5 w-full rounded-xl border border-gray-200 bg-white px-3 text-[13.5px] text-foreground placeholder:text-muted-foreground transition-[border-color,box-shadow] duration-150 focus:border-[#415eee] focus:outline-none focus:ring-2 focus:ring-[#415eee]/15 dark:border-obsidian-700 dark:bg-obsidian-800 dark:focus:border-[#415eee]",
            )
            .value(options.nameDraft)
            .on("input", ({ value }) => options.onChangeNameDraft(value)),
        ),
        h.div.class("relative shrink-0").children(
          h.button
            .attrs({
              "aria-expanded": options.logoMenuOpen ? "true" : "false",
              "aria-haspopup": "dialog",
              "aria-label": `${workspace.logoInitials} — Change workspace logo`,
              title: `${workspace.logoInitials} — Change workspace logo`,
              type: "button",
            })
            .class(
              "inline-flex shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card cursor-pointer",
            )
            .on("click", options.onToggleLogoMenu)
            .children(
              h.span
                .class(
                  cx(
                    "flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-base font-semibold text-white ring-1 ring-black/10 dark:ring-white/15",
                    options.logoColorDraft,
                  ),
                )
                .children(workspace.logoInitials),
            ),
          options.logoMenuOpen &&
            h.div
              .attrs({ "aria-hidden": "true" })
              .class("fixed inset-0 z-30 bg-transparent")
              .on("click", options.onCloseLogoMenu),
          options.logoMenuOpen &&
            h.div
              .attrs({ "aria-label": "Workspace logo", role: "dialog" })
              .class(
                "absolute top-full right-0 z-40 mt-2 w-64 rounded-xl border border-border bg-card p-3.5 shadow-xl shadow-gray-950/12 dark:shadow-black/60",
              )
              .children(
                h.p.class("text-[12.5px] font-medium text-foreground").children("Workspace logo"),
                h.div.class("mt-2.5 flex flex-wrap items-center gap-2").children(logoPresetButtons),
                h.p
                  .class("mt-2.5 text-xs leading-relaxed text-muted-foreground")
                  .children("Displayed in the workspace switcher and client-facing links."),
              ),
        ),
      ),
      h.div.class("border-t border-border pt-5").children(
        h.div.class("max-w-md space-y-1.5").children(
          h.label
            .attr("for", "ws-general-id")
            .class("block text-[13px] font-medium text-foreground")
            .children("Workspace ID"),
          h.div
            .class(
              "flex min-h-9.5 items-center gap-1.5 rounded-xl border border-gray-200 bg-gray-50/70 py-1 pr-1 pl-3 dark:border-obsidian-700 dark:bg-obsidian-950/60",
            )
            .children(
              h.input
                .attrs({
                  "aria-describedby": "ws-general-id-hint",
                  "data-slot": "input",
                  id: "ws-general-id",
                  name: "ws-general-id",
                  readonly: "",
                  type: "text",
                })
                .class(
                  "min-w-0 flex-1 bg-transparent font-mono text-xs text-muted-foreground focus:outline-none",
                )
                .value(workspace.id),
              PealCopyButton(h, {
                ariaLabel: "Copy Workspace ID",
                copied: options.copiedFieldId === "ws-id",
                onCopy: options.onCopyWorkspaceId,
              }),
            ),
          h.p
            .attr("id", "ws-general-id-hint")
            .class("text-xs text-muted-foreground")
            .children("Used across the TypeScript/Python SDKs, CLI, and MCP server."),
        ),
      ),
    ],
    description: "Manage your workspace name, identifier, and brand logo color.",
    footerAction: [
      PealButton(h, {
        children: ["Save changes"],
        disabled: !identityDirty,
        onPress: options.onSaveWorkspaceIdentity,
        size: "sm",
        variant: "primary",
      }),
    ],
    footerHint: "Workspace name max 48 characters.",
    key: "ws-identity-card",
    title: "Workspace",
  });

  return h.div.class("space-y-6").children(
    isLive
      ? liveWorkspaceIdentityCard
      : PealIdentitySettingsCard(h, {
          description: "Manage your workspace name, URL slug, identifier, and brand logo.",
          dirty: identityDirty,
          footerHint:
            "Name & slug max 48 characters. Slug uses lowercase letters, numbers, and dashes.",
          idCopied: options.copiedFieldId === "ws-id",
          idCopyAriaLabel: "Copy Workspace ID",
          idFieldId: "ws-general-id",
          idHint: "Used across the TypeScript/Python SDKs, CLI, and MCP server.",
          idLabel: "Workspace ID",
          idValue: workspace.id,
          key: "ws-identity-card",
          mediaControls: logoPresetButtons,
          mediaDescription: "Displayed in the workspace switcher and client-facing links.",
          mediaEditAriaLabel: `${workspace.logoInitials} — Change workspace logo`,
          mediaLabel: "Workspace logo",
          mediaMenuOpen: options.logoMenuOpen,
          mediaPreview: [
            h.span
              .class(
                cx(
                  "flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-base font-semibold text-white ring-1 ring-black/10 dark:ring-white/15",
                  options.logoColorDraft,
                ),
              )
              .children(workspace.logoInitials),
          ],
          nameField: {
            id: "ws-general-name",
            label: "Workspace name",
            onInput: options.onChangeNameDraft,
            placeholder: "Acme Studio",
            value: options.nameDraft,
          },
          onCloseMediaMenu: options.onCloseLogoMenu,
          onCopyId: options.onCopyWorkspaceId,
          onSave: options.onSaveWorkspaceIdentity,
          onSelectMediaFile: options.onSelectLogoFile,
          onToggleMediaMenu: options.onToggleLogoMenu,
          secondaryField: {
            id: "ws-general-slug",
            label: "Workspace slug",
            onInput: options.onChangeSlugDraft,
            placeholder: "acme-studio",
            prefix: options.hostPrefix ?? "app.peal.social/",
            value: options.slugDraft,
          },
          title: "Workspace",
        }),
    PealSettingsFormCard(h, {
      children: [
        h.div.class("space-y-3").children(
          PealSelect(h, {
            hideLabel: true,
            id: "ws-general-tz",
            label: "Default timezone",
            onChange: options.onChangeTimezoneDraft,
            options: availableTimezones.map((tz) => ({ label: tz, value: tz })),
            value: options.timezoneDraft,
          }),
          h.div
            .class("flex flex-wrap items-center gap-2")
            .children(
              PealBadge(h, { label: "Language: English", tone: "neutral" }),
              PealBadge(h, { label: "Currency: USD ($)", tone: "neutral" }),
            ),
        ),
      ],
      description:
        "Controls calendar scheduling slots, analytics day cutoffs, and billing currency.",
      footerAction: [
        PealButton(h, {
          children: ["Save changes"],
          disabled: !timezoneDirty,
          onPress: options.onSaveWorkspaceTimezone,
          size: "sm",
          variant: "primary",
        }),
      ],
      footerHint: "All schedules are stored in UTC and displayed in this timezone.",
      key: "ws-regional-card",
      title: "Timezone and region",
    }),
    PealSettingsFormCard(h, {
      children: options.erasureCompleted
        ? [
            PealCallout(h, {
              body: "Local cache evicted and cryptographic workspace erasure queued.",
              title: "Workspace erasure initiated",
              tone: "success",
            }),
          ]
        : [],
      danger: true,
      description:
        "Permanently delete your workspace, connected OAuth tokens, scheduled posts, and analytics. This action cannot be undone.",
      footerAction: [
        PealButton(h, {
          children: ["Delete workspace"],
          onPress: options.onOpenDeleteWorkspaceModal,
          size: "sm",
          variant: "dangerSolid",
        }),
      ],
      key: "ws-delete-card",
      title: "Delete workspace",
    }),
  );
};

interface WorkspaceConnectionsViewOptions<M> {
  readonly activeFilterCategory: string | null;
  readonly copiedFieldId?: string | null;
  readonly displayProps: readonly string[];
  readonly filterQuery: string;
  readonly healthFilter: ConnectionsHealthFilter;
  readonly onBackFilterCategory: M;
  readonly onChangeFilterQuery: (query: string) => M;
  readonly onChangeHealthFilter: (filter: ConnectionsHealthFilter) => M;
  readonly onChangePlatformFilter: (filter: ConnectionsPlatformFilter) => M;
  readonly onChangeSearch: (query: string) => M;
  readonly onChangeSort: (sort: ConnectionsSort) => M;
  readonly onClearFilters: M;
  readonly onCloseMenus: M;
  readonly onCopyConnectLink?: (linkId: string, url: string) => M;
  readonly onCopyHandle: (handle: string) => M;
  readonly onDisconnectConnection: (connectionId: string) => M;
  readonly onOpenAddConnectionModal: M;
  readonly onOpenFilterCategory: (categoryId: string) => M;
  readonly onReconnectConnection: (connectionId: string) => M;
  readonly onResetDisplay: M;
  readonly onRevokeConnectLink?: (connectLinkId: string) => M;
  readonly onToggleDisplayProp: (propId: string) => M;
  readonly onToggleFilterBarMenu: (menu: PealFilterBarMenu) => M;
  readonly onToggleOnlyExpiring: (onlyExpiring: boolean) => M;
  readonly onToggleRowMenu: (rowId: string) => M;
  readonly onToggleXAnalyticsOptIn: (connectionId: string, enabled: boolean) => M;
  readonly onlyExpiring: boolean;
  readonly openFilterBarMenu: PealFilterBarMenu | null;
  readonly onResumeConnections: (connectionIds: readonly string[]) => M;
  readonly onSeePlans: M;
  readonly openRowMenuId: string | null;
  readonly platformFilter: ConnectionsPlatformFilter;
  readonly searchQuery: string;
  readonly serverBillingEnabled?: boolean | null;
  readonly sort: ConnectionsSort;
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
      if (options.onlyExpiring && connection.health === "connected") {
        return false;
      }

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
    .toSorted((left, right) => {
      if (options.sort === "expiry") {
        return expiryScore(left) - expiryScore(right);
      }

      if (options.sort === "platform") {
        return left.platform.localeCompare(right.platform) || left.name.localeCompare(right.name);
      }

      return left.name.localeCompare(right.name);
    });
};

const renderConnectionsPausedCallout = <M>(
  h: Html.H<M>,
  options: WorkspaceConnectionsViewOptions<M>,
  paused: readonly SampleConnection[],
  activeCount: number,
  limit: number | null,
  canResumeAll: boolean,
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

  return PealCallout(h, {
    action: [
      canResumeAll && paused.length > 0
        ? PealButton(h, {
            children: ["Resume all"],
            onPress: options.onResumeConnections(paused.map((connection) => connection.id)),
            size: "sm",
            variant: "primary",
          })
        : PealButton(h, {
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

const renderConnectionsFilterBar = <M>(
  h: Html.H<M>,
  options: WorkspaceConnectionsViewOptions<M>,
  displayDirty: boolean,
) => {
  const { workspace } = options;
  const activeProps = new Set(options.displayProps);
  const properties = connectionsPropertyLabels.map(({ id, label }) => ({
    active: activeProps.has(id),
    id,
    label,
    onToggle: options.onToggleDisplayProp(id),
  }));
  const platformCount = (platform: SocialPlatform): number =>
    workspace.connections.filter((c) => c.platform === platform).length;
  const healthCount = (health: ConnectionHealth): number =>
    workspace.connections.filter((c) => c.health === health).length;

  return PealFilterSortBar(h, {
    activeFilterCategory: options.activeFilterCategory,
    display: {
      isDirty: displayDirty,
      onReset: options.onResetDisplay,
      ordering: {
        id: "conn-sort",
        label: "Ordering",
        onChange: (value) => options.onChangeSort(isConnectionsSort(value) ? value : "name"),
        options: [
          { label: "Name A–Z", value: "name" },
          { label: "Token expiry", value: "expiry" },
          { label: "Platform", value: "platform" },
        ],
        value: options.sort,
      },
      properties,
      toggles: [
        {
          checked: options.onlyExpiring,
          id: "only-expiring",
          label: "Show only expiring tokens",
          onToggle: options.onToggleOnlyExpiring,
        },
      ],
    },
    filterQuery: options.filterQuery,
    filters: [
      {
        ...(options.platformFilter !== "all"
          ? { activeLabel: socialPlatformMeta[options.platformFilter].label }
          : {}),
        icon: pealIcons.globe,
        id: "conn-platform-filter",
        label: "Platform",
        onChange: (value) =>
          options.onChangePlatformFilter(isPlatformFilter(value) ? value : "all"),
        onClear: options.onChangePlatformFilter("all"),
        options: [
          { count: workspace.connections.length, label: "All platforms", value: "all" },
          ...allSocialPlatforms.map((platform) => ({
            count: platformCount(platform),
            label: socialPlatformMeta[platform].label,
            value: platform,
          })),
        ],
        value: options.platformFilter,
      },
      {
        ...(options.healthFilter !== "all"
          ? { activeLabel: healthLabel[options.healthFilter] }
          : {}),
        icon: pealIcons.clock,
        id: "conn-health-filter",
        label: "Health",
        onChange: (value) =>
          options.onChangeHealthFilter(isConnectionHealthFilter(value) ? value : "all"),
        onClear: options.onChangeHealthFilter("all"),
        options: [
          { count: workspace.connections.length, label: "All statuses", value: "all" },
          {
            count: healthCount("connected"),
            dotClass: healthDotClass.connected,
            label: "Connected",
            value: "connected",
          },
          {
            count: healthCount("expiringSoon"),
            dotClass: healthDotClass.expiringSoon,
            label: "Expiring soon",
            value: "expiringSoon",
          },
          {
            count: healthCount("reconnectRequired"),
            dotClass: healthDotClass.reconnectRequired,
            label: "Reconnect required",
            value: "reconnectRequired",
          },
        ],
        value: options.healthFilter,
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
    searchAriaLabel: "Search connections",
    searchPlaceholder: "Search handle or account…",
    searchValue: options.searchQuery,
  });
};

const renderConnectionsListBody = <M>(
  h: Html.H<M>,
  options: WorkspaceConnectionsViewOptions<M>,
  sorted: readonly SampleConnection[],
  viewState: {
    readonly canResume: boolean;
    readonly showHandle: boolean;
    readonly showRenewal: boolean;
    readonly xStatsUnavailable: boolean;
  },
) => {
  const { workspace } = options;
  if (sorted.length === 0) {
    const isEmpty = workspace.connections.length === 0;

    return PealEmptyState(h, {
      action: [
        isEmpty
          ? PealButton(h, {
              children: ["Add connection"],
              onPress: options.onOpenAddConnectionModal,
              size: "sm",
              variant: "primary",
            })
          : PealButton(h, {
              children: ["Clear filters"],
              onPress: options.onClearFilters,
              size: "sm",
              variant: "secondary",
            }),
      ],
      description: isEmpty
        ? "Connect your first social account across LinkedIn, X, Instagram, Facebook, TikTok, YouTube, Threads, or Bluesky."
        : "Try clearing filters or search by a different handle or account.",
      title: isEmpty ? "No connections yet" : "No matching connections",
      variant: "connections",
    });
  }

  return PealSettingsListCard(h, {
    children: sorted.map((connection) =>
      h.div
        .key(connection.id)
        .class(
          "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-5 py-3.5 transition-colors hover:bg-gray-50/60 dark:hover:bg-obsidian-800/40 md:grid-cols-12 md:gap-4",
        )
        .children(
          h.div
            .class("flex min-w-0 items-center gap-3 md:col-span-4")
            .children(
              PealPlatformAvatar(h, { platform: connection.platform }),
              h.div
                .class("min-w-0")
                .children(
                  h.p
                    .class("truncate text-[13.5px] font-medium text-foreground")
                    .children(connection.name),
                  viewState.showHandle &&
                    h.p.class("truncate text-xs text-muted-foreground").children(connection.handle),
                ),
            ),
          h.div
            .class("hidden items-center gap-2 md:col-span-2 md:flex")
            .children(
              h.span
                .class("text-[13px] text-foreground")
                .children(connectionPlatformLabel(connection)),
            ),
          h.div
            .class(
              "order-3 col-span-2 flex flex-wrap items-center gap-2 pl-11 md:order-none md:col-span-2 md:pl-0",
            )
            .children(
              PealBadge(h, {
                label: connectionBadgeLabel(connection),
                tone: connection.paused === true ? "neutral" : healthTone[connection.health],
              }),
              viewState.showRenewal &&
                connection.expiresInDays !== null &&
                connection.health === "connected" &&
                connection.paused !== true &&
                h.span
                  .class("text-xs tabular-nums text-muted-foreground")
                  .children(
                    connection.expiresInDays <= 0
                      ? "Auto-renews"
                      : `Renews in ${String(connection.expiresInDays)}d`,
                  ),
            ),
          h.div
            .class(
              "order-4 col-span-2 flex flex-wrap items-center gap-2 pl-11 md:order-none md:col-span-3 md:justify-end md:pl-0",
            )
            .children(
              connection.platform === "youtube" &&
                h.a
                  .attrs({
                    href: "https://myaccount.google.com/permissions",
                    rel: "noopener noreferrer",
                    target: "_blank",
                  })
                  .class(
                    "text-xs text-muted-foreground underline decoration-border underline-offset-2 transition-colors hover:text-foreground",
                  )
                  .children("Google permissions"),
              connection.platform === "x" &&
                PealSwitch(h, {
                  checked: connection.xAnalyticsOptIn,
                  ...(viewState.xStatsUnavailable
                    ? {
                        description: "Needs a paid plan or your own X app",
                        disabled: !connection.xAnalyticsOptIn,
                      }
                    : {}),
                  label: "X stats",
                  name: `x-analytics-${connection.id}`,
                  onToggle: (enabled) => options.onToggleXAnalyticsOptIn(connection.id, enabled),
                }),
              connection.paused === true &&
                viewState.canResume &&
                PealButton(h, {
                  ariaLabel: `Resume ${connection.name}`,
                  children: ["Resume"],
                  onPress: options.onResumeConnections([connection.id]),
                  size: "sm",
                  variant: "secondary",
                }),
              connection.health !== "connected" &&
                PealButton(h, {
                  children: ["Reconnect"],
                  onPress: options.onReconnectConnection(connection.id),
                  size: "sm",
                  variant: "secondary",
                }),
            ),
          h.div.class("order-2 flex items-center justify-end md:order-none md:col-span-1").children(
            PealActionMenu(h, {
              ariaLabel: `Actions for ${connection.name}`,
              items: [
                {
                  id: "copy-handle",
                  label: "Copy handle",
                  onSelect: options.onCopyHandle(connection.handle),
                },
                {
                  id: "reconnect",
                  label: "Reconnect OAuth",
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
          ),
        ),
    ),
    columns: [
      { className: "md:col-span-4", label: "Account" },
      { className: "md:col-span-2", label: "Platform" },
      { className: "md:col-span-2", label: "Health" },
      { align: "right", className: "md:col-span-4", label: "" },
    ],
    footerText: formatViewingCount(sorted.length, workspace.connections.length, "connection"),
    headerClassName: "md:grid-cols-12",
  });
};

const renderConnectLinksCard = <M>(h: Html.H<M>, options: WorkspaceConnectionsViewOptions<M>) => {
  const { workspace } = options;
  const connectLinks = workspace.connectLinks ?? [];
  if (connectLinks.length === 0) {
    return false;
  }

  return PealSettingsGroup(h, {
    children: connectLinks.map((link) => {
      const copyUrl =
        connectLinks.length === 1 && workspace.clientConnectLink.trim().length > 0
          ? workspace.clientConnectLink
          : null;

      return PealSettingsGroupItem(h, {
        children: [
          h.div.class("flex flex-wrap items-center gap-2").children(
            PealBadge(h, {
              label: `${String(link.uses)}/${String(link.maxUses)} uses`,
              tone: "blue",
            }),
            copyUrl !== null &&
              options.onCopyConnectLink !== undefined &&
              PealCopyButton(h, {
                ariaLabel: `Copy connect link for ${link.label}`,
                copied: options.copiedFieldId === `connect-link-${link.id}`,
                onCopy: options.onCopyConnectLink(link.id, copyUrl),
              }),
            options.onRevokeConnectLink !== undefined &&
              PealButton(h, {
                children: ["Revoke"],
                onPress: options.onRevokeConnectLink(link.id),
                size: "sm",
                variant: "danger",
              }),
          ),
        ],
        description: `Expires ${link.expiresAtLabel}`,
        key: `connect-link-${link.id}`,
        layout: "inline",
        title: link.label,
      });
    }),
    description: "Links that let a client connect accounts without a Peal login.",
    key: "active-connect-links-group",
    title: "Active client connect links",
  });
};

/** `/:workspace/settings/connections` — Filterable/sortable social account connections table. */
export const WorkspaceConnectionsSettingsView = <M>(
  h: Html.H<M>,
  options: WorkspaceConnectionsViewOptions<M>,
) => {
  const { workspace } = options;
  // Reading X stats costs money, so it needs a plan with X posts or the workspace's own X app.
  const xStatsUnavailable = isXPostingUnavailableOnPlan({
    billingEnabled: options.serverBillingEnabled ?? workspace.planTier !== "selfHosted",
    tier: workspace.planTier,
    xBillingMode: workspace.xBillingMode,
  });
  const sorted = filterAndSortConnections(options);
  const displayDirty =
    options.sort !== "name" ||
    options.onlyExpiring ||
    options.displayProps.length !== defaultConnectionsDisplayProps.length;
  const paused = workspace.connections.filter((connection) => connection.paused === true);
  const activeCount = activeConnections(workspace).length;
  const limit = accountLimitOnPlan(workspace, workspace.planTier);
  const canResume = limit === null || activeCount < limit;
  const canResumeAll = limit === null || workspace.connections.length <= limit;

  return h.div.class("space-y-4").children(
    renderConnectionsPausedCallout(h, options, paused, activeCount, limit, canResumeAll),
    renderConnectionsFilterBar(h, options, displayDirty),
    renderConnectionsListBody(h, options, sorted, {
      canResume,
      showHandle: options.displayProps.includes("handle"),
      showRenewal: options.displayProps.includes("renewal"),
      xStatsUnavailable,
    }),
    renderConnectLinksCard(h, options),
  );
};

interface WorkspaceMembersViewOptions<M> {
  readonly activeFilterCategory: string | null;
  readonly activeTab: MembersTab;
  readonly copiedFieldId?: string | null;
  readonly displayProps: readonly string[];
  readonly filterQuery: string;
  readonly onBackFilterCategory: M;
  readonly onChangeFilterQuery: (query: string) => M;
  readonly onChangeRoleFilter: (role: MembersRoleFilter) => M;
  readonly onChangeSearch: (query: string) => M;
  readonly onChangeSort: (sort: MembersSort) => M;
  readonly onClearFilters: M;
  readonly onCloseMenus: M;
  readonly onCopyInviteLink: (invitationId: string, email: string) => M;
  readonly onOpenFilterCategory: (categoryId: string) => M;
  readonly onOpenInviteModal: M;
  readonly onRemoveMember: (memberId: string) => M;
  readonly onResetDisplay: M;
  readonly onRevokeInvitation: (invitationId: string) => M;
  readonly onSelectTab: (tab: MembersTab) => M;
  readonly onToggleDisplayProp: (propId: string) => M;
  readonly onToggleFilterBarMenu: (menu: PealFilterBarMenu) => M;
  readonly onToggleRowMenu: (rowId: string) => M;
  readonly onUpdateMemberRole: (memberId: string, role: SampleTeamMember["role"]) => M;
  readonly openFilterBarMenu: PealFilterBarMenu | null;
  readonly openRowMenuId: string | null;
  readonly roleFilter: MembersRoleFilter;
  readonly searchQuery: string;
  readonly sort: MembersSort;
  readonly workspace: SampleWorkspace;
}

/** `/:workspace/settings/members` — Members & Invitations with clean title-case table columns. */
export const WorkspaceMembersSettingsView = <M>(
  h: Html.H<M>,
  options: WorkspaceMembersViewOptions<M>,
) => {
  const { workspace } = options;
  const query = options.searchQuery.trim().toLowerCase();
  const ownerCount = workspace.members.filter((m) => m.role === "owner").length;
  const showEmail = options.displayProps.includes("email");
  const showMfa = options.displayProps.includes("mfa");
  const displayDirty =
    options.sort !== "name" || options.displayProps.length !== defaultMembersDisplayProps.length;

  const roleCount = (role: SampleTeamMember["role"]): number =>
    workspace.members.filter((m) => m.role === role).length;

  const filteredMembers = workspace.members.filter((member) => {
    if (options.roleFilter !== "all" && member.role !== options.roleFilter) {
      return false;
    }

    if (query.length > 0 && !`${member.name} ${member.email}`.toLowerCase().includes(query)) {
      return false;
    }

    return true;
  });

  const sortedMembers = filteredMembers.toSorted((left, right) => {
    if (options.sort === "role") {
      return left.role.localeCompare(right.role) || left.name.localeCompare(right.name);
    }

    return left.name.localeCompare(right.name);
  });

  return h.div.class("space-y-4").children(
    h.div.class("flex flex-wrap items-center justify-between gap-3").children(
      PealTabs(h, {
        active: options.activeTab,
        ariaLabel: "Team tabs",
        items: [
          { badge: String(workspace.members.length), id: "members", label: "Members" },
          { badge: String(workspace.invitations.length), id: "invitations", label: "Invitations" },
        ],
        onSelect: options.onSelectTab,
      }),
      h.span.class("text-xs text-muted-foreground").children("Unlimited seats included"),
    ),
    options.activeTab === "members" &&
      PealFilterSortBar(h, {
        activeFilterCategory: options.activeFilterCategory,
        display: {
          isDirty: displayDirty,
          onReset: options.onResetDisplay,
          ordering: {
            id: "members-sort",
            label: "Ordering",
            onChange: (value) => options.onChangeSort(isMembersSort(value) ? value : "name"),
            options: [
              { label: "Name A–Z", value: "name" },
              { label: "Role", value: "role" },
            ],
            value: options.sort,
          },
          properties: membersPropertyLabels.map((prop) => ({
            active: options.displayProps.includes(prop.id),
            id: prop.id,
            label: prop.label,
            onToggle: options.onToggleDisplayProp(prop.id),
          })),
        },
        filterQuery: options.filterQuery,
        filters: [
          {
            ...(options.roleFilter !== "all"
              ? { activeLabel: memberRoleLabels[options.roleFilter] }
              : {}),
            icon: pealIcons.users,
            id: "members-role-filter",
            label: "Role",
            onChange: (value) =>
              options.onChangeRoleFilter(isMemberRoleFilter(value) ? value : "all"),
            onClear: options.onChangeRoleFilter("all"),
            options: [
              { count: workspace.members.length, label: "All roles", value: "all" },
              { count: roleCount("owner"), label: "Owner", value: "owner" },
              { count: roleCount("editor"), label: "Editor", value: "editor" },
              { count: roleCount("approver"), label: "Approver", value: "approver" },
            ],
            value: options.roleFilter,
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
        searchAriaLabel: "Search members",
        searchPlaceholder: "Search by name or email…",
        searchValue: options.searchQuery,
      }),
    options.activeTab === "members" &&
      sortedMembers.length === 0 &&
      PealEmptyState(h, {
        ...(workspace.members.length > 0
          ? {
              action: [
                PealButton(h, {
                  children: ["Clear filters"],
                  onPress: options.onClearFilters,
                  size: "sm",
                  variant: "secondary",
                }),
              ],
            }
          : {}),
        description:
          workspace.members.length > 0
            ? "Try clearing filters or searching by a different name or email."
            : "Invite teammates to collaborate in this workspace.",
        title: workspace.members.length > 0 ? "No matching members" : "No members yet",
        variant: "invitations",
      }),
    options.activeTab === "members" &&
      sortedMembers.length > 0 &&
      PealSettingsListCard(h, {
        children: sortedMembers.map((member) => {
          const isSoleOwner = member.role === "owner" && ownerCount <= 1;
          const mfaOn = member.mfaEnabled === true;

          return h.div
            .key(member.id)
            .class(
              "flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-gray-50/60 dark:hover:bg-obsidian-800/40 md:grid md:grid-cols-12 md:items-center md:gap-4",
            )
            .children(
              h.div
                .class(
                  cx(
                    "flex w-full min-w-0 items-center gap-3 md:w-auto",
                    showMfa ? "md:col-span-6" : "md:col-span-8",
                  ),
                )
                .children(
                  h.span
                    .attr("aria-hidden", "true")
                    .class(
                      "flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground",
                    )
                    .children(initialsOf(member.name)),
                  h.div
                    .class("min-w-0")
                    .children(
                      h.p
                        .class("truncate text-[13.5px] font-medium text-foreground")
                        .children(member.name),
                      showEmail &&
                        h.p.class("truncate text-xs text-muted-foreground").children(member.email),
                    ),
                ),
              h.div.class("md:col-span-3").children(
                PealSelect(h, {
                  className: "w-32",
                  disabled: isSoleOwner,
                  hideLabel: true,
                  id: `member-role-${member.id}`,
                  label: `Role for ${member.name}`,
                  onChange: (value) =>
                    options.onUpdateMemberRole(
                      member.id,
                      isMemberRole(value) ? value : member.role,
                    ),
                  options: memberRoleOptions,
                  size: "sm",
                  ...(isSoleOwner ? { title: "At least one owner is required" } : {}),
                  value: member.role,
                }),
              ),
              showMfa && h.div.class("md:col-span-2").children(renderMfaIndicator(h, mfaOn)),
              h.div.class("flex justify-end md:col-span-1").children(
                PealActionMenu(h, {
                  ariaLabel: `Actions for ${member.name}`,
                  items: [
                    {
                      danger: true,
                      disabled: isSoleOwner,
                      id: "remove",
                      label: isSoleOwner ? "Sole owner (protected)" : "Remove member",
                      onSelect: options.onRemoveMember(member.id),
                    },
                  ],
                  onClose: options.onCloseMenus,
                  onToggle: options.onToggleRowMenu(`member-${member.id}`),
                  open: options.openRowMenuId === `member-${member.id}`,
                }),
              ),
            );
        }),
        columns: [
          { className: showMfa ? "md:col-span-6" : "md:col-span-8", label: "Name" },
          { className: "md:col-span-3", label: "Role" },
          ...(showMfa ? [{ className: "md:col-span-2", label: "Enabled MFA" }] : []),
          { align: "right" as const, className: "md:col-span-1", label: "" },
        ],
        footerText: formatViewingCount(sortedMembers.length, workspace.members.length, "member"),
        headerClassName: "md:grid-cols-12",
      }),
    options.activeTab === "invitations" &&
      workspace.invitations.length === 0 &&
      PealEmptyState(h, {
        action: [
          PealButton(h, {
            children: ["Invite member"],
            onPress: options.onOpenInviteModal,
            size: "sm",
            variant: "primary",
          }),
        ],
        description: "Invite teammates with zero per-seat charges.",
        title: "No pending invitations",
        variant: "invitations",
      }),
    options.activeTab === "invitations" &&
      workspace.invitations.length > 0 &&
      PealSettingsListCard(h, {
        children: workspace.invitations.map((invite) =>
          h.div
            .key(invite.id)
            .class(
              "flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-gray-50/60 dark:hover:bg-obsidian-800/40",
            )
            .children(
              h.div
                .class("min-w-0")
                .children(
                  h.p
                    .class("truncate text-[13.5px] font-medium text-foreground")
                    .children(invite.email),
                  h.p.class("text-xs text-muted-foreground").children(invite.validity),
                ),
              h.div.class("flex items-center gap-2").children(
                PealBadge(h, { label: memberRoleLabels[invite.role], tone: "neutral" }),
                PealCopyButton(h, {
                  ariaLabel: `Copy invite link for ${invite.email}`,
                  copied: options.copiedFieldId === `invite-${invite.id}`,
                  onCopy: options.onCopyInviteLink(invite.id, invite.email),
                }),
                PealActionMenu(h, {
                  ariaLabel: `Actions for ${invite.email}`,
                  items: [
                    {
                      id: "copy-invite",
                      label: "Copy invite link",
                      onSelect: options.onCopyInviteLink(invite.id, invite.email),
                    },
                    {
                      danger: true,
                      id: "revoke-invite",
                      label: "Revoke invitation",
                      onSelect: options.onRevokeInvitation(invite.id),
                    },
                  ],
                  onClose: options.onCloseMenus,
                  onToggle: options.onToggleRowMenu(`invite-${invite.id}`),
                  open: options.openRowMenuId === `invite-${invite.id}`,
                }),
              ),
            ),
        ),
        footerText: formatViewingCount(
          workspace.invitations.length,
          workspace.invitations.length,
          "invitation",
        ),
        listHeader: "Pending invitations",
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
      ? "1 existing X account was connected with a different X app. Reconnect it in Settings → Connections so publishing uses your workspace's BYO X App."
      : `${String(count)} existing X accounts were connected with a different X app. Reconnect them in Settings → Connections so publishing uses your workspace's BYO X App.`,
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

    return PealCallout(h, {
      ...(options.onOpenConnectionsSettings !== undefined
        ? {
            action: [
              PealButton(h, {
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
    return PealCallout(h, {
      body: "X accounts connected before adding a BYO X App stay on Peal's X app. After saving, reconnect them in Settings → Connections so they publish through your workspace's BYO X App.",
      key: "byo-x-existing-connections-info",
      title: "Existing X accounts will need reconnecting after setup",
      tone: "info",
    });
  }

  return null;
};

const renderByoXChangeWarning = <M>(
  h: Html.H<M>,
  configured: boolean,
  isChangingClientId: boolean,
) => {
  if (!configured) {
    return null;
  }

  return PealCallout(h, {
    body: isChangingClientId
      ? "X accounts connected with the previous X app will stop refreshing and must be reconnected in Settings → Connections to keep publishing. Rotating only the Client Secret with the same Client ID does not require reconnecting."
      : "X accounts connected with the previous app will need to be reconnected in Settings → Connections to keep publishing if you change the Client ID or remove the BYO X App. Rotating only the Client Secret keeps existing connections active.",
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

  return h.div.class("space-y-4 border-t border-border pt-5").children(
    renderByoXChangeWarning(h, options.configured, options.isChangingClientId),
    h.div.class("grid grid-cols-1 gap-4 sm:grid-cols-2").children(
      PealInput(h, {
        id: "byo-x-client-id",
        label: "X OAuth 2.0 Client ID",
        onInput: options.onChangeClientId,
        placeholder: "X Developer App Client ID",
        value: options.clientIdValue,
      }),
      h.div.class("space-y-1.5").children(
        h.label
          .attr("for", "byo-x-client-secret")
          .class("block text-[13px] font-medium text-gray-700 dark:text-obsidian-200")
          .children("X OAuth 2.0 Client Secret"),
        h.input
          .attrs({
            autocomplete: "off",
            id: "byo-x-client-secret",
            placeholder: "••••••••••••••••",
            type: "password",
          })
          .class(
            "h-10 w-full rounded-xl border border-gray-200 bg-white px-3.5 text-sm text-gray-950 shadow-xs transition-[border-color,box-shadow] duration-150 placeholder:text-gray-500 focus:border-blue-400 focus:outline-none focus:ring-[3px] focus:ring-blue-500/15 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-white dark:placeholder:text-obsidian-400",
          )
          .value(options.clientSecretValue)
          .on("input", ({ value }) => options.onChangeClientSecret(value)),
      ),
    ),
    h.div.class("flex flex-wrap items-center justify-end gap-2").children(
      options.configured &&
        options.onRemove !== undefined &&
        PealButton(h, {
          children: ["Remove BYO X App"],
          onPress: options.onRemove,
          size: "sm",
          variant: "ghost",
        }),
      PealButton(h, {
        children: ["Save BYO X App"],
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
  const verifiedBadgeLabel = configured
    ? `BYO X App saved${existingClientId.length > 0 ? ` (${existingClientId})` : ""}`
    : "BYO X App credentials not configured";
  const formAvailable =
    options.onChangeByoXClientId !== undefined &&
    options.onChangeByoXClientSecret !== undefined &&
    options.onSaveByoXApp !== undefined;

  return h.div.class("space-y-3").children(
    h.div.class("flex flex-wrap items-center gap-2").children(
      PealBadge(h, {
        label: verifiedBadgeLabel,
        tone: configured ? "success" : "yellow",
      }),
    ),
    h.p
      .class("text-xs text-muted-foreground")
      .children(
        "Uses your workspace's own X developer credentials with $0 Peal pass-through billing (enables X link posts directly under your own X API account).",
      ),
    renderByoXReconnectNotice(h, {
      configured,
      hasConnectedXAccounts: workspace.connections.some((conn) => conn.platform === "x"),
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
  );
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
  h.div.children(
    h.p.class("text-[13px] text-muted-foreground").children(stat.label),
    h.p
      .class(
        "mt-1 text-[28px] leading-8 font-normal tracking-[-0.02em] tabular-nums text-foreground",
      )
      .children(stat.value),
    h.div
      .class("mt-3 h-1.5 w-full overflow-hidden rounded-full bg-muted")
      .children(
        h.div
          .attr("style", `width:${String(stat.percent)}%`)
          .class("h-full rounded-full bg-blue-500"),
      ),
    h.p.class("mt-2 text-xs tabular-nums text-muted-foreground").children(stat.caption),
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

/** `/:workspace/settings/billing` — Clean 2-column usage cards, USD plans (or self-hosted $0 view), and upfront X caps. */
export const WorkspaceBillingSettingsView = <M>(
  h: Html.H<M>,
  options: WorkspaceBillingViewOptions<M>,
) => {
  const { workspace } = options;
  const isSelfHosted =
    options.serverBillingEnabled === false || workspace.planTier === "selfHosted";
  const effectiveTier: PlanTier = isSelfHosted ? "selfHosted" : workspace.planTier;
  const current = planRateCard[effectiveTier];
  const connectedAccounts = activeConnections(workspace).length;
  const accountsPct =
    current.includedSocialAccounts === null
      ? 0
      : Math.min(100, Math.round((connectedAccounts / current.includedSocialAccounts) * 100));
  const { includedModeCopy, showByoXAppSection, xPct, xUsageCaption } = resolveXUsageSummary({
    byoXAppConfigured: workspace.byoXAppConfigured,
    effectiveTier,
    isSelfHosted,
    xBillingMode: workspace.xBillingMode,
    xIncluded: current.includedMonthlyStandardXPosts,
    xPostsUsedThisMonth: workspace.xPostsUsedThisMonth,
  });

  return h.div.class("space-y-6").children(
    // 1. Current Plan & 2-Column Usage Summary Cards
    PealSettingsFormCard(h, {
      children: [
        h.div.class("space-y-6 pt-2").children(
          h.div.class("grid grid-cols-1 gap-x-10 gap-y-6 sm:grid-cols-2").children(
            renderUsageStat(h, {
              caption:
                accountLimitOnPlan(workspace, effectiveTier) === 0
                  ? "None here: your other Free workspace uses the Free accounts"
                  : accountUsageCaption(effectiveTier, connectedAccounts),
              label: "Connected accounts",
              percent: accountsPct,
              value: String(connectedAccounts),
            }),
            renderUsageStat(h, {
              caption: xUsageCaption,
              label: "Monthly standard X posts",
              percent: xPct,
              value: String(workspace.xPostsUsedThisMonth),
            }),
          ),
          h.p
            .class("max-w-[75ch] text-xs leading-relaxed text-muted-foreground")
            .children(
              isSelfHosted
                ? "Billing is disabled on this self-hosted Peal instance. All features, client links, ads approvals, and X link posts run under your own provider credentials."
                : `X link posts (${formatUsdCents(xApiCostCents.linkPost, { showZeroDecimals: true })}/link) are blocked on Peal Cloud (use Bring Your Own X App or self-host) · X analytics opt-in: $0.005/read.`,
            ),
        ),
      ],
      description: isSelfHosted
        ? "Running self-hosted AGPL-3.0 mode with $0 Peal subscription charges and unlimited seats."
        : "Billed monthly in USD, plus tax where it applies. Unlimited team seats.",
      fullWidth: true,
      headerAction: [
        PealBadge(h, {
          label: (() => {
            if (isSelfHosted) {
              return "Self-hosted · $0";
            }

            return workspace.billingCancelled
              ? "Cancelled (period end)"
              : `${planDisplayName[effectiveTier]} · ${formatUsdCents(monthlyPlanUsdCents(effectiveTier, connectedAccounts))}/mo`;
          })(),
          tone: workspace.billingCancelled ? "yellow" : "blue",
        }),
      ],
      key: "billing-usage-card",
      title: `${planDisplayName[effectiveTier]} plan`,
    }),

    // 2. Plan Comparison / Switcher derived strictly from planRateCard (hidden on self-hosted)
    !isSelfHosted &&
      PealSettingsFormCard(h, {
        children: [
          h.div.class("grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4").children(
            cloudTiers.map((tier) => {
              const ent = planRateCard[tier];
              const isCurrent = workspace.planTier === tier;
              const features: readonly string[] = [
                accountAllowanceFeature(tier),
                ...(tier === "free" ? ["1 Free workspace per person"] : []),
                xAllowanceFeature(ent.includedMonthlyStandardXPosts),
                "Unlimited team seats",
                "Client Connect & Review links",
                "Ads Approvals",
                "MCP, CLI & SDK included",
              ];

              return h.div
                .key(`plan-${tier}`)
                .class(
                  cx(
                    "flex flex-col justify-between rounded-xl border p-5",
                    isCurrent ? "border-blue-500 dark:border-blue-400" : "border-border",
                  ),
                )
                .children(
                  h.div
                    .class("space-y-3")
                    .children(
                      h.div
                        .class("flex items-center justify-between gap-2")
                        .children(
                          h.span
                            .class("text-sm font-medium text-foreground")
                            .children(planDisplayName[tier]),
                          h.span
                            .class("text-sm tabular-nums text-muted-foreground")
                            .children(
                              ent.monthlyPriceUsdCents > 0
                                ? `${formatUsdCents(ent.monthlyPriceUsdCents)}/mo excl. tax`
                                : `${formatUsdCents(ent.monthlyPriceUsdCents)}/mo`,
                            ),
                        ),
                      h.ul
                        .class("space-y-1.5 text-xs text-muted-foreground")
                        .children(
                          features.map((item) =>
                            h.li
                              .key(`${tier}-${item}`)
                              .class("flex items-center gap-1.5")
                              .children(renderPlanCheck(h), h.span.children(item)),
                          ),
                        ),
                    ),
                  h.div.class("mt-4").children(
                    PealButton(h, {
                      children: [isCurrent ? "Current plan" : `Switch to ${planDisplayName[tier]}`],
                      className: "w-full",
                      disabled: isCurrent,
                      onPress: options.onChangePlanTier(tier),
                      size: "sm",
                      variant:
                        planRank(tier) === planRank(workspace.planTier) + 1
                          ? "primary"
                          : "secondary",
                    }),
                  ),
                );
            }),
          ),
          options.serverBillingEnabled === true &&
            h.p
              .class(
                "mt-4 border-t border-border pt-3 text-xs leading-relaxed text-muted-foreground",
              )
              .children(
                "Paid plans are billed monthly in USD (excl. tax). Sold through Link, LLC (merchant of record), which adds applicable sales tax or VAT at checkout. Consumers keep a 14-day right of withdrawal and free consumer mediation. See our ",
                h.a
                  .attrs({
                    href: "https://peal.social/legal/terms-of-service",
                    rel: "noopener noreferrer",
                    target: "_blank",
                  })
                  .class("underline hover:text-foreground")
                  .children("Terms of Service"),
                ", ",
                h.a
                  .attrs({
                    href: "https://peal.social/legal/privacy-policy",
                    rel: "noopener noreferrer",
                    target: "_blank",
                  })
                  .class("underline hover:text-foreground")
                  .children("Privacy Policy"),
                ", ",
                h.a
                  .attrs({
                    href: "https://peal.social/legal/legal-notice",
                    rel: "noopener noreferrer",
                    target: "_blank",
                  })
                  .class("underline hover:text-foreground")
                  .children("Legal Notice"),
                ", and ",
                h.a
                  .attrs({
                    href: "https://link.com/terms",
                    rel: "noopener noreferrer",
                    target: "_blank",
                  })
                  .class("underline hover:text-foreground")
                  .children("Link Buyer Terms"),
                ".",
              ),
        ],
        description:
          "Every plan has every feature. Pick one for its accounts and X posts, and change at any time.",
        fullWidth: true,
        key: "billing-tiers-card",
        title: "Plans",
      }),

    // 3. X API usage and billing mode
    PealSettingsFormCard(h, {
      children: [
        h.div.class("space-y-4").children(
          h.div.children(
            PealSegmented(h, {
              ariaLabel: "How this workspace pays for X posts",
              items: (["includedAllowance", "byoApp"] as const).map((mode) => ({
                children: [xModeLabel(mode)],
                id: mode,
              })),
              onSelect: options.onChangeXBillingMode,
              size: "md",
              value: workspace.xBillingMode === "byoApp" ? "byoApp" : "includedAllowance",
            }),
          ),
          workspace.xBillingMode !== "byoApp" &&
            h.p.class("text-xs text-muted-foreground").children(includedModeCopy),
          showByoXAppSection && renderByoXAppSection(h, options),
        ),
      ],
      description: "Choose how this workspace pays for X posts.",
      footerHint: `Standard X post cost: $${(xApiCostCents.standardPost / 100).toFixed(3)} · Link post (${formatUsdCents(xApiCostCents.linkPost, { showZeroDecimals: true })}): blocked on Peal Cloud (BYO X App or self-host required).`,
      key: "billing-x-mode-card",
      title: "X API usage and billing mode",
    }),

    // 4. Payment Method, Invoices & Self-Serve Cancellation (hidden on self-hosted)
    !isSelfHosted &&
      PealSettingsFormCard(h, {
        children: [
          h.div.class("space-y-4").children(
            h.div.class("flex flex-wrap items-center justify-between gap-3").children(
              h.div
                .class("space-y-0.5")
                .children(
                  h.p
                    .class("text-[13.5px] font-medium text-foreground")
                    .children(workspace.cardOnFile ?? "No payment method on file"),
                  h.p
                    .class("text-xs text-muted-foreground")
                    .children(
                      workspace.billingCancelled
                        ? "Plan cancels at the end of the current billing period."
                        : "Remove your card or cancel at any time.",
                    ),
                ),
              h.div.class("flex flex-wrap items-center gap-2").children(
                options.onOpenBillingPortal !== undefined &&
                  workspace.cardOnFile !== null &&
                  PealButton(h, {
                    children: ["Manage in Stripe"],
                    onPress: options.onOpenBillingPortal,
                    size: "sm",
                    variant: "secondary",
                  }),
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
                    onPress: options.onOpenCancelPlanModal,
                    size: "sm",
                    variant: "danger",
                  }),
              ),
            ),
            workspace.planTier !== "free" &&
              options.onOpenWithdrawModal !== undefined &&
              h.div
                .class(
                  "flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4",
                )
                .children(
                  h.div
                    .class("min-w-0 max-w-[65ch] space-y-0.5")
                    .children(
                      h.p
                        .class("text-[13.5px] font-medium text-foreground")
                        .children("14-day right of withdrawal"),
                      h.p
                        .class("text-xs text-muted-foreground")
                        .children(
                          workspace.boughtAsBusiness === true
                            ? "This right is for consumers. You gave a business tax ID when you subscribed, so it doesn't apply to this plan. If you bought it as a consumer, email legal@peal.social."
                            : "Consumers can withdraw within 14 days of subscribing for an immediate end and full refund with no fee (French Consumer Code, Art. L221-18 & L221-21). Cancel plan above stops renewal at period end without refund.",
                        ),
                    ),
                  workspace.boughtAsBusiness !== true &&
                    PealButton(h, {
                      children: ["Withdraw from contract here"],
                      onPress: options.onOpenWithdrawModal,
                      size: "sm",
                      variant: "secondary",
                    }),
                ),
            workspace.invoices.length > 0 &&
              h.div.class("border-t border-border pt-4").children(
                h.div
                  .class("mb-2 flex items-center justify-between gap-2")
                  .children(
                    h.h3.class("text-[13.5px] font-medium text-foreground").children("Invoices"),
                    h.span
                      .class("text-xs tabular-nums text-muted-foreground")
                      .children(`${String(workspace.invoices.length)} records`),
                  ),
                h.div.class("divide-y divide-border").children(
                  workspace.invoices.map((invoice) =>
                    h.div
                      .key(invoice.id)
                      .class("flex flex-wrap items-center justify-between gap-3 py-3 text-xs")
                      .children(
                        h.div.children(
                          h.p.class("font-medium text-foreground").children(invoice.period),
                          h.p.class("text-muted-foreground").children(invoice.date),
                        ),
                        h.div.class("flex items-center gap-2.5").children(
                          h.span
                            .class("font-mono font-medium tabular-nums text-foreground")
                            .children(formatUsdCents(invoice.amountCents)),
                          PealBadge(h, {
                            label: invoice.status === "paid" ? "Paid" : "Upcoming",
                            tone: invoice.status === "paid" ? "success" : "neutral",
                          }),
                        ),
                      ),
                  ),
                ),
              ),
          ),
        ],
        description: "Your card, your invoices, and a cancel button.",
        fullWidth: true,
        key: "billing-payment-card",
        title: "Payment method and invoices",
      }),
  );
};

interface WorkspaceSecurityViewOptions<M> {
  readonly activeFilterCategory: string | null;
  readonly auditCategory: AuditCategoryFilter;
  readonly auditSearch: string;
  readonly auditSort: AuditSort;
  readonly copiedFieldId: string | null;
  readonly displayProps: readonly string[];
  readonly filterQuery: string;
  readonly onBackFilterCategory: M;
  readonly onChangeAuditCategory: (category: AuditCategoryFilter) => M;
  readonly onChangeAuditSearch: (query: string) => M;
  readonly onChangeAuditSort: (sort: AuditSort) => M;
  readonly onChangeFilterQuery: (query: string) => M;
  readonly onChangeSamlCertificateDraft?: (cert: string) => M;
  readonly onChangeSamlDomainDraft?: (domain: string) => M;
  readonly onChangeSamlEntryPointDraft?: (url: string) => M;
  readonly onChangeSamlIssuerDraft?: (issuer: string) => M;
  readonly onChangeSamlMetadataUrlDraft: (url: string) => M;
  readonly onClearAuditFilters: M;
  readonly onCloseMenus: M;
  readonly onCopySecurityValue: (fieldId: string, label: string, value: string) => M;
  readonly onOpenFilterCategory: (categoryId: string) => M;
  readonly onResetDisplay: M;
  readonly onRotateScimToken: M;
  readonly onSaveSamlConfig: M;
  readonly onToggleDisplayProp: (propId: string) => M;
  readonly onToggleFilterBarMenu: (menu: PealFilterBarMenu) => M;
  readonly onToggleSamlEnabled: (enabled: boolean) => M;
  readonly onToggleScimEnabled: (enabled: boolean) => M;
  readonly onVerifySamlDomain?: M;
  readonly openFilterBarMenu: PealFilterBarMenu | null;
  readonly samlCertificateDraft?: string;
  readonly samlDomainDraft?: string;
  readonly samlEntryPointDraft?: string;
  readonly samlIssuerDraft?: string;
  readonly samlMetadataUrlDraft: string;
  readonly samlVerifyingDomain?: boolean;
  readonly workspace: SampleWorkspace;
}

/** `/:workspace/settings/security` — Inner-bordered SAML SSO, SCIM directory sync, and audit logs. */
export const WorkspaceSecuritySettingsView = <M>(
  h: Html.H<M>,
  options: WorkspaceSecurityViewOptions<M>,
) => {
  const { workspace } = options;
  const query = options.auditSearch.trim().toLowerCase();
  const domainDraft = options.samlDomainDraft ?? workspace.samlSso.domain;
  const entryPointDraft = options.samlEntryPointDraft ?? workspace.samlSso.entryPoint ?? "";
  const issuerDraft = options.samlIssuerDraft ?? workspace.samlSso.issuer ?? "";
  const certDraft = options.samlCertificateDraft ?? workspace.samlSso.certificate ?? "";
  const samlDirty =
    options.samlMetadataUrlDraft.trim() !== workspace.samlSso.metadataUrl ||
    domainDraft.trim().toLowerCase() !== workspace.samlSso.domain ||
    entryPointDraft.trim() !== (workspace.samlSso.entryPoint ?? "") ||
    issuerDraft.trim() !== (workspace.samlSso.issuer ?? "") ||
    certDraft.trim() !== (workspace.samlSso.certificate ?? "");
  const showIp = options.displayProps.includes("ip");
  const showTarget = options.displayProps.includes("target");
  const displayDirty =
    options.auditSort !== "newest" ||
    options.displayProps.length !== defaultAuditDisplayProps.length;

  const categoryCount = (category: SampleAuditLog["category"]): number =>
    workspace.auditLogs.filter((entry) => entry.category === category).length;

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

  const timestampById =
    options.auditSort === "newest"
      ? new Map(filteredLogs.map((entry) => [entry.id, parseLogTimestampMs(entry.timestamp)]))
      : null;

  const sortedLogs = filteredLogs.toSorted((left, right) => {
    if (options.auditSort === "actor") {
      return left.actor.localeCompare(right.actor);
    }

    return (
      (timestampById?.get(right.id) ?? 0) - (timestampById?.get(left.id) ?? 0) ||
      right.id.localeCompare(left.id)
    );
  });

  const scimHasToken = workspace.scim.tokenPrefix.trim().length > 0;
  let scimTokenDisplay = "No token generated yet — click Rotate token";
  if (scimHasToken) {
    scimTokenDisplay = workspace.scim.tokenPrefix.includes("•")
      ? workspace.scim.tokenPrefix
      : `${workspace.scim.tokenPrefix}••••••••`;
  }
  const hasDomain = workspace.samlSso.domain.trim().length > 0;
  const domainVerified = workspace.samlSso.domainVerified === true;
  const verificationToken = workspace.samlSso.verificationToken ?? "";
  const txtHost = hasDomain ? `_peal-sso-verify.${workspace.samlSso.domain}` : "";

  return h.div.class("space-y-6").children(
    PealSettingsFormCard(h, {
      children: [
        h.div.class("space-y-5").children(
          h.div.class("space-y-4").children(
            h.div.class("grid grid-cols-1 gap-4 sm:grid-cols-2").children(
              options.onChangeSamlDomainDraft !== undefined
                ? PealInput(h, {
                    id: "saml-domain",
                    label: "Company SSO domain",
                    onInput: options.onChangeSamlDomainDraft,
                    placeholder: "company.example",
                    value: domainDraft,
                  })
                : renderReadonlyCopyField(h, {
                    copied: options.copiedFieldId === "saml-domain",
                    disabled: !hasDomain,
                    id: "saml-domain",
                    label: "Company SSO domain",
                    onCopy: options.onCopySecurityValue(
                      "saml-domain",
                      "SSO domain",
                      workspace.samlSso.domain,
                    ),
                    value: workspace.samlSso.domain || "Not configured",
                  }),
              PealInput(h, {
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
                PealInput(h, {
                  id: "saml-entry-point",
                  label: "IdP SSO Entry Point URL",
                  onInput: options.onChangeSamlEntryPointDraft,
                  placeholder: "https://idp.company.example/sso/saml",
                  type: "url",
                  value: entryPointDraft,
                }),
                options.onChangeSamlIssuerDraft !== undefined &&
                  PealInput(h, {
                    id: "saml-issuer",
                    label: "IdP Issuer (optional)",
                    onInput: options.onChangeSamlIssuerDraft,
                    placeholder: "https://idp.company.example",
                    value: issuerDraft,
                  }),
              ),
            options.onChangeSamlCertificateDraft !== undefined &&
              PealTextarea(h, {
                id: "saml-certificate",
                label: "IdP X.509 Signing Certificate (PEM)",
                onInput: options.onChangeSamlCertificateDraft,
                placeholder: "-----BEGIN CERTIFICATE-----\n...\n-----END CERTIFICATE-----",
                rows: 3,
                value: certDraft,
              }),
            hasDomain &&
              !domainVerified &&
              verificationToken.length > 0 &&
              h.div
                .class("space-y-3 rounded-xl bg-amber-50 p-4 text-xs dark:bg-amber-500/10")
                .children(
                  h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                    h.p
                      .class("font-medium text-amber-900 dark:text-amber-200")
                      .children("Verify domain ownership via DNS TXT record"),
                    options.onVerifySamlDomain !== undefined &&
                      PealButton(h, {
                        children: [
                          options.samlVerifyingDomain === true
                            ? "Checking DNS…"
                            : "Verify DNS domain",
                        ],
                        disabled: options.samlVerifyingDomain === true,
                        onPress: options.onVerifySamlDomain,
                        size: "sm",
                        variant: "secondary",
                      }),
                  ),
                  h.p
                    .class("text-amber-900 dark:text-amber-200")
                    .children(
                      "SAML sign-in and directory sync need this record. Peal asks for a new one when the domain, certificate, issuer or entry point changes.",
                    ),
                  h.div.class("grid grid-cols-1 gap-2 sm:grid-cols-2").children(
                    renderReadonlyCopyField(h, {
                      copied: options.copiedFieldId === "saml-txt-host",
                      id: "saml-txt-host",
                      label: "TXT Host",
                      onCopy: options.onCopySecurityValue("saml-txt-host", "DNS TXT Host", txtHost),
                      value: txtHost,
                    }),
                    renderReadonlyCopyField(h, {
                      copied: options.copiedFieldId === "saml-txt-val",
                      id: "saml-txt-val",
                      label: "TXT Value",
                      onCopy: options.onCopySecurityValue(
                        "saml-txt-val",
                        "DNS TXT Value",
                        verificationToken,
                      ),
                      value: verificationToken,
                    }),
                  ),
                ),
            h.div.class("grid grid-cols-1 gap-4 sm:grid-cols-2").children(
              renderReadonlyCopyField(h, {
                copied: options.copiedFieldId === "saml-acs",
                id: "saml-acs-url",
                label: "ACS URL",
                onCopy: options.onCopySecurityValue(
                  "saml-acs",
                  "ACS URL",
                  workspace.samlSso.acsUrl,
                ),
                value: workspace.samlSso.acsUrl,
              }),
              renderReadonlyCopyField(h, {
                copied: options.copiedFieldId === "saml-entity",
                id: "saml-entity-id",
                label: "Entity ID",
                onCopy: options.onCopySecurityValue(
                  "saml-entity",
                  "Entity ID",
                  workspace.samlSso.entityId,
                ),
                value: workspace.samlSso.entityId,
              }),
            ),
          ),
          h.div.class("border-t border-border pt-5").children(
            PealSwitch(h, {
              align: "right",
              checked: workspace.samlSso.enabled,
              description: "Members can still sign in with their other methods.",
              label: "Allow sign-in with SAML",
              name: "saml-enabled",
              onToggle: options.onToggleSamlEnabled,
            }),
          ),
        ),
      ],
      description:
        "Set up SAML Single Sign-On (SSO) to allow your team to sign in with your identity provider.",
      footerAction: [
        PealButton(h, {
          children: ["Save changes"],
          disabled: !samlDirty,
          onPress: options.onSaveSamlConfig,
          size: "sm",
          variant: "primary",
        }),
      ],
      footerHint: (() => {
        if (!hasDomain) {
          return "Configure and verify a domain to turn on SAML sign-in.";
        }

        return domainVerified
          ? `Verified domain: ${workspace.samlSso.domain}`
          : `Domain pending DNS verification: ${workspace.samlSso.domain}`;
      })(),
      fullWidth: true,
      headerAction: [
        hasDomain &&
          PealBadge(h, {
            label: domainVerified ? "DNS verified" : "DNS unverified",
            tone: domainVerified ? "success" : "yellow",
          }),
        PealBadge(h, {
          label: workspace.samlSso.enabled ? "Configured" : "Not enabled",
          tone: workspace.samlSso.enabled ? "success" : "neutral",
        }),
      ],
      key: "security-saml-card",
      title: "SAML Single Sign-On",
    }),
    PealSettingsFormCard(h, {
      children: [
        h.div.class("space-y-5").children(
          h.div.class("grid grid-cols-1 gap-4 sm:grid-cols-2").children(
            renderReadonlyCopyField(h, {
              copied: options.copiedFieldId === "scim-endpoint",
              id: "scim-endpoint",
              label: "SCIM Endpoint",
              onCopy: options.onCopySecurityValue(
                "scim-endpoint",
                "SCIM Endpoint",
                workspace.scim.endpointUrl,
              ),
              value: workspace.scim.endpointUrl,
            }),
            renderReadonlyCopyField(h, {
              copied: options.copiedFieldId === "scim-token",
              disabled: !scimHasToken,
              id: "scim-token",
              label: "Bearer token prefix",
              onCopy: options.onCopySecurityValue(
                "scim-token",
                "SCIM token prefix",
                workspace.scim.tokenPrefix,
              ),
              value: scimTokenDisplay,
            }),
          ),
          h.div.class("border-t border-border pt-5").children(
            PealSwitch(h, {
              align: "right",
              checked: workspace.scim.enabled,
              label: "Enable SCIM 2.0 directory sync",
              name: "scim-enabled",
              onToggle: options.onToggleScimEnabled,
            }),
          ),
        ),
      ],
      description:
        "Automatically provision and deprovision users from your identity provider. Needs a verified company SSO domain.",
      footerAction: [
        PealButton(h, {
          children: ["Rotate token"],
          onPress: options.onRotateScimToken,
          size: "sm",
          variant: "secondary",
        }),
      ],
      footerHint: `${String(workspace.scim.syncedGroups)} synced members · Last sync: ${workspace.scim.lastSyncAt}`,
      fullWidth: true,
      headerAction: [
        PealBadge(h, {
          label: workspace.scim.enabled ? "Active" : "Inactive",
          tone: workspace.scim.enabled ? "success" : "neutral",
        }),
      ],
      key: "security-scim-card",
      title: "Directory sync",
    }),
    h.section.class("space-y-3").children(
      h.div
        .class("space-y-0.5")
        .children(
          h.h2.class("text-[15px] font-medium text-foreground").children("Audit logs"),
          h.p
            .class("text-[13px] text-muted-foreground")
            .children(
              "Ad approvals, key rotations, and token updates in this workspace. Entries can't be edited.",
            ),
        ),
      PealFilterSortBar(h, {
        activeFilterCategory: options.activeFilterCategory,
        display: {
          isDirty: displayDirty,
          onReset: options.onResetDisplay,
          ordering: {
            id: "audit-sort",
            label: "Ordering",
            onChange: (value) => options.onChangeAuditSort(isAuditSort(value) ? value : "newest"),
            options: [
              { label: "Most recent", value: "newest" },
              { label: "Actor A–Z", value: "actor" },
            ],
            value: options.auditSort,
          },
          properties: auditPropertyLabels.map((prop) => ({
            active: options.displayProps.includes(prop.id),
            id: prop.id,
            label: prop.label,
            onToggle: options.onToggleDisplayProp(prop.id),
          })),
        },
        filterQuery: options.filterQuery,
        filters: [
          {
            ...(options.auditCategory !== "all"
              ? { activeLabel: auditCategoryLabels[options.auditCategory] }
              : {}),
            icon: pealIcons.shield,
            id: "audit-cat-filter",
            label: "Category",
            onChange: (value) =>
              options.onChangeAuditCategory(isAuditCategoryFilter(value) ? value : "all"),
            onClear: options.onChangeAuditCategory("all"),
            options: [
              { count: workspace.auditLogs.length, label: "All categories", value: "all" },
              { count: categoryCount("ads"), label: "Ads", value: "ads" },
              { count: categoryCount("connections"), label: "Connections", value: "connections" },
              { count: categoryCount("keys"), label: "API Keys", value: "keys" },
              { count: categoryCount("auth"), label: "Auth", value: "auth" },
              { count: categoryCount("workspace"), label: "Workspace", value: "workspace" },
            ],
            value: options.auditCategory,
          },
        ],
        onBackFilterCategory: options.onBackFilterCategory,
        onChangeFilterQuery: options.onChangeFilterQuery,
        onChangeSearch: options.onChangeAuditSearch,
        onClearAll: options.onClearAuditFilters,
        onCloseMenu: options.onCloseMenus,
        onOpenFilterCategory: options.onOpenFilterCategory,
        onToggleMenu: options.onToggleFilterBarMenu,
        openMenu: options.openFilterBarMenu,
        searchAriaLabel: "Search audit logs",
        searchPlaceholder: "Search actor or action…",
        searchValue: options.auditSearch,
      }),
      PealSettingsListCard(h, {
        children: [
          sortedLogs.length === 0 &&
            h.div.class("flex flex-col items-center gap-3 px-5 py-8 text-center").children(
              h.p
                .class("text-xs text-muted-foreground")
                .children(
                  workspace.auditLogs.length === 0
                    ? "No audit events recorded yet."
                    : "No matching audit events.",
                ),
              workspace.auditLogs.length > 0 &&
                PealButton(h, {
                  children: ["Clear filters"],
                  onPress: options.onClearAuditFilters,
                  size: "sm",
                  variant: "secondary",
                }),
            ),
          ...sortedLogs.map((entry) =>
            h.div
              .key(entry.id)
              .class(
                "flex flex-col gap-1.5 px-5 py-3.5 text-xs transition-colors hover:bg-gray-50/60 dark:hover:bg-obsidian-800/40 md:grid md:grid-cols-12 md:items-center md:gap-4",
              )
              .children(
                h.div
                  .class(showTarget ? "md:col-span-3" : "md:col-span-5")
                  .children(
                    h.p.class("font-medium text-foreground").children(entry.actor),
                    showIp &&
                      h.span
                        .class("font-mono text-[11px] text-muted-foreground")
                        .children(entry.ip),
                  ),
                h.div.class(showTarget ? "md:col-span-3" : "md:col-span-5").children(
                  PealBadge(h, {
                    label: entry.action,
                    tone: auditBadgeTone(entry),
                  }),
                ),
                showTarget &&
                  h.p.class("truncate text-muted-foreground md:col-span-4").children(entry.target),
                h.p
                  .class("tabular-nums text-muted-foreground md:col-span-2 md:text-right")
                  .children(entry.timestamp),
              ),
          ),
        ],
        columns: [
          { className: showTarget ? "md:col-span-3" : "md:col-span-5", label: "Actor" },
          { className: showTarget ? "md:col-span-3" : "md:col-span-5", label: "Action" },
          ...(showTarget ? [{ className: "md:col-span-4", label: "Target" }] : []),
          { align: "right" as const, className: "md:col-span-2", label: "Timestamp" },
        ],
        footerText: formatViewingCount(sortedLogs.length, workspace.auditLogs.length, "event"),
        headerClassName: "md:grid-cols-12",
      }),
    ),
  );
};
