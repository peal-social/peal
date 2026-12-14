import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { ArrowUpRight, BarChart3, KeyRound } from "lucide";
import type { SocialAccountDayRow } from "peal-domain-analytics/Snapshots";
import type { PostRow } from "peal-domain-publishing/Post/PostIndex";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { CollectionHeader } from "#collection/CollectionHeader";
import { PealPixelMark } from "#lib/brand-logos";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { AppRoute, sectionHref } from "#routes";
import { formatCount, utcDayRangeFor } from "#screens/analytics/shared";
import {
  AccessUI,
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
import {
  InsightsStackedChart,
  type InsightsChartLineSeries,
  type InsightsChartSlice,
} from "#ui/chart";
import { HomeIntegrationsPanel } from "./home/HomeIntegrationsPanel.ts";

const HomeRangeSchema = Schema.Literals(["7d", "30d", "90d"]);
type HomeRange = typeof HomeRangeSchema.Type;

const BRAND_LINE_COLOR = "#5874ff";

const HomeImpressionsCardProps = Schema.Struct({
  workspace: Schema.String,
  anchorMs: Schema.Finite,
  postsCount: Schema.Finite,
});

const HomeImpressionsCardMsg = UiSchema.TaggedEnum({
  SelectedRange: { range: HomeRangeSchema },
  Hovered: {
    sliceKey: Schema.NullOr(Schema.String),
    segmentKey: Schema.NullOr(Schema.String),
  },
  OpenedAnalytics: {},
});

const buildImpressionsSeries = (rows: ReadonlyArray<SocialAccountDayRow>) => {
  const byDay = new Map<string, number>();
  let hasAnyReported = false;
  let totalImpressions = 0;

  for (const row of rows) {
    if (row.views === null) {
      continue;
    }
    hasAnyReported = true;
    totalImpressions += row.views;
    byDay.set(row.day, (byDay.get(row.day) ?? 0) + row.views);
  }

  const orderedDays = [...byDay.keys()].toSorted();
  const slices: Array<InsightsChartSlice> = orderedDays.map((day) => {
    const value = byDay.get(day) ?? 0;
    const formatted = formatCount(value);
    return {
      key: day,
      label: day,
      color: BRAND_LINE_COLOR,
      total: value,
      formattedTotal: formatted,
      segments: [
        {
          key: "impressions",
          label: t("home.impressions.title"),
          color: BRAND_LINE_COLOR,
          value,
          formatted,
          sharePct: null,
        },
      ],
    };
  });

  const lineSeries: ReadonlyArray<InsightsChartLineSeries> =
    orderedDays.length === 0
      ? []
      : [
          {
            key: "impressions",
            label: t("home.impressions.title"),
            color: BRAND_LINE_COLOR,
            values: orderedDays.map((day) => byDay.get(day) ?? 0),
          },
        ];

  return { totalImpressions, hasAnyReported, slices, lineSeries };
};

/**
 * Self-contained Impressions trend card on `HomeScreen` (Concept E3).
 * Owns its own `7D | 30D | 90D` range selector, `AnalyticsUI.Days` query, and
 * chart hover state so switching range or hovering never re-renders the rest
 * of `HomeScreen` or `HomeIntegrationsPanel`.
 */
const HomeImpressionsCard = Html.component({
  name: "HomeImpressionsCard",
  restore: false,
  props: HomeImpressionsCardProps,
  model: Schema.Struct({
    range: HomeRangeSchema,
    hoveredSlice: Schema.NullOr(Schema.String),
    hoveredSegment: Schema.NullOr(Schema.String),
  }),
  message: HomeImpressionsCardMsg,
  queries: {
    days: {
      query: AnalyticsUI.Days,
      args: ({ props, model }) => ({ input: utcDayRangeFor(props.anchorMs, model.range) }),
      restore: false,
    },
  },
}).make({
  init: () => ({
    range: "7d" as const,
    hoveredSlice: null,
    hoveredSegment: null,
  }),
  update: {
    SelectedRange: ($, { range }) =>
      $.model.range === range
        ? $.model
        : $.evolve({ range, hoveredSlice: null, hoveredSegment: null }),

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
    const loading = AsyncResult.isInitial(h.queries.days);
    const rows: ReadonlyArray<SocialAccountDayRow> =
      Option.getOrUndefined(AsyncResult.value(h.queries.days))?.days ?? [];
    const series = buildImpressionsSeries(rows);

    const ranges: ReadonlyArray<{ readonly id: HomeRange; readonly label: string }> = [
      { id: "7d", label: t("home.impressions.range7d") },
      { id: "30d", label: t("home.impressions.range30d") },
      { id: "90d", label: t("home.impressions.range90d") },
    ];

    const postsNote = (() => {
      if (h.props.postsCount <= 0) {
        return null;
      }
      if (h.props.postsCount === 1) {
        return t("home.impressions.acrossOnePost");
      }
      return t("home.impressions.acrossPosts", { count: h.props.postsCount });
    })();

    const chartBody = (() => {
      if (loading) {
        return h.div
          .key("home-impressions-loading")
          .attr("aria-hidden", "true")
          .class("flex h-[173px] items-end justify-around gap-3 px-4 pt-6 pb-8")
          .children(
            h.span.class("h-8 w-4 animate-pulse rounded-xs bg-surface-control/60"),
            h.span.class("h-12 w-4 animate-pulse rounded-xs bg-surface-control/60"),
            h.span.class("h-10 w-4 animate-pulse rounded-xs bg-surface-control/60"),
            h.span.class("h-16 w-4 animate-pulse rounded-xs bg-surface-control/60"),
            h.span.class("h-14 w-4 animate-pulse rounded-xs bg-surface-control/60"),
            h.span.class("h-20 w-4 animate-pulse rounded-xs bg-surface-control/60"),
            h.span.class("h-24 w-4 animate-pulse rounded-xs bg-surface-control/60"),
          );
      }
      if (series.hasAnyReported && series.slices.length > 0) {
        return InsightsStackedChart(h, {
          slices: series.slices,
          lineSeries: series.lineSeries,
          chartMode: "line",
          isDateAxis: true,
          compact: true,
          height: 146,
          ariaLabel: t("home.impressions.chartLabel"),
          emptyLabel: t("home.impressions.empty"),
          hoveredSlice: model.hoveredSlice,
          hoveredSegment: model.hoveredSegment,
          selectedSlice: null,
          selectedSegment: null,
          onHover: (sliceKey, segmentKey) =>
            HomeImpressionsCardMsg.Hovered({ sliceKey, segmentKey }),
          onSelect: () => HomeImpressionsCardMsg.OpenedAnalytics(),
        });
      }
      return h.p
        .key("home-impressions-empty")
        .class(
          "m-0 flex h-[173px] items-center justify-center text-center text-xs text-ink-tertiary",
        )
        .children(t("home.impressions.empty"));
    })();

    return h.section
      .attr("aria-label", t("home.impressions.title"))
      .class(
        "flex flex-col overflow-hidden rounded-row border-[0.5px] border-subtle " +
          "bg-surface-subtle shadow-canvas",
      )
      .children(
        h.div.class("flex items-center justify-between gap-2 px-4 pt-3.5 pb-1").children(
          h.a
            .attrs({ href: sectionHref(h.props.workspace, "analytics") })
            .class(
              "inline-flex items-center gap-1.5 text-[13px] font-medium text-ink-primary " +
                "no-underline transition-colors duration-120 hover:text-brand-text",
            )
            .children(
              icon(h, BarChart3, { class: "size-3.5 text-ink-secondary" }),
              t("home.impressions.title"),
            ),
          h.div
            .attrs({ role: "group", "aria-label": t("home.impressions.title") })
            .class("flex items-center gap-0.5")
            .children(
              ...ranges.map((item) => {
                const active = model.range === item.id;
                return h.button
                  .key(`home-range-${item.id}`)
                  .attrs({ type: "button", "aria-pressed": active ? "true" : "false" })
                  .class(
                    active
                      ? "cursor-pointer rounded-[5px] bg-surface-tab-active px-2 py-0.5 text-[11px] " +
                          "font-medium text-ink-primary shadow-pill-ring-active"
                      : "cursor-pointer rounded-[5px] px-2 py-0.5 text-[11px] text-ink-tertiary " +
                          "transition-colors duration-120 hover:text-ink-primary",
                  )
                  .on("click", HomeImpressionsCardMsg.SelectedRange({ range: item.id }))
                  .children(item.label);
              }),
            ),
        ),
        h.div
          .class("flex min-h-[28px] items-baseline gap-2 px-4 pb-1")
          .children(
            h.span
              .class(
                "text-[22px] leading-none font-medium tracking-tight text-ink-primary tabular-nums",
              )
              .children(formatCount(series.totalImpressions)),
            postsNote !== null &&
              h.span.key("home-posts-note").class("text-xs text-ink-tertiary").children(postsNote),
          ),
        h.div.class("px-2 pb-2.5").children(chartBody),
      );
  },
});

const greetingForHour = (hour: number): string => {
  if (hour < 12) {
    return t("home.greeting.morning");
  }
  if (hour < 18) {
    return t("home.greeting.afternoon");
  }
  return t("home.greeting.evening");
};

const firstNameOf = (name: string | null | undefined): string | null => {
  if (name === null || name === undefined) {
    return null;
  }
  const first = name.trim().split(/\s+/u)[0];
  return first !== undefined && first !== "" ? first : null;
};

const greetingTaglines = [
  {
    prefix: "home.greeting.taglinePrefix",
    highlight: "home.greeting.taglineHighlight",
  },
  {
    prefix: "home.greeting.taglineAlt1Prefix",
    highlight: "home.greeting.taglineAlt1Highlight",
  },
  {
    prefix: "home.greeting.taglineAlt2Prefix",
    highlight: "home.greeting.taglineAlt2Highlight",
  },
] as const;

export const selectGreetingTagline = (isNewWorkspace: boolean, anchorMs: number) => {
  if (isNewWorkspace) {
    return greetingTaglines[0];
  }
  const index = Math.floor(anchorMs / 86_400_000) % greetingTaglines.length;
  return greetingTaglines[index] ?? greetingTaglines[0];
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
  DetectedDenial: { tag: DenialTagSchema },
});

