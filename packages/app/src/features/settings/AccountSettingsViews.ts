import type { PealThemeMode } from "@peal/ui/app";
import {
  cx,
  initialsOf,
  PealBadge,
  PealButton,
  PealCallout,
  PealIdentitySettingsCard,
  PealSelect,
  PealSettingsFormCard,
  PealSettingsListCard,
  PealSwitch,
} from "@peal/ui/app";
import type { Html } from "effect/ui/html";
import type { OAuthGrantRemote } from "../../api/PealBackendClient.ts";
import { findWorkspaceByAddress, workspaceAddressOf } from "../../state/WorkspaceAddress.ts";
import type {
  SampleAccountProfile,
  SampleNotificationPrefs,
  SampleWorkspace,
} from "../../state/WorkspaceData.ts";
import type { AnalyticsConsent } from "../../telemetry/AnalyticsConsent.ts";
import { ConnectedAppsCard } from "./ConnectedAppsCard.ts";

const demoAvatarPresets: readonly string[] = ["AR", "PL", "MC", "NR"];

const collectNameInitials = (name: string): readonly string[] => {
  const parts = name
    .trim()
    .split(/\s+/u)
    .filter((part) => part.length > 0);
  const first = parts[0];
  if (first === undefined) {
    return [];
  }

  const last = parts.at(-1);

  return [
    initialsOf(name),
    first.slice(0, 2),
    first.slice(0, 1),
    ...(last !== undefined && last !== first ? [`${first[0] ?? ""}${last[0] ?? ""}`] : []),
  ];
};

const deriveAvatarPresets = (
  name: string,
  email: string,
  currentInitials: string,
  isDemoMode: boolean,
): readonly string[] => {
  if (isDemoMode) {
    return demoAvatarPresets;
  }

  const emailLocal = (email.trim().split("@")[0] ?? "").slice(0, 2);
  const raw = [currentInitials, ...collectNameInitials(name), emailLocal];
  const unique = new Set<string>();
  for (const item of raw) {
    const cleaned = item.trim().toUpperCase().slice(0, 2);
    if (cleaned.length > 0) {
      unique.add(cleaned);
    }
  }

  return unique.size > 0 ? [...unique].slice(0, 4) : ["U"];
};

const detectBrowserName = (ua: string): string => {
  if (ua.includes("Edg/")) {
    return "Edge";
  }

  if (ua.includes("Chrome/") && !ua.includes("Chromium/")) {
    return "Chrome";
  }

  if (ua.includes("Firefox/")) {
    return "Firefox";
  }

  if (ua.includes("Safari/")) {
    return "Safari";
  }

  return "Browser";
};

const detectOsName = (ua: string): string => {
  if (ua.includes("iPhone") || ua.includes("iPad") || ua.includes("iPod")) {
    return "iOS";
  }

  if (ua.includes("Macintosh") || ua.includes("Mac OS X")) {
    return "macOS";
  }

  if (ua.includes("Windows")) {
    return "Windows";
  }

  if (ua.includes("Android")) {
    return "Android";
  }

  if (ua.includes("Linux")) {
    return "Linux";
  }

  return "";
};

export const formatSessionDeviceLabel = (rawDevice: string): string => {
  const trimmed = rawDevice.trim();
  if (!trimmed.startsWith("Mozilla/")) {
    return trimmed;
  }

  const browser = detectBrowserName(trimmed);
  const os = detectOsName(trimmed);

  return os.length > 0 ? `${browser} on ${os}` : browser;
};

const SHORT_MONTHS: readonly string[] = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const formatSessionTimestamp = (rawValue: string): string => {
  const trimmed = rawValue.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})T/u.exec(trimmed);
  if (match === null) {
    return trimmed;
  }

  const year = match[1] ?? "";
  const monthIdx = Number.parseInt(match[2] ?? "1", 10) - 1;
  const day = Number.parseInt(match[3] ?? "1", 10);
  const month = SHORT_MONTHS[monthIdx];
  if (month === undefined || !Number.isFinite(day)) {
    return trimmed;
  }

  return `${month} ${String(day)}, ${year}`;
};

