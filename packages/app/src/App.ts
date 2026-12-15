import { SocialPlatform } from "@peal/shared/Platforms";
import { xLinksIn } from "@peal/shared/PostText";
import { PlanTier, planRateCard, XBillingMode } from "@peal/shared/Pricing";
import type { PealCommandItem, PealNavId, PealNavItem } from "@peal/ui/app";
import {
  AppShell,
  cx,
  formatUsdCents,
  PealButton,
  PealCard,
  PealCommandPalette,
} from "@peal/ui/app";
import * as Schema from "effect/Schema";
import { Command, Head, Router, UiSchema } from "effect/ui";
import { Html, HtmlHead, HtmlSubscription } from "effect/ui/html";
import type { AdsTab } from "./features/ads/AdsView.ts";
import { AdsView } from "./features/ads/AdsView.ts";
import type { AnalyticsOriginFilter } from "./features/analytics/AnalyticsView.ts";
import { AnalyticsView } from "./features/analytics/AnalyticsView.ts";
import type { CalendarRange } from "./features/calendar/CalendarView.ts";
import { CalendarView } from "./features/calendar/CalendarView.ts";
import {
  ComposerDraft,
  ComposerView,
  makeDefaultComposerDraft,
} from "./features/composer/ComposerView.ts";
import type { MediaFilter } from "./features/media/MediaView.ts";
import { MediaView } from "./features/media/MediaView.ts";
import { OnboardingBanner } from "./features/onboarding/OnboardingBanner.ts";
import type { PostsFilter } from "./features/posts/PostsView.ts";
import { PostsView } from "./features/posts/PostsView.ts";
import { ClientConnectView } from "./features/review/ClientConnectView.ts";
import { ExternalReviewView } from "./features/review/ExternalReviewView.ts";
import type { SettingsTab, ThemePreference } from "./features/settings/SettingsView.ts";
import { SettingsView } from "./features/settings/SettingsView.ts";
import {
  clearUserPersistence,
  readThemePreference,
  saveThemePreference,
} from "./persistence/AppPersistence.ts";
import { AppRoute } from "./routes.ts";
import type { SampleChangeProposal, SamplePost, SampleWorkspace } from "./state/WorkspaceData.ts";
import {
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "./state/WorkspaceData.ts";
import {
  captureAppEvent,
  captureAppPageview,
  resetPostHogOnSignOut,
} from "./telemetry/PostHogClient.ts";

const AppNavigation = Router.navigable(AppRoute);

export const AppMessage = UiSchema.TaggedEnum({
  ApprovedAdProposal: { proposalId: Schema.String },
  AttachedMediaToComposer: { assetId: Schema.String },
  CancelledSubscription: {},
  ChangedAdsTab: { tab: Schema.Literals(["overview", "queue", "accounts"]) },
  ChangedAnalyticsOriginFilter: { filter: Schema.Literals(["all", "peal", "native"]) },
  ChangedCalendarRange: { range: Schema.Literals(["week", "month"]) },
  ChangedChartRange: { range: Schema.Literals(["7d", "14d", "30d"]) },
  ChangedCommandQuery: { query: Schema.String },
  ChangedComposerDay: { day: Schema.Literals(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]) },
  ChangedComposerFirstComment: { value: Schema.String },
  ChangedComposerInstagramFormat: { format: Schema.Literals(["feed", "reel", "story"]) },
  ChangedComposerScheduledAt: { value: Schema.String },
  ChangedComposerText: { value: Schema.String },
  ChangedComposerThreadFollowUp: { value: Schema.String },
  ChangedComposerTiktokMode: { mode: Schema.Literals(["directPost", "draftInbox"]) },
  ChangedComposerTitle: { value: Schema.String },
  ChangedComposerXOverride: { value: Schema.String },
  ChangedMediaFilter: { filter: Schema.Literals(["all", "document", "image", "video"]) },
  ChangedPlanTier: { tier: PlanTier },
  ChangedPostsFilter: {
    filter: Schema.Literals(["all", "draft", "inReview", "scheduled", "published", "failed"]),
  },
  ChangedPostsSearchQuery: { query: Schema.String },
  ChangedPreviewPlatform: { platform: SocialPlatform },
  ChangedReviewComment: { comment: Schema.String, postId: Schema.String },
  ChangedReviewerName: { name: Schema.String },
  ChangedRoute: { route: AppRoute },
  ChangedSettingsTab: {
    tab: Schema.Literals(["workspace", "connections", "team", "apiMcp", "webhooks", "billing"]),
  },
  ChangedSystemTheme: { dark: Schema.Boolean },
  ChangedTheme: { theme: Schema.Literals(["system", "light", "dark"]) },
  ChangedWorkspaceName: { name: Schema.String },
  ChangedXBillingMode: { mode: XBillingMode },
  ClosedCommandPalette: {},
  ConnectedClientPlatform: { platform: SocialPlatform },
  CreatedBoostProposal: { postId: Schema.String },
  DismissedBoostPrompt: {},
  DismissedSampleBanner: {},
  ErasedWorkspace: {},
  HoveredChartPoint: { index: Schema.NullOr(Schema.Finite) },
  MovedXLinkToSelfReply: {},
  NavigatedToSection: {
    section: Schema.Literals([
      "calendar",
      "compose",
      "posts",
      "media",
      "ads",
      "analytics",
      "settings",
    ]),
  },
  OpenedBoostForPost: { postId: Schema.String },
  OpenedClientConnectPreview: {},
  OpenedConnectionsSettings: {},
  OpenedNewPostForDay: { day: Schema.Literals(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]) },
  OpenedPostInComposer: { postId: Schema.String },
  OpenedReviewBatchPreview: {},
  ReconnectedConnection: { connectionId: Schema.String },
  RecordedReviewDecision: {
    decision: Schema.Literals(["approved", "changesRequested"]),
    postId: Schema.String,
  },
  RejectedAdProposal: { proposalId: Schema.String },
  RemovedPaymentMethod: {},
  RetriedFailedPost: { postId: Schema.String },
  RolledBackAdProposal: { proposalId: Schema.String },
  SavedComposerPost: { status: Schema.Literals(["draft", "inReview", "scheduled"]) },
  SelectedWorkspace: { workspaceId: Schema.String },
  ToggledAdAccountWrites: { accountId: Schema.String, enableWrites: Schema.Boolean },
  ToggledAnalyticsCsvPreview: {},
  ToggledCommandPalette: {},
  ToggledComposerMedia: { mediaId: Schema.String },
  ToggledComposerPlatform: { platform: SocialPlatform },
  ToggledComposerXLinkCap: { confirmed: Schema.Boolean },
  ToggledMcpSnippet: {},
  ToggledMobileMenu: {},
  ToggledSidebar: {},
  ToggledTheme: {},
  ToggledXAnalyticsOptIn: { connectionId: Schema.String, enabled: Schema.Boolean },
  UpdatedMediaAltText: { altText: Schema.String, assetId: Schema.String },
});

