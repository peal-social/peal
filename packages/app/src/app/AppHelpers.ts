import { daysInUtcMonth } from "@peal/shared/Ads";
import type { MediaType } from "@peal/shared/Platforms";
import { xLinksIn } from "@peal/shared/PostText";
import type { PlanTier } from "@peal/shared/Pricing";
import { planRateCard } from "@peal/shared/Pricing";
import type { PealNavId, PealSettingsNavId, PealToastItem, PealToastTone } from "@peal/ui/app";
import { formatUsdCents } from "@peal/ui/app";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Command, Router } from "effect/ui";
import type { EnterpriseBackendState } from "../api/PealBackendClient.ts";
import type { ComposerDraft } from "../features/composer/ComposerView.ts";
import type { ApiKeyScopePreset } from "../features/modals/AppModals.ts";
import { allApiKeyScopes } from "../features/modals/AppModals.ts";
import { AppRoute } from "../routes.ts";
import type { SamplePost, SampleWorkspace, WorkspaceSnapshot } from "../state/WorkspaceData.ts";
import { makeEmptyWorkspaceRecord } from "../state/WorkspaceData.ts";

export const AppNavigation = Router.navigable(AppRoute);

const FALLBACK_EMPTY_WORKSPACE = makeEmptyWorkspaceRecord({
  id: "",
  name: "Workspace",
  slug: "",
});

export const activeWorkspaceOf = (snapshot: WorkspaceSnapshot): SampleWorkspace =>
  snapshot.workspaces.find((ws) => ws.id === snapshot.activeWorkspaceId) ??
  snapshot.workspaces[0] ??
  FALLBACK_EMPTY_WORKSPACE;

export const findWorkspaceBySlug = (
  snapshot: WorkspaceSnapshot,
  slug: string,
): SampleWorkspace | undefined =>
  snapshot.workspaces.find((ws) => ws.slug === slug || ws.id === slug);

interface RouteMeta {
  readonly isSettings: boolean;
  readonly nav: PealNavId;
  readonly settingsNav?: PealSettingsNavId;
  readonly title: string;
}

const ROUTE_META: Readonly<Record<AppRoute["_tag"], RouteMeta>> = {
  AccountSettings: {
    isSettings: true,
    nav: "settings",
    settingsNav: "accountGeneral",
    title: "General",
  },
  AccountSettingsAppearance: {
    isSettings: true,
    nav: "settings",
    settingsNav: "accountAppearance",
    title: "Appearance",
  },
  AccountSettingsNotifications: {
    isSettings: true,
    nav: "settings",
    settingsNav: "accountNotifications",
    title: "Notifications",
  },
  AccountSettingsSecurity: {
    isSettings: true,
    nav: "settings",
    settingsNav: "accountSecurity",
    title: "Security",
  },
  Ads: { isSettings: false, nav: "ads", title: "Ads" },
  Analytics: { isSettings: false, nav: "analytics", title: "Analytics" },
  Connect: { isSettings: false, nav: "settings", title: "Connect accounts" },
  Demo: { isSettings: false, nav: "publish", title: "Publish" },
  Index: { isSettings: false, nav: "publish", title: "Publish" },
  Invite: { isSettings: false, nav: "settings", title: "Accept invitation" },
  Login: { isSettings: false, nav: "publish", title: "Sign in" },
  Media: { isSettings: false, nav: "media", title: "Media" },
  NotFound: { isSettings: false, nav: "publish", title: "Not found" },
  OAuthConsent: { isSettings: false, nav: "settings", title: "Authorize access" },
  OnboardingWelcome: { isSettings: false, nav: "publish", title: "Welcome" },
  Publish: { isSettings: false, nav: "publish", title: "Publish" },
  PublishNew: { isSettings: false, nav: "publish", title: "Publish" },
  PublishPost: { isSettings: false, nav: "publish", title: "Publish" },
  Review: { isSettings: false, nav: "publish", title: "Review" },
  SettingsApiKeys: { isSettings: true, nav: "settings", settingsNav: "apiKeys", title: "API Keys" },
  SettingsBilling: { isSettings: true, nav: "settings", settingsNav: "billing", title: "Billing" },
  SettingsConnections: {
    isSettings: true,
    nav: "settings",
    settingsNav: "connections",
    title: "Connections",
  },
  SettingsGeneral: { isSettings: true, nav: "settings", settingsNav: "general", title: "General" },
  SettingsLogs: { isSettings: true, nav: "settings", settingsNav: "logs", title: "Logs" },
  SettingsMcp: { isSettings: true, nav: "settings", settingsNav: "mcp", title: "MCP" },
  SettingsMembers: { isSettings: true, nav: "settings", settingsNav: "members", title: "Members" },
  SettingsOAuthApps: {
    isSettings: true,
    nav: "settings",
    settingsNav: "oauthApps",
    title: "OAuth",
  },
  SettingsSecurity: {
    isSettings: true,
    nav: "settings",
    settingsNav: "security",
    title: "Security",
  },
  SettingsWebhooks: {
    isSettings: true,
    nav: "settings",
    settingsNav: "webhooks",
    title: "Webhooks",
  },
  Signup: { isSettings: false, nav: "publish", title: "Create account" },
  WorkspaceIndex: { isSettings: false, nav: "publish", title: "Publish" },
};