interface AccountGeneralViewOptions<M> {
  readonly account: SampleAccountProfile;
  readonly accountDeleted: boolean;
  readonly accountExportUrl?: string;
  readonly analyticsConsent?: AnalyticsConsent;
  readonly avatarDraft: string;
  readonly avatarMenuOpen: boolean;
  readonly copiedFieldId: string | null;
  readonly defaultWorkspaceDraft: string;
  readonly emailDraft: string;
  readonly isDemoMode?: boolean;
  readonly isLiveMode?: boolean;
  readonly nameDraft: string;
  readonly onChangeAvatarDraft: (initials: string) => M;
  readonly onChangeDefaultWorkspaceDraft: (slug: string) => M;
  readonly onChangeEmailDraft: (email: string) => M;
  readonly onChangeNameDraft: (name: string) => M;
  readonly onChooseAnalyticsConsent?: (choice: "granted" | "declined") => M;
  readonly onCloseAvatarMenu: M;
  readonly onCopyUserId: M;
  readonly onOpenDeleteAccountModal: M;
  readonly onSaveAccountDefaultWorkspace: M;
  readonly onSaveAccountIdentity: M;
  readonly onSelectAvatarFile: (filename: string) => M;
  readonly onToggleAvatarMenu: M;
  readonly workspaces: readonly SampleWorkspace[];
}