const HomeScreenEvents = UiSchema.TaggedEnum({
  WorkspaceRevoked: { workspaceId: WorkspaceId },
});

/**
 * Ultra-Calm Workspace Home Screen (`/:workspace`, Concept E3):
 * - Centered Peal emblem + personalized time-of-day greeting + calm 1-line summary.
 * - Balanced 50/50 bento:
 *   - Left: self-contained Impressions (`7D | 30D | 90D`) trend card + 2×2 clickable
 *     live workspace tiles (`Scheduled`, `Inbox waiting`, `Connected platforms`, `API keys`).
 *   - Right: self-contained `Quickstart` (`HomeIntegrationsPanel`) with unified `1 Connect`
 *     (`MCP | Skill | CLI` + client selector), `2 Prompt` (`Add to agent | Build into app`),
 *     and `3 Explore integrations` (`All 12 clients, SDK & n8n` modal).
 */
export const HomeScreen = Html.component({
  name: "HomeScreen",
  restore: false,
  props: HomeScreenProps,
  model: HomeScreenModel,
  message: HomeScreenMsg,
  events: HomeScreenEvents,
  reads: {
    auth: AuthProvider,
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
    threads: {
      query: InboxUI.Threads,
      args: () => ({ input: {} }),
      restore: false,
    },
    keys: {
      query: AccessUI.Keys,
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
  },
}).make({
  init: () => ({
    anchorMs: DateTime.toEpochMillis(DateTime.nowUnsafe()),
    handledDenial: null,
  }),
  update: {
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
    const postsPage = Option.getOrUndefined(AsyncResult.value(h.queries.posts));
    const posts: ReadonlyArray<PostRow> = postsPage?.items ?? [];
    const rosterSnap = Option.getOrUndefined(AsyncResult.value(h.queries.roster));
    const roster: Readonly<Record<string, RosterEntry>> =
      rosterSnap === undefined
        ? {}
        : Option.getOrElse(rosterSnap.state, () => ({ accounts: {} })).accounts;
    const threadsPage = Option.getOrUndefined(AsyncResult.value(h.queries.threads));
    const unansweredThreads = (threadsPage?.items ?? []).filter((row) => row.unanswered > 0).length;
    const keysSnap = Option.getOrUndefined(AsyncResult.value(h.queries.keys));
    const activeKeys =
      keysSnap === undefined
        ? []
        : Object.values(Option.getOrElse(keysSnap.state, () => ({ keys: {} })).keys).filter(
            (item) => item.revokedAt === null,
          );
    const activeKeyCount = activeKeys.length;
    const activeKeyStart = activeKeys[0]?.start ?? null;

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

    const rosterEntries = Object.values(roster);
    const totalPlatforms = rosterEntries.length;
    const reconnectCount = rosterEntries.filter((entry) => entry.reconnectNeeded).length;
    const healthyPlatforms = totalPlatforms - reconnectCount;

    const localHour = DateTime.toParts(DateTime.makeZonedUnsafe(model.anchorMs)).hour;
    const baseGreeting = greetingForHour(localHour);
    const firstName = firstNameOf(h.reads.auth.user?.name);
    const greetingHeading =
      firstName === null
        ? baseGreeting
        : t("home.greeting.named", { greeting: baseGreeting, name: firstName });
    const isNewWorkspace = posts.length === 0 || totalPlatforms === 0;
    const activeTagline = selectGreetingTagline(isNewWorkspace, model.anchorMs);

    const draftsText =
      draftCount === 1 ? t("home.tile.draftOne") : t("home.tile.drafts", { count: draftCount });

    const inboxSubtitle = (() => {
      if (unansweredThreads === 0) {
        return h.reads.inboxUnread === true
          ? t("home.tile.unreadThreadOne")
          : t("home.tile.inboxClear");
      }
      return unansweredThreads === 1
        ? t("home.tile.unreadThreadOne")
        : t("home.tile.unreadThreads");
    })();

    const platformDots =
      totalPlatforms === 0
        ? [0, 1, 2, 3, 4].map((idx) =>
            h.span.key(`home-pdot-empty-${idx}`).class("size-1.5 rounded-full bg-surface-control"),
          )
        : rosterEntries
            .slice(0, 10)
            .map((entry, idx) =>
              h.span
                .key(`home-pdot-${idx}`)
                .class(
                  entry.reconnectNeeded
                    ? "size-1.5 rounded-full bg-warning"
                    : "size-1.5 rounded-full bg-brand",
                ),
            );

    const tileClass =
      "group flex flex-col justify-between rounded-row border-[0.5px] border-subtle " +
      "bg-surface-subtle p-4 no-underline shadow-canvas transition-colors duration-120 " +
      "hover:border-control hover:bg-surface-active/40";

    return h.div.class("flex min-h-0 flex-1 flex-col overflow-hidden").children(
      CollectionHeader(h, {
        title: t("home.title"),
      }),
      h.div
        .class(
          "min-h-0 flex-1 overflow-y-auto px-4 pt-7 pb-[calc(5.5rem+env(safe-area-inset-bottom))] " +
            "tablet:px-6 tablet:pt-12 tablet:pb-10",
        )
        .children(
          h.div.class("mx-auto flex w-full max-w-[860px] flex-col gap-7").children(
            // Centered pixelated Peal cube + personalized greeting + shimmering tagline
            h.header
              .class("relative z-10 flex flex-col items-center gap-1.5 text-center")
              .children(
                PealPixelMark(h),
                h.h2
                  .class("m-0 mt-1 text-2xl font-medium tracking-tight text-ink-primary")
                  .children(greetingHeading),
                h.p
                  .class("m-0 text-[13px] text-ink-tertiary")
                  .children(
                    t(activeTagline.prefix),
                    h.span
                      .class("peal-text-shimmer-brand font-medium")
                      .children(t(activeTagline.highlight)),
                  ),
              ),
            // Balanced 50/50 Bento
            h.div.class("grid grid-cols-1 items-stretch gap-4 desktop:grid-cols-2").children(
              // Left 50%: Impressions chart + 2×2 live workspace tiles
              h.div.class("flex min-w-0 flex-col gap-3").children(
                HomeImpressionsCard(h, {
                  key: "home-impressions-card",
                  props: {
                    workspace: h.props.workspace,
                    anchorMs: model.anchorMs,
                    postsCount: posts.length,
                  },
                }),
                h.div.class("grid grid-cols-2 gap-3").children(
                  // 1. Scheduled tile
                  h.a
                    .attrs({ href: `/${h.props.workspace}/posts?view=scheduled` })
                    .class(tileClass)
                    .children(
                      h.div
                        .class(
                          "flex items-center justify-between gap-2 text-[11.5px] text-ink-tertiary",
                        )
                        .children(
                          h.span.children(t("home.tile.scheduled")),
                          icon(h, ArrowUpRight, {
                            class:
                              "size-3 shrink-0 transition-[translate] duration-120 group-hover:translate-x-0.5 group-hover:-translate-y-0.5",
                          }),
                        ),
                      h.div
                        .class(
                          "mt-2 text-[22px] leading-none font-medium text-ink-primary tabular-nums",
                        )
                        .children(String(scheduledCount)),
                      h.div
                        .class(
                          "mt-2 flex flex-wrap items-center gap-1 text-[11.5px] text-ink-tertiary",
                        )
                        .children(
                          h.span.children(draftsText),
                          failedCount > 0 &&
                            h.span
                              .key("home-tile-failed")
                              .class("text-danger-text")
                              .children(`· ${t("home.tile.failed", { count: failedCount })}`),
                        ),
                    ),
                  // 2. Inbox waiting tile
                  h.a
                    .attrs({ href: sectionHref(h.props.workspace, "inbox") })
                    .class(tileClass)
                    .children(
                      h.div
                        .class(
                          "flex items-center justify-between gap-2 text-[11.5px] text-ink-tertiary",
                        )
                        .children(
                          h.span.children(t("home.tile.inbox")),
                          icon(h, ArrowUpRight, {
                            class:
                              "size-3 shrink-0 transition-[translate] duration-120 group-hover:translate-x-0.5 group-hover:-translate-y-0.5",
                          }),
                        ),
                      h.div
                        .class(
                          "mt-2 text-[22px] leading-none font-medium text-ink-primary tabular-nums",
                        )
                        .children(String(unansweredThreads)),
                      h.div.class("mt-2 text-[11.5px] text-ink-tertiary").children(inboxSubtitle),
                    ),
                  // 3. Connected platforms tile
                  h.a
                    .attrs({ href: sectionHref(h.props.workspace, "channels") })
                    .class(tileClass)
                    .children(
                      h.div
                        .class(
                          "flex items-center justify-between gap-2 text-[11.5px] text-ink-tertiary",
                        )
                        .children(
                          h.span.children(t("home.tile.platforms")),
                          icon(h, ArrowUpRight, {
                            class:
                              "size-3 shrink-0 transition-[translate] duration-120 group-hover:translate-x-0.5 group-hover:-translate-y-0.5",
                          }),
                        ),
                      h.div
                        .class("mt-2 flex items-baseline gap-1.5")
                        .children(
                          h.span
                            .class(
                              "text-[20px] leading-none font-medium text-ink-primary tabular-nums",
                            )
                            .children(String(healthyPlatforms)),
                          h.span
                            .class("text-xs text-ink-tertiary")
                            .children(
                              totalPlatforms === 0
                                ? t("home.tile.platformsNone")
                                : t("home.tile.platformsHealthy", { total: totalPlatforms }),
                            ),
                        ),
                      h.div.class("mt-2.5 flex items-center gap-1.5").children(
                        h.div
                          .attr("aria-hidden", "true")
                          .class("flex items-center gap-1")
                          .children(...platformDots),
                        reconnectCount > 0 &&
                          h.span
                            .key("home-tile-reconnect")
                            .class("ml-1 text-[11px] font-medium text-warning-text")
                            .children(t("home.tile.platformsReconnect", { count: reconnectCount })),
                      ),
                    ),
                  // 4. API keys tile
                  h.a
                    .attrs({ href: `/${h.props.workspace}/settings?view=api` })
                    .class(tileClass)
                    .children(
                      h.div
                        .class(
                          "flex items-center justify-between gap-2 text-[11.5px] text-ink-tertiary",
                        )
                        .children(
                          h.span.children(t("home.tile.apiKeys")),
                          icon(h, ArrowUpRight, {
                            class:
                              "size-3 shrink-0 transition-[translate] duration-120 group-hover:translate-x-0.5 group-hover:-translate-y-0.5",
                          }),
                        ),
                      h.div
                        .class("mt-2 flex items-center gap-2")
                        .children(
                          icon(h, KeyRound, { class: "size-3.5 shrink-0 text-brand-text" }),
                          h.span
                            .class(
                              "text-[17px] leading-none font-medium text-ink-primary tabular-nums",
                            )
                            .children(
                              activeKeyCount > 0
                                ? t("home.tile.apiKeysActive", { count: activeKeyCount })
                                : t("home.tile.apiKeysEmpty"),
                            ),
                        ),
                      h.div
                        .class("mt-2 text-[11.5px] text-ink-tertiary")
                        .children(t("home.tile.apiKeysHint")),
                    ),
                ),
              ),
              // Right 50%: self-contained Quickstart card
              HomeIntegrationsPanel(h, {
                key: "home-integrations-panel",
                props: {
                  workspace: h.props.workspace,
                  workspaceId: h.props.workspaceId,
                  activeKeyStart,
                },
              }),
            ),
          ),
        ),
    );
  },
});
