import { SocialPlatform } from "@peal/shared/Platforms";
import { xLinksIn } from "@peal/shared/PostText";
import { planRateCard } from "@peal/shared/Pricing";
import type { PealNavId, PealNavItem } from "@peal/ui/app";
import {
  AppShell,
  formatUsdCents,
  PealBadge,
  PealButton,
  PealCallout,
  PealCard,
} from "@peal/ui/app";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, Head, Router, UiSchema } from "effect/ui";
import { Html, HtmlHead } from "effect/ui/html";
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
import { AppRoute } from "./routes.ts";
import type { SamplePost, SampleWorkspace } from "./state/WorkspaceData.ts";
import {
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "./state/WorkspaceData.ts";
import { captureAppEvent, captureAppPageview } from "./telemetry/PostHogClient.ts";

const AppNavigation = Router.navigable(AppRoute);

export const AppMessage = UiSchema.TaggedEnum({
  AttachedMediaToComposer: { assetId: Schema.String },
  ChangedCalendarRange: { range: Schema.Literals(["week", "month"]) },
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
  ChangedPostsFilter: {
    filter: Schema.Literals(["all", "draft", "inReview", "scheduled", "published", "failed"]),
  },
  ChangedRoute: { route: AppRoute },
  DismissedSampleBanner: {},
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
  OpenedNewPostForDay: { day: Schema.Literals(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]) },
  OpenedPostInComposer: { postId: Schema.String },
  OpenedReviewBatchPreview: {},
  RetriedFailedPost: { postId: Schema.String },
  SavedComposerPost: { status: Schema.Literals(["draft", "inReview", "scheduled"]) },
  SelectedWorkspace: { workspaceId: Schema.String },
  ToggledComposerMedia: { mediaId: Schema.String },
  ToggledComposerPlatform: { platform: SocialPlatform },
  ToggledComposerXLinkCap: { confirmed: Schema.Boolean },
  ToggledMcpSnippet: {},
  ToggledMobileMenu: {},
  ToggledSidebar: {},
  UpdatedMediaAltText: { altText: Schema.String, assetId: Schema.String },
});

export type AppMessage = typeof AppMessage.Type;