/** `/account/settings` — Unified Account identity card (Name, Email, ID, Avatar) shared with Workspace General. */
export const AccountGeneralSettingsView = <M>(
  h: Html.H<M>,
  options: AccountGeneralViewOptions<M>,
) => {
  const { account, analyticsConsent, onChooseAnalyticsConsent } = options;
  const nameDirty =
    options.nameDraft.trim().length > 0 && options.nameDraft.trim() !== account.name;
  const emailDirty =
    options.emailDraft.trim().length > 0 && options.emailDraft.trim() !== account.email;
  const avatarDirty = options.avatarDraft !== account.avatarInitials;
  const identityDirty = nameDirty || emailDirty || avatarDirty;
  const defaultWsDirty = options.defaultWorkspaceDraft !== account.defaultWorkspaceSlug;
  const defaultWorkspace = findWorkspaceByAddress(
    options.workspaces,
    options.defaultWorkspaceDraft,
  );
  const avatarPresets = deriveAvatarPresets(
    options.nameDraft || account.name,
    options.emailDraft || account.email,
    options.avatarDraft || account.avatarInitials,
    options.isDemoMode === true,
  );

  return h.div.class("space-y-6").children(
    PealIdentitySettingsCard(h, {
      description: "Manage your display name, email address, account identifier, and avatar.",
      dirty: identityDirty,
      footerHint: "Changing your email requires confirming a verification link.",
      idCopied: options.copiedFieldId === "acct-user-id",
      idCopyAriaLabel: "Copy User ID",
      idFieldId: "account-user-id",
      idHint: "Identifies your account in audit trails and API logs.",
      idLabel: "User ID",
      idValue: account.id !== undefined && account.id.length > 0 ? account.id : "—",
      key: "acct-identity-card",
      mediaControls: avatarPresets.map((preset) => {
        const selected = options.avatarDraft === preset;

        return h.button
          .key(`avatar-${preset}`)
          .attrs({
            "aria-pressed": selected ? "true" : "false",
            type: "button",
          })
          .class(
            cx(
              "inline-flex h-8 w-8 items-center justify-center rounded-full border text-xs font-semibold transition-colors cursor-pointer",
              selected
                ? "border-foreground bg-foreground text-background"
                : "border-border bg-background text-muted-foreground hover:text-foreground",
            ),
          )
          .on("click", options.onChangeAvatarDraft(preset))
          .children(preset);
      }),
      mediaDescription: "Shown in the sidebar footer and ad proposal approvals.",
      mediaEditAriaLabel: `${options.avatarDraft} — Change account avatar`,
      mediaLabel: "Avatar",
      mediaMenuOpen: options.avatarMenuOpen,
      mediaPreview: [
        h.span
          .class(
            "flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-primary text-base font-semibold text-primary-foreground",
          )
          .children(options.avatarDraft),
      ],
      nameField: {
        id: "account-name",
        label: "Your name",
        onInput: options.onChangeNameDraft,
        placeholder: "Alex Rivera",
        value: options.nameDraft,
      },
      onCloseMediaMenu: options.onCloseAvatarMenu,
      onCopyId: options.onCopyUserId,
      onSave: options.onSaveAccountIdentity,
      ...(options.isLiveMode === true ? {} : { onSelectMediaFile: options.onSelectAvatarFile }),
      onToggleMediaMenu: options.onToggleAvatarMenu,
      secondaryField: {
        id: "account-email",
        label: "Email address",
        onInput: options.onChangeEmailDraft,
        placeholder: "alex@company.example",
        type: "email",
        value: options.emailDraft,
      },
      title: "Account",
    }),
    PealSettingsFormCard(h, {
      children: [
        PealSelect(h, {
          hideLabel: true,
          id: "account-default-workspace",
          label: "Default workspace",
          onChange: options.onChangeDefaultWorkspaceDraft,
          options: options.workspaces.map((ws) => ({
            label: `${ws.name} (/${workspaceAddressOf(options, ws)})`,
            value: workspaceAddressOf(options, ws),
          })),
          value:
            defaultWorkspace !== undefined
              ? workspaceAddressOf(options, defaultWorkspace)
              : options.defaultWorkspaceDraft,
        }),
      ],
      description: "Choose the workspace to show by default when you sign in.",
      footerAction: [
        PealButton(h, {
          children: ["Save changes"],
          disabled: !defaultWsDirty,
          onPress: options.onSaveAccountDefaultWorkspace,
          size: "sm",
          variant: "primary",
        }),
      ],
      footerHint: `Current redirect target: /${account.defaultWorkspaceSlug}/publish`,
      key: "acct-default-ws-card",
      title: "Your default workspace",
    }),
    analyticsConsent !== undefined &&
      analyticsConsent !== "unavailable" &&
      onChooseAnalyticsConsent !== undefined &&
      PealSettingsFormCard(h, {
        children: [
          PealSwitch(h, {
            align: "right",
            checked: analyticsConsent === "granted",
            label: "Product analytics and screen recordings",
            name: "account-analytics-consent",
            onToggle: (checked) => onChooseAnalyticsConsent(checked ? "granted" : "declined"),
          }),
        ],
        description:
          "Choose whether Peal records how you use the app in this browser. Text, images and anything you type are hidden in screen recordings.",
        footerHint:
          "Turning this off stops recording at once and removes PostHog's data from this browser.",
        fullWidth: true,
        key: "acct-privacy-card",
        title: "Privacy",
      }),
    options.accountExportUrl !== undefined &&
      PealSettingsFormCard(h, {
        children: [],
        description:
          "Download a machine-readable JSON copy of your profile, active sessions, linked sign-in providers, workspace memberships, API key metadata, connected app consents, and billing withdrawal records.",
        footerAction: [
          h.a
            .attrs({
              download: "peal-account-export.json",
              href: options.accountExportUrl,
            })
            .class(
              "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-black/[0.04] bg-gray-100 px-3.5 text-xs font-medium tracking-[0.01em] text-gray-900 transition-[background-color,border-color,color,opacity,box-shadow] duration-150 select-none hover:bg-gray-200/80 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring dark:border-white/[0.06] dark:bg-obsidian-700 dark:text-white dark:hover:bg-obsidian-600",
            )
            .children("Export my data (JSON)"),
        ],
        footerHint:
          "Excludes passwords, session tokens, 2FA secrets, OAuth tokens, and API key hashes.",
        fullWidth: true,
        key: "acct-export-data-card",
        title: "Export your data",
      }),
    PealSettingsFormCard(h, {
      children: options.accountDeleted
        ? [
            PealCallout(h, {
              body: "Local cache cleared and account deletion scheduled.",
              title: "Account deletion requested",
              tone: "success",
            }),
          ]
        : [],
      danger: true,
      description:
        "Permanently delete your Peal account, OAuth sign-in links, and active sessions. This action cannot be undone.",
      footerAction: [
        PealButton(h, {
          children: ["Delete account"],
          onPress: options.onOpenDeleteAccountModal,
          size: "sm",
          variant: "dangerSolid",
        }),
      ],
      key: "acct-delete-card",
      title: "Delete account",
    }),
  );
};

interface AccountSecurityViewOptions<M> {
  readonly account: SampleAccountProfile;
  /** Undefined in the demo, which has no consent page. */
  readonly connectedApps?: {
    readonly error: string | null;
    readonly grants: readonly OAuthGrantRemote[] | null;
    readonly onRevoke: (grantId: string) => M;
    readonly workspaceName: (workspaceId: string) => string;
  };
  readonly githubEnabled?: boolean;
  readonly googleEnabled?: boolean;
  readonly isLiveMode?: boolean;
  readonly mfaPasswordDraft?: string;
  readonly onChangeMfaPasswordDraft?: (password: string) => M;
  readonly onRegenerateRecoveryCodes: M;
  readonly onRevokeAllOtherSessions: M;
  readonly onRevokeSession: (sessionId: string) => M;
  readonly onToggleMfa: (enabled: boolean) => M;
  readonly onToggleOAuthProvider: (provider: "google" | "github") => M;
}

