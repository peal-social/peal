import { Option, Schema } from "effect";
import { Route } from "effect/ui";

export type Locale = "en" | "fr";

export const locales: readonly Locale[] = ["en", "fr"];
export const defaultLocale: Locale = "en";

export const isLocale = (value: string): value is Locale => value === "en" || value === "fr";

/** Extract locale from a pathname (`/fr/...` -> `"fr"`, else `"en"`). */
export const localeFromPathname = (pathname: string): Locale =>
  pathname === "/fr" || pathname.startsWith("/fr/") ? "fr" : "en";

/** Strip leading `/en` or `/fr` locale prefix from a pathname. */
export const stripLocalePrefix = (pathname: string): string => {
  if (pathname === "/en" || pathname === "/fr") {
    return "/";
  }

  if (pathname.startsWith("/en/") || pathname.startsWith("/fr/")) {
    return pathname.slice(3);
  }

  return pathname;
};

/** Prefix a pathname with `/fr` when locale is French; English stays unprefixed. */
export const localizePath = (pathname: string, locale: Locale): string => {
  const clean = stripLocalePrefix(pathname);

  if (locale === "en") {
    return clean;
  }

  return clean === "/" ? "/fr" : `/fr${clean}`;
};

const optionalString = Schema.optionalKey(Schema.String);

const frSearchKeys = [
  "after",
  "answer",
  "channel",
  "client_id",
  "code",
  "customerId",
  "date",
  "direction",
  "email",
  "error",
  "feature",
  "from",
  "group",
  "invitation",
  "iss",
  "kind",
  "layout",
  "media",
  "next",
  "oauth_token",
  "oauth_verifier",
  "order",
  "outcome",
  "platform",
  "q",
  "queue",
  "reconnect",
  "scope",
  "sort",
  "staffId",
  "state",
  "status",
  "tab",
  "tag",
  "targetId",
  "token",
  "type",
  "user_code",
  "view",
] as const;

type FrSearchKey = (typeof frSearchKeys)[number];

const frSearchSchema: Record<FrSearchKey, typeof optionalString> = {
  after: optionalString,
  answer: optionalString,
  channel: optionalString,
  client_id: optionalString,
  code: optionalString,
  customerId: optionalString,
  date: optionalString,
  direction: optionalString,
  email: optionalString,
  error: optionalString,
  feature: optionalString,
  from: optionalString,
  group: optionalString,
  invitation: optionalString,
  iss: optionalString,
  kind: optionalString,
  layout: optionalString,
  media: optionalString,
  next: optionalString,
  oauth_token: optionalString,
  oauth_verifier: optionalString,
  order: optionalString,
  outcome: optionalString,
  platform: optionalString,
  q: optionalString,
  queue: optionalString,
  reconnect: optionalString,
  scope: optionalString,
  sort: optionalString,
  staffId: optionalString,
  state: optionalString,
  status: optionalString,
  tab: optionalString,
  tag: optionalString,
  targetId: optionalString,
  token: optionalString,
  type: optionalString,
  user_code: optionalString,
  view: optionalString,
};