export type AppMessage = typeof AppMessage.Type;

const AppModel = Schema.Struct({
  adsTab: Schema.Literals(["overview", "queue", "accounts"]),
  analyticsCsvOpen: Schema.Boolean,
  analyticsOriginFilter: Schema.Literals(["all", "peal", "native"]),
  boostPostId: Schema.NullOr(Schema.String),
  calendarRange: Schema.Literals(["week", "month"]),
  chartRange: Schema.Literals(["7d", "14d", "30d"]),
  commandPaletteOpen: Schema.Boolean,
  commandQuery: Schema.String,
  composerDraft: ComposerDraft,
  composerPreviewPlatform: Schema.NullOr(SocialPlatform),
  composerSavedNotice: Schema.NullOr(Schema.String),
  erasureCompleted: Schema.Boolean,
  hoveredChartIndex: Schema.NullOr(Schema.Finite),
  mcpSnippetOpen: Schema.Boolean,
  mediaFilter: Schema.Literals(["all", "document", "image", "video"]),
  mobileMenuOpen: Schema.Boolean,
  nextPostSeq: Schema.Finite,
  postsFilter: Schema.Literals(["all", "draft", "inReview", "scheduled", "published", "failed"]),
  postsSearchQuery: Schema.String,
  reviewCommentDrafts: Schema.Record(Schema.String, Schema.String),
  reviewerName: Schema.String,
  route: AppRoute,
  settingsTab: Schema.Literals([
    "workspace",
    "connections",
    "team",
    "apiMcp",
    "webhooks",
    "billing",
  ]),
  sidebarCollapsed: Schema.Boolean,
  snapshot: WorkspaceSnapshot,
  systemDark: Schema.Boolean,
  theme: Schema.Literals(["system", "light", "dark"]),
});

type AppModel = typeof AppModel.Type;

const fallbackWorkspace = (): SampleWorkspace => {
  const [first] = makeInitialWorkspaceSnapshot().workspaces;

  if (first === undefined) {
    throw new Error("Initial workspace snapshot must include at least one workspace");
  }

  return first;
};

const activeWorkspaceOf = (snapshot: WorkspaceSnapshot): SampleWorkspace => {
  const found = snapshot.workspaces.find(
    (workspace) => workspace.id === snapshot.activeWorkspaceId,
  );

  return found ?? snapshot.workspaces[0] ?? fallbackWorkspace();
};

const updateActiveWorkspace = (
  snapshot: WorkspaceSnapshot,
  transform: (workspace: SampleWorkspace) => SampleWorkspace,
): WorkspaceSnapshot => ({
  ...snapshot,
  workspaces: snapshot.workspaces.map((workspace) =>
    workspace.id === snapshot.activeWorkspaceId ? transform(workspace) : workspace,
  ),
});

const navIdOfRoute = (route: AppRoute): PealNavId =>
  AppRoute.match(route, {
    Ads: (): PealNavId => "ads",
    Analytics: (): PealNavId => "analytics",
    Calendar: (): PealNavId => "calendar",
    Compose: (): PealNavId => "compose",
    Connect: (): PealNavId => "settings",
    Index: (): PealNavId => "calendar",
    Media: (): PealNavId => "media",
    NotFound: (): PealNavId => "calendar",
    Posts: (): PealNavId => "posts",
    Review: (): PealNavId => "posts",
    Settings: (): PealNavId => "settings",
  });

const sectionCommands: Readonly<
  Record<PealNavId, () => ReturnType<typeof AppNavigation.Calendar.push>>
> = {
  ads: () => AppNavigation.Ads.push(),
  analytics: () => AppNavigation.Analytics.push(),
  calendar: () => AppNavigation.Calendar.push(),
  compose: () => AppNavigation.Compose.push(),
  media: () => AppNavigation.Media.push(),
  posts: () => AppNavigation.Posts.push(),
  settings: () => AppNavigation.Settings.push(),
};

const routeCommandForSection = (section: PealNavId) =>
  sectionCommands[section]().pipe(Command.asNoop);

const pageMetadata = (route: AppRoute): { readonly subtitle: string; readonly title: string } =>
  AppRoute.match(route, {
    Ads: () => ({ subtitle: "Meta & Google Ads", title: "Ads" }),
    Analytics: () => ({ subtitle: "Organic performance", title: "Analytics" }),
    Calendar: () => ({ subtitle: "Weekly schedule", title: "Calendar" }),
    Compose: () => ({ subtitle: "Write & schedule", title: "Compose" }),
    Connect: () => ({ subtitle: "Client OAuth", title: "Connect accounts" }),
    Index: () => ({ subtitle: "Weekly schedule", title: "Calendar" }),
    Media: () => ({ subtitle: "Media library", title: "Media" }),
    NotFound: () => ({ subtitle: "Page not found", title: "Not found" }),
    Posts: () => ({ subtitle: "Post queue", title: "Posts" }),
    Review: () => ({ subtitle: "Client review", title: "Review" }),
    Settings: () => ({ subtitle: "Workspace settings", title: "Settings" }),
  });

const planBadgeLabel = (workspace: SampleWorkspace): string => {
  const entitlement = planRateCard[workspace.planTier];

  if (workspace.planTier === "selfHosted") {
    return "Self-hosted · $0";
  }

  return `${workspace.planTier.toUpperCase()} · ${formatUsdCents(entitlement.monthlyPriceUsdCents)}/mo`;
};

const postToDraft = (post: SamplePost): ComposerDraft => ({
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
});

const stripXLinksToReply = (draft: ComposerDraft) => {
  const source = draft.xOverrideText.trim().length > 0 ? draft.xOverrideText : draft.text;
  const links = xLinksIn(source);

  if (links.length === 0) {
    return { cleanedText: source, replyText: draft.threadFollowUp };
  }

  let cleaned = source;

  for (let idx = links.length - 1; idx >= 0; idx -= 1) {
    const link = links[idx];

    if (link !== undefined) {
      cleaned = `${cleaned.slice(0, link.start)}${cleaned.slice(link.end)}`;
    }
  }

  const normalizedClean = cleaned.replaceAll(/\s{2,}/gu, " ").trim();
  const extractedUrls = links.map((link) => link.url).join(" ");
  const existingReply = draft.threadFollowUp.trim();
  const replyText =
    existingReply.length > 0 ? `${existingReply} ${extractedUrls}` : `Link: ${extractedUrls}`;

  return { cleanedText: normalizedClean, replyText };
};