/** `/account/settings/security` — Passwordless OAuth sign-in methods, MFA with inline pill, and Active Sessions. */
export const AccountSecuritySettingsView = <M>(
  h: Html.H<M>,
  options: AccountSecurityViewOptions<M>,
) => {
  const { account } = options;
  const isLive = options.isLiveMode === true;
  const googleConfigured = !isLive || options.googleEnabled === true;
  const githubConfigured = !isLive || options.githubEnabled === true;
  const connectedProviderCount =
    (account.googleConnected ? 1 : 0) + (account.githubConnected ? 1 : 0);
  const otherSessionsCount = account.sessions.filter((session) => !session.current).length;

  return h.div.class("space-y-6").children(
    PealSettingsFormCard(h, {
      children: [
        PealSettingsListCard(h, {
          children: [
            h.div
              .key("provider-google")
              .class("flex flex-wrap items-center justify-between gap-3 px-4 py-3.5")
              .children(
                h.div.class("space-y-0.5").children(
                  h.p.class("text-[13.5px] font-medium text-foreground").children("Google"),
                  h.p.class("text-xs text-muted-foreground").children(
                    (() => {
                      if (account.googleConnected) {
                        return `Connected · ${account.googleEmail}`;
                      }

                      return googleConfigured
                        ? "Not connected"
                        : "Not configured on this server (set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)";
                    })(),
                  ),
                ),
                PealButton(h, {
                  children: [account.googleConnected ? "Disconnect" : "Connect"],
                  disabled:
                    (account.googleConnected && connectedProviderCount <= 1) ||
                    (!account.googleConnected && !googleConfigured),
                  focusableWhenDisabled: true,
                  onPress: options.onToggleOAuthProvider("google"),
                  size: "sm",
                  variant: account.googleConnected ? "secondary" : "primary",
                }),
              ),
            h.div
              .key("provider-github")
              .class("flex flex-wrap items-center justify-between gap-3 px-4 py-3.5")
              .children(
                h.div.class("space-y-0.5").children(
                  h.p.class("text-[13.5px] font-medium text-foreground").children("GitHub"),
                  h.p.class("text-xs text-muted-foreground").children(
                    (() => {
                      if (account.githubConnected) {
                        return `Connected · ${account.githubHandle}`;
                      }

                      return githubConfigured
                        ? "Not connected"
                        : "Not configured on this server (set GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET)";
                    })(),
                  ),
                ),
                PealButton(h, {
                  children: [account.githubConnected ? "Disconnect" : "Connect"],
                  disabled:
                    (account.githubConnected && connectedProviderCount <= 1) ||
                    (!account.githubConnected && !githubConfigured),
                  focusableWhenDisabled: true,
                  onPress: options.onToggleOAuthProvider("github"),
                  size: "sm",
                  variant: account.githubConnected ? "secondary" : "primary",
                }),
              ),
          ],
        }),
      ],
      description: "Passwordless OAuth sign-in methods linked to your Peal account.",
      footerHint: (() => {
        if (isLive && !googleConfigured && !githubConfigured) {
          return "Configure Google or GitHub OAuth environment variables on your server to enable social sign-in.";
        }

        return connectedProviderCount <= 1
          ? "At least one OAuth sign-in method must remain connected."
          : `${String(connectedProviderCount)} OAuth sign-in methods linked.`;
      })(),
      fullWidth: true,
      key: "acct-oauth-methods-card",
      title: "Sign-in methods",
    }),

    PealSettingsFormCard(h, {
      children: [
        h.div.class("space-y-4").children(
          options.onChangeMfaPasswordDraft !== undefined &&
            h.div.class("space-y-1.5").children(
              h.label
                .attr("for", "account-mfa-password")
                .class("block text-xs font-medium text-zinc-700 dark:text-zinc-300")
                .children("Confirm current password (required to change MFA or regenerate codes)"),
              h.input
                .attrs({
                  autocomplete: "current-password",
                  id: "account-mfa-password",
                  placeholder: "••••••••••••",
                  type: "password",
                })
                .class(
                  "h-10 w-full max-w-sm rounded-xl border border-gray-200 bg-white px-3.5 text-sm text-gray-950 shadow-xs transition-[border-color,box-shadow] duration-150 placeholder:text-gray-500 focus:border-blue-400 focus:outline-none focus:ring-[3px] focus:ring-blue-500/15 dark:border-obsidian-700 dark:bg-obsidian-800 dark:text-white dark:placeholder:text-obsidian-400",
                )
                .value(options.mfaPasswordDraft ?? "")
                .on("input", ({ value }) => options.onChangeMfaPasswordDraft?.(value)),
            ),
          PealSwitch(h, {
            align: "right",
            checked: account.mfaEnabled,
            description: "Require a TOTP authenticator code when signing in to your Peal account.",
            label: "Authenticator app (TOTP)",
            name: "account-mfa-totp",
            onToggle: options.onToggleMfa,
          }),
          account.mfaEnabled &&
            h.div
              .class(
                "flex flex-wrap items-center justify-between gap-3 rounded-xl bg-gray-50 px-4 py-3 text-xs dark:bg-obsidian-800",
              )
              .children(
                h.span
                  .class("text-muted-foreground")
                  .children(
                    `Single-use recovery codes remaining: ${String(account.mfaRecoveryRemaining)} of 10`,
                  ),
                PealButton(h, {
                  children: ["Regenerate codes"],
                  onPress: options.onRegenerateRecoveryCodes,
                  size: "sm",
                  variant: "secondary",
                }),
              ),
        ),
      ],
      description: "Protect your account by adding an extra layer of security.",
      footerHint: account.mfaEnabled
        ? "TOTP verified on this account."
        : "Recommended for all workspace owners.",
      fullWidth: true,
      key: "acct-mfa-card",
      title: "Multi-factor authentication",
      titleBadge: [
        PealBadge(h, {
          label: account.mfaEnabled ? "Enabled" : "Off",
          tone: account.mfaEnabled ? "success" : "neutral",
        }),
      ],
    }),

    PealSettingsFormCard(h, {
      children: [
        account.sessions.length === 0
          ? h.p
              .class("text-xs text-muted-foreground")
              .children("No active sessions found for this account.")
          : PealSettingsListCard(h, {
              children: account.sessions.map((session) =>
                h.div
                  .key(session.id)
                  .class(
                    "flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-xs transition-colors hover:bg-gray-50/60 dark:hover:bg-obsidian-800/40",
                  )
                  .children(
                    h.div.class("space-y-0.5").children(
                      h.div
                        .class("flex items-center gap-2")
                        .children(
                          h.p
                            .class("text-[13px] font-medium text-foreground")
                            .children(formatSessionDeviceLabel(session.device)),
                          session.current &&
                            PealBadge(h, { label: "This device", tone: "success" }),
                        ),
                      h.p.class("text-muted-foreground").children(
                        Array.from(
                          new Set(
                            [
                              session.location,
                              session.ip,
                              formatSessionTimestamp(session.lastActive),
                            ].flatMap((part) => {
                              const trimmed = part.trim();
                              return trimmed.length > 0 ? [trimmed] : [];
                            }),
                          ),
                        ).join(" · "),
                      ),
                    ),
                    !session.current &&
                      PealButton(h, {
                        children: ["Sign out"],
                        onPress: options.onRevokeSession(session.id),
                        size: "sm",
                        variant: "secondary",
                      }),
                  ),
              ),
            }),
      ],
      description:
        "Browsers and CLI sessions signed in to your Peal account. Signing one out also clears your trusted browsers, but doesn't revoke API keys.",
      fullWidth: true,
      headerAction: [
        otherSessionsCount > 0 &&
          PealButton(h, {
            children: ["Sign out all other sessions"],
            onPress: options.onRevokeAllOtherSessions,
            size: "sm",
            variant: "primary",
          }),
      ],
      key: "acct-sessions-card",
      title: "Active sessions",
    }),

    options.connectedApps !== undefined &&
      ConnectedAppsCard(h, {
        description:
          "Apps and agents you let act for you, and the workspace each one can use. Revoking access stops the app right away.",
        emptyText: "You haven't connected an app or agent.",
        error: options.connectedApps.error,
        grants: options.connectedApps.grants,
        key: "acct-connected-apps-card",
        onRevoke: options.connectedApps.onRevoke,
        ownerLabel: (grant) =>
          options.connectedApps?.workspaceName(grant.workspaceId) ?? grant.workspaceId,
      }),
  );
};