export const workspaceSlugOfRoute = (route: AppRoute): string | null => {
  if (route._tag === "Demo") {
    return "demo";
  }

  return "params" in route && "workspace" in route.params ? route.params.workspace : null;
};

export const isDemoRoute = (route: AppRoute): boolean =>
  route._tag === "Demo" || workspaceSlugOfRoute(route) === "demo";

export const syncSnapshotWorkspace = (
  snapshot: WorkspaceSnapshot,
  route: AppRoute,
): WorkspaceSnapshot => {
  const slug = workspaceSlugOfRoute(route);

  if (slug === null) {
    return snapshot;
  }

  const matched = findWorkspaceBySlug(snapshot, slug);

  if (matched === undefined || matched.id === snapshot.activeWorkspaceId) {
    return snapshot;
  }

  return { ...snapshot, activeWorkspaceId: matched.id };
};

export const updateActiveWorkspace = (
  snapshot: WorkspaceSnapshot,
  transform: (workspace: SampleWorkspace) => SampleWorkspace,
): WorkspaceSnapshot => ({
  ...snapshot,
  workspaces: snapshot.workspaces.map((workspace) =>
    workspace.id === snapshot.activeWorkspaceId ? transform(workspace) : workspace,
  ),
});

export const sanitizeSlug = (raw: string): string =>
  raw
    .toLowerCase()
    .replaceAll(/[^a-z0-9-]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "")
    .slice(0, 63)
    .replaceAll(/-+$/gu, "");

export const reviewTokenOf = (shareLink: string): string => {
  const segment = shareLink
    .split("/")
    .filter((part) => part.length > 0)
    .at(-1);

  return segment !== undefined && segment.length > 0 ? segment : "";
};

export const isStandaloneRoute = (route: AppRoute): boolean =>
  route._tag === "Review" ||
  route._tag === "Connect" ||
  route._tag === "OnboardingWelcome" ||
  route._tag === "Login" ||
  route._tag === "Signup" ||
  route._tag === "OAuthConsent" ||
  route._tag === "Invite";

export const modalClosePatch = {
  activeModal: "none" as const,
  deleteAccountConfirm: "",
  deleteWorkspacePhrase: "",
  deleteWorkspaceSlugConfirm: "",
  revealTokenLabel: "",
  revealTokenValue: "",
};

export const overlayClosePatch = {
  activeFilterCategory: null,
  commandPaletteOpen: false,
  commandQuery: "",
  filterPopoverQuery: "",
  identityMediaMenuOpen: false,
  openFilterBarMenu: null,
  openRowMenuId: null,
  userMenuOpen: false,
  welcomeHelpOpen: false,
  workspaceMenuOpen: false,
};

export const copyTextSafely = (text: string): void => {
  if ("navigator" in globalThis && "clipboard" in globalThis.navigator) {
    void globalThis.navigator.clipboard.writeText(text).catch(() => undefined);
  }
};