const AppModel = Schema.Struct({
  boostPostId: Schema.NullOr(Schema.String),
  calendarRange: Schema.Literals(["week", "month"]),
  composerDraft: ComposerDraft,
  composerSavedNotice: Schema.NullOr(Schema.String),
  mcpSnippetOpen: Schema.Boolean,
  mediaFilter: Schema.Literals(["all", "document", "image", "video"]),
  mobileMenuOpen: Schema.Boolean,
  nextPostSeq: Schema.Finite,
  postsFilter: Schema.Literals(["all", "draft", "inReview", "scheduled", "published", "failed"]),
  route: AppRoute,
  sidebarCollapsed: Schema.Boolean,
  snapshot: WorkspaceSnapshot,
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
    Ads: () => ({
      subtitle: "Meta Ads & Google Ads · Read-only by default, human-approved Change Sheets",
      title: "Ads",
    }),
    Analytics: () => ({
      subtitle: "Day-1 organic performance (Peal + Native badges) kept separate from paid spend",
      title: "Analytics",
    }),
    Calendar: () => ({
      subtitle: "Weekly & monthly publishing schedule across all 8 social networks",
      title: "Calendar",
    }),
    Compose: () => ({
      subtitle: "Live platform rules, X $0.20 link guardrail, threads, first comments & Stories",
      title: "Compose",
    }),
    Connect: () => ({
      subtitle: "Zero-password client OAuth channel connection link",
      title: "Connect channel",
    }),
    Index: () => ({
      subtitle: "Weekly & monthly publishing schedule across all 8 social networks",
      title: "Calendar",
    }),
    Media: () => ({
      subtitle: "Original-byte uploads via SigV4 — zero cloud re-compression",
      title: "Media library",
    }),
    NotFound: () => ({
      subtitle: "The requested Peal workspace page does not exist",
      title: "Page not found",
    }),
    Posts: () => ({
      subtitle: "Scheduled queue, live verification status, and preserved-draft failure recovery",
      title: "Posts",
    }),
    Review: () => ({
      subtitle: "Zero-login mobile client approval batch",
      title: "Client review",
    }),
    Settings: () => ({
      subtitle: "Workspace, Channels, Team, API & MCP, Webhooks, and flat USD Billing",
      title: "Settings",
    }),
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
    boostPostId: null,
    calendarRange: "week" as CalendarRange,
    composerDraft: makeDefaultComposerDraft(),
    composerSavedNotice: null,
    mcpSnippetOpen: false,
    mediaFilter: "all" as MediaFilter,
    mobileMenuOpen: false,
    nextPostSeq: 100,
    postsFilter: "all" as PostsFilter,
    route: $.props.route,
    sidebarCollapsed: false,
    snapshot: makeInitialWorkspaceSnapshot(),
  }),
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
  ],
  update: {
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

    ChangedCalendarRange: ($, { range }) => $.evolve({ calendarRange: range }),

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

    ChangedPostsFilter: ($, { filter }) => $.evolve({ postsFilter: filter }),

    ChangedRoute: ($, { route }) => {
      captureAppPageview(AppRoute.printPath(route));

      return $.evolve({ mobileMenuOpen: false, route });
    },

    DismissedSampleBanner: ($) =>
      $.evolve({
        snapshot: updateActiveWorkspace($.model.snapshot, (workspace) => ({
          ...workspace,
          sampleDataActive: false,
        })),
      }),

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
      $.evolve({ mobileMenuOpen: false }).run(routeCommandForSection(section)),

    OpenedBoostForPost: ($, { postId }) =>
      $.evolve({ boostPostId: postId }).run(AppNavigation.Ads.push().pipe(Command.asNoop)),

    OpenedNewPostForDay: ($, { day }) =>
      $.evolve({
        composerDraft: {
          ...makeDefaultComposerDraft(),
          dayOfWeek: day,
          scheduledAtLabel: `${day} Dec 2026 · 10:00 AM EST`,
        },
        composerSavedNotice: null,
      }).run(AppNavigation.Compose.push().pipe(Command.asNoop)),

    OpenedPostInComposer: ($, { postId }) => {
      const workspace = activeWorkspaceOf($.model.snapshot);
      const found = workspace.posts.find((post) => post.id === postId);

      if (found === undefined) {
        return $.model;
      }

      return $.evolve({
        composerDraft: postToDraft(found),
        composerSavedNotice: null,
      }).run(AppNavigation.Compose.push().pipe(Command.asNoop));
    },

    OpenedReviewBatchPreview: ($) =>
      $.run(
        AppNavigation.Review.push({ params: { token: "wk_dec15_northstar" } }).pipe(Command.asNoop),
      ),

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
        composerSavedNotice: `Saved "${nextPost.title}" as ${status} across ${String(nextPost.platforms.length)} channel(s).`,
        nextPostSeq: $.model.nextPostSeq + 1,
        snapshot: nextSnapshot,
      });
    },

    SelectedWorkspace: ($, { workspaceId }) => {
      captureAppEvent("workspace_switched", { workspaceId });

      return $.evolve({
        composerSavedNotice: null,
        snapshot: { ...$.model.snapshot, activeWorkspaceId: workspaceId },
      });
    },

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
    const activeNav = navIdOfRoute(model.route);
    const meta = pageMetadata(model.route);
    const pendingChanges = workspace.changeProposals.filter(
      (proposal) => proposal.status === "pendingApproval",
    ).length;
    const expiringChannels = workspace.channels.filter(
      (channel) => channel.health !== "connected",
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
        ...(expiringChannels > 0 ? { badge: "!" } : {}),
        href: AppRoute.Settings.href(),
        id: "settings",
        label: "Settings",
      },
    ];

    const cacheRestored = AsyncResult.isSuccess(h.queries.persistedWorkspace);

    return AppShell(h, {
      activeNav,
      activeWorkspace: {
        id: workspace.id,
        name: workspace.name,
        planLabel: planBadgeLabel(workspace),
      },
      children: [
        h.div.class("space-y-5").children(
          workspace.sampleDataActive &&
            OnboardingBanner(h, {
              mcpSnippetOpen: model.mcpSnippetOpen,
              onConnectChannel: AppMessage.NavigatedToSection({ section: "settings" }),
              onDismissSampleBanner: AppMessage.DismissedSampleBanner(),
              onToggleMcpSnippet: AppMessage.ToggledMcpSnippet(),
              workspaceName: workspace.name,
            }),
          expiringChannels > 0 &&
            PealCallout(h, {
              action: [
                PealButton(h, {
                  children: ["Reconnect channel"],
                  onPress: AppMessage.NavigatedToSection({ section: "settings" }),
                  size: "sm",
                  variant: "yellow",
                }),
              ],
              body: "TikTok OAuth token expires in 3 days. Reconnect before scheduled Direct Posts pause.",
              title: "Proactive token expiry alert",
              tone: "warning",
            }),
          AppRoute.match(model.route, {
            Ads: () =>
              PealCard(h, {
                action: [
                  PealBadge(h, {
                    label: `${String(pendingChanges)} pending Change Sheet(s)`,
                    tone: "lavender",
                  }),
                ],
                children: [
                  h.p
                    .class("text-sm text-neutral-700")
                    .children(
                      `Connected ${String(workspace.adAccounts.length)} ad account(s) across Meta Ads and Google Ads. Paid campaigns are strictly separated from organic metrics with explicit attribution windows.`,
                    ),
                ],
                description: "Meta & Google Ads control plane",
                title: "Ads Overview & Change Sheet Queue",
              }),
            Analytics: () =>
              PealCard(h, {
                action: [PealBadge(h, { label: "Organic only", tone: "blue" })],
                children: [
                  h.p
                    .class("text-sm text-neutral-700")
                    .children(
                      `${String(workspace.organicMetrics.length)} organic posts tracked across Peal-published and natively posted items.`,
                    ),
                ],
                description: "Day-1 organic performance separated from paid spend",
                title: "Organic Analytics",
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
                draft: model.composerDraft,
                mediaAssets: workspace.mediaAssets,
                onChangeDay: (day) => AppMessage.ChangedComposerDay({ day }),
                onChangeFirstComment: (value) => AppMessage.ChangedComposerFirstComment({ value }),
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
                onSubmitForReview: AppMessage.SavedComposerPost({ status: "inReview" }),
                onToggleMedia: (mediaId) => AppMessage.ToggledComposerMedia({ mediaId }),
                onTogglePlatform: (platform) => AppMessage.ToggledComposerPlatform({ platform }),
                onToggleXLinkCapConfirmed: (confirmed) =>
                  AppMessage.ToggledComposerXLinkCap({ confirmed }),
                savedNotice: model.composerSavedNotice,
              }),
            Connect: ({ params }) =>
              PealCard(h, {
                children: [
                  h.p
                    .class("text-sm text-neutral-700")
                    .children(
                      `Client OAuth invite token ${params.token} ready for zero-password channel handoff.`,
                    ),
                ],
                title: "Client Channel Connect",
              }),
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
                onCreatePost: AppMessage.NavigatedToSection({ section: "compose" }),
                onEditPost: (postId) => AppMessage.OpenedPostInComposer({ postId }),
                onOpenReviewBatch: AppMessage.OpenedReviewBatchPreview(),
                onRetryFailedPost: (postId) => AppMessage.RetriedFailedPost({ postId }),
                onSelectFilter: (filter) => AppMessage.ChangedPostsFilter({ filter }),
                posts: workspace.posts,
                reviewShareLink: workspace.reviewShareLink,
              }),
            Review: ({ params }) =>
              PealCard(h, {
                children: [
                  h.p
                    .class("text-sm text-neutral-700")
                    .children(
                      `Weekly review batch ${params.token} ready for mobile client sign-off.`,
                    ),
                ],
                title: "Weekly Client Review Batch",
              }),
            Settings: () =>
              PealCard(h, {
                children: [
                  h.p
                    .class("text-sm text-neutral-700")
                    .children(
                      `Workspace ${workspace.name} · ${String(workspace.channels.length)} connected social channels · ${planBadgeLabel(workspace)}.`,
                    ),
                ],
                title: "Workspace Settings",
              }),
          }),
        ),
      ],
      headerActions: [
        cacheRestored &&
          PealBadge(h, {
            className: "hidden sm:inline-flex",
            label: "Cache synced",
            tone: "neutral",
          }),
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
      onSelectWorkspace: (workspaceId) => AppMessage.SelectedWorkspace({ workspaceId }),
      onToggleMobileMenu: AppMessage.ToggledMobileMenu(),
      onToggleSidebar: AppMessage.ToggledSidebar(),
      pageSubtitle: meta.subtitle,
      pageTitle: meta.title,
      sidebarCollapsed: model.sidebarCollapsed,
      workspaces: model.snapshot.workspaces.map((ws) => ({
        id: ws.id,
        name: ws.name,
        planLabel: planBadgeLabel(ws),
      })),
    });
  },
});
