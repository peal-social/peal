import type { PealThemeMode } from "@peal/ui/app";
import {
  initialsOf,
  pealButton,
  pealCallout,
  pealCopyField,
  pealInput,
  pealSegmented,
  pealSelect,
  pealSettingsGroup,
  pealSettingsGroupItem,
  pealSettingsGroupRow,
  pealSwitch,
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
import { connectedAppsCard } from "./ConnectedAppsCard.ts";
import { settingsSaveRow } from "./SettingsSaveRow.ts";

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

const deriveAvatarPresets = ({
  currentInitials,
  email,
  isDemoMode,
  name,
}: {
  readonly currentInitials: string;
  readonly email: string;
  readonly isDemoMode: boolean;
  readonly name: string;
}): readonly string[] => {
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
  readonly analyticsConsent?: AnalyticsConsent;
  readonly avatarDraft: string;
  readonly copiedFieldId: string | null;
  readonly defaultWorkspaceDraft: string;
  readonly isDemoMode?: boolean;
  readonly isLiveMode?: boolean;
  readonly nameDraft: string;
  readonly onChangeAvatarDraft: (initials: string) => M;
  readonly onChangeDefaultWorkspaceDraft: (slug: string) => M;
  readonly onChangeNameDraft: (name: string) => M;
  readonly onChooseAnalyticsConsent?: (choice: "granted" | "declined") => M;
  readonly onCopyUserId: M;
  readonly onOpenDeleteAccountModal: M;
  readonly onSaveAccountDefaultWorkspace: M;
  readonly onSaveAccountIdentity: M;
  readonly workspaces: readonly SampleWorkspace[];
}

/** `/account/settings` — Unified Account identity card (Name, Email, ID, Avatar) shared with Workspace General. */
export const accountGeneralSettingsView = <M>(
  h: Html.H<M>,
  options: AccountGeneralViewOptions<M>,
) => {
  const { account, analyticsConsent, onChooseAnalyticsConsent } = options;
  const nameDirty =
    options.nameDraft.trim().length > 0 && options.nameDraft.trim() !== account.name;
  const avatarDirty = options.avatarDraft !== account.avatarInitials;
  const defaultWorkspace = findWorkspaceByAddress(
    options.workspaces,
    options.defaultWorkspaceDraft,
  );
  const avatarPresets = deriveAvatarPresets({
    currentInitials: options.avatarDraft || account.avatarInitials,
    email: account.email,
    isDemoMode: options.isDemoMode === true,
    name: options.nameDraft || account.name,
  });

  return h.div.class("space-y-8").children(
    pealSettingsGroup(h, {
      children: [
        pealSettingsGroupItem(h, {
          children: [
            pealInput(h, {
              autocomplete: "name",
              hideLabel: true,
              id: "account-name",
              label: "Your name",
              onInput: options.onChangeNameDraft,
              value: options.nameDraft,
            }),
          ],
          title: "Name",
        }),
        pealSettingsGroupItem(h, {
          children: [
            h.p.class("text-sm break-all text-gray-950 dark:text-white").children(account.email),
          ],
          title: "Email",
        }),
        avatarPresets.length > 1 &&
          pealSettingsGroupItem(h, {
            children: [
              pealSegmented(h, {
                ariaLabel: "Avatar initials",
                items: avatarPresets.map((preset) => ({ children: [preset], id: preset })),
                onSelect: options.onChangeAvatarDraft,
                value: options.avatarDraft,
              }),
            ],
            layout: "inline",
            title: "Initials",
          }),
        settingsSaveRow(h, {
          dirty: nameDirty || avatarDirty,
          key: "acct-identity-save",
          onSave: options.onSaveAccountIdentity,
        }),
        pealSettingsGroupItem(h, {
          children: [
            pealSelect(h, {
              hideLabel: true,
              id: "account-default-workspace",
              label: "Default workspace",
              onChange: options.onChangeDefaultWorkspaceDraft,
              options: options.workspaces.map((workspace) => ({
                label: workspace.name,
                value: workspaceAddressOf(options, workspace),
              })),
              value:
                defaultWorkspace !== undefined
                  ? workspaceAddressOf(options, defaultWorkspace)
                  : options.defaultWorkspaceDraft,
            }),
          ],
          description: "Opens when you sign in",
          title: "Default workspace",
        }),
        settingsSaveRow(h, {
          dirty: options.defaultWorkspaceDraft !== account.defaultWorkspaceSlug,
          key: "acct-workspace-save",
          onSave: options.onSaveAccountDefaultWorkspace,
        }),
        analyticsConsent !== undefined &&
          analyticsConsent !== "unavailable" &&
          onChooseAnalyticsConsent !== undefined &&
          pealSettingsGroupRow(h, {
            children: [
              pealSwitch(h, {
                align: "right",
                checked: analyticsConsent === "granted",
                description:
                  "Records how you use Peal in this browser. What you read and type is hidden. Turning it off deletes PostHog's data here.",
                label: "Product analytics and screen recordings",
                name: "account-analytics-consent",
                onToggle: (checked) => onChooseAnalyticsConsent(checked ? "granted" : "declined"),
              }),
            ],
          }),
        account.id !== undefined &&
          account.id.length > 0 &&
          pealSettingsGroupItem(h, {
            children: [
              pealCopyField(h, {
                copied: options.copiedFieldId === "acct-user-id",
                hideLabel: true,
                id: "account-user-id",
                label: "User ID",
                onCopy: options.onCopyUserId,
                value: account.id,
              }),
            ],
            title: "User ID",
          }),
      ],
      key: "acct-general-group",
    }),
    pealSettingsGroup(h, {
      children: [
        options.accountDeleted
          ? pealSettingsGroupItem(h, {
              description: "Your account and its data are being deleted.",
              title: "Deletion started",
            })
          : pealSettingsGroupItem(h, {
              children: [
                pealButton(h, {
                  ariaLabel: "Delete account",
                  children: ["Delete"],
                  onPress: options.onOpenDeleteAccountModal,
                  size: "sm",
                  variant: "danger",
                }),
              ],
              description:
                "Deletes your account and signs you out everywhere. This can't be undone.",
              layout: "inline",
              title: "Delete account",
            }),
      ],
      key: "acct-danger-group",
      title: "Danger zone",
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

interface OAuthProviderRowParams<M> {
  readonly configured: boolean;
  readonly connected: boolean;
  readonly connectedCount: number;
  readonly detail: string;
  readonly isLive: boolean;
  readonly label: string;
  readonly onToggle: M;
  readonly rowKey: string;
}

const renderOAuthProviderRow = <M>(h: Html.H<M>, params: OAuthProviderRowParams<M>) => {
  // The last sign-in method can't go, or nobody could sign in any more.
  const isLastMethod = params.connected && params.connectedCount <= 1;
  let description = params.configured ? "Not connected" : "Not set up on this server";
  if (params.connected) {
    description = params.detail;
  }

  return pealSettingsGroupItem(h, {
    children: [
      params.isLive && params.connected
        ? h.span.class("text-sm text-gray-500 dark:text-obsidian-400").children("Connected")
        : pealButton(h, {
            ariaLabel: `${params.connected ? "Disconnect" : "Connect"} ${params.label}`,
            children: [params.connected ? "Disconnect" : "Connect"],
            disabled: params.connected ? isLastMethod : !params.configured,
            focusableWhenDisabled: true,
            onPress: params.onToggle,
            size: "sm",
            variant: "secondary",
          }),
    ],
    description,
    key: params.rowKey,
    layout: "inline",
    title: params.label,
  });
};

const renderSignInMethods = <M>(h: Html.H<M>, options: AccountSecurityViewOptions<M>) => {
  const { account } = options;
  const isLive = options.isLiveMode === true;
  const connectedCount = (account.googleConnected ? 1 : 0) + (account.githubConnected ? 1 : 0);

  return pealSettingsGroup(h, {
    children: [
      renderOAuthProviderRow(h, {
        configured: !isLive || options.googleEnabled === true,
        connected: account.googleConnected,
        connectedCount,
        detail: account.googleEmail,
        isLive,
        label: "Google",
        onToggle: options.onToggleOAuthProvider("google"),
        rowKey: "provider-google",
      }),
      renderOAuthProviderRow(h, {
        configured: !isLive || options.githubEnabled === true,
        connected: account.githubConnected,
        connectedCount,
        detail: account.githubHandle,
        isLive,
        label: "GitHub",
        onToggle: options.onToggleOAuthProvider("github"),
        rowKey: "provider-github",
      }),
    ],
    key: "acct-oauth-methods-group",
    title: "Sign-in methods",
  });
};

const renderMfaSection = <M>(h: Html.H<M>, options: AccountSecurityViewOptions<M>) => {
  const { account, onChangeMfaPasswordDraft } = options;

  return pealSettingsGroup(h, {
    children: [
      pealSettingsGroupRow(h, {
        children: [
          pealSwitch(h, {
            align: "right",
            checked: account.mfaEnabled,
            description: "Asks for a code when you sign in.",
            label: "Authenticator app",
            name: "account-mfa-totp",
            onToggle: options.onToggleMfa,
          }),
        ],
      }),
      account.mfaEnabled &&
        pealSettingsGroupItem(h, {
          children: [
            pealButton(h, {
              children: ["Get new codes"],
              onPress: options.onRegenerateRecoveryCodes,
              size: "sm",
              variant: "secondary",
            }),
          ],
          description:
            "Each one signs you in once without your app. New codes replace the old ones.",
          layout: "inline",
          title: "Recovery codes",
        }),
      onChangeMfaPasswordDraft !== undefined &&
        pealSettingsGroupItem(h, {
          children: [
            pealInput(h, {
              autocomplete: "current-password",
              hideLabel: true,
              id: "account-mfa-password",
              label: "Current password",
              onInput: onChangeMfaPasswordDraft,
              type: "password",
              value: options.mfaPasswordDraft ?? "",
            }),
          ],
          description: "Needed to change any of these",
          title: "Current password",
        }),
    ],
    key: "acct-mfa-group",
    title: "Two-factor authentication",
  });
};

const formatSessionMeta = (
  session: AccountSecurityViewOptions<unknown>["account"]["sessions"][number],
): string =>
  Array.from(
    new Set(
      [session.location, session.ip, formatSessionTimestamp(session.lastActive)].flatMap((part) => {
        const trimmed = part.trim();
        return trimmed.length > 0 ? [trimmed] : [];
      }),
    ),
  ).join(" · ");

const renderSessionsSection = <M>(h: Html.H<M>, options: AccountSecurityViewOptions<M>) => {
  const { sessions } = options.account;

  return (
    sessions.length > 0 &&
    pealSettingsGroup(h, {
      ...(sessions.some((session) => !session.current)
        ? {
            action: [
              pealButton(h, {
                children: ["Sign out all others"],
                onPress: options.onRevokeAllOtherSessions,
                size: "sm",
                variant: "ghost",
              }),
            ],
          }
        : {}),
      children: sessions.map((session) =>
        pealSettingsGroupItem(h, {
          children: [
            session.current
              ? h.span.class("text-sm text-gray-500 dark:text-obsidian-400").children("This device")
              : pealButton(h, {
                  ariaLabel: `Sign out ${formatSessionDeviceLabel(session.device)}`,
                  children: ["Sign out"],
                  onPress: options.onRevokeSession(session.id),
                  size: "sm",
                  variant: "secondary",
                }),
          ],
          description: formatSessionMeta(session),
          key: session.id,
          layout: "inline",
          title: formatSessionDeviceLabel(session.device),
        }),
      ),
      key: "acct-sessions-group",
      title: "Sessions",
    })
  );
};

/** `/account/settings/security`: ways to sign in, the second factor, and where you are signed in. */
export const accountSecuritySettingsView = <M>(
  h: Html.H<M>,
  options: AccountSecurityViewOptions<M>,
) =>
  h.div.class("space-y-8").children(
    renderSignInMethods(h, options),
    renderMfaSection(h, options),
    renderSessionsSection(h, options),
    options.connectedApps !== undefined &&
      connectedAppsCard(h, {
        emptyText: "No app or agent can act for you.",
        error: options.connectedApps.error,
        grants: options.connectedApps.grants,
        key: "acct-connected-apps-card",
        onRevoke: options.connectedApps.onRevoke,
        ownerLabel: (grant) =>
          options.connectedApps?.workspaceName(grant.workspaceId) ?? grant.workspaceId,
      }),
  );

interface AccountAppearanceViewOptions<M> {
  readonly onChangeTheme: (theme: PealThemeMode) => M;
  readonly theme: PealThemeMode;
}

/** `/account/settings/appearance`: light, dark, or whatever the device uses. */
export const accountAppearanceSettingsView = <M>(
  h: Html.H<M>,
  options: AccountAppearanceViewOptions<M>,
) =>
  pealSettingsGroup(h, {
    children: [
      pealSettingsGroupItem(h, {
        children: [
          pealSegmented(h, {
            ariaLabel: "Theme",
            items: [
              { children: ["System"], id: "system" },
              { children: ["Light"], id: "light" },
              { children: ["Dark"], id: "dark" },
            ],
            onSelect: options.onChangeTheme,
            value: options.theme,
          }),
        ],
        description: "On this device",
        layout: "inline",
        title: "Theme",
      }),
    ],
    key: "acct-appearance-group",
  });

interface AccountNotificationsViewOptions<M> {
  readonly isLiveMode?: boolean;
  readonly notifications: SampleNotificationPrefs;
  readonly onToggleNotification: (key: keyof SampleNotificationPrefs, enabled: boolean) => M;
}

const notificationRows: readonly {
  readonly description?: string;
  readonly key: keyof SampleNotificationPrefs;
  readonly label: string;
}[] = [
  {
    description: "7 days and 24 hours before",
    key: "expiringTokens",
    label: "An account connection is about to expire",
  },
  { key: "publishingFailures", label: "A scheduled post fails" },
  { key: "reviewDecisions", label: "A client decides on a post" },
  { key: "adProposals", label: "An ad change needs approval" },
  {
    description: "Monday morning, with reach, posts, and ad spend",
    key: "weeklyDigest",
    label: "Weekly summary",
  },
];

/** `/account/settings/notifications`: the emails Peal sends you. */
export const accountNotificationsSettingsView = <M>(
  h: Html.H<M>,
  options: AccountNotificationsViewOptions<M>,
) =>
  options.isLiveMode === true
    ? pealCallout(h, {
        body: "Security and billing emails are always sent.",
        title: "Email notification preferences unavailable",
        tone: "info",
      })
    : pealSettingsGroup(h, {
        children: notificationRows.map((row) =>
          pealSettingsGroupRow(h, {
            children: [
              pealSwitch(h, {
                align: "right",
                checked: options.notifications[row.key],
                ...(row.description !== undefined ? { description: row.description } : {}),
                label: row.label,
                name: `notif-${row.key}`,
                onToggle: (enabled) => options.onToggleNotification(row.key, enabled),
              }),
            ],
            key: `notif-${row.key}`,
          }),
        ),
        key: "acct-notifications-group",
        title: "Email me when",
      });