interface AccountAppearanceViewOptions<M> {
  readonly onChangeTheme: (theme: PealThemeMode) => M;
  readonly systemDark: boolean;
  readonly theme: PealThemeMode;
}

const themeCards: readonly {
  readonly description: string;
  readonly id: PealThemeMode;
  readonly label: string;
}[] = [
  { description: "Crisp neutral daylight canvas.", id: "light", label: "Light" },
  { description: "Low-glare dark obsidian surfaces.", id: "dark", label: "Dark" },
  { description: "Follows your OS color scheme automatically.", id: "system", label: "System" },
];

const renderThemePreview = <M>(h: Html.H<M>, mode: PealThemeMode) => {
  if (mode === "system") {
    return h.div
      .attr("aria-hidden", "true")
      .class("grid h-20 grid-cols-2 overflow-hidden rounded-lg border border-border")
      .children(
        h.div
          .class("flex bg-white p-2")
          .children(
            h.div.class("w-5 rounded-xs bg-zinc-100"),
            h.div
              .class("ml-1.5 flex-1 space-y-1.5 pt-0.5")
              .children(
                h.div.class("h-1.5 w-10 rounded-full bg-zinc-900"),
                h.div.class("h-1.5 w-full rounded-full bg-zinc-200"),
                h.div.class("h-1.5 w-3/4 rounded-full bg-zinc-200"),
              ),
          ),
        h.div
          .class("flex bg-[#0f0f12] p-2")
          .children(
            h.div.class("w-5 rounded-xs bg-[#18181b]"),
            h.div
              .class("ml-1.5 flex-1 space-y-1.5 pt-0.5")
              .children(
                h.div.class("h-1.5 w-10 rounded-full bg-zinc-100"),
                h.div.class("h-1.5 w-full rounded-full bg-zinc-800"),
                h.div.class("h-1.5 w-3/4 rounded-full bg-zinc-800"),
              ),
          ),
      );
  }

  const dark = mode === "dark";

  return h.div
    .attr("aria-hidden", "true")
    .class(
      cx(
        "flex h-20 overflow-hidden rounded-lg border border-border",
        dark ? "bg-[#0f0f12]" : "bg-white",
      ),
    )
    .children(
      h.div
        .class(
          cx(
            "w-12 border-r p-2 space-y-1.5",
            dark ? "border-zinc-800 bg-[#09090b]" : "border-zinc-200 bg-zinc-50",
          ),
        )
        .children(
          h.div.class(cx("h-2 w-6 rounded-full", dark ? "bg-zinc-200" : "bg-zinc-900")),
          h.div.class(cx("h-1.5 w-8 rounded-full", dark ? "bg-zinc-700" : "bg-zinc-300")),
          h.div.class(cx("h-1.5 w-7 rounded-full", dark ? "bg-zinc-800" : "bg-zinc-200")),
        ),
      h.div
        .class("flex-1 space-y-2 p-2.5")
        .children(
          h.div.class(cx("h-2 w-16 rounded-full", dark ? "bg-zinc-100" : "bg-zinc-900")),
          h.div
            .class("grid grid-cols-2 gap-1.5")
            .children(
              h.div.class(
                cx(
                  "h-8 rounded border",
                  dark ? "border-zinc-800 bg-zinc-900" : "border-zinc-200 bg-zinc-50",
                ),
              ),
              h.div.class(
                cx(
                  "h-8 rounded border",
                  dark ? "border-zinc-800 bg-zinc-900" : "border-zinc-200 bg-zinc-50",
                ),
              ),
            ),
        ),
    );
};

