import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { ArrowRight, CalendarClock, Inbox, Plus, Radio } from "lucide";
import type { SocialAccountDayRow } from "peal-domain-analytics/Snapshots";
import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { CollectionHeader } from "#collection/CollectionHeader";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatShortDate } from "#lib/intl-cache";
import { channelSummaryOf, shortEntityCode } from "#lib/platforms";
import { AppRoute, sectionHref } from "#routes";
import { formatCount, utcDayRangeFor } from "#screens/analytics/shared";
import { displayStatusOf, titleOfRow } from "#screens/post-components";
import { ComposeUiMessage, ComposeUiProvider } from "#shell/providers";
import {
  AnalyticsUI,
  InboxUI,
  InboxUnreadProvider,
  PublishingUI,
  SocialAccountsUI,
} from "#sync/domain";
import {
  DenialTagSchema,
  extractInfiniteQueryDenialTag,
  extractQueryDenialTag,
} from "#sync/refusals";
import { Badge, BadgeDot } from "#ui/badge";
import { Button, buttonVariants } from "#ui/button";
import { InsightsStackedChart, type InsightsChartSlice } from "#ui/chart";
import { Empty } from "#ui/empty";
import { EmptyPostsIllustration } from "#ui/empty-illustrations";
import { HomeIntegrationsPanel } from "./home/HomeIntegrationsPanel.ts";

const STATUS_COLORS = {
  published: "#36b37e",
  scheduled: "#5874ff",
  draft: "#9699a3",
} as const;

const HomeActivitySliceSegmentSchema = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
  color: Schema.String,
  value: Schema.Finite,
  formatted: Schema.String,
  sharePct: Schema.NullOr(Schema.Finite),
});

const HomeActivitySliceSchema = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
  color: Schema.String,
  total: Schema.NullOr(Schema.Finite),
  formattedTotal: Schema.String,
  segments: Schema.Array(HomeActivitySliceSegmentSchema),
});

const HomeActivityCardProps = Schema.Struct({
  workspace: Schema.String,
  loading: Schema.Boolean,
  totalPosts7d: Schema.Finite,
  totalImpressions7d: Schema.NullOr(Schema.Finite),
  slices: Schema.Array(HomeActivitySliceSchema),
});

const HomeActivityCardMsg = UiSchema.TaggedEnum({
  Hovered: {
    sliceKey: Schema.NullOr(Schema.String),
    segmentKey: Schema.NullOr(Schema.String),
  },
  OpenedAnalytics: {},
});

/**
 * Isolated 7-day publishing activity card so hovering chart bars never
 * re-renders the surrounding HomeScreen queue, connections, or integrations.
 */