/**
 * Root Peal V2 Effect UI application component.
 * Uses typed Effect UI routing, persisted `WorkspaceSnapshotQuery` via `QueryPersistence`,
 * and renders the 7-item `AppShell` with Calendar, Composer, Posts, Media, Ads, Analytics, Settings.
 */
export const App = Html.component({
  message: AppMessage,
  model: AppModel,
  name: "PealApp",
  props: Schema.Struct({ route: AppRoute }),
  queries: {
    persistedWorkspace: {
      args: ({ model }) => ({ workspaceId: model.snapshot.activeWorkspaceId }),
      query: WorkspaceSnapshotQuery,
    },
  },
}).make({
  head: () => [Head.titleTemplate((title) => `${title} · Peal`), HtmlHead.lang("en")],
  init: ($) => ({
    adsTab: "overview" as AdsTab,
    analyticsCsvOpen: false,
    analyticsOriginFilter: "all" as AnalyticsOriginFilter,
    boostPostId: null,
    calendarRange: "week" as CalendarRange,
    chartRange: "14d" as const,
    commandPaletteOpen: false,
    commandQuery: "",
    composerDraft: makeDefaultComposerDraft(),
    composerPreviewPlatform: null,
    composerSavedNotice: null,
    erasureCompleted: false,
    hoveredChartIndex: null,
    mcpSnippetOpen: false,
    mediaFilter: "all" as MediaFilter,
    mobileMenuOpen: false,
    nextPostSeq: 100,
    postsFilter: "all" as PostsFilter,
    postsSearchQuery: "",
    reviewCommentDrafts: {},
    reviewerName: "",
    route: $.props.route,
    settingsTab: "workspace" as SettingsTab,
    sidebarCollapsed: false,
    snapshot: makeInitialWorkspaceSnapshot(),
    systemDark: false,
    theme: readThemePreference(),
  }),
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
    HtmlSubscription.onMediaQuery("(prefers-color-scheme: dark)", (dark) =>
      AppMessage.ChangedSystemTheme({ dark }),
    ),
    HtmlSubscription.keySequences([
      {
        key: "k",
        message: AppMessage.ToggledCommandPalette(),
        mod: true,
        whileModal: true,
        whileTyping: true,
      },
      {
        key: "b",
        message: AppMessage.ToggledSidebar(),
        mod: true,
        whileTyping: true,
      },
      {
        key: "Escape",
        message: AppMessage.ClosedCommandPalette(),
        whileModal: true,
        whileTyping: true,
      },
      { key: "c", message: AppMessage.NavigatedToSection({ section: "compose" }) },
      { keys: ["g", "c"], message: AppMessage.NavigatedToSection({ section: "calendar" }) },
      { keys: ["g", "p"], message: AppMessage.NavigatedToSection({ section: "posts" }) },
      { keys: ["g", "m"], message: AppMessage.NavigatedToSection({ section: "media" }) },
      { keys: ["g", "a"], message: AppMessage.NavigatedToSection({ section: "ads" }) },
      { keys: ["g", "n"], message: AppMessage.NavigatedToSection({ section: "analytics" }) },
      { keys: ["g", "s"], message: AppMessage.NavigatedToSection({ section: "settings" }) },
    ]),
  ],
  update: {
    ApprovedAdProposal: ($, { proposalId }) => {
      captureAppEvent("ad_change_approved", { proposalId });

      return $.evolve({
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
          ...workspace,
          changeProposals: workspace.changeProposals.map((proposal) =>
            proposal.id === proposalId
              ? {
                  ...proposal,
                  status: "verified" as const,
                  verificationNote:
                    "Live read-back confirmed via platform Ads API — rollback snapshot captured.",
                }
              : proposal,
          ),
        })),
      });
    },

    AttachedMediaToComposer: ($, { assetId }) => {
      const exists = $.model.composerDraft.mediaIds.includes(assetId);
      const nextMediaIds = exists
        ? $.model.composerDraft.mediaIds
        : [...$.model.composerDraft.mediaIds, assetId];

      return $.evolve({
        composerDraft: { ...$.model.composerDraft, mediaIds: nextMediaIds },
        composerSavedNotice: null,
      }).run(AppNavigation.Compose.push().pipe(Command.asNoop));
    },

    CancelledSubscription: ($) => {
      captureAppEvent("subscription_cancelled");

      return $.evolve({
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
          ...workspace,
          billingCancelled: true,
        })),
      });
    },

    ChangedAdsTab: ($, { tab }) => $.evolve({ adsTab: tab }),

    ChangedAnalyticsOriginFilter: ($, { filter }) => $.evolve({ analyticsOriginFilter: filter }),

    ChangedCalendarRange: ($, { range }) => $.evolve({ calendarRange: range }),

    ChangedChartRange: ($, { range }) => $.evolve({ chartRange: range, hoveredChartIndex: null }),

    ChangedCommandQuery: ($, { query }) => $.evolve({ commandQuery: query }),

    ChangedComposerDay: ($, { day }) =>
      $.evolve({
        composerDraft: { ...$.model.composerDraft, dayOfWeek: day },
        composerSavedNotice: null,
      }),

    ChangedComposerFirstComment: ($, { value }) =>
      $.evolve({
        composerDraft: { ...$.model.composerDraft, firstComment: value },
        composerSavedNotice: null,
      }),

    ChangedComposerInstagramFormat: ($, { format }) =>
      $.evolve({
        composerDraft: { ...$.model.composerDraft, instagramFormat: format },
        composerSavedNotice: null,
      }),

    ChangedComposerScheduledAt: ($, { value }) =>
      $.evolve({
        composerDraft: { ...$.model.composerDraft, scheduledAtLabel: value },
        composerSavedNotice: null,
      }),

    ChangedComposerText: ($, { value }) =>
      $.evolve({
        composerDraft: { ...$.model.composerDraft, text: value },
        composerSavedNotice: null,
      }),

    ChangedComposerThreadFollowUp: ($, { value }) =>
      $.evolve({
        composerDraft: { ...$.model.composerDraft, threadFollowUp: value },
        composerSavedNotice: null,
      }),

    ChangedComposerTiktokMode: ($, { mode }) =>
      $.evolve({
        composerDraft: { ...$.model.composerDraft, tiktokMode: mode },
        composerSavedNotice: null,
      }),

    ChangedComposerTitle: ($, { value }) =>
      $.evolve({
        composerDraft: { ...$.model.composerDraft, title: value },
        composerSavedNotice: null,
      }),

    ChangedComposerXOverride: ($, { value }) =>
      $.evolve({
        composerDraft: { ...$.model.composerDraft, xOverrideText: value },
        composerSavedNotice: null,
      }),

    ChangedMediaFilter: ($, { filter }) => $.evolve({ mediaFilter: filter }),

    ChangedPlanTier: ($, { tier }) =>
      $.evolve({
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
          ...workspace,
          billingCancelled: false,
          planTier: tier,
        })),
      }),

    ChangedPostsFilter: ($, { filter }) => $.evolve({ postsFilter: filter }),

    ChangedPostsSearchQuery: ($, { query }) => $.evolve({ postsSearchQuery: query }),

    ChangedPreviewPlatform: ($, { platform }) => $.evolve({ composerPreviewPlatform: platform }),

    ChangedReviewComment: ($, { comment, postId }) =>
      $.evolve({
        reviewCommentDrafts: { ...$.model.reviewCommentDrafts, [postId]: comment },
      }),

    ChangedReviewerName: ($, { name }) => $.evolve({ reviewerName: name }),

    ChangedRoute: ($, { route }) => {
      captureAppPageview(AppRoute.printPath(route));

      return $.evolve({
        commandPaletteOpen: false,
        commandQuery: "",
        hoveredChartIndex: null,
        mobileMenuOpen: false,
        route,
      });
    },

    ChangedSettingsTab: ($, { tab }) => $.evolve({ settingsTab: tab }),

    ChangedSystemTheme: ($, { dark }) => $.evolve({ systemDark: dark }),

    ChangedTheme: ($, { theme }) => {
      saveThemePreference(theme);

      return $.evolve({ commandPaletteOpen: false, commandQuery: "", theme });
    },

    ChangedWorkspaceName: ($, { name }) =>
      $.evolve({
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
          ...workspace,
          name,
        })),
      }),

    ChangedXBillingMode: ($, { mode }) =>
      $.evolve({
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
          ...workspace,
          xBillingMode: mode,
        })),
      }),

    ClosedCommandPalette: ($) => $.evolve({ commandPaletteOpen: false, commandQuery: "" }),

    ConnectedClientPlatform: ($, { platform }) => {
      captureAppEvent("connection_connected", { platform });

      return $.evolve({
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => {
          const existing = workspace.connections.find(
            (connection) => connection.platform === platform,
          );

          if (existing !== undefined) {
            return {
              ...workspace,
              connections: workspace.connections.map((connection) =>
                connection.platform === platform
                  ? { ...connection, expiresInDays: null, health: "connected" as const }
                  : connection,
              ),
            };
          }

          return {
            ...workspace,
            connections: [
              ...workspace.connections,
              {
                expiresInDays: null,
                handle: `@${workspace.id}_${platform}`,
                health: "connected" as const,
                id: `conn_${platform}_client`,
                name: `${workspace.name} (${platform})`,
                platform,
                xAnalyticsOptIn: false,
              },
            ],
          };
        }),
      });
    },

    CreatedBoostProposal: ($, { postId }) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      const post = workspace.posts.find((item) => item.id === postId);

      if (post === undefined) {
        return $.evolve({ boostPostId: null });
      }

      const proposal: SampleChangeProposal = {
        adAccountId: "ad_meta_northstar",
        campaignId: null,
        currentValue: "$0/day",
        estimatedDailySpendDeltaCents: 5000,
        field: "boostDailyBudgetUsd",
        id: `prop_boost_${String($.model.nextPostSeq)}`,
        kind: "boostOrganicPost",
        linkedPostId: post.id,
        network: "meta",
        proposedByKind: "member",
        proposedByLabel: "Maya Chen (Owner)",
        proposedValue: "$50/day · 5 days",
        rationale: `Boost organic post "${post.title}" for 5 days at $50/day ($250 cap) within Northstar Meta Ads spend ceilings.`,
        status: "pendingApproval",
        targetRef: `adset_boost_${post.id}`,
        verificationNote: null,
      };

      captureAppEvent("ad_change_proposed", { kind: "boostPost" });

      return $.evolve({
        adsTab: "queue",
        boostPostId: null,
        nextPostSeq: $.model.nextPostSeq + 1,
        snapshot: updateActiveWorkspace($.model.snapshot, (ws) => ({
          ...ws,
          changeProposals: [proposal, ...ws.changeProposals],
        })),
      });
    },

    DismissedBoostPrompt: ($) => $.evolve({ boostPostId: null }),

    DismissedSampleBanner: ($) =>
      $.evolve({
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
          ...workspace,
          sampleDataActive: false,
        })),
      }),

    ErasedWorkspace: ($) => {
      clearUserPersistence("user_maya");
      captureAppEvent("account_deleted");
      resetPostHogOnSignOut();

      return $.evolve({ erasureCompleted: true });
    },

    HoveredChartPoint: ($, { index }) => $.evolve({ hoveredChartIndex: index }),

    MovedXLinkToSelfReply: ($) => {
      const moved = stripXLinksToReply($.model.composerDraft);

      return $.evolve({
        composerDraft: {
          ...$.model.composerDraft,
          threadFollowUp: moved.replyText,
          xLinkCapConfirmed: false,
          xOverrideText: moved.cleanedText,
        },
      });
    },

    NavigatedToSection: ($, { section }) =>
      $.evolve({ commandPaletteOpen: false, commandQuery: "", mobileMenuOpen: false }).run(
        routeCommandForSection(section),
      ),

    OpenedBoostForPost: ($, { postId }) =>
      $.evolve({ adsTab: "overview", boostPostId: postId, commandPaletteOpen: false }).run(
        AppNavigation.Ads.push().pipe(Command.asNoop),
      ),

    OpenedClientConnectPreview: ($) =>
      $.evolve({ commandPaletteOpen: false, commandQuery: "" }).run(
        AppNavigation.Connect.push({ params: { token: "tok_northstar_q4_client" } }).pipe(
          Command.asNoop,
        ),
      ),

    OpenedConnectionsSettings: ($) =>
      $.evolve({
        commandPaletteOpen: false,
        commandQuery: "",
        mobileMenuOpen: false,
        settingsTab: "connections" as const,
      }).run(AppNavigation.Settings.push().pipe(Command.asNoop)),

    OpenedNewPostForDay: ($, { day }) =>
      $.evolve({
        commandPaletteOpen: false,
        composerDraft: {
          ...makeDefaultComposerDraft(),
          dayOfWeek: day,
          scheduledAtLabel: `${day} Dec 2026 · 10:00 AM EST`,
        },
        composerPreviewPlatform: null,
        composerSavedNotice: null,
      }).run(AppNavigation.Compose.push().pipe(Command.asNoop)),

    OpenedPostInComposer: ($, { postId }) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      const found = workspace.posts.find((post) => post.id === postId);

      if (found === undefined) {
        return $.model;
      }

      return $.evolve({
        commandPaletteOpen: false,
        commandQuery: "",
        composerDraft: postToDraft(found),
        composerPreviewPlatform: found.platforms[0] ?? null,
        composerSavedNotice: null,
      }).run(AppNavigation.Compose.push().pipe(Command.asNoop));
    },

    OpenedReviewBatchPreview: ($) =>
      $.evolve({ commandPaletteOpen: false, commandQuery: "" }).run(
        AppNavigation.Review.push({ params: { token: "wk_dec15_northstar" } }).pipe(Command.asNoop),
      ),

    ReconnectedConnection: ($, { connectionId }) => {
      captureAppEvent("connection_connected", { connectionId });

      return $.evolve({
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
          ...workspace,
          connections: workspace.connections.map((connection) =>
            connection.id === connectionId
              ? { ...connection, expiresInDays: null, health: "connected" as const }
              : connection,
          ),
        })),
      });
    },

    RecordedReviewDecision: ($, { decision, postId }) => {
      const reviewer = $.model.reviewerName.trim();
      const comment = $.model.reviewCommentDrafts[postId] ?? "";

      if (decision === "approved") {
        captureAppEvent("review_batch_approved", { postId });
      }

      return $.evolve({
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
          ...workspace,
          posts:
            decision === "approved"
              ? workspace.posts.map((post) =>
                  post.id === postId && post.status === "inReview"
                    ? { ...post, status: "scheduled" as const }
                    : post,
                )
              : workspace.posts,
          reviewDecisions: workspace.reviewDecisions.map((item) =>
            item.postId === postId ? { ...item, comment, decision, reviewerName: reviewer } : item,
          ),
        })),
      });
    },

    RejectedAdProposal: ($, { proposalId }) =>
      $.evolve({
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
          ...workspace,
          changeProposals: workspace.changeProposals.map((proposal) =>
            proposal.id === proposalId ? { ...proposal, status: "rejected" as const } : proposal,
          ),
        })),
      }),

    RemovedPaymentMethod: ($) =>
      $.evolve({
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
          ...workspace,
          cardOnFile: null,
        })),
      }),

    RetriedFailedPost: ($, { postId }) =>
      $.evolve({
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
          ...workspace,
          posts: workspace.posts.map((post) =>
            post.id === postId
              ? {
                  ...post,
                  draftPreservedOnFailure: false,
                  failureReason: null,
                  status: "scheduled" as const,
                }
              : post,
          ),
        })),
      }),

    RolledBackAdProposal: ($, { proposalId }) => {
      captureAppEvent("ad_change_rolled_back", { proposalId });

      return $.evolve({
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
          ...workspace,
          changeProposals: workspace.changeProposals.map((proposal) =>
            proposal.id === proposalId
              ? {
                  ...proposal,
                  status: "rolledBack" as const,
                  verificationNote:
                    "Reverted live campaign state to pre-change snapshot via 1-click rollback.",
                }
              : proposal,
          ),
        })),
      });
    },

    SavedComposerPost: ($, { status }) => {
      const draft = $.model.composerDraft;
      const postId = draft.editingPostId ?? `post_custom_${String($.model.nextPostSeq)}`;
      const nextPost: SamplePost = {
        dayOfWeek: draft.dayOfWeek,
        draftPreservedOnFailure: false,
        failureReason: null,
        firstComment: draft.firstComment,
        id: postId,
        instagramFormat: draft.instagramFormat,
        linkedAdCampaignId: null,
        liveVerified: false,
        liveVerifiedNote: null,
        mediaIds: [...draft.mediaIds],
        platforms: [...draft.platforms],
        scheduledAtLabel: draft.scheduledAtLabel,
        status,
        text: draft.text,
        threadFollowUp: draft.threadFollowUp,
        tiktokMode: draft.tiktokMode,
        title: draft.title.trim().length > 0 ? draft.title.trim() : "Untitled post",
        xOverrideText: draft.xOverrideText,
      };

      captureAppEvent("post_scheduled", {
        platformCount: draft.platforms.length,
        status,
      });

      const nextSnapshot = updateActiveWorkspace($.model.snapshot, (workspace) => {
        const exists = workspace.posts.some((item) => item.id === postId);
        const posts = exists
          ? workspace.posts.map((item) => (item.id === postId ? nextPost : item))
          : [nextPost, ...workspace.posts];

        return { ...workspace, posts };
      });

      return $.evolve({
        composerDraft: { ...draft, editingPostId: postId },
        composerSavedNotice: `Saved "${nextPost.title}" (${status}).`,
        nextPostSeq: $.model.nextPostSeq + 1,
        snapshot: nextSnapshot,
      });
    },

    SelectedWorkspace: ($, { workspaceId }) => {
      captureAppEvent("workspace_switched", { workspaceId });

      return $.evolve({
        commandPaletteOpen: false,
        commandQuery: "",
        composerSavedNotice: null,
        snapshot: { ...$.model.snapshot, activeWorkspaceId: workspaceId },
      });
    },

    ToggledAdAccountWrites: ($, { accountId, enableWrites }) =>
      $.evolve({
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
          ...workspace,
          adAccounts: workspace.adAccounts.map((account) =>
            account.id === accountId
              ? {
                  ...account,
                  status: enableWrites
                    ? ("writesApproved" as const)
                    : ("connectedReadOnly" as const),
                }
              : account,
          ),
        })),
      }),

    ToggledAnalyticsCsvPreview: ($) => $.evolve({ analyticsCsvOpen: !$.model.analyticsCsvOpen }),

    ToggledCommandPalette: ($) =>
      $.evolve({
        commandPaletteOpen: !$.model.commandPaletteOpen,
        commandQuery: "",
      }),

    ToggledComposerMedia: ($, { mediaId }) => {
      const current = $.model.composerDraft.mediaIds;
      const nextMediaIds = current.includes(mediaId)
        ? current.filter((item) => item !== mediaId)
        : [...current, mediaId];

      return $.evolve({
        composerDraft: { ...$.model.composerDraft, mediaIds: nextMediaIds },
        composerSavedNotice: null,
      });
    },

    ToggledComposerPlatform: ($, { platform }) => {
      const current = $.model.composerDraft.platforms;
      const nextPlatforms = current.includes(platform)
        ? current.filter((item) => item !== platform)
        : [...current, platform];

      return $.evolve({
        composerDraft: { ...$.model.composerDraft, platforms: nextPlatforms },
        composerSavedNotice: null,
      });
    },

    ToggledComposerXLinkCap: ($, { confirmed }) =>
      $.evolve({
        composerDraft: { ...$.model.composerDraft, xLinkCapConfirmed: confirmed },
      }),

    ToggledMcpSnippet: ($) => {
      if (!$.model.mcpSnippetOpen) {
        captureAppEvent("mcp_snippet_copied");
      }

      return $.evolve({ mcpSnippetOpen: !$.model.mcpSnippetOpen });
    },

    ToggledMobileMenu: ($) => $.evolve({ mobileMenuOpen: !$.model.mobileMenuOpen }),

    ToggledSidebar: ($) => $.evolve({ sidebarCollapsed: !$.model.sidebarCollapsed }),

    ToggledTheme: ($) => {
      const currentlyDark =
        $.model.theme === "dark" || ($.model.theme === "system" && $.model.systemDark);
      const nextTheme: ThemePreference = currentlyDark ? "light" : "dark";

      saveThemePreference(nextTheme);

      return $.evolve({ commandPaletteOpen: false, commandQuery: "", theme: nextTheme });
    },

    ToggledXAnalyticsOptIn: ($, { connectionId, enabled }) =>
      $.evolve({
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
          ...workspace,
          connections: workspace.connections.map((connection) =>
            connection.id === connectionId
              ? { ...connection, xAnalyticsOptIn: enabled }
              : connection,
          ),
        })),
      }),

    UpdatedMediaAltText: ($, { altText, assetId }) =>
      $.evolve({
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
          ...workspace,
          mediaAssets: workspace.mediaAssets.map((asset) =>
            asset.id === assetId ? { ...asset, altText } : asset,
          ),
        })),
      }),
  },
  view: (h, model) => {
    const workspace = activeWorkspaceOf(model.snapshot);
    const isDark = model.theme === "dark" || (model.theme === "system" && model.systemDark);

    if (model.route._tag === "Review") {
      return h.div.class(cx("min-h-screen", isDark && "dark")).children(
        ExternalReviewView(h, {
          commentDrafts: model.reviewCommentDrafts,
          decisions: workspace.reviewDecisions,
          onBackToWorkspace: AppMessage.NavigatedToSection({ section: "posts" }),
          onChangeComment: (postId, comment) =>
            AppMessage.ChangedReviewComment({ comment, postId }),
          onChangeReviewerName: (name) => AppMessage.ChangedReviewerName({ name }),
          onRecordDecision: (postId, decision) =>
            AppMessage.RecordedReviewDecision({ decision, postId }),
          posts: workspace.posts,
          reviewerName: model.reviewerName,
          token: model.route.params.token,
          workspaceName: workspace.name,
        }),
      );
    }

    if (model.route._tag === "Connect") {
      return h.div.class(cx("min-h-screen", isDark && "dark")).children(
        ClientConnectView(h, {
          connectedPlatforms: workspace.connections.map((connection) => connection.platform),
          onBackToWorkspace: AppMessage.OpenedConnectionsSettings(),
          onConnectPlatform: (platform) => AppMessage.ConnectedClientPlatform({ platform }),
          token: model.route.params.token,
          workspaceName: workspace.name,
        }),
      );
    }

    const activeNav = navIdOfRoute(model.route);
    const meta = pageMetadata(model.route);
    const pendingChanges = workspace.changeProposals.filter(
      (proposal) => proposal.status === "pendingApproval",
    ).length;
    const expiringConnections = workspace.connections.filter(
      (connection) => connection.health !== "connected",
    ).length;

    const navItems: readonly PealNavItem[] = [
      {
        badge: String(workspace.posts.length),
        href: AppRoute.Calendar.href(),
        id: "calendar",
        label: "Calendar",
      },
      { href: AppRoute.Compose.href(), id: "compose", label: "Compose" },
      { href: AppRoute.Posts.href(), id: "posts", label: "Posts" },
      {
        badge: String(workspace.mediaAssets.length),
        href: AppRoute.Media.href(),
        id: "media",
        label: "Media",
      },
      {
        ...(pendingChanges > 0 ? { badge: String(pendingChanges) } : {}),
        href: AppRoute.Ads.href(),
        id: "ads",
        label: "Ads",
      },
      { href: AppRoute.Analytics.href(), id: "analytics", label: "Analytics" },
      {
        ...(expiringConnections > 0 ? { badge: "!" } : {}),
        href: AppRoute.Settings.href(),
        id: "settings",
        label: "Settings",
      },
    ];

    const isCalendarRoute = model.route._tag === "Calendar" || model.route._tag === "Index";

    const commandItems: readonly PealCommandItem<AppMessage>[] = [
      {
        group: "Navigation",
        id: "nav-calendar",
        keywords: "schedule week month",
        label: "Calendar",
        onSelect: AppMessage.NavigatedToSection({ section: "calendar" }),
        shortcut: "G C",
      },
      {
        group: "Navigation",
        id: "nav-compose",
        keywords: "new write draft post",
        label: "Compose",
        onSelect: AppMessage.NavigatedToSection({ section: "compose" }),
        shortcut: "C",
      },
      {
        group: "Navigation",
        id: "nav-posts",
        keywords: "queue failed review published",
        label: "Posts",
        onSelect: AppMessage.NavigatedToSection({ section: "posts" }),
        shortcut: "G P",
      },
      {
        group: "Navigation",
        id: "nav-media",
        keywords: "images video assets library",
        label: "Media",
        onSelect: AppMessage.NavigatedToSection({ section: "media" }),
        shortcut: "G M",
      },
      {
        group: "Navigation",
        id: "nav-ads",
        keywords: "meta google change sheets boost campaigns",
        label: "Ads",
        onSelect: AppMessage.NavigatedToSection({ section: "ads" }),
        shortcut: "G A",
      },
      {
        group: "Navigation",
        id: "nav-analytics",
        keywords: "impressions csv metrics organic",
        label: "Analytics",
        onSelect: AppMessage.NavigatedToSection({ section: "analytics" }),
        shortcut: "G N",
      },
      {
        group: "Navigation",
        id: "nav-settings",
        keywords: "workspace team billing webhooks api mcp",
        label: "Settings",
        onSelect: AppMessage.NavigatedToSection({ section: "settings" }),
        shortcut: "G S",
      },
      {
        group: "Actions",
        id: "act-connections",
        keywords: "oauth accounts token reconnect",
        label: "Manage Connections",
        meta:
          expiringConnections > 0
            ? `${String(expiringConnections)} expiring`
            : `${String(workspace.connections.length)} connected`,
        onSelect: AppMessage.OpenedConnectionsSettings(),
      },
      {
        group: "Actions",
        id: "act-review",
        keywords: "client approval share link",
        label: "Share review link",
        onSelect: AppMessage.OpenedReviewBatchPreview(),
      },
      {
        group: "Actions",
        id: "act-connect-link",
        keywords: "client oauth onboarding link",
        label: "Preview client connect link",
        onSelect: AppMessage.OpenedClientConnectPreview(),
      },
      {
        group: "Actions",
        id: "act-theme-toggle",
        keywords: "dark light mode appearance theme",
        label: isDark ? "Switch to light mode" : "Switch to dark mode",
        ...(model.theme === "system" ? { meta: "System" } : {}),
        onSelect: AppMessage.ToggledTheme(),
      },
      {
        group: "Actions",
        id: "act-theme-system",
        keywords: "system auto appearance theme",
        label: "Use system theme",
        onSelect: AppMessage.ChangedTheme({ theme: "system" }),
      },
      {
        group: "Actions",
        id: "act-sidebar",
        keywords: "collapse expand rail",
        label: model.sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar",
        onSelect: AppMessage.ToggledSidebar(),
        shortcut: "⌘B",
      },
      ...model.snapshot.workspaces
        .filter((ws) => ws.id !== workspace.id)
        .map((ws): PealCommandItem<AppMessage> => ({
          group: "Workspaces",
          id: `ws-${ws.id}`,
          keywords: "switch workspace",
          label: `Switch to ${ws.name}`,
          meta: planBadgeLabel(ws),
          onSelect: AppMessage.SelectedWorkspace({ workspaceId: ws.id }),
        })),
      ...workspace.posts.map((post): PealCommandItem<AppMessage> => ({
        group: "Posts",
        id: `post-${post.id}`,
        keywords: `${post.status} ${post.platforms.join(" ")}`,
        label: post.title,
        meta: post.scheduledAtLabel,
        onSelect: AppMessage.OpenedPostInComposer({ postId: post.id }),
      })),
    ];

    return h.div.class(cx("min-h-screen", isDark && "dark")).children(
      AppShell(h, {
        activeNav,
        activeWorkspace: {
          id: workspace.id,
          name: workspace.name,
          planLabel: planBadgeLabel(workspace),
        },
        darkMode: isDark,
        children: [
          h.div.class("space-y-5").children(
            isCalendarRoute &&
              workspace.sampleDataActive &&
              OnboardingBanner(h, {
                mcpSnippetOpen: model.mcpSnippetOpen,
                onAddConnection: AppMessage.OpenedConnectionsSettings(),
                onDismissSampleBanner: AppMessage.DismissedSampleBanner(),
                onToggleMcpSnippet: AppMessage.ToggledMcpSnippet(),
                workspaceName: workspace.name,
              }),
            AppRoute.match(model.route, {
              Ads: () =>
                AdsView(h, {
                  accounts: workspace.adAccounts,
                  activeTab: model.adsTab,
                  boostPost:
                    model.boostPostId === null
                      ? null
                      : (workspace.posts.find((post) => post.id === model.boostPostId) ?? null),
                  campaigns: workspace.adCampaigns,
                  chartRange: model.chartRange,
                  hoveredChartIndex: model.hoveredChartIndex,
                  onApproveProposal: (proposalId) => AppMessage.ApprovedAdProposal({ proposalId }),
                  onCreateBoostProposal: (postId) => AppMessage.CreatedBoostProposal({ postId }),
                  onDismissBoostPrompt: AppMessage.DismissedBoostPrompt(),
                  onHoverChartPoint: (index) => AppMessage.HoveredChartPoint({ index }),
                  onRejectProposal: (proposalId) => AppMessage.RejectedAdProposal({ proposalId }),
                  onRollbackProposal: (proposalId) =>
                    AppMessage.RolledBackAdProposal({ proposalId }),
                  onSelectChartRange: (range) => AppMessage.ChangedChartRange({ range }),
                  onSelectTab: (tab) => AppMessage.ChangedAdsTab({ tab }),
                  onToggleAccountWrites: (accountId, enableWrites) =>
                    AppMessage.ToggledAdAccountWrites({ accountId, enableWrites }),
                  proposals: workspace.changeProposals,
                }),
              Analytics: () =>
                AnalyticsView(h, {
                  chartRange: model.chartRange,
                  csvPreviewOpen: model.analyticsCsvOpen,
                  hoveredChartIndex: model.hoveredChartIndex,
                  metrics: workspace.organicMetrics,
                  onHoverChartPoint: (index) => AppMessage.HoveredChartPoint({ index }),
                  onSelectChartRange: (range) => AppMessage.ChangedChartRange({ range }),
                  onSelectOriginFilter: (filter) =>
                    AppMessage.ChangedAnalyticsOriginFilter({ filter }),
                  onToggleCsvPreview: AppMessage.ToggledAnalyticsCsvPreview(),
                  originFilter: model.analyticsOriginFilter,
                }),
              Calendar: () =>
                CalendarView(h, {
                  onCreateForDay: (day) => AppMessage.OpenedNewPostForDay({ day }),
                  onOpenPost: (postId) => AppMessage.OpenedPostInComposer({ postId }),
                  onOpenReviewLink: AppMessage.OpenedReviewBatchPreview(),
                  onSelectRange: (range) => AppMessage.ChangedCalendarRange({ range }),
                  posts: workspace.posts,
                  range: model.calendarRange,
                  timezone: workspace.timezone,
                }),
              Compose: () =>
                ComposerView(h, {
                  connections: workspace.connections,
                  draft: model.composerDraft,
                  mediaAssets: workspace.mediaAssets,
                  onChangeDay: (day) => AppMessage.ChangedComposerDay({ day }),
                  onChangeFirstComment: (value) =>
                    AppMessage.ChangedComposerFirstComment({ value }),
                  onChangeInstagramFormat: (format) =>
                    AppMessage.ChangedComposerInstagramFormat({ format }),
                  onChangeScheduledAt: (value) => AppMessage.ChangedComposerScheduledAt({ value }),
                  onChangeText: (value) => AppMessage.ChangedComposerText({ value }),
                  onChangeThreadFollowUp: (value) =>
                    AppMessage.ChangedComposerThreadFollowUp({ value }),
                  onChangeTiktokMode: (mode) => AppMessage.ChangedComposerTiktokMode({ mode }),
                  onChangeTitle: (value) => AppMessage.ChangedComposerTitle({ value }),
                  onChangeXOverride: (value) => AppMessage.ChangedComposerXOverride({ value }),
                  onMoveXLinkToReply: AppMessage.MovedXLinkToSelfReply(),
                  onSaveDraft: AppMessage.SavedComposerPost({ status: "draft" }),
                  onSchedulePost: AppMessage.SavedComposerPost({ status: "scheduled" }),
                  onSelectPreviewPlatform: (platform) =>
                    AppMessage.ChangedPreviewPlatform({ platform }),
                  onSubmitForReview: AppMessage.SavedComposerPost({ status: "inReview" }),
                  onToggleMedia: (mediaId) => AppMessage.ToggledComposerMedia({ mediaId }),
                  onTogglePlatform: (platform) => AppMessage.ToggledComposerPlatform({ platform }),
                  onToggleXLinkCapConfirmed: (confirmed) =>
                    AppMessage.ToggledComposerXLinkCap({ confirmed }),
                  previewPlatform: model.composerPreviewPlatform,
                  savedNotice: model.composerSavedNotice,
                }),
              Connect: () => null,
              Index: () =>
                CalendarView(h, {
                  onCreateForDay: (day) => AppMessage.OpenedNewPostForDay({ day }),
                  onOpenPost: (postId) => AppMessage.OpenedPostInComposer({ postId }),
                  onOpenReviewLink: AppMessage.OpenedReviewBatchPreview(),
                  onSelectRange: (range) => AppMessage.ChangedCalendarRange({ range }),
                  posts: workspace.posts,
                  range: model.calendarRange,
                  timezone: workspace.timezone,
                }),
              Media: () =>
                MediaView(h, {
                  activeFilter: model.mediaFilter,
                  assets: workspace.mediaAssets,
                  onAttachToComposer: (assetId) => AppMessage.AttachedMediaToComposer({ assetId }),
                  onSelectFilter: (filter) => AppMessage.ChangedMediaFilter({ filter }),
                  onUpdateAltText: (assetId, altText) =>
                    AppMessage.UpdatedMediaAltText({ altText, assetId }),
                }),
              NotFound: () =>
                PealCard(h, {
                  action: [
                    PealButton(h, {
                      children: ["Return to Calendar"],
                      onPress: AppMessage.NavigatedToSection({ section: "calendar" }),
                      size: "sm",
                      variant: "primary",
                    }),
                  ],
                  children: [
                    h.p
                      .class("text-sm text-neutral-600")
                      .children("Check the URL or use the sidebar to jump back to your workspace."),
                  ],
                  title: "Route not found",
                }),
              Posts: () =>
                PostsView(h, {
                  activeFilter: model.postsFilter,
                  onBoostPost: (postId) => AppMessage.OpenedBoostForPost({ postId }),
                  onChangeSearchQuery: (query) => AppMessage.ChangedPostsSearchQuery({ query }),
                  onCreatePost: AppMessage.NavigatedToSection({ section: "compose" }),
                  onEditPost: (postId) => AppMessage.OpenedPostInComposer({ postId }),
                  onOpenReviewBatch: AppMessage.OpenedReviewBatchPreview(),
                  onRetryFailedPost: (postId) => AppMessage.RetriedFailedPost({ postId }),
                  onSelectFilter: (filter) => AppMessage.ChangedPostsFilter({ filter }),
                  posts: workspace.posts,
                  reviewShareLink: workspace.reviewShareLink,
                  searchQuery: model.postsSearchQuery,
                }),
              Review: () => null,
              Settings: () =>
                SettingsView(h, {
                  activeTab: model.settingsTab,
                  erasureCompleted: model.erasureCompleted,
                  onCancelSubscription: AppMessage.CancelledSubscription(),
                  onChangePlanTier: (tier) => AppMessage.ChangedPlanTier({ tier }),
                  onChangeTheme: (theme) => AppMessage.ChangedTheme({ theme }),
                  onChangeWorkspaceName: (name) => AppMessage.ChangedWorkspaceName({ name }),
                  onChangeXBillingMode: (mode) => AppMessage.ChangedXBillingMode({ mode }),
                  onEraseWorkspace: AppMessage.ErasedWorkspace(),
                  onOpenClientConnectLink: AppMessage.OpenedClientConnectPreview(),
                  onReconnectConnection: (connectionId) =>
                    AppMessage.ReconnectedConnection({ connectionId }),
                  onRemovePaymentMethod: AppMessage.RemovedPaymentMethod(),
                  onSelectTab: (tab) => AppMessage.ChangedSettingsTab({ tab }),
                  onToggleXAnalyticsOptIn: (connectionId, enabled) =>
                    AppMessage.ToggledXAnalyticsOptIn({ connectionId, enabled }),
                  theme: model.theme,
                  workspace,
                }),
            }),
          ),
        ],
        expiringConnectionsCount: expiringConnections,
        headerActions: [
          PealButton(h, {
            children: ["New post"],
            onPress: AppMessage.NavigatedToSection({ section: "compose" }),
            size: "sm",
            variant: "primary",
          }),
        ],
        mobileMenuOpen: model.mobileMenuOpen,
        navItems,
        onNavigate: (section) => AppMessage.NavigatedToSection({ section }),
        onOpenCommandPalette: AppMessage.ToggledCommandPalette(),
        onOpenConnectionsHealth: AppMessage.OpenedConnectionsSettings(),
        onSelectWorkspace: (workspaceId) => AppMessage.SelectedWorkspace({ workspaceId }),
        onToggleMobileMenu: AppMessage.ToggledMobileMenu(),
        onToggleSidebar: AppMessage.ToggledSidebar(),
        onToggleTheme: AppMessage.ToggledTheme(),
        pageSubtitle: meta.subtitle,
        pageTitle: meta.title,
        sidebarCollapsed: model.sidebarCollapsed,
        workspaces: model.snapshot.workspaces.map((ws) => ({
          id: ws.id,
          name: ws.name,
          planLabel: planBadgeLabel(ws),
        })),
      }),
      PealCommandPalette(h, {
        items: commandItems,
        onChangeQuery: (query) => AppMessage.ChangedCommandQuery({ query }),
        onClose: AppMessage.ClosedCommandPalette(),
        open: model.commandPaletteOpen,
        query: model.commandQuery,
      }),
    );
  },
});