// Every route of the Peal web app (unprefixed canonical paths).
// French `/fr/...` URLs are normalized by the router layer while preserving locale.
export const AppRoute = Route.union({
  // Root & workspace setup
  Home: Route.make("/"),
  CreateWorkspace: Route.make("/create"),
  SetupChannels: Route.make("/create/:workspaceId/channels", {
    params: { workspaceId: Schema.String },
  }),

  // Authentication
  Login: Route.make("/login", {
    search: {
      error: optionalString,
      from: optionalString,
      next: optionalString,
    },
  }),
  Signup: Route.make("/signup", {
    search: {
      email: optionalString,
      error: optionalString,
      from: optionalString,
      invitation: optionalString,
      next: optionalString,
    },
  }),
  ConfirmEmail: Route.make("/confirm-email", {
    search: {
      email: optionalString,
      next: optionalString,
      token: optionalString,
    },
  }),
  VerifyEmail: Route.make("/verify-email", {
    search: {
      email: optionalString,
      next: optionalString,
      token: optionalString,
    },
  }),
  ForgotPassword: Route.make("/forgot-password"),
  ResetPassword: Route.make("/reset-password", {
    search: {
      error: optionalString,
      token: optionalString,
    },
  }),
  Invitation: Route.make("/invitations/:id", {
    params: { id: Schema.String },
  }),

  // Contract functions & legal
  CancelContract: Route.make("/cancel"),
  WithdrawContract: Route.make("/withdraw"),
  ContractRequest: Route.make("/contract-request", {
    search: { token: optionalString },
  }),
  DataDeletion: Route.make("/data-deletion/:code", {
    params: { code: Schema.String },
  }),

  // OAuth & Device authorization
  Device: Route.make("/device", {
    search: { user_code: optionalString },
  }),
  OAuthWorkspace: Route.make("/oauth/workspace"),
  OAuthConsent: Route.make("/oauth/consent", {
    search: {
      client_id: optionalString,
      scope: optionalString,
    },
  }),

  // Platform & ad network connect callbacks + hosted connect link
  ConnectLink: Route.make("/connect/link", {
    search: { token: optionalString },
  }),
  ConnectWordpressCallback: Route.make("/connect/wordpress-com/callback", {
    search: {
      code: optionalString,
      error: optionalString,
      state: optionalString,
    },
  }),
  ConnectAdsCallback: Route.make("/connect/ads/:network/callback", {
    params: { network: Schema.String },
    search: {
      code: optionalString,
      error: optionalString,
      state: optionalString,
    },
  }),
  ConnectPlatformCallback: Route.make("/connect/:platform/callback", {
    params: { platform: Schema.String },
    search: {
      code: optionalString,
      error: optionalString,
      iss: optionalString,
      oauth_token: optionalString,
      oauth_verifier: optionalString,
      state: optionalString,
    },
  }),

  // Public post review link (token in fragment)
  Review: Route.make("/review"),

  // Staff console
  AdminSystem: Route.make("/admin"),
  AdminWorkspaces: Route.make("/admin/workspaces"),
  AdminWorkspaceDetail: Route.make("/admin/workspaces/:workspaceId", {
    params: { workspaceId: Schema.String },
    search: { after: optionalString },
  }),
  AdminUsers: Route.make("/admin/users", {
    search: { after: optionalString, q: optionalString },
  }),
  AdminUserDetail: Route.make("/admin/users/:userId", {
    params: { userId: Schema.String },
  }),
  AdminShortLinks: Route.make("/admin/short-links", {
    search: { code: optionalString },
  }),
  AdminBillingAccounts: Route.make("/admin/billing-accounts", {
    search: { customerId: optionalString },
  }),
  AdminContractRequests: Route.make("/admin/contract-requests"),
  AdminAudit: Route.make("/admin/audit", {
    search: { after: optionalString, staffId: optionalString, targetId: optionalString },
  }),
  AdminRateLimits: Route.make("/admin/rate-limits"),
  AdminLegal: Route.make("/admin/legal", {
    search: { after: optionalString, answer: optionalString },
  }),
  AdminNotFound: Route.make("/admin/*"),

  // French locale prefix routes (matched before /:workspaceId)
  FrRoot: Route.make("/fr"),
  FrPath: Route.make("/fr/*", {
    search: frSearchSchema,
  }),

  // Workspace routes
  WorkspaceHome: Route.make("/:workspaceId", {
    params: { workspaceId: Schema.String },
  }),
  WorkspacePlatforms: Route.make("/:workspaceId/platforms", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceChannels: Route.make("/:workspaceId/channels", {
    params: { workspaceId: Schema.String },
    search: {
      direction: optionalString,
      feature: optionalString,
      order: optionalString,
      platform: optionalString,
      q: optionalString,
      type: optionalString,
      view: optionalString,
    },
  }),
  WorkspaceChannelsNew: Route.make("/:workspaceId/channels/new", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceChannelsNewPlatform: Route.make("/:workspaceId/channels/new/:platform", {
    params: { platform: Schema.String, workspaceId: Schema.String },
    search: {
      reconnect: optionalString,
    },
  }),
  WorkspacePosts: Route.make("/:workspaceId/posts", {
    params: { workspaceId: Schema.String },
    search: {
      channel: optionalString,
      group: optionalString,
      layout: optionalString,
      outcome: optionalString,
      q: optionalString,
      queue: optionalString,
      sort: optionalString,
      status: optionalString,
      tab: optionalString,
      tag: optionalString,
    },
  }),
  WorkspacePostsNew: Route.make("/:workspaceId/posts/new", {
    params: { workspaceId: Schema.String },
    search: {
      channel: optionalString,
      date: optionalString,
      media: optionalString,
    },
  }),
  WorkspacePostsImport: Route.make("/:workspaceId/posts/import", {
    params: { workspaceId: Schema.String },
  }),
  WorkspacePostDetail: Route.make("/:workspaceId/posts/:postId", {
    params: { postId: Schema.String, workspaceId: Schema.String },
  }),
  WorkspaceDrafts: Route.make("/:workspaceId/drafts", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceApprovals: Route.make("/:workspaceId/approvals", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceCalendar: Route.make("/:workspaceId/calendar", {
    params: { workspaceId: Schema.String },
    search: {
      channel: optionalString,
      q: optionalString,
      queue: optionalString,
      tag: optionalString,
    },
  }),
  WorkspaceMedia: Route.make("/:workspaceId/media", {
    params: { workspaceId: Schema.String },
    search: {
      kind: optionalString,
      layout: optionalString,
      order: optionalString,
      q: optionalString,
    },
  }),
  WorkspaceAnalytics: Route.make("/:workspaceId/analytics", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceInbox: Route.make("/:workspaceId/inbox", {
    params: { workspaceId: Schema.String },
    search: {
      channel: optionalString,
      status: optionalString,
      view: optionalString,
    },
  }),
  WorkspaceInboxThread: Route.make("/:workspaceId/inbox/:threadId", {
    params: { threadId: Schema.String, workspaceId: Schema.String },
    search: {
      channel: optionalString,
      status: optionalString,
      view: optionalString,
    },
  }),
  WorkspaceInboxReview: Route.make("/:workspaceId/inbox/reviews/:threadId", {
    params: { threadId: Schema.String, workspaceId: Schema.String },
    search: {
      channel: optionalString,
      status: optionalString,
      view: optionalString,
    },
  }),
  WorkspaceInboxMessage: Route.make("/:workspaceId/inbox/messages/:conversationId", {
    params: { conversationId: Schema.String, workspaceId: Schema.String },
    search: {
      channel: optionalString,
      status: optionalString,
      view: optionalString,
    },
  }),
  WorkspaceAds: Route.make("/:workspaceId/ads", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceBlogs: Route.make("/:workspaceId/blogs", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceBlogChannel: Route.make("/:workspaceId/blogs/:channelId", {
    params: { channelId: Schema.String, workspaceId: Schema.String },
  }),
  WorkspaceBlogNewArticle: Route.make("/:workspaceId/blogs/:channelId/new", {
    params: { channelId: Schema.String, workspaceId: Schema.String },
  }),
  WorkspaceBlogArticle: Route.make("/:workspaceId/blogs/:channelId/:articleId", {
    params: {
      articleId: Schema.String,
      channelId: Schema.String,
      workspaceId: Schema.String,
    },
  }),
  WorkspaceAgent: Route.make("/:workspaceId/agent", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceAgentChat: Route.make("/:workspaceId/agent/:chatId", {
    params: { chatId: Schema.String, workspaceId: Schema.String },
  }),
  WorkspaceEditor: Route.make("/:workspaceId/editor", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceBilling: Route.make("/:workspaceId/billing", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceUsage: Route.make("/:workspaceId/usage", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceNotifications: Route.make("/:workspaceId/notifications", {
    params: { workspaceId: Schema.String },
  }),

  // Workspace Settings
  WorkspaceSettings: Route.make("/:workspaceId/settings", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsMembers: Route.make("/:workspaceId/settings/members", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsInvitations: Route.make("/:workspaceId/settings/invitations", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsSecurity: Route.make("/:workspaceId/settings/security", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsAuditLog: Route.make("/:workspaceId/settings/audit-log", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsShortLinks: Route.make("/:workspaceId/settings/short-links", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsTags: Route.make("/:workspaceId/settings/tags", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsSignatures: Route.make("/:workspaceId/settings/signatures", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsChannelSets: Route.make("/:workspaceId/settings/channel-sets", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsMessages: Route.make("/:workspaceId/settings/messages", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsAssistant: Route.make("/:workspaceId/settings/assistant", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsQueues: Route.make("/:workspaceId/settings/queues", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsRecycling: Route.make("/:workspaceId/settings/recycling", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsFollowUps: Route.make("/:workspaceId/settings/follow-ups", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsCommentRules: Route.make("/:workspaceId/settings/comment-rules", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsFeeds: Route.make("/:workspaceId/settings/feeds", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsApiKeys: Route.make("/:workspaceId/settings/api-keys", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsWebhooks: Route.make("/:workspaceId/settings/webhooks", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsPartner: Route.make("/:workspaceId/settings/partner", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsAgent: Route.make("/:workspaceId/settings/agent", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsAgentSkillNew: Route.make("/:workspaceId/settings/agent/skills/new", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsAgentSkill: Route.make("/:workspaceId/settings/agent/skills/:skillId", {
    params: { skillId: Schema.String, workspaceId: Schema.String },
  }),
  WorkspaceSettingsAccount: Route.make("/:workspaceId/settings/account", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsAccountPreferences: Route.make("/:workspaceId/settings/account/preferences", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsAccountSecurity: Route.make("/:workspaceId/settings/account/security", {
    params: { workspaceId: Schema.String },
  }),
  WorkspaceSettingsNotifications: Route.make("/:workspaceId/settings/notifications", {
    params: { workspaceId: Schema.String },
  }),

  // Catch-all
  NotFound: Route.make("/*"),
});

export type AppRouteValue = typeof AppRoute.Type;

/** Unwrap `/fr` / `/fr/*` routes into the canonical route + URL locale. */
export const unwrapLocaleRoute = (
  route: AppRouteValue,
): { readonly locale: Locale; readonly route: AppRouteValue } => {
  if (route._tag === "FrRoot") {
    return { locale: "fr", route: AppRoute.Home() };
  }

  if (route._tag === "FrPath") {
    const rest = route.params["*"] ?? "";
    const query = new URLSearchParams();

    for (const [key, value] of Object.entries(route.search)) {
      if (typeof value === "string") {
        query.set(key, value);
      }
    }

    const suffix = query.size > 0 ? `?${query.toString()}` : "";
    const inner = AppRoute.resolve(`/${rest}${suffix}`);

    if (Option.isSome(inner)) {
      return { locale: "fr", route: inner.value.route };
    }

    return { locale: "fr", route: AppRoute.NotFound({ params: { "*": rest } }) };
  }

  return { locale: "en", route };
};

/** HTTP status code for a matched route, returning 404 for English and French NotFound routes. */
export const responseStatusFor = (route: AppRouteValue): number => {
  const canonical = unwrapLocaleRoute(route).route;

  return canonical._tag === "NotFound" || canonical._tag === "AdminNotFound" ? 404 : 200;
};

/** Wrap or unwrap a route to match the active locale (`"en"` or `"fr"`). */
export const localizedRouteOf = (route: AppRouteValue, locale: Locale): AppRouteValue => {
  const canonical = unwrapLocaleRoute(route).route;

  if (locale === "en") {
    return canonical;
  }

  const printed = AppRoute.print(canonical);
  const [pathOnly = "/", rawQuery] = printed.split("?");

  if (pathOnly === "/") {
    return AppRoute.FrRoot();
  }

  if (rawQuery === undefined || rawQuery === "") {
    return AppRoute.FrPath({ params: { "*": pathOnly.replace(/^\/+/u, "") } });
  }

  const params = new URLSearchParams(rawQuery);
  const pick = (key: string): string | undefined => params.get(key) ?? undefined;
  const search: Partial<Record<FrSearchKey, string>> = {};

  for (const key of frSearchKeys) {
    const value = pick(key);

    if (value !== undefined) {
      search[key] = value;
    }
  }

  return AppRoute.FrPath({
    params: { "*": pathOnly.replace(/^\/+/u, "") },
    search,
  });
};
