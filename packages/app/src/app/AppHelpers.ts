import { xLinksIn } from "@peal/shared/PostText";
import type { PlanTier } from "@peal/shared/Pricing";
import {
  isXLinkPostBlocked,
  isXPostingUnavailableOnPlan,
  monthlyPlanUsdCents,
} from "@peal/shared/Pricing";
import type { PealNavId, PealSettingsNavId, PealToastItem, PealToastTone } from "@peal/ui/app";
import { formatUsdCents } from "@peal/ui/app";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import { Command, Router } from "effect/ui";
import type { EnterpriseBackendState } from "../api/PealBackendClient.ts";
import type { ComposerDraft } from "../features/composer/ComposerView.ts";
import { hasDistinctOrSubsetTargetComments } from "../features/publish/FirstCommentDisplay.ts";
import { defaultWebhookEvents } from "../features/settings/WebhookEventCatalog.ts";
import { AppRoute } from "../routes.ts";
import { findWorkspaceByAddress } from "../state/WorkspaceAddress.ts";
import type {
  SampleMediaAsset,
  SamplePost,
  SampleTeamMember,
  SampleWorkspace,
  WorkspaceSnapshot,
} from "../state/WorkspaceData.ts";
import { activeConnections, makeEmptyWorkspaceRecord } from "../state/WorkspaceData.ts";
import { isPlanKnown } from "../state/WorkspaceSections.ts";
import {
  dayOfWeekInZone,
  daysInCalendarMonth,
  defaultFutureScheduleInZone,
  formatDateTimeInZone,
  parseUtcDateTime,
  utcToLocalDateTimeInput,
} from "./ScheduleTime.ts";

export const AppNavigation = Router.navigable(AppRoute);

/** Canonical version identifier of the Peal Cloud Terms of Service accepted via clickwrap. */
export const CURRENT_TERMS_VERSION = "2026-12-25";

const FALLBACK_EMPTY_WORKSPACE = makeEmptyWorkspaceRecord({
  id: "",
  name: "Workspace",
  slug: "",
});

export const activeWorkspaceOf = (snapshot: WorkspaceSnapshot): SampleWorkspace =>
  snapshot.workspaces.find((workspace) => workspace.id === snapshot.activeWorkspaceId) ??
  snapshot.workspaces[0] ??
  FALLBACK_EMPTY_WORKSPACE;

export const workspaceAddressOfRoute = (route: AppRoute): string | null =>
  AppRoute.match(route, {
    AccountSettings: () => null,
    AccountSettingsAppearance: () => null,
    AccountSettingsNotifications: () => null,
    AccountSettingsSecurity: () => null,
    Ads: ({ params }) => params.workspace,
    Analytics: ({ params }) => params.workspace,
    ChooseAccount: () => null,
    Connect: () => null,
    Demo: () => "demo",
    Index: () => null,
    Invite: () => null,
    Login: () => null,
    Media: ({ params }) => params.workspace,
    NotFound: () => null,
    OAuthConsent: () => null,
    OnboardingWelcome: () => null,
    Publish: ({ params }) => params.workspace,
    PublishNew: ({ params }) => params.workspace,
    PublishPost: ({ params }) => params.workspace,
    Review: () => null,
    SettingsApiKeys: ({ params }) => params.workspace,
    SettingsBilling: ({ params }) => params.workspace,
    SettingsConnections: ({ params }) => params.workspace,
    SettingsGeneral: ({ params }) => params.workspace,
    SettingsLogs: ({ params }) => params.workspace,
    SettingsMcp: ({ params }) => params.workspace,
    SettingsMembers: ({ params }) => params.workspace,
    SettingsOAuthApps: ({ params }) => params.workspace,
    SettingsSecurity: ({ params }) => params.workspace,
    SettingsWebhooks: ({ params }) => params.workspace,
    Signup: () => null,
    WorkspaceIndex: ({ params }) => params.workspace,
  });

export const isDemoRoute = (route: AppRoute): boolean =>
  route._tag === "Demo" ||
  workspaceAddressOfRoute(route) === "demo" ||
  (route._tag === "NotFound" && route.params["*"].startsWith("demo/"));

/**
 * Resolves which workspace a signed-in user lands on:
 * 1. Explicit workspace ID or slug in the route (`routeAddress`)
 * 2. Saved default workspace preference (`defaultAddress`)
 * 3. Last-used workspace in the current browser session (`sessionWorkspaceId`)
 * 4. First joined workspace (`workspaces[0]`)
 */
export const selectBootWorkspace = (
  workspaces: readonly SampleWorkspace[],
  options: {
    readonly defaultAddress?: string | null;
    readonly routeAddress?: string | null;
    readonly sessionWorkspaceId?: string | null;
  },
): SampleWorkspace | undefined => {
  const routeAddress = options.routeAddress?.trim() ?? "";
  if (routeAddress.length > 0) {
    const byRoute = findWorkspaceByAddress(workspaces, routeAddress);
    if (byRoute !== undefined) {
      return byRoute;
    }
  }

  const defaultAddress = options.defaultAddress?.trim() ?? "";
  if (defaultAddress.length > 0) {
    const byDefault = findWorkspaceByAddress(workspaces, defaultAddress);
    if (byDefault !== undefined) {
      return byDefault;
    }
  }

  const sessionWorkspaceId = options.sessionWorkspaceId?.trim() ?? "";
  if (sessionWorkspaceId.length > 0) {
    const bySession = workspaces.find((workspace) => workspace.id === sessionWorkspaceId);
    if (bySession !== undefined) {
      return bySession;
    }
  }

  return workspaces[0];
};