const HomeActivityCard = Html.component({
  name: "HomeActivityCard",
  restore: false,
  props: HomeActivityCardProps,
  model: Schema.Struct({
    hoveredSlice: Schema.NullOr(Schema.String),
    hoveredSegment: Schema.NullOr(Schema.String),
  }),
  message: HomeActivityCardMsg,
}).make({
  init: () => ({ hoveredSlice: null, hoveredSegment: null }),
  update: {
    Hovered: ($, { sliceKey, segmentKey }) =>
      $.model.hoveredSlice === sliceKey && $.model.hoveredSegment === segmentKey
        ? $.model
        : $.evolve({ hoveredSlice: sliceKey, hoveredSegment: segmentKey }),

    OpenedAnalytics: ($) =>
      $.run(
        Router.push(
          AppRoute,
          AppRoute.WorkspaceAnalytics({
            params: { workspace: $.props.workspace },
            search: {},
          }),
        ).pipe(Command.asNoop),
      ),
  },
  view: (h, model) => {
    const slices: ReadonlyArray<InsightsChartSlice> = h.props.slices;
    const hasActivity = h.props.totalPosts7d > 0;

    const legendItems = [
      { key: "published", label: t("posts.status.published"), color: STATUS_COLORS.published },
      { key: "scheduled", label: t("posts.status.scheduled"), color: STATUS_COLORS.scheduled },
      { key: "draft", label: t("posts.status.draft"), color: STATUS_COLORS.draft },
    ] as const;

    const activityBody = (() => {
      if (h.props.loading) {
        return h.div
          .key("home-activity-loading")
          .attr("aria-hidden", "true")
          .class("flex h-[211px] items-end justify-around gap-3 px-4 pt-6 pb-8")
          .children(
            h.span.class("h-10 w-5 animate-pulse rounded-xs bg-surface-control/60"),
            h.span.class("h-16 w-5 animate-pulse rounded-xs bg-surface-control/60"),
            h.span.class("h-12 w-5 animate-pulse rounded-xs bg-surface-control/60"),
            h.span.class("h-24 w-5 animate-pulse rounded-xs bg-surface-control/60"),
            h.span.class("h-14 w-5 animate-pulse rounded-xs bg-surface-control/60"),
            h.span.class("h-20 w-5 animate-pulse rounded-xs bg-surface-control/60"),
            h.span.class("h-12 w-5 animate-pulse rounded-xs bg-surface-control/60"),
          );
      }
      if (hasActivity) {
        return InsightsStackedChart(h, {
          slices,
          chartMode: "bars",
          isDateAxis: true,
          compact: true,
          height: 184,
          ariaLabel: t("home.activity.chartLabel"),
          emptyLabel: t("home.activity.empty"),
          hoveredSlice: model.hoveredSlice,
          hoveredSegment: model.hoveredSegment,
          selectedSlice: null,
          selectedSegment: null,
          onHover: (sliceKey, segmentKey) => HomeActivityCardMsg.Hovered({ sliceKey, segmentKey }),
          onSelect: () => HomeActivityCardMsg.OpenedAnalytics(),
        });
      }
      return h.p
        .key("home-activity-empty")
        .class(
          "m-0 flex h-[211px] items-center justify-center text-center text-xs text-ink-tertiary",
        )
        .children(t("home.activity.empty"));
    })();

    return h.section
      .attr("aria-label", t("home.activity.title"))
      .class(
        "flex flex-col overflow-hidden rounded-row border-[0.5px] border-subtle " +
          "bg-surface-subtle shadow-canvas",
      )
      .children(
        h.div.class("flex flex-wrap items-start justify-between gap-2 px-4 pt-3.5 pb-1").children(
          h.div.class("flex flex-col gap-0.5").children(
            h.span
              .class("text-xs font-medium text-ink-secondary")
              .children(t("home.activity.title")),
            h.div
              .class("mt-0.5 flex min-h-[24px] flex-wrap items-center gap-x-2.5 gap-y-1")
              .children(
                h.span
                  .class("text-[22px] leading-none font-medium text-ink-primary tabular-nums")
                  .children(String(h.props.totalPosts7d)),
                h.span.class("text-xs text-ink-tertiary").children(t("analytics.unit.posts")),
                h.props.totalImpressions7d !== null &&
                  h.props.totalImpressions7d > 0 &&
                  Badge(h, { variant: "subtle" })
                    .key("home-impressions-badge")
                    .children(
                      t("home.activity.impressionsBadge", {
                        count: formatCount(h.props.totalImpressions7d),
                      }),
                    ),
                h.div
                  .class(
                    "hidden items-center gap-2.5 pl-1 text-[11px] text-ink-tertiary tablet:flex",
                  )
                  .children(
                    ...legendItems.map((item) =>
                      h.span
                        .key(`home-legend-${item.key}`)
                        .class("inline-flex items-center gap-1")
                        .children(
                          h.span
                            .attr("aria-hidden", "true")
                            .class("size-2 rounded-full")
                            .style({ backgroundColor: item.color }),
                          item.label,
                        ),
                    ),
                  ),
              ),
          ),
          h.a
            .attrs({ href: sectionHref(h.props.workspace, "analytics") })
            .class(
              "inline-flex items-center gap-1 rounded-control px-2 py-1 text-xs font-medium " +
                "text-ink-secondary no-underline transition-colors duration-120 hover:bg-surface-active/60 hover:text-ink-primary",
            )
            .children(t("home.activity.viewInsights"), icon(h, ArrowRight, { class: "size-3" })),
        ),
        h.div.class("px-2 pb-3").children(activityBody),
      );
  },
});