/** `/account/settings/appearance` — Visual Light / Dark / System theme cards. */
export const AccountAppearanceSettingsView = <M>(
  h: Html.H<M>,
  options: AccountAppearanceViewOptions<M>,
) =>
  h.div.class("space-y-6").children(
    PealSettingsFormCard(h, {
      children: [
        h.div
          .attrs({ "aria-label": "Theme preference", role: "radiogroup" })
          .class("grid grid-cols-1 gap-3 sm:grid-cols-3")
          .children(
            themeCards.map((card) => {
              const selected = options.theme === card.id;

              return h.button
                .key(`theme-card-${card.id}`)
                .attrs({
                  "aria-checked": selected ? "true" : "false",
                  role: "radio",
                  type: "button",
                })
                .class(
                  cx(
                    "flex flex-col gap-3 rounded-2xl border p-3.5 text-left transition-colors cursor-pointer",
                    selected
                      ? "border-[#415eee] bg-gray-50 ring-1 ring-[#415eee] dark:bg-obsidian-800"
                      : "border-gray-200 bg-white hover:border-gray-300 dark:border-obsidian-700 dark:bg-obsidian-900 dark:hover:border-obsidian-600",
                  ),
                )
                .on("click", options.onChangeTheme(card.id))
                .children(
                  renderThemePreview(h, card.id),
                  h.div
                    .class("space-y-0.5")
                    .children(
                      h.div
                        .class("flex items-center justify-between")
                        .children(
                          h.span
                            .class("text-[13.5px] font-semibold text-foreground")
                            .children(card.label),
                          selected && PealBadge(h, { label: "Active", tone: "blue" }),
                        ),
                      h.p.class("text-xs text-muted-foreground").children(card.description),
                    ),
                );
            }),
          ),
      ],
      description: "Choose how Peal renders across every workspace on this device.",
      footerHint:
        options.theme === "system"
          ? `Currently resolving to ${options.systemDark ? "dark" : "light"} mode from your OS.`
          : `Persisted locally as ${options.theme} mode.`,
      fullWidth: true,
      key: "acct-appearance-card",
      title: "Theme",
    }),
  );