export const syncSnapshotWorkspace = (
  snapshot: WorkspaceSnapshot,
  route: AppRoute,
): WorkspaceSnapshot => {
  const address = workspaceAddressOfRoute(route);

  if (address === null) {
    return snapshot;
  }

  const matched = findWorkspaceByAddress(snapshot.workspaces, address);

  if (matched === undefined || matched.id === snapshot.activeWorkspaceId) {
    return snapshot;
  }

  return { ...snapshot, activeWorkspaceId: matched.id };
};

export const updateWorkspaceById = (
  snapshot: WorkspaceSnapshot,
  workspaceId: string,
  transform: (workspace: SampleWorkspace) => SampleWorkspace,
): WorkspaceSnapshot => ({
  ...snapshot,
  workspaces: snapshot.workspaces.map((workspace) =>
    workspace.id === workspaceId ? transform(workspace) : workspace,
  ),
});

export const updateActiveWorkspace = (
  snapshot: WorkspaceSnapshot,
  transform: (workspace: SampleWorkspace) => SampleWorkspace,
): WorkspaceSnapshot => updateWorkspaceById(snapshot, snapshot.activeWorkspaceId, transform);

const SENTINEL_ORIGIN = "https://peal.invalid";

export const isSafeRelativeRedirect = (rawUrl: string): boolean => {
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return false;
  }

  const parsed = URL.parse(trimmed, SENTINEL_ORIGIN);

  return parsed !== null && parsed.origin === SENTINEL_ORIGIN;
};

export const isSafeBrowserRedirect = (rawUrl: string): boolean => {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return false;
  }

  if (isSafeRelativeRedirect(trimmed)) {
    return true;
  }

  const parsed = URL.parse(trimmed);

  return parsed !== null && (parsed.protocol === "https:" || parsed.protocol === "http:");
};

export const isMemberRole = (value: string): value is SampleTeamMember["role"] =>
  value === "owner" || value === "editor" || value === "approver";

export const hasOpenOverlay = (model: {
  readonly commandPaletteOpen: boolean;
  readonly mobileMenuOpen?: boolean;
  readonly openRowMenuId: string | null;
  readonly workspaceMenuOpen: boolean;
}): boolean =>
  model.commandPaletteOpen ||
  model.mobileMenuOpen === true ||
  model.openRowMenuId !== null ||
  model.workspaceMenuOpen;

export const sanitizeSlug = (raw: string): string =>
  raw
    .toLowerCase()
    .replaceAll(/[^a-z0-9-]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");

export const reviewTokenOf = (shareLink: string): string => {
  const segment = shareLink
    .split("/")
    .filter((part) => part.length > 0)
    .at(-1);

  return segment !== undefined && segment.length > 0 ? segment : "";
};

export const isStandaloneRoute = (route: AppRoute): boolean =>
  route._tag === "Review" ||
  route._tag === "ChooseAccount" ||
  route._tag === "Connect" ||
  route._tag === "OnboardingWelcome" ||
  route._tag === "Login" ||
  route._tag === "Signup" ||
  route._tag === "OAuthConsent" ||
  route._tag === "Invite";

export const modalClosePatch = {
  activeModal: "none" as const,
  blueskyAppPassword: "",
  blueskyIdentifier: "",
  checkoutTermsAccepted: false,
  deleteAccountConfirm: "",
  deleteAccountPassword: "",
  deleteWorkspaceSlugConfirm: "",
  inviteEmail: "",
  newApiKeyName: "",
  newOAuthAppName: "",
  newOAuthRedirectUri: "",
  newWebhookEvents: defaultWebhookEvents,
  newWebhookUrl: "",
  newWorkspaceName: "",
  newWorkspaceSlug: "",
  pendingMfaBackupCodes: [],
  pendingMfaTotpUri: "",
  recoveryCodes: [],
  revealTokenLabel: "",
  revealTokenValue: "",
  twoFactorSetupCode: "",
  twoFactorSetupError: null,
  uploadAltText: "",
  uploadFilename: "",
  uploadMediaType: "image/jpeg" as const,
  withdrawConsumerEmail: "",
  withdrawConsumerName: "",
  withdrawError: null,
};

export const overlayClosePatch = {
  commandPaletteOpen: false,
  commandQuery: "",
  mobileMenuOpen: false,
  openRowMenuId: null,
  workspaceMenuOpen: false,
};

/** What one Escape or outside press closes: a menu or the palette first, then the drawer behind it. */
export const topOverlayClosePatch = (model: {
  readonly commandPaletteOpen: boolean;
  readonly mobileMenuOpen: boolean;
  readonly openRowMenuId: string | null;
  readonly workspaceMenuOpen: boolean;
}) => ({
  ...overlayClosePatch,
  mobileMenuOpen:
    model.mobileMenuOpen &&
    (model.commandPaletteOpen || model.openRowMenuId !== null || model.workspaceMenuOpen),
});

export const copyTextSafely = (text: string): void => {
  if ("navigator" in globalThis && "clipboard" in globalThis.navigator) {
    void globalThis.navigator.clipboard.writeText(text).catch(() => undefined);
  }
};

/** Copies text and says whether the browser let it. Some refuse once the click is a while ago. */
export const copyTextReporting = async (text: string): Promise<boolean> => {
  if (!("navigator" in globalThis) || !("clipboard" in globalThis.navigator)) {
    return false;
  }

  try {
    await globalThis.navigator.clipboard.writeText(text);

    return true;
  } catch {
    return false;
  }
};

/** The ID of the toast added at this step. */
export const toastIdOf = (seq: number): string => `toast_${String(seq)}`;

/** The server's own words can repeat the title: "That didn't work" and "That didn't work. Try again." */
const withoutTitle = (title: string, description: string): string =>
  description.startsWith(`${title}.`) ? description.slice(title.length + 1).trim() : description;

/** One toast at a time: a new one replaces the last, so they never pile up over the page. A warning or an error stays until its time is up. */
export const appendToast = (
  toasts: readonly PealToastItem[],
  seq: number,
  title: string,
  tone: PealToastTone = "success",
  description?: string,
): readonly PealToastItem[] => {
  const detail = withoutTitle(title, description ?? "");

  return [
    ...toasts.filter(({ tone }) => tone === "danger" || tone === "warning").slice(-1),
    { ...(detail.length > 0 ? { description: detail } : {}), id: toastIdOf(seq), title, tone },
  ];
};

export type ApiKeyScopePreset = "all" | "readOnly" | "restricted";

export const allApiKeyScopes: readonly string[] = [
  "workspace:read",
  "workspace:write",
  "workspace:publish",
  "ads:read",
  "ads:propose",
];

export const scopesForPreset = (preset: ApiKeyScopePreset): readonly string[] => {
  if (preset === "readOnly") {
    return ["workspace:read", "ads:read"];
  }

  if (preset === "all") {
    return [...allApiKeyScopes];
  }

  return ["workspace:read", "workspace:write", "ads:propose"];
};

export const generateRecoveryCodes = (seq: number): readonly string[] =>
  Array.from({ length: 10 }, (_, index) => {
    const firstGroup = ((seq * 17 + index * 31) % 9000) + 1000;
    const secondGroup = ((seq * 23 + index * 47) % 9000) + 1000;

    return `PEAL-${String(firstGroup)}-${String(secondGroup)}`;
  });

interface ParsedMediaDimensions {
  readonly height?: number;
  readonly width?: number;
}

export const parseDimensionsString = (dimensions: string): ParsedMediaDimensions => {
  const match = /(\d{2,5})\s*[×xX]\s*(\d{2,5})/u.exec(dimensions);
  if (match === null) {
    return {};
  }

  const width = Number(match[1]);
  const height = Number(match[2]);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return {};
  }

  return { height, width };
};