const buildSevenDayActivity = (posts: ReadonlyArray<PostRow>, anchorMs: number) => {
  const end = DateTime.makeUnsafe(anchorMs);
  const days: Array<string> = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    days.push(DateTime.formatIsoDateUtc(DateTime.subtract(end, { days: offset })));
  }

  const buckets = new Map<string, { published: number; scheduled: number; draft: number }>();
  for (const day of days) {
    buckets.set(day, { published: 0, scheduled: 0, draft: 0 });
  }

  let totalPosts7d = 0;
  for (const post of posts) {
    const postDay = DateTime.formatIsoDateUtc(post.scheduledAt ?? post.createdAt);
    const bucket = buckets.get(postDay);
    if (bucket === undefined) {
      continue;
    }
    totalPosts7d += 1;
    if (post.status === "finished") {
      bucket.published += 1;
    } else if (post.status === "scheduled" || post.status === "publishing") {
      bucket.scheduled += 1;
    } else {
      bucket.draft += 1;
    }
  }

  const slices = days.map((day) => {
    const counts = buckets.get(day)!;
    const total = counts.published + counts.scheduled + counts.draft;
    const segments: Array<typeof HomeActivitySliceSegmentSchema.Type> = [];
    if (counts.published > 0) {
      segments.push({
        key: "published",
        label: t("posts.status.published"),
        color: STATUS_COLORS.published,
        value: counts.published,
        formatted: String(counts.published),
        sharePct: total > 0 ? (counts.published / total) * 100 : null,
      });
    }
    if (counts.scheduled > 0) {
      segments.push({
        key: "scheduled",
        label: t("posts.status.scheduled"),
        color: STATUS_COLORS.scheduled,
        value: counts.scheduled,
        formatted: String(counts.scheduled),
        sharePct: total > 0 ? (counts.scheduled / total) * 100 : null,
      });
    }
    if (counts.draft > 0) {
      segments.push({
        key: "draft",
        label: t("posts.status.draft"),
        color: STATUS_COLORS.draft,
        value: counts.draft,
        formatted: String(counts.draft),
        sharePct: total > 0 ? (counts.draft / total) * 100 : null,
      });
    }
    return {
      key: day,
      label: day,
      color: STATUS_COLORS.scheduled,
      total,
      formattedTotal: String(total),
      segments,
    };
  });

  return { totalPosts7d, slices };
};

const sumImpressions7d = (rows: ReadonlyArray<SocialAccountDayRow>): number | null => {
  let sum = 0;
  let anyReported = false;
  for (const row of rows) {
    if (row.views !== null) {
      sum += row.views;
      anyReported = true;
    }
  }
  return anyReported ? sum : null;
};

const HomeScreenProps = Schema.Struct({
  workspace: Schema.String,
  workspaceId: WorkspaceId,
  workspaceName: Schema.String,
});

const HomeScreenModel = Schema.Struct({
  anchorMs: Schema.Finite,
  handledDenial: Schema.NullOr(DenialTagSchema),
});

const HomeScreenMsg = UiSchema.TaggedEnum({
  RequestedCompose: {},
  OpenedPostQueue: {},
  DetectedDenial: { tag: DenialTagSchema },
});

const HomeScreenEvents = UiSchema.TaggedEnum({
  WorkspaceRevoked: { workspaceId: WorkspaceId },
});

/**
 * Workspace Command Center (`/:workspace`):
 * - Left column: 7-day publishing activity (`InsightsStackedChart`), upcoming &
 *   needs-attention queue, and connected platforms strip.
 * - Right column: self-contained Agent & API integrations panel (6-client quick
 *   grid, full integrations modal, copyable Skill/CLI/MCP rows, and inline API
 *   key creation).
 */