interface AccountNotificationsViewOptions<M> {
  readonly isLiveMode?: boolean;
  readonly notifications: SampleNotificationPrefs;
  readonly onToggleNotification: (key: keyof SampleNotificationPrefs, enabled: boolean) => M;
}

const notificationRows: readonly {
  readonly description: string;
  readonly key: keyof SampleNotificationPrefs;
  readonly label: string;
}[] = [
  {
    description: "Email alerts 7 days and 24 hours before a connected social OAuth token expires.",
    key: "expiringTokens",
    label: "Expiring OAuth tokens",
  },
  {
    description:
      "Immediate alert when a scheduled post fails; original draft and media are always preserved.",
    key: "publishingFailures",
    label: "Publishing failures",
  },
  {
    description: "Notify when an external reviewer approves or requests changes on a review batch.",
    key: "reviewDecisions",
    label: "Client review decisions",
  },
  {
    description:
      "Notify workspace owners when a teammate or MCP agent creates a Meta or Google Ads proposal.",
    key: "adProposals",
    label: "Ad change proposals requiring sign-off",
  },
  {
    description:
      "Monday morning summary of organic reach, published count, and paid spend ceilings.",
    key: "weeklyDigest",
    label: "Weekly digest",
  },
];

/** `/account/settings/notifications` — Flat notification toggle rows with right-aligned switches. */
export const AccountNotificationsSettingsView = <M>(
  h: Html.H<M>,
  options: AccountNotificationsViewOptions<M>,
) =>
  options.isLiveMode === true
    ? h.div.class("space-y-6").children(
        PealCallout(h, {
          body: "Per-account email notification preferences are not yet configurable in live workspaces. Critical security and billing emails continue to be delivered automatically.",
          title: "Email notification preferences unavailable",
          tone: "info",
        }),
      )
    : h.div.class("space-y-6").children(
        PealSettingsFormCard(h, {
          children: [
            PealSettingsListCard(h, {
              children: notificationRows.map((row) =>
                h.div
                  .key(`notif-${row.key}`)
                  .class(
                    "px-4 py-3.5 transition-colors hover:bg-gray-50/60 dark:hover:bg-obsidian-800/40",
                  )
                  .children(
                    PealSwitch(h, {
                      align: "right",
                      checked: options.notifications[row.key],
                      description: row.description,
                      label: row.label,
                      name: `notif-${row.key}`,
                      onToggle: (enabled) => options.onToggleNotification(row.key, enabled),
                    }),
                  ),
              ),
            }),
          ],
          description: "Email notification rules across all of your Peal workspaces.",
          footerHint: "Changes apply immediately across all workspaces.",
          fullWidth: true,
          key: "acct-notifications-card",
          title: "Email notifications",
        }),
      );