export const parseDurationLabelMs = (durationLabel: string): number | undefined => {
  const trimmed = durationLabel.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  const colonMatch = /^(\d{1,3}):(\d{2})$/u.exec(trimmed);
  if (colonMatch !== null) {
    return (Number(colonMatch[1]) * 60 + Number(colonMatch[2])) * 1000;
  }

  const secMatch = /^(\d{1,5})s$/u.exec(trimmed);
  if (secMatch !== null) {
    return Number(secMatch[1]) * 1000;
  }

  return undefined;
};

export const remainingDaysInCurrentUtcMonth = (nowMs?: number): number => {
  const resolvedNow = nowMs ?? Effect.runSync(Clock.currentTimeMillis);
  const parts = DateTime.toPartsUtc(DateTime.makeUnsafe(resolvedNow));
  const totalDays = daysInCalendarMonth(parts.year, parts.month);

  return Math.max(1, Math.min(31, totalDays - parts.day + 1));
};

const MONTH_INDEX_BY_ABBR = new Map<string, number>([
  ["apr", 4],
  ["aug", 8],
  ["dec", 12],
  ["feb", 2],
  ["jan", 1],
  ["jul", 7],
  ["jun", 6],
  ["mar", 3],
  ["may", 5],
  ["nov", 11],
  ["oct", 10],
  ["sep", 9],
]);

const MONTH_ABBRS = [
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
] as const;

/**
 * Parses both ISO-8601 UTC timestamps (`2026-12-15T08:30:00Z`) and formatted demo timestamps
 * (`Dec 15, 2026 · 08:30 UTC` or `Dec 15 · 09:00:04`) into UTC epoch milliseconds for accurate sorting.
 */
export const parseLogTimestampMs = (raw: string): number => {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return 0;
  }

  const isoParsed = DateTime.make(trimmed);
  if (Option.isSome(isoParsed)) {
    return DateTime.toEpochMillis(isoParsed.value);
  }

  const fullMatch =
    /^([A-Za-z]{3})\s+(\d{1,2})(?:,\s*(\d{4}))?\s*[·,-]\s*(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AP]M))?/iu.exec(
      trimmed,
    );
  if (fullMatch !== null) {
    const month = MONTH_INDEX_BY_ABBR.get((fullMatch[1] ?? "").toLowerCase()) ?? 1;
    const day = Number(fullMatch[2] ?? "1");
    const year = Number(fullMatch[3] ?? "2026");
    let hour = Number(fullMatch[4] ?? "0");
    const minute = Number(fullMatch[5] ?? "0");
    const second = Number(fullMatch[6] ?? "0");
    const meridiem = fullMatch[7]?.toUpperCase();
    if (meridiem === "PM" && hour < 12) {
      hour += 12;
    } else if (meridiem === "AM" && hour === 12) {
      hour = 0;
    }

    return DateTime.toEpochMillis(
      DateTime.makeUnsafe({
        day: Math.min(31, Math.max(1, day)),
        hour: Math.min(23, Math.max(0, hour)),
        minute: Math.min(59, Math.max(0, minute)),
        month,
        second: Math.min(59, Math.max(0, second)),
        year,
      }),
    );
  }

  return 0;
};