export const HomeScreen = Html.component({
  name: "HomeScreen",
  restore: false,
  props: HomeScreenProps,
  model: HomeScreenModel,
  message: HomeScreenMsg,
  events: HomeScreenEvents,
  reads: {
    inboxUnread: { provider: InboxUnreadProvider, optional: true },
  },
  queries: {
    posts: {
      query: PublishingUI.List,
      args: () => ({ input: {} }),
      restore: false,
      onChange: (result) => {
        const denial = extractInfiniteQueryDenialTag(result);
        return denial === null ? undefined : HomeScreenMsg.DetectedDenial({ tag: denial });
      },
    },
    roster: {
      query: SocialAccountsUI.Roster,
      args: ({ props }) => ({ key: props.workspaceId }),
      restore: false,
      onChange: (result) => {
        if (!AsyncResult.isFailure(result)) {
          return undefined;
        }
        const denial = extractQueryDenialTag(result.cause);
        return denial === null ? undefined : HomeScreenMsg.DetectedDenial({ tag: denial });
      },
    },
    dailyAnalytics: {
      query: AnalyticsUI.Days,
      args: ({ model }) => ({ input: utcDayRangeFor(model.anchorMs, "7d") }),
      restore: false,
    },
    threads: {
      query: InboxUI.Threads,
      args: () => ({ input: {} }),
      restore: false,
    },
  },
}).make({
  init: () => ({
    anchorMs: DateTime.toEpochMillis(DateTime.nowUnsafe()),
    handledDenial: null,
  }),
  update: {
    RequestedCompose: ($) =>
      $.send(ComposeUiProvider, ComposeUiMessage.RequestCompose()).run(
        Router.push(
          AppRoute,
          AppRoute.WorkspacePosts({ params: { workspace: $.props.workspace }, search: {} }),
        ).pipe(Command.asNoop),
      ),

    OpenedPostQueue: ($) =>
      $.run(
        Router.push(
          AppRoute,
          AppRoute.WorkspacePosts({ params: { workspace: $.props.workspace }, search: {} }),
        ).pipe(Command.asNoop),
      ),

    DetectedDenial: ($, { tag }) => {
      if ($.model.handledDenial === tag) {
        return $.model;
      }
      const marked = $.evolve({ handledDenial: tag });
      if (tag === "Unauthorized") {
        return marked.send(AuthProvider, AuthMessage.SignOutRequested());
      }
      if (tag === "WorkspaceNotFound") {
        return marked.emit(HomeScreenEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }));
      }
      return marked;
    },
  },
  view: (h, model) => {
    const postsLoading = AsyncResult.isInitial(h.queries.posts);
    const rosterLoading = AsyncResult.isInitial(h.queries.roster);
    const postsPage = Option.getOrUndefined(AsyncResult.value(h.queries.posts));
    const posts: ReadonlyArray<PostRow> = postsPage?.items ?? [];
    const rosterSnap = Option.getOrUndefined(AsyncResult.value(h.queries.roster));
    const roster: Readonly<Record<string, RosterEntry>> =
      rosterSnap === undefined
        ? {}
        : Option.getOrElse(rosterSnap.state, () => ({ accounts: {} })).accounts;
    const dailyRows: ReadonlyArray<SocialAccountDayRow> =
      Option.getOrUndefined(AsyncResult.value(h.queries.dailyAnalytics))?.days ?? [];
    const threadsPage = Option.getOrUndefined(AsyncResult.value(h.queries.threads));
    const unansweredThreads = (threadsPage?.items ?? []).filter((row) => row.unanswered > 0).length;
    const hasUnreadInbox = unansweredThreads > 0 || h.reads.inboxUnread === true;

    const activity = buildSevenDayActivity(posts, model.anchorMs);
    const impressions7d = sumImpressions7d(dailyRows);

    let scheduledCount = 0;
    let draftCount = 0;
    let failedCount = 0;
    for (const post of posts) {
      if (post.status === "scheduled" || post.status === "publishing") {
        scheduledCount += 1;
      } else if (post.status === "draft") {
        draftCount += 1;
      } else if (post.status === "finished" && post.result === "failed") {
        failedCount += 1;
      }
    }

    const queueItems = posts
      .filter(
        (post) =>
          post.status === "scheduled" ||
          post.status === "draft" ||
          (post.status === "finished" && post.result === "failed"),
      )
      .toSorted((a, b) => {
        const aFailed = a.status === "finished" && a.result === "failed" ? 0 : 1;
        const bFailed = b.status === "finished" && b.result === "failed" ? 0 : 1;
        if (aFailed !== bFailed) {
          return aFailed - bFailed;
        }
        const aTime = DateTime.toEpochMillis(a.scheduledAt ?? a.createdAt);
        const bTime = DateTime.toEpochMillis(b.scheduledAt ?? b.createdAt);
        return bTime - aTime;
      })
      .slice(0, 5);

    const rosterEntries = Object.entries(roster).map(([id, entry]) => ({
      id,
      entry,
      summary: channelSummaryOf(id, roster),
    }));

    const queueBody = (() => {
      if (postsLoading) {
        return h.div
          .key("home-queue-loading")
          .attr("aria-hidden", "true")
          .class("flex flex-col divide-y divide-hairline")
          .children(
            ...[0, 1, 2, 3, 4].map((idx) =>
              h.div
                .key(`home-queue-skel-${idx}`)
                .class("flex h-11 items-center justify-between gap-3 px-4")
                .children(
                  h.span.class("h-3 w-48 animate-pulse rounded-xs bg-surface-control/60"),
                  h.span.class("h-3 w-16 animate-pulse rounded-xs bg-surface-control/60"),
                ),
            ),
          );
      }
      if (queueItems.length === 0) {
        return h.div
          .key("home-queue-empty")
          .class("px-4 py-6")
          .children(
            Empty(h, {
              illustration: EmptyPostsIllustration(h),
              title: t("home.queue.emptyTitle"),
              description: t("home.queue.emptyDescription"),
              action: Button(h, {
                variant: "pill",
                size: "pill",
                onPress: HomeScreenMsg.RequestedCompose(),
              }).children(icon(h, Plus, { class: "size-3.5" }), t("posts.new")),
            }),
          );
      }
      return h.div
        .key("home-queue-list")
        .class("flex flex-col divide-y divide-hairline")
        .children(
          ...queueItems.map((post) => {
            const status = displayStatusOf(post);
            const firstAccountId = post.socialAccountIds[0];
            const channel =
              firstAccountId === undefined ? null : channelSummaryOf(firstAccountId, roster);
            const dateMs = DateTime.toEpochMillis(post.scheduledAt ?? post.createdAt);
            const isFailed = post.status === "finished" && post.result === "failed";
            return h.a
              .key(`home-queue-${post.postId}`)
              .attrs({ href: sectionHref(h.props.workspace, "posts") })
              .class(
                "flex h-11 min-w-0 items-center justify-between gap-2 px-4 " +
                  "no-underline transition-colors duration-120 hover:bg-surface-active/50",
              )
              .children(
                h.div
                  .class("flex min-w-0 flex-1 items-center gap-2")
                  .children(
                    h.span
                      .attr("aria-hidden", "true")
                      .class("size-2 shrink-0 rounded-full")
                      .style({ backgroundColor: status.color }),
                    h.span
                      .class(
                        "hidden shrink-0 text-[11px] font-[450] text-ink-tertiary tabular-nums tablet:inline",
                      )
                      .children(shortEntityCode(post.postId)),
                    h.span
                      .class("min-w-0 flex-1 truncate text-[13px] font-medium text-ink-primary")
                      .children(titleOfRow(post)),
                  ),
                h.div
                  .class("flex shrink-0 items-center gap-2")
                  .children(
                    isFailed && Badge(h, { variant: "danger" }).children(status.label),
                    channel !== null &&
                      h.span
                        .class("hidden tablet:inline-flex")
                        .children(
                          Badge(h).children(
                            BadgeDot(h, channel.color),
                            h.span.class("max-w-[140px] truncate").children(channel.label),
                          ),
                        ),
                    h.span
                      .class("shrink-0 whitespace-nowrap text-xs text-ink-tertiary tabular-nums")
                      .children(formatShortDate(dateMs)),
                  ),
              );
          }),
        );
    })();

    const connectionsBody = (() => {
      if (rosterLoading) {
        return h.div
          .key("home-conn-loading")
          .attr("aria-hidden", "true")
          .class("flex flex-wrap gap-2 px-4 py-3")
          .children(
            ...[0, 1, 2, 3].map((idx) =>
              h.span
                .key(`home-conn-skel-${idx}`)
                .class("h-[29px] w-28 animate-pulse rounded-control bg-surface-control/60"),
            ),
          );
      }
      if (rosterEntries.length === 0) {
        return h.p
          .key("home-conn-empty")
          .class("m-0 px-4 py-5 text-xs text-ink-tertiary")
          .children(t("home.connections.empty"));
      }
      return h.div
        .key("home-conn-list")
        .class("flex flex-wrap gap-2 px-4 py-3")
        .children(
          ...rosterEntries.map(({ id, entry, summary }) =>
            h.a
              .key(`home-conn-${id}`)
              .attrs({ href: sectionHref(h.props.workspace, "channels") })
              .class(
                "inline-flex max-w-full items-center gap-2 rounded-control " +
                  "border-[0.5px] border-subtle bg-canvas px-2.5 py-1.5 text-xs " +
                  "text-ink-primary no-underline transition-colors duration-120 hover:bg-surface-active/60",
              )
              .children(
                BadgeDot(h, summary.color),
                h.span.class("truncate font-medium").children(summary.label),
                entry.reconnectNeeded &&
                  Badge(h, { variant: "warning" }).children(t("home.connections.reconnect")),
              ),
          ),
        );
    })();

    return h.div.class("flex min-h-0 flex-1 flex-col overflow-hidden").children(
      CollectionHeader(h, {
        title: t("home.title"),
        primaryAction: {
          label: t("posts.new"),
          onPress: HomeScreenMsg.RequestedCompose(),
        },
      }),
      h.div
        .class(
          "min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-[calc(5.5rem+env(safe-area-inset-bottom))] " +
            "tablet:px-5 tablet:pb-6",
        )
        .children(
          h.div
            .class(
              "mx-auto grid w-full max-w-[1280px] grid-cols-1 items-start gap-4 " +
                "desktop:grid-cols-[minmax(0,1fr)_minmax(340px,420px)]",
            )
            .children(
              // Left column: Activity chart + Upcoming queue + Connected platforms
              h.div.class("flex min-w-0 flex-col gap-4").children(
                HomeActivityCard(h, {
                  key: "home-activity-card",
                  props: {
                    workspace: h.props.workspace,
                    loading: postsLoading,
                    totalPosts7d: activity.totalPosts7d,
                    totalImpressions7d: impressions7d,
                    slices: [...activity.slices],
                  },
                }),
                // Upcoming & needs-attention queue
                h.section
                  .attr("aria-label", t("home.queue.title"))
                  .class(
                    "flex flex-col overflow-hidden rounded-row border-[0.5px] border-subtle " +
                      "bg-surface-subtle shadow-canvas",
                  )
                  .children(
                    h.div
                      .class(
                        "flex flex-wrap items-center justify-between gap-2 border-b-[0.5px] border-hairline px-4 py-3",
                      )
                      .children(
                        h.div
                          .class("flex items-center gap-2")
                          .children(
                            icon(h, CalendarClock, { class: "size-3.5 text-ink-tertiary" }),
                            h.h2
                              .class("m-0 text-[13px] font-medium text-ink-primary")
                              .children(t("home.queue.title")),
                          ),
                        h.a
                          .attrs({ href: sectionHref(h.props.workspace, "posts") })
                          .class(
                            "inline-flex items-center gap-1 rounded-control px-2 py-1 text-xs font-medium " +
                              "text-ink-secondary no-underline transition-colors duration-120 hover:bg-surface-active/60 hover:text-ink-primary",
                          )
                          .children(
                            t("home.queue.viewAll"),
                            icon(h, ArrowRight, { class: "size-3" }),
                          ),
                      ),
                    // Quick status summary pills
                    h.div
                      .class(
                        "flex flex-wrap items-center gap-2 border-b-[0.5px] border-hairline px-4 py-2.5",
                      )
                      .children(
                        h.a
                          .attrs({ href: `/${h.props.workspace}/posts?view=scheduled` })
                          .class(
                            "inline-flex items-center gap-1.5 rounded-full border-[0.5px] border-subtle " +
                              "bg-canvas px-2.5 py-1 text-xs text-ink-secondary no-underline " +
                              "transition-colors duration-120 hover:bg-surface-active/60 hover:text-ink-primary",
                          )
                          .children(
                            h.span
                              .attr("aria-hidden", "true")
                              .class("size-2 rounded-full")
                              .style({ backgroundColor: STATUS_COLORS.scheduled }),
                            t("home.queue.scheduled"),
                            h.span
                              .class("font-medium text-ink-primary tabular-nums")
                              .children(String(scheduledCount)),
                          ),
                        h.a
                          .attrs({ href: `/${h.props.workspace}/posts?view=drafts` })
                          .class(
                            "inline-flex items-center gap-1.5 rounded-full border-[0.5px] border-subtle " +
                              "bg-canvas px-2.5 py-1 text-xs text-ink-secondary no-underline " +
                              "transition-colors duration-120 hover:bg-surface-active/60 hover:text-ink-primary",
                          )
                          .children(
                            h.span
                              .attr("aria-hidden", "true")
                              .class("size-2 rounded-full")
                              .style({ backgroundColor: STATUS_COLORS.draft }),
                            t("home.queue.drafts"),
                            h.span
                              .class("font-medium text-ink-primary tabular-nums")
                              .children(String(draftCount)),
                          ),
                        failedCount > 0 &&
                          h.a
                            .key("home-queue-failed")
                            .attrs({ href: sectionHref(h.props.workspace, "posts") })
                            .class(
                              "inline-flex items-center gap-1.5 rounded-full border-[0.5px] border-danger/30 " +
                                "bg-danger-soft px-2.5 py-1 text-xs font-medium text-danger-text no-underline",
                            )
                            .children(
                              t("home.queue.needsAttention"),
                              h.span.class("tabular-nums").children(String(failedCount)),
                            ),
                        h.a
                          .attrs({ href: sectionHref(h.props.workspace, "inbox") })
                          .class(
                            "inline-flex items-center gap-1.5 rounded-full border-[0.5px] border-subtle " +
                              "bg-canvas px-2.5 py-1 text-xs text-ink-secondary no-underline " +
                              "transition-colors duration-120 hover:bg-surface-active/60 hover:text-ink-primary",
                          )
                          .children(
                            icon(h, Inbox, { class: "size-3 text-ink-tertiary" }),
                            t("home.queue.unreadInbox"),
                            h.span
                              .class(
                                hasUnreadInbox
                                  ? "font-medium text-brand-text tabular-nums"
                                  : "font-medium text-ink-primary tabular-nums",
                              )
                              .children(String(unansweredThreads)),
                          ),
                      ),
                    queueBody,
                  ),
                // Connected platforms strip
                h.section
                  .attr("aria-label", t("home.connections.title"))
                  .class(
                    "flex flex-col overflow-hidden rounded-row border-[0.5px] border-subtle " +
                      "bg-surface-subtle shadow-canvas",
                  )
                  .children(
                    h.div
                      .class(
                        "flex flex-wrap items-center justify-between gap-2 border-b-[0.5px] border-hairline px-4 py-3",
                      )
                      .children(
                        h.div
                          .class("flex items-center gap-2")
                          .children(
                            icon(h, Radio, { class: "size-3.5 text-ink-tertiary" }),
                            h.h2
                              .class("m-0 text-[13px] font-medium text-ink-primary")
                              .children(t("home.connections.title")),
                            h.span
                              .class("text-xs text-ink-tertiary tabular-nums")
                              .children(String(rosterEntries.length)),
                          ),
                        h.a
                          .attrs({ href: sectionHref(h.props.workspace, "channels") })
                          .class(buttonVariants({ variant: "secondary", size: "sm" }))
                          .children(
                            rosterEntries.length === 0
                              ? t("home.connections.connect")
                              : t("home.connections.manage"),
                          ),
                      ),
                    connectionsBody,
                  ),
              ),
              // Right column: self-contained Agent & API Integrations panel
              HomeIntegrationsPanel(h, {
                key: "home-integrations-panel",
                props: {
                  workspace: h.props.workspace,
                  workspaceId: h.props.workspaceId,
                },
                onEmit: {
                  DenialDetected: ({ tag }) => HomeScreenMsg.DetectedDenial({ tag }),
                },
              }),
            ),
        ),
    );
  },
});