export const appendToast = (
  toasts: readonly PealToastItem[],
  seq: number,
  title: string,
  tone: PealToastTone = "success",
  description?: string,
): readonly PealToastItem[] => [
  ...toasts.slice(-2),
  {
    ...(description !== undefined ? { description } : {}),
    id: `toast_${String(seq)}`,
    title,
    tone,
  },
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
  Array.from({ length: 10 }, (_, idx) => {
    const a = ((seq * 17 + idx * 31) % 9000) + 1000;
    const b = ((seq * 23 + idx * 47) % 9000) + 1000;

    return `PEAL-${String(a)}-${String(b)}`;
  });

export const dimensionsForMediaType = (contentType: MediaType): string => {
  if (contentType === "video/mp4" || contentType === "video/quicktime") {
    return "1080×1920 (9:16)";
  }

  if (contentType === "application/pdf") {
    return "1920×1080 · 6 pages";
  }

  if (contentType === "image/png") {
    return "1920×1080 (16:9)";
  }

  return "1080×1350 (4:5)";
};

export interface ParsedMediaDimensions {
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
  const totalDays = daysInUtcMonth(parts.year, parts.month);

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
    /^([A-Za-z]{3})\s+(\d{1,2})(?:,\s*(\d{4}))?\s*[·,-]\s*(\d{1,2}):(\d{2})(?::(\d{2}))?/u.exec(
      trimmed,
    );
  if (fullMatch !== null) {
    const month = MONTH_INDEX_BY_ABBR.get((fullMatch[1] ?? "").toLowerCase()) ?? 1;
    const day = Number(fullMatch[2] ?? "1");
    const year = Number(fullMatch[3] ?? "2026");
    const hours = Number(fullMatch[4] ?? "0");
    const minutes = Number(fullMatch[5] ?? "0");
    const seconds = Number(fullMatch[6] ?? "0");

    return DateTime.toEpochMillis(
      DateTime.makeUnsafe({
        day: Math.min(31, Math.max(1, day)),
        hours: Math.min(23, Math.max(0, hours)),
        minutes: Math.min(59, Math.max(0, minutes)),
        month,
        seconds: Math.min(59, Math.max(0, seconds)),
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

export const scheduledLabelForDayOfWeek = (
  dayOfWeek: SamplePost["dayOfWeek"],
  currentLabel: string,
): string => {
  const timeMatch = /(\d{1,2}:\d{2}(?:\s*[AP]M)?(?:\s+[A-Z]{2,5})?)/u.exec(currentLabel);
  const timePart = timeMatch?.[1] ?? "10:00 AM UTC";

  return `${dayOfWeek} · ${timePart}`;
};

export const isSettingsRoute = (route: AppRoute): boolean => ROUTE_META[route._tag].isSettings;

export const toggleDisplayProp = (current: readonly string[], propId: string): readonly string[] =>
  current.includes(propId) ? current.filter((item) => item !== propId) : [...current, propId];

export const isFilterableRoute = (route: AppRoute): boolean =>
  route._tag === "Publish" ||
  route._tag === "Index" ||
  route._tag === "Demo" ||
  route._tag === "WorkspaceIndex" ||
  route._tag === "Media" ||
  route._tag === "SettingsConnections" ||
  route._tag === "SettingsMembers" ||
  route._tag === "SettingsSecurity" ||
  route._tag === "SettingsLogs";

export const navIdOfRoute = (route: AppRoute): PealNavId => ROUTE_META[route._tag].nav;

export const settingsNavIdOfRoute = (route: AppRoute): PealSettingsNavId | undefined =>
  ROUTE_META[route._tag].settingsNav;

export const pageTitleOfRoute = (route: AppRoute): string => ROUTE_META[route._tag].title;

const sectionPusher: Readonly<
  Record<PealNavId, (slug: string) => ReturnType<typeof AppNavigation.Publish.push>>
> = {
  ads: (slug) => AppNavigation.Ads.push({ params: { workspace: slug } }),
  analytics: (slug) => AppNavigation.Analytics.push({ params: { workspace: slug } }),
  media: (slug) => AppNavigation.Media.push({ params: { workspace: slug } }),
  publish: (slug) => AppNavigation.Publish.push({ params: { workspace: slug } }),
  settings: (slug) => AppNavigation.SettingsGeneral.push({ params: { workspace: slug } }),
};

export const pushWorkspaceSection = (section: PealNavId, workspaceSlug: string) =>
  sectionPusher[section](workspaceSlug).pipe(Command.asNoop);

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

export const pushSettingsPage = (page: PealSettingsNavId, workspaceSlug: string) =>
  settingsPusher[page](workspaceSlug).pipe(Command.asNoop);

export const planShortName: Readonly<Record<PlanTier, string>> = {
  agency: "Agency",
  free: "Free",
  pro: "Pro",
  scale: "Scale",
  selfHosted: "Self-hosted",
};

export const planBadgeLabel = (workspace: SampleWorkspace): string => {
  const entitlement = planRateCard[workspace.planTier];

  if (workspace.planTier === "selfHosted") {
    return "Self-hosted · $0";
  }

  return `${planShortName[workspace.planTier]} · ${formatUsdCents(entitlement.monthlyPriceUsdCents)}/mo`;
};

export const postToDraft = (post: SamplePost): ComposerDraft => ({
  dayOfWeek: post.dayOfWeek,
  editingPostId: post.id,
  firstComment: post.firstComment,
  instagramFormat: post.instagramFormat,
  mediaIds: [...post.mediaIds],
  platforms: [...post.platforms],
  scheduledAtLabel: post.scheduledAtLabel,
  text: post.text,
  threadFollowUp: post.threadFollowUp,
  tiktokMode: post.tiktokMode,
  title: post.title,
  xLinkCapConfirmed: false,
  xOverrideText: post.xOverrideText,
  xThreadFollowUpOverride: null,
});

export const stripXLinksFromText = (source: string): string => {
  let cleaned = source;

  for (let pass = 0; pass < 16; pass += 1) {
    const links = xLinksIn(cleaned);

    if (links.length === 0) {
      break;
    }

    for (let idx = links.length - 1; idx >= 0; idx -= 1) {
      const link = links[idx];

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

/**
 * Merges live Better Auth Enterprise & Postgres operational state (`GET /api/enterprise/:workspaceId/state`)
 * into the target workspace model. On live authenticated workspaces (`authoritative`), empty lists
 * replace seeded sample rows so deleted OAuth apps never resurrect across reloads.
 */
export const mergeEnterpriseStateIntoWorkspace = (
  ws: SampleWorkspace,
  remote: EnterpriseBackendState,
  options?: { readonly authoritative?: boolean },
): SampleWorkspace => {
  const authoritative = options?.authoritative === true;
  const remoteApiKeys = remote.apiKeys;

  return {
    ...ws,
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
        : ws.apiKeys,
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
        : ws.auditLogs,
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
        : ws.developerLogs,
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
        : ws.oauthApps,
    samlSso: {
      acsUrl: remote.saml.acsUrl || ws.samlSso.acsUrl,
      certificate: authoritative
        ? (remote.saml.certificate ?? "")
        : (remote.saml.certificate ?? ws.samlSso.certificate ?? ""),
      domain: authoritative ? remote.saml.domain : remote.saml.domain || ws.samlSso.domain,
      domainVerified: remote.saml.domainVerified,
      enabled: remote.saml.enabled,
      entityId: remote.saml.entityId || ws.samlSso.entityId,
      entryPoint: authoritative
        ? (remote.saml.entryPoint ?? "")
        : (remote.saml.entryPoint ?? ws.samlSso.entryPoint ?? ""),
      issuer: authoritative
        ? (remote.saml.issuer ?? "")
        : (remote.saml.issuer ?? ws.samlSso.issuer ?? ""),
      metadataUrl: authoritative
        ? remote.saml.metadataUrl
        : remote.saml.metadataUrl || ws.samlSso.metadataUrl,
      verificationToken: authoritative
        ? (remote.saml.verificationToken ?? "")
        : (remote.saml.verificationToken ?? ws.samlSso.verificationToken ?? ""),
    },
    scim: {
      enabled: remote.scim.enabled,
      endpointUrl: remote.scim.endpointUrl || ws.scim.endpointUrl,
      lastSyncAt: remote.scim.lastSyncedAt || ws.scim.lastSyncAt,
      syncedGroups: remote.scim.syncedMembersCount,
      tokenPrefix: authoritative
        ? remote.scim.tokenPrefix
        : remote.scim.tokenPrefix || ws.scim.tokenPrefix,
    },
  };
};