export const formatTodayUtcLabel = (nowMs?: number): string => {
  const resolved = nowMs ?? Effect.runSync(Clock.currentTimeMillis);
  const parts = DateTime.toPartsUtc(DateTime.makeUnsafe(resolved));
  const abbr = MONTH_ABBRS[parts.month - 1] ?? "Jan";

  return `${abbr} ${String(parts.day)}, ${String(parts.year)}`;
};

export const formatUtcDateBucket = (raw: string): string => {
  const ms = parseLogTimestampMs(raw);
  if (ms > 0) {
    const parts = DateTime.toPartsUtc(DateTime.makeUnsafe(ms));
    const abbr = MONTH_ABBRS[parts.month - 1] ?? "Jan";

    return `${abbr} ${String(parts.day)}`;
  }

  return raw.slice(0, 10) || "Recent";
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Generates deterministic UTC chart X-axis labels (`MMM DD`) for `7d`, `14d`, and `30d` windows.
 * The last label is today's UTC date, or the day of `referenceNowMs`.
 */
export const buildChartDateLabels = (
  range: "7d" | "14d" | "30d",
  referenceNowMs?: number,
): readonly string[] => {
  let windowCount = 12;
  let stepDays = 3;
  if (range === "7d") {
    windowCount = 6;
    stepDays = 1;
  } else if (range === "14d") {
    windowCount = 9;
    stepDays = 2;
  }

  const endMs = referenceNowMs ?? Effect.runSync(Clock.currentTimeMillis);
  const labels: string[] = [];
  for (let index = windowCount - 1; index >= 0; index -= 1) {
    const parts = DateTime.toPartsUtc(DateTime.makeUnsafe(endMs - index * stepDays * DAY_MS));
    const abbr = MONTH_ABBRS[parts.month - 1] ?? "Jan";
    labels.push(`${abbr} ${String(parts.day).padStart(2, "0")}`);
  }

  return labels;
};

export const isSettingsRoute = (route: AppRoute): boolean =>
  AppRoute.match(route, {
    AccountSettings: () => true,
    AccountSettingsAppearance: () => true,
    AccountSettingsNotifications: () => true,
    AccountSettingsSecurity: () => true,
    Ads: () => false,
    Analytics: () => false,
    ChooseAccount: () => false,
    Connect: () => false,
    Demo: () => false,
    Index: () => false,
    Invite: () => false,
    Login: () => false,
    Media: () => false,
    NotFound: () => false,
    OAuthConsent: () => false,
    OnboardingWelcome: () => false,
    Publish: () => false,
    PublishNew: () => false,
    PublishPost: () => false,
    Review: () => false,
    SettingsApiKeys: () => true,
    SettingsBilling: () => true,
    SettingsConnections: () => true,
    SettingsGeneral: () => true,
    SettingsLogs: () => true,
    SettingsMcp: () => true,
    SettingsMembers: () => true,
    SettingsOAuthApps: () => true,
    SettingsSecurity: () => true,
    SettingsWebhooks: () => true,
    Signup: () => false,
    WorkspaceIndex: () => false,
  });

export const navIdOfRoute = (route: AppRoute): PealNavId =>
  AppRoute.match(route, {
    AccountSettings: (): PealNavId => "settings",
    AccountSettingsAppearance: (): PealNavId => "settings",
    AccountSettingsNotifications: (): PealNavId => "settings",
    AccountSettingsSecurity: (): PealNavId => "settings",
    Ads: (): PealNavId => "ads",
    Analytics: (): PealNavId => "analytics",
    ChooseAccount: (): PealNavId => "settings",
    Connect: (): PealNavId => "settings",
    Demo: (): PealNavId => "overview",
    Index: (): PealNavId => "overview",
    Invite: (): PealNavId => "settings",
    Login: (): PealNavId => "publish",
    Media: (): PealNavId => "media",
    NotFound: (): PealNavId => "publish",
    OAuthConsent: (): PealNavId => "settings",
    OnboardingWelcome: (): PealNavId => "publish",
    Publish: (): PealNavId => "publish",
    PublishNew: (): PealNavId => "publish",
    PublishPost: (): PealNavId => "publish",
    Review: (): PealNavId => "publish",
    SettingsApiKeys: (): PealNavId => "settings",
    SettingsBilling: (): PealNavId => "settings",
    SettingsConnections: (): PealNavId => "settings",
    SettingsGeneral: (): PealNavId => "settings",
    SettingsLogs: (): PealNavId => "settings",
    SettingsMcp: (): PealNavId => "settings",
    SettingsMembers: (): PealNavId => "settings",
    SettingsOAuthApps: (): PealNavId => "settings",
    SettingsSecurity: (): PealNavId => "settings",
    SettingsWebhooks: (): PealNavId => "settings",
    Signup: (): PealNavId => "publish",
    WorkspaceIndex: (): PealNavId => "overview",
  });

export const settingsNavIdOfRoute = (route: AppRoute): PealSettingsNavId | undefined =>
  AppRoute.match(route, {
    AccountSettings: (): PealSettingsNavId | undefined => "accountGeneral",
    AccountSettingsAppearance: (): PealSettingsNavId | undefined => "accountAppearance",
    AccountSettingsNotifications: (): PealSettingsNavId | undefined => "accountNotifications",
    AccountSettingsSecurity: (): PealSettingsNavId | undefined => "accountSecurity",
    Ads: (): PealSettingsNavId | undefined => undefined,
    Analytics: (): PealSettingsNavId | undefined => undefined,
    ChooseAccount: (): PealSettingsNavId | undefined => undefined,
    Connect: (): PealSettingsNavId | undefined => undefined,
    Demo: (): PealSettingsNavId | undefined => undefined,
    Index: (): PealSettingsNavId | undefined => undefined,
    Invite: (): PealSettingsNavId | undefined => undefined,
    Login: (): PealSettingsNavId | undefined => undefined,
    Media: (): PealSettingsNavId | undefined => undefined,
    NotFound: (): PealSettingsNavId | undefined => undefined,
    OAuthConsent: (): PealSettingsNavId | undefined => undefined,
    OnboardingWelcome: (): PealSettingsNavId | undefined => undefined,
    Publish: (): PealSettingsNavId | undefined => undefined,
    PublishNew: (): PealSettingsNavId | undefined => undefined,
    PublishPost: (): PealSettingsNavId | undefined => undefined,
    Review: (): PealSettingsNavId | undefined => undefined,
    SettingsApiKeys: (): PealSettingsNavId | undefined => "apiKeys",
    SettingsBilling: (): PealSettingsNavId | undefined => "billing",
    SettingsConnections: (): PealSettingsNavId | undefined => "connections",
    SettingsGeneral: (): PealSettingsNavId | undefined => "general",
    SettingsLogs: (): PealSettingsNavId | undefined => "logs",
    SettingsMcp: (): PealSettingsNavId | undefined => "mcp",
    SettingsMembers: (): PealSettingsNavId | undefined => "members",
    SettingsOAuthApps: (): PealSettingsNavId | undefined => "oauthApps",
    SettingsSecurity: (): PealSettingsNavId | undefined => "security",
    SettingsWebhooks: (): PealSettingsNavId | undefined => "webhooks",
    Signup: (): PealSettingsNavId | undefined => undefined,
    WorkspaceIndex: (): PealSettingsNavId | undefined => undefined,
  });

/** The workspace home: `/`, `/:workspace`, or the `/demo` sandbox. */
export const isOverviewRoute = (route: AppRoute): boolean =>
  route._tag === "Index" || route._tag === "Demo" || route._tag === "WorkspaceIndex";

export const pageTitleOfRoute = (route: AppRoute): string =>
  AppRoute.match(route, {
    AccountSettings: () => "General",
    AccountSettingsAppearance: () => "Appearance",
    AccountSettingsNotifications: () => "Notifications",
    AccountSettingsSecurity: () => "Security",
    Ads: () => "Ads",
    Analytics: () => "Analytics",
    ChooseAccount: () => "Choose an account",
    Connect: () => "Connect accounts",
    Demo: () => "Overview",
    Index: () => "Overview",
    Invite: () => "Accept invitation",
    Login: () => "Sign in",
    Media: () => "Media",
    NotFound: () => "Not found",
    OAuthConsent: () => "Authorize access",
    OnboardingWelcome: () => "Welcome",
    Publish: () => "Publish",
    PublishNew: () => "Publish",
    PublishPost: () => "Publish",
    Review: () => "Review",
    SettingsApiKeys: () => "API Keys",
    SettingsBilling: () => "Billing",
    SettingsConnections: () => "Connections",
    SettingsGeneral: () => "General",
    SettingsLogs: () => "Logs",
    SettingsMcp: () => "MCP",
    SettingsMembers: () => "Members",
    SettingsOAuthApps: () => "OAuth",
    SettingsSecurity: () => "Security",
    SettingsWebhooks: () => "Webhooks",
    Signup: () => "Create account",
    WorkspaceIndex: () => "Overview",
  });

const sectionPusher: Readonly<
  Record<PealNavId, (slug: string) => ReturnType<typeof AppNavigation.Publish.push>>
> = {
  ads: (slug) => AppNavigation.Ads.push({ params: { workspace: slug } }),
  analytics: (slug) => AppNavigation.Analytics.push({ params: { workspace: slug } }),
  media: (slug) => AppNavigation.Media.push({ params: { workspace: slug } }),
  overview: (slug) =>
    slug === "demo"
      ? AppNavigation.Demo.push()
      : AppNavigation.WorkspaceIndex.push({ params: { workspace: slug } }),
  publish: (slug) => AppNavigation.Publish.push({ params: { workspace: slug } }),
  settings: (slug) => AppNavigation.SettingsGeneral.push({ params: { workspace: slug } }),
};

export const pushWorkspaceSection = (section: PealNavId, workspaceAddress: string) =>
  sectionPusher[section](workspaceAddress).pipe(Command.asNoop);

const settingsPusher: Readonly<
  Record<PealSettingsNavId, (slug: string) => ReturnType<typeof AppNavigation.SettingsGeneral.push>>
> = {
  accountAppearance: () => AppNavigation.AccountSettingsAppearance.push(),
  accountGeneral: () => AppNavigation.AccountSettings.push(),
  accountNotifications: () => AppNavigation.AccountSettingsNotifications.push(),
  accountSecurity: () => AppNavigation.AccountSettingsSecurity.push(),
  apiKeys: (slug) => AppNavigation.SettingsApiKeys.push({ params: { workspace: slug } }),
  billing: (slug) => AppNavigation.SettingsBilling.push({ params: { workspace: slug } }),
  connections: (slug) => AppNavigation.SettingsConnections.push({ params: { workspace: slug } }),
  general: (slug) => AppNavigation.SettingsGeneral.push({ params: { workspace: slug } }),
  logs: (slug) => AppNavigation.SettingsLogs.push({ params: { workspace: slug } }),
  mcp: (slug) => AppNavigation.SettingsMcp.push({ params: { workspace: slug } }),
  members: (slug) => AppNavigation.SettingsMembers.push({ params: { workspace: slug } }),
  oauthApps: (slug) => AppNavigation.SettingsOAuthApps.push({ params: { workspace: slug } }),
  security: (slug) => AppNavigation.SettingsSecurity.push({ params: { workspace: slug } }),
  webhooks: (slug) => AppNavigation.SettingsWebhooks.push({ params: { workspace: slug } }),
};

export const pushSettingsPage = (page: PealSettingsNavId, workspaceAddress: string) =>
  settingsPusher[page](workspaceAddress).pipe(Command.asNoop);

const planShortName: Readonly<Record<PlanTier, string>> = {
  agency: "Agency",
  free: "Free",
  pro: "Pro",
  scale: "Scale",
  selfHosted: "Self-hosted",
};

interface XPostingLimits {
  readonly linksBlocked: boolean;
  readonly postsUnavailable: boolean;
}

/**
 * What the plan keeps out of posts to X. A plan that hasn't loaded keeps nothing out: the server
 * still refuses what the real one doesn't allow.
 */
export const xPostingLimitsOf = (
  workspace: SampleWorkspace,
  serverBillingEnabled: boolean | null | undefined,
): XPostingLimits => {
  if (!isPlanKnown(workspace)) {
    return { linksBlocked: false, postsUnavailable: false };
  }

  const billing = {
    billingEnabled: serverBillingEnabled ?? workspace.planTier !== "selfHosted",
    tier: workspace.planTier,
    xBillingMode: workspace.xBillingMode,
  };

  return {
    linksBlocked: isXLinkPostBlocked(billing),
    postsUnavailable: isXPostingUnavailableOnPlan(billing),
  };
};

/** The plan and its price, or `undefined` while the plan isn't known. */
export const planBadgeLabel = (workspace: SampleWorkspace): string | undefined => {
  if (!isPlanKnown(workspace)) {
    return undefined;
  }

  if (workspace.planTier === "selfHosted") {
    return "Self-hosted · $0";
  }

  return `${planShortName[workspace.planTier]} · ${formatUsdCents(monthlyPlanUsdCents(workspace.planTier, activeConnections(workspace).length))}/mo`;
};

export const derivePostTitle = (text: string, fallback = "Untitled post"): string =>
  text.split("\n")[0]?.slice(0, 64).trim() || fallback;

const isCommentCapablePlatform = (platform: string): boolean =>
  platform === "linkedin" ||
  platform === "instagram" ||
  platform === "facebook" ||
  platform === "youtube";

const filterCommentCapableTargetIds = (
  targetIdByKey: Readonly<Record<string, string>> | undefined,
): Readonly<Record<string, string>> | undefined => {
  if (targetIdByKey === undefined) {
    return undefined;
  }

  const filtered: Record<string, string> = {};
  for (const [key, value] of Object.entries(targetIdByKey)) {
    const colonIdx = key.indexOf(":");
    const platform = colonIdx > 0 ? key.slice(0, colonIdx) : key;
    if (isCommentCapablePlatform(platform)) {
      filtered[key] = value;
    }
  }

  return Object.keys(filtered).length > 0 ? filtered : undefined;
};

/** The first comments of a post whose accounts don't all share the same one. */
const perTargetFirstCommentsOf = (post: SamplePost): SamplePost["targetFirstComments"] => {
  const targetFirstComments = post.targetFirstComments;
  if (targetFirstComments === undefined || targetFirstComments.length === 0) {
    return undefined;
  }

  const isPerTarget =
    targetFirstComments.some((entry) => !isCommentCapablePlatform(entry.platform)) ||
    hasDistinctOrSubsetTargetComments({
      platforms: post.platforms.filter(isCommentCapablePlatform),
      targetFirstComments,
      targetIdByKey: filterCommentCapableTargetIds(post.targetIdByKey),
    });

  return isPerTarget ? [...targetFirstComments] : undefined;
};

/** The alt text of each file in the part the composer edits, empty when it is known to have none. */
const savedAltTextOf = (post: SamplePost): Readonly<Record<string, string>> => {
  const part = post.reviewContent?.parts[0];
  const saved = part !== undefined ? part.altTextByMediaId : post.altTextByMediaId;

  return Object.fromEntries(
    post.mediaIds.flatMap((id) => {
      const altText = saved?.[id]?.trim() ?? "";

      return part !== undefined || altText.length > 0 ? [[id, altText]] : [];
    }),
  );
};

/** The workspace after a person edits a file's alt text in the media library. */
export const withEditedAltText = (
  workspace: SampleWorkspace,
  { altText, assetId }: { readonly altText: string; readonly assetId: string },
): SampleWorkspace => {
  const altTextReplaces = Object.fromEntries(
    workspace.posts
      .filter((post) => post.mediaIds.includes(assetId))
      .map((post) => [post.id, savedAltTextOf(post)[assetId] ?? ""]),
  );

  return {
    ...workspace,
    mediaAssets: workspace.mediaAssets.map((asset) =>
      asset.id === assetId ? { ...asset, altText, altTextReplaces } : asset,
    ),
  };
};

/**
 * The alt text a person gave the files of a post in the media library, while the post still holds
 * what it had before. Any other text of the library can come from another post, so it isn't here.
 */
export const editedAltTextOf = (
  post: SamplePost,
  mediaAssets: readonly SampleMediaAsset[],
): Readonly<Record<string, string>> => {
  const saved = savedAltTextOf(post);

  return Object.fromEntries(
    mediaAssets.flatMap((asset) => {
      const altText = asset.altText.trim();

      return post.mediaIds.includes(asset.id) &&
        asset.altTextReplaces?.[post.id] === (saved[asset.id] ?? "") &&
        altText !== asset.filename.trim() &&
        altText !== (saved[asset.id] ?? "")
        ? [[asset.id, altText]]
        : [];
    }),
  );
};

/** The draft once a file takes its alt text from the media library again. */
export const withLibraryAltText = (draft: ComposerDraft, mediaId: string): ComposerDraft =>
  draft.altTextByMediaId?.[mediaId] === undefined
    ? draft
    : { ...draft, altTextByMediaId: Record.remove(draft.altTextByMediaId, mediaId) };

export const postToDraft = (
  post: SamplePost,
  timeZone = "UTC",
  mediaAssets: readonly SampleMediaAsset[] = [],
): ComposerDraft => {
  const parsedScheduled = parseUtcDateTime(post.scheduledAt);
  const draftTitle = post.titleDerived === true ? "" : post.title;
  const scheduleFields =
    parsedScheduled !== null
      ? {
          dayOfWeek: dayOfWeekInZone(parsedScheduled, timeZone, post.dayOfWeek),
          scheduledAt: DateTime.formatIso(parsedScheduled),
          scheduledAtLabel: formatDateTimeInZone(parsedScheduled, timeZone, post.scheduledAtLabel),
          scheduledAtLocal: utcToLocalDateTimeInput(parsedScheduled, timeZone),
        }
      : defaultFutureScheduleInZone(timeZone);
  const targetFirstComments = perTargetFirstCommentsOf(post);
  const editedAltText = editedAltTextOf(post, mediaAssets);
  const altTextByMediaId = { ...savedAltTextOf(post), ...editedAltText };

  return {
    ...scheduleFields,
    ...(Object.keys(altTextByMediaId).length > 0 ? { altTextByMediaId } : {}),
    // An approval doesn't cover alt text that was edited since.
    ...(post.status === "approved" &&
    post.reviewContent !== undefined &&
    Object.keys(editedAltText).length === 0
      ? { approvedRevision: post.reviewContent.revision }
      : {}),
    editingPostId: post.id,
    firstComment: targetFirstComments !== undefined ? "" : post.firstComment,
    instagramFormat: post.instagramFormat,
    ...(post.targetOptionsByKey !== undefined
      ? { loadedSettings: { optionsByKey: post.targetOptionsByKey, title: draftTitle } }
      : {}),
    mediaIds: [...post.mediaIds],
    pendingPostId: null,
    platforms: [...post.platforms],
    ...(post.preservedParts !== undefined ? { preservedParts: post.preservedParts } : {}),
    ...(targetFirstComments !== undefined ? { targetFirstComments } : {}),
    ...(post.targetIdByKey !== undefined ? { targetIdByKey: { ...post.targetIdByKey } } : {}),
    text: post.text,
    threadFollowUp: post.threadFollowUp,
    ...(post.threadsOptions !== undefined ? { threadsOptions: post.threadsOptions } : {}),
    tiktokMode: post.tiktokMode,
    ...(post.tiktokOptions !== undefined ? { tiktokOptions: post.tiktokOptions } : {}),
    title: draftTitle,
    xLinkCapConfirmed: false,
    xOverrideText: post.xOverrideText,
    xThreadFollowUpOverride: post.xThreadFollowUpOverride ?? null,
    ...(post.youtubeOptions !== undefined ? { youtubeOptions: post.youtubeOptions } : {}),
  };
};

export const stripXLinksFromText = (source: string): string => {
  let cleaned = source;

  for (let pass = 0; pass < 16; pass += 1) {
    const links = xLinksIn(cleaned);

    if (links.length === 0) {
      break;
    }

    for (let index = links.length - 1; index >= 0; index -= 1) {
      const link = links[index];

      if (link !== undefined) {
        cleaned = `${cleaned.slice(0, link.start)} ${cleaned.slice(link.end)}`;
      }
    }
  }

  return cleaned.replaceAll(/\s{2,}/gu, " ").trim();
};

export const stripXLinksForCloud = (draft: ComposerDraft) => {
  const hasExistingOverride = draft.xOverrideText.trim().length > 0;
  const source = hasExistingOverride ? draft.xOverrideText : draft.text;
  const sourceHasLinks = xLinksIn(source).length > 0;
  const followUpSource = draft.xThreadFollowUpOverride ?? draft.threadFollowUp;
  const cleanedReply = stripXLinksFromText(followUpSource);

  if (!sourceHasLinks && !hasExistingOverride) {
    return {
      cleanedText: "",
      replyText: cleanedReply,
    };
  }

  const cleanedText = stripXLinksFromText(source);

  return {
    cleanedText: cleanedText.length > 0 ? cleanedText : "Update without outbound link",
    replyText: cleanedReply,
  };
};

export const stripXLinksToReply = (draft: ComposerDraft) => {
  const source = draft.xOverrideText.trim().length > 0 ? draft.xOverrideText : draft.text;
  const links = xLinksIn(source);
  const followUpSource = draft.xThreadFollowUpOverride ?? draft.threadFollowUp;

  if (links.length === 0) {
    return { cleanedText: source, replyText: followUpSource };
  }

  const normalizedClean = stripXLinksFromText(source);
  const extractedUrls = links.map((link) => link.url).join(" ");
  const existingReply = followUpSource.trim();
  const replyText =
    existingReply.length > 0 ? `${existingReply} ${extractedUrls}` : `Link: ${extractedUrls}`;

  return {
    cleanedText: normalizedClean.length > 0 ? normalizedClean : "Update (link in reply)",
    replyText,
  };
};

/** The billing facts that load with the enterprise settings. One the server left out stays as it is. */
export const billingFlagsOf = ({
  boughtAsBusiness,
  freeAllowanceTaken,
}: Pick<SampleWorkspace, "boughtAsBusiness" | "freeAllowanceTaken">): Pick<
  SampleWorkspace,
  "boughtAsBusiness" | "freeAllowanceTaken"
> => ({
  ...(boughtAsBusiness !== undefined ? { boughtAsBusiness } : {}),
  ...(freeAllowanceTaken !== undefined ? { freeAllowanceTaken } : {}),
});

/**
 * Merges live Better Auth Enterprise & Postgres operational state (`GET /api/enterprise/:workspaceId/state`)
 * into the target workspace model. On live authenticated workspaces (`authoritative`), empty lists
 * replace seeded sample rows so deleted OAuth apps never resurrect across reloads.
 */
export const mergeEnterpriseStateIntoWorkspace = (
  workspace: SampleWorkspace,
  remote: EnterpriseBackendState,
  options?: { readonly authoritative?: boolean },
): SampleWorkspace => {
  const authoritative = options?.authoritative === true;
  const remoteApiKeys = remote.apiKeys;

  return {
    ...workspace,
    ...billingFlagsOf(remote),
    apiKeys:
      remoteApiKeys !== undefined && (remoteApiKeys.length > 0 || authoritative)
        ? remoteApiKeys.map((key) => ({
            createdAt: key.createdAtIso,
            id: key.id,
            lastUsedAt: key.lastUsedAtIso ?? "Never",
            name: key.name,
            prefix: key.prefix,
            scopes: [...key.scopes],
          }))
        : workspace.apiKeys,
    auditLogs:
      remote.auditLogs.length > 0 || authoritative
        ? remote.auditLogs.map((item) => ({
            action: item.action,
            actor: item.actorLabel,
            actorKind: item.actorKind,
            category: item.category,
            id: item.id,
            ip: item.ipAddress,
            target: item.targetId,
            timestamp: item.createdAtIso,
          }))
        : workspace.auditLogs,
    developerLogs:
      remote.developerLogs.length > 0 || authoritative
        ? remote.developerLogs.map((log) => ({
            endpoint: log.endpoint,
            id: log.id,
            kind: log.kind,
            latencyMs: log.latencyMs,
            method: log.method,
            requestSummary: log.requestSummary,
            responseSummary: log.responseSummary,
            statusCode: log.statusCode,
            timestamp: log.createdAtIso,
          }))
        : workspace.developerLogs,
    oauthApps:
      remote.oauthApps.length > 0 || authoritative
        ? remote.oauthApps.map((app) => ({
            clientId: app.clientId,
            createdAt: app.createdAtIso,
            id: app.id,
            name: app.name,
            redirectUri: app.redirectUri,
            scopes: [...app.scopes],
            status: app.status,
          }))
        : workspace.oauthApps,
    samlSso: {
      acsUrl: remote.saml.acsUrl || workspace.samlSso.acsUrl,
      certificate: authoritative
        ? (remote.saml.certificate ?? "")
        : (remote.saml.certificate ?? workspace.samlSso.certificate ?? ""),
      domain: authoritative ? remote.saml.domain : remote.saml.domain || workspace.samlSso.domain,
      domainVerified: remote.saml.domainVerified,
      enabled: remote.saml.enabled,
      entityId: remote.saml.entityId || workspace.samlSso.entityId,
      entryPoint: authoritative
        ? (remote.saml.entryPoint ?? "")
        : (remote.saml.entryPoint ?? workspace.samlSso.entryPoint ?? ""),
      issuer: authoritative
        ? (remote.saml.issuer ?? "")
        : (remote.saml.issuer ?? workspace.samlSso.issuer ?? ""),
      metadataUrl: authoritative
        ? remote.saml.metadataUrl
        : remote.saml.metadataUrl || workspace.samlSso.metadataUrl,
      verificationToken: authoritative
        ? (remote.saml.verificationToken ?? "")
        : (remote.saml.verificationToken ?? workspace.samlSso.verificationToken ?? ""),
    },
    scim: {
      enabled: remote.scim.enabled,
      endpointUrl: remote.scim.endpointUrl || workspace.scim.endpointUrl,
      lastSyncAt: remote.scim.lastSyncedAt || workspace.scim.lastSyncAt,
      syncedGroups: remote.scim.syncedMembersCount,
      tokenPrefix: authoritative
        ? remote.scim.tokenPrefix
        : remote.scim.tokenPrefix || workspace.scim.tokenPrefix,
    },
  };
};
