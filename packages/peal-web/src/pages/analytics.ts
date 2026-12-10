import { DateTime, Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Download, ExternalLink, MoreHorizontal, Plus, RotateCcw } from "lucide";
import { minimumPosts, minimumPostsPerHour } from "peal-domain-analytics/SocialAccount/BestTimes";
import { TimeZone } from "peal-domain-analytics/TimeZone";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { platformMark } from "peal-ui/effect/brand-mark";
import { uiBarChart, uiLineChart } from "peal-ui/effect/chart";
import {
  emptyAnalyticsIllustration,
  emptyChannelsIllustration,
  emptyPostsIllustration,
  emptySearchIllustration,
} from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import { uiDialog, uiDrawer, uiDropdownMenu, uiPopover } from "peal-ui/effect/overlays";
import {
  uiAlert,
  uiBadge,
  uiButton,
  uiCard,
  uiEmptyState,
  uiInput,
  uiLinkButton,
  uiMetricTile,
  uiNativeSelect,
  uiSkeleton,
  uiTable,
  uiTableBody,
  uiTableCell,
  uiTableHead,
  uiTableHeader,
  uiTableRow,
  uiToggleGroup,
} from "peal-ui/effect/primitives";
import { uiViewBar } from "peal-ui/effect/workspace/view-bar";
import { exportUrl } from "#analytics/atoms.ts";
import type { ExportFormat } from "#analytics/atoms.ts";
import { channelSeriesOf, dashboardOf } from "#analytics/dashboard.ts";
import { DownloadExportCommand, ExportOutcomeSchema } from "#analytics/export-download.ts";
import type { ExportOutcome } from "#analytics/export-download.ts";
import {
  dayDate,
  daysBetween,
  dayUtc,
  defaultRange,
  engagementKeys,
  engagementOf,
  rangeEnding,
  ranges,
  RangeSchema,
  summaryTimeZone,
  trendOf,
} from "#analytics/report.ts";
import type { Trend } from "#analytics/report.ts";
import type { AnalyticsDashboard, BestTimes, TopPost } from "#analytics/shapes.ts";
import {
  addWidget,
  bestTimesDays,
  boardColumns,
  BoardSchema,
  channelFigures,
  channelOf,
  defaultBoard,
  duplicateWidget,
  heightOf,
  kinds,
  matches,
  maxHeight,
  maxTitleLength,
  moveWidget,
  periodOf,
  periodRange,
  PeriodSchema,
  removeWidget,
  renameWidget,
  resizeWidget,
  setChannel,
  setPeriod,
  sizeFor,
  sumOf,
  widgetKinds,
  WidgetKindSchema,
  widthOf,
  workspaceFigures,
} from "#analytics/widgets.ts";
import type {
  Board,
  Figures,
  Period,
  Widget,
  WidgetKind,
  WidgetSection,
} from "#analytics/widgets.ts";
import { AnalyticsUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { CurrentCalendarDayQuery, ShowToastCommand } from "#app-context.ts";
import {
  LoadAnalyticsWidgetsCommand,
  SaveAnalyticsWidgetsCommand,
} from "#browser/storage-commands.ts";
import { channelTitle } from "#channels/channel-name.ts";
import { createTranslator } from "#i18n/translator.ts";
import type { Translator } from "#i18n/translator.ts";
import type { CalendarDate } from "#posts/zoned-time.ts";
import { localizePath } from "#routes.ts";

// ---------------------------------------------------------------------------
// Shared Schemas & Formatting Helpers (STRICT: organic social metrics only)
// ---------------------------------------------------------------------------

const LocaleSchema = Schema.Literals(["en", "fr"]);
const ExportFormatSchema = Schema.Literals(["csv", "ndjson"]);
const ExportKindSchema = Schema.Literals(["posts", "days"]);

const ChannelOptionSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  platform: Schema.String,
});

type ChannelOption = typeof ChannelOptionSchema.Type;

const widgetSections: readonly WidgetSection[] = ["suggested", "audience", "posts", "files"];

const decodeTimeZone = Schema.decodeUnknownOption(TimeZone);

const resolvedBrowserTimeZone = (): string => {
  try {
    return summaryTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  } catch {
    return "UTC";
  }
};

const safeTimeZone = (zone: string): TimeZone =>
  decodeTimeZone(zone).pipe(Option.getOrElse(() => TimeZone.make("UTC")));

const calendarDateFrom = (day: CalendarDay): CalendarDate => {
  const { day: d, month, year } = DateTime.toPartsUtc(dayUtc(day));

  return { day: d, month, year };
};

const spanClassFor = (widget: Widget): string => {
  const width = widthOf(widget);
  const height = heightOf(widget);
  const widthClass =
    width === 4
      ? "md:col-span-2 xl:col-span-4"
      : width === 3
        ? "md:col-span-2 xl:col-span-3"
        : width === 2
          ? "md:col-span-2 xl:col-span-2"
          : "";

  return height === 2 ? `${widthClass} xl:row-span-2`.trim() : widthClass;
};

const formatTrend = (
  trend: Trend | null,
  previousKept: boolean,
  tr: Translator,
): { readonly text: string | undefined; readonly tone: "destructive" | "neutral" | "success" } => {
  if (!previousKept || trend === null) {
    return { text: undefined, tone: "neutral" };
  }

  if (trend.change === 0) {
    return { text: tr.t("Analytics.trend.same"), tone: "neutral" };
  }

  const share =
    trend.share === null
      ? ""
      : tr.number(Math.abs(trend.share), { maximumFractionDigits: 0, style: "percent" });
  const shared = trend.share === null ? "no" : "yes";
  const count = tr.number(Math.abs(trend.change));

  if (trend.change > 0) {
    return {
      text: tr.t("Analytics.trend.more", { count, share, shared }),
      tone: "success",
    };
  }

  return {
    text: tr.t("Analytics.trend.fewer", { count, share, shared }),
    tone: "destructive",
  };
};

const formatGained = (
  gained: number | null,
  range: "current" | "previous",
  tr: Translator,
): string | undefined => {
  if (gained === null) {
    return undefined;
  }

  const change = gained > 0 ? "more" : gained < 0 ? "fewer" : "same";

  return tr.t("Analytics.accounts.gained", {
    change,
    count: tr.number(Math.abs(gained)),
    range,
  });
};

const exportErrorText = (outcome: ExportOutcome, tr: Translator): string | null => {
  switch (outcome) {
    case "File": {
      return null;
    }

    case "Refused": {
      return tr.t("Analytics.export.refused");
    }

    case "SignedOut": {
      return tr.t("Analytics.export.signedOut");
    }

    case "TwoStepRequired": {
      return tr.t("Analytics.export.twoStepRequired");
    }

    case "Failed": {
      return tr.t("Analytics.export.failed");
    }
  }
};

const widgetHeading = (widget: Widget, tr: Translator): string =>
  widget.title ?? tr.t("Analytics.widgets.name", { kind: widget.kind });

const nextWidgetId = (board: Board, prefix: string, seq: number): string => {
  const taken = new Set(board.widgets.map((w) => w.id));
  let candidate = `${prefix}-${String(seq)}`;
  let offset = 1;

  while (taken.has(candidate)) {
    candidate = `${prefix}-${String(seq + offset)}`;
    offset += 1;
  }

  return candidate;
};

// ---------------------------------------------------------------------------
// 1. Export Controls Component (CSV & NDJSON via DownloadExportCommand)
// ---------------------------------------------------------------------------

const ExportControlsMsg = UiSchema.TaggedEnum({
  ChangedFormat: { format: ExportFormatSchema },
  ClickedDownload: { kind: ExportKindSchema },
  FinishedDownload: { kind: ExportKindSchema, outcome: ExportOutcomeSchema },
});

const ExportControls = Html.component({
  message: ExportControlsMsg,
  model: Schema.Struct({
    downloading: Schema.NullOr(ExportKindSchema),
    error: Schema.NullOr(ExportOutcomeSchema),
    format: ExportFormatSchema,
  }),
  name: "AnalyticsExportControls",
  props: Schema.Struct({
    compact: Schema.Boolean,
    from: Schema.String,
    locale: LocaleSchema,
    to: Schema.String,
    workspaceId: Schema.String,
  }),
}).make({
  init: () => ({
    downloading: null,
    error: null,
    format: "csv" as const,
  }),
  update: {
    ChangedFormat: ($, { format }) => $.evolve({ error: null, format }),
    ClickedDownload: ($, { kind }) => {
      if ($.model.downloading !== null) {
        return $.model;
      }

      const format: ExportFormat = $.model.format;
      const ext = format === "ndjson" ? "ndjson" : "csv";
      const url = exportUrl(kind, { from: $.props.from, to: $.props.to }, format);
      const fallbackName = `peal-analytics-${kind}-${$.props.from}-to-${$.props.to}.${ext}`;

      return $.evolve({ downloading: kind, error: null }).run(
        DownloadExportCommand.make({
          fallbackName,
          url,
          workspaceId: $.props.workspaceId,
        }).pipe(Command.map((outcome) => ExportControlsMsg.FinishedDownload({ kind, outcome }))),
      );
    },
    FinishedDownload: ($, { outcome }) =>
      $.evolve({
        downloading: null,
        error: outcome === "File" ? null : outcome,
      }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const errorMsg = model.error === null ? null : exportErrorText(model.error, tr);

    return h.div.class("flex min-w-0 flex-col gap-3").children(
      !h.props.compact &&
        h.p.class("text-xs text-ink-tertiary").children(tr.t("Analytics.export.description")),
      h.div.class("flex flex-wrap items-center justify-between gap-2").children(
        h.span
          .class("text-xs font-medium text-ink-tertiary")
          .children(tr.t("Analytics.export.format")),
        uiToggleGroup(h, {
          ariaLabel: tr.t("Analytics.export.format"),
          items: [
            { label: tr.t("Analytics.export.csv"), value: "csv" },
            { label: tr.t("Analytics.export.ndjson"), value: "ndjson" },
          ],
          key: `export-format-${h.props.compact ? "quick" : "widget"}`,
          onChange: (values) =>
            ExportControlsMsg.ChangedFormat({
              format: values[0] === "ndjson" ? "ndjson" : "csv",
            }),
          value: [model.format],
          variant: "pill",
        }),
      ),
      h.div.class("flex flex-wrap gap-2").children(
        uiButton(h, {
          disabled: model.downloading !== null,
          onPress: ExportControlsMsg.ClickedDownload({ kind: "posts" }),
          size: "xs",
          variant: "outline",
        }).children(
          icon(h, Download, "size-3.5"),
          model.downloading === "posts"
            ? tr.t("Analytics.export.downloading")
            : `${tr.t("Analytics.export.posts")} (${model.format.toUpperCase()})`,
        ),
        uiButton(h, {
          disabled: model.downloading !== null,
          onPress: ExportControlsMsg.ClickedDownload({ kind: "days" }),
          size: "xs",
          variant: "outline",
        }).children(
          icon(h, Download, "size-3.5"),
          model.downloading === "days"
            ? tr.t("Analytics.export.downloading")
            : `${tr.t("Analytics.export.accounts")} (${model.format.toUpperCase()})`,
        ),
      ),
      errorMsg !== null &&
        uiAlert(h, {
          description: errorMsg,
          variant: "destructive",
        }),
    );
  },
});

// ---------------------------------------------------------------------------
// 2. Best Posting Times Widget Body (AnalyticsUI.BestTimes + shapes.BestTimes)
// ---------------------------------------------------------------------------

const BestTimesWidgetMsg = UiSchema.TaggedEnum({
  ClickedRetry: {},
});

const retryBestTimesCmd = Command.make("Analytics/BestTimes/Retry", {}, () =>
  AnalyticsUI.BestTimes.invalidate(),
);

const BestTimesWidgetBody = Html.component({
  message: BestTimesWidgetMsg,
  model: Schema.Struct({}),
  name: "AnalyticsBestTimesWidgetBody",
  props: Schema.Struct({
    channelId: Schema.NullOr(Schema.String),
    from: Schema.String,
    locale: LocaleSchema,
    period: PeriodSchema,
    timeZone: Schema.String,
    to: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    bestTimes: {
      args: ({ props }) =>
        props.channelId === null
          ? undefined
          : {
              input: {
                days: bestTimesDays(props.period),
                socialAccountId: SocialAccountId.make(props.channelId),
                timeZone: safeTimeZone(props.timeZone),
              },
            },
      query: AnalyticsUI.BestTimes,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedRetry: ($) => $.run(retryBestTimesCmd.make().pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale, { timeZone: h.props.timeZone });

    if (h.props.channelId === null) {
      return uiEmptyState(h, {
        illustration: emptyChannelsIllustration(h, { className: "h-20 w-22.5" }),
        title: tr.t("Analytics.widgets.noChannel"),
      });
    }

    const channelId = h.props.channelId;
    const failure = readFailureOf(h.queries.bestTimes);

    return Option.match(AsyncResult.value(h.queries.bestTimes), {
      onNone: () =>
        AsyncResult.isFailure(h.queries.bestTimes)
          ? readFailureAlert(h, failure, {
              fallbackKey: "Analytics.bestTimes.loadFailed",
              locale: h.props.locale,
              onRetry: BestTimesWidgetMsg.ClickedRetry(),
              tr,
              workspaceId: h.props.workspaceId,
            })
          : h.div
              .class("flex flex-col gap-2")
              .children(uiSkeleton(h, "h-8 w-full"), uiSkeleton(h, "h-28 w-full")),
      onSome: (raw) => {
        const reading: BestTimes = {
          best: raw.best,
          buckets: raw.hours,
          channelId,
          enough: raw.enough,
          minimumPosts,
          minimumPostsPerHour,
          posts: raw.posts,
        };

        const bestKeys = new Set(
          reading.best.map((slot) => `${slot.weekday}:${String(slot.hour)}`),
        );

        return h.div.class("flex min-w-0 flex-col gap-3").children(
          AsyncResult.isFailure(h.queries.bestTimes) &&
            readFailureAlert(h, failure, {
              fallbackKey: "Analytics.bestTimes.loadFailed",
              locale: h.props.locale,
              onRetry: BestTimesWidgetMsg.ClickedRetry(),
              tr,
              workspaceId: h.props.workspaceId,
            }),
          h.p.class("text-xs text-ink-tertiary").children(tr.t("Analytics.bestTimes.description")),
          !reading.enough
            ? uiAlert(h, {
                description: tr.t("Analytics.bestTimes.notEnough", {
                  minimum: reading.minimumPosts,
                  posts: reading.posts,
                }),
                variant: "default",
              })
            : reading.best.length === 0
              ? uiAlert(h, {
                  description: tr.t("Analytics.bestTimes.none", {
                    minimum: reading.minimumPostsPerHour,
                  }),
                  variant: "default",
                })
              : h.div.class("flex flex-col gap-1.5").children(
                  h.span
                    .class("text-xs font-medium text-ink-tertiary")
                    .children(tr.t("Analytics.bestTimes.best")),
                  h.div.class("flex flex-wrap gap-1.5").children(
                    ...reading.best.map((slot) =>
                      uiBadge(
                        h,
                        `${tr.t("Analytics.bestTimes.slot", {
                          hour: slot.hour,
                          weekday: slot.weekday,
                        })} · ${slot.median === null ? "—" : tr.number(slot.median)}`,
                        "brand",
                      ).key(`${slot.weekday}-${String(slot.hour)}`),
                    ),
                  ),
                ),
          reading.buckets.length > 0 &&
            uiTable(
              h,
              { className: "text-xs" },
              uiTableHeader(
                h,
                uiTableRow(
                  h,
                  undefined,
                  uiTableHead(h, undefined, tr.t("Analytics.bestTimes.hour")),
                  uiTableHead(h, "text-right", tr.t("Analytics.bestTimes.posts")),
                  uiTableHead(h, "text-right", tr.t("Analytics.bestTimes.median")),
                ),
              ),
              uiTableBody(
                h,
                ...reading.buckets.slice(0, 12).map((slot) => {
                  const isBest = bestKeys.has(`${slot.weekday}:${String(slot.hour)}`);

                  return uiTableRow(
                    h,
                    undefined,
                    uiTableCell(
                      h,
                      "font-medium text-foreground",
                      h.span
                        .class("inline-flex items-center gap-1.5")
                        .children(
                          `${tr.t("Analytics.bestTimes.weekday", { weekday: slot.weekday })} ${String(slot.hour).padStart(2, "0")}:00`,
                          isBest && uiBadge(h, tr.t("Analytics.bestTimes.bestMark"), "brand"),
                        ),
                    ),
                    uiTableCell(h, "text-right font-mono tabular-nums", tr.number(slot.posts)),
                    uiTableCell(
                      h,
                      "text-right font-mono tabular-nums",
                      slot.median === null ? "—" : tr.number(slot.median),
                    ),
                  ).key(`${slot.weekday}-${String(slot.hour)}`);
                }),
              ),
            ),
          h.p.class("text-xs text-ink-tertiary").children(
            tr.t("Analytics.bestTimes.footnote", {
              from: h.props.from,
              recent: 0,
              to: h.props.to,
            }),
          ),
        );
      },
    });
  },
});

// ---------------------------------------------------------------------------
// 3. Dashboard / Metric / Series / Table Widget Body
// ---------------------------------------------------------------------------

const DashboardWidgetMsg = UiSchema.TaggedEnum({
  ChangedActivityMode: { mode: Schema.Literals(["chart", "table"]) },
  ClickedRetry: {},
});

const retryDashboardCmd = Command.make("Analytics/Dashboard/Retry", {}, () =>
  AnalyticsUI.Comparison.invalidate().pipe(
    Effect.andThen(AnalyticsUI.Days.invalidate()),
    Effect.andThen(AnalyticsUI.Posts.invalidate()),
    Effect.andThen(AnalyticsUI.Engagement.invalidate()),
    Effect.andThen(AnalyticsUI.SocialAccountSnapshots.invalidate()),
  ),
);

const renderMetricCard = <Msg>(
  h: Html.H<Msg>,
  tr: Translator,
  options: {
    readonly caption?: string;
    readonly current: number | null;
    readonly label: string;
    readonly previous: number | null;
    readonly previousKept: boolean;
  },
) => {
  const trend = formatTrend(trendOf(options.current, options.previous), options.previousKept, tr);

  return uiMetricTile(h, {
    ...(options.caption !== undefined ? { caption: options.caption } : {}),
    ...(trend.text !== undefined ? { delta: trend.text } : {}),
    label: options.label,
    tone: trend.tone,
    value: options.current === null ? "—" : tr.number(options.current),
  });
};

const renderTopPosts = <Msg>(
  h: Html.H<Msg>,
  dashboard: AnalyticsDashboard,
  channelsById: ReadonlyMap<string, ChannelOption>,
  locale: "en" | "fr",
  workspaceId: string,
  tr: Translator,
) => {
  if (dashboard.topPosts.length === 0) {
    return uiEmptyState(h, {
      illustration: emptyPostsIllustration(h, { className: "h-20 w-22.5" }),
      title: tr.t("Analytics.top.empty"),
    });
  }

  return h.div.class("flex min-w-0 flex-col gap-2").children(
    ...dashboard.topPosts.slice(0, 6).map((post: TopPost) => {
      const channel = channelsById.get(post.channelId);
      const interactionCount = engagementOf(post.metrics);
      const publishedLabel = tr.dateTime(DateTime.toDateUtc(post.publishedAt), {
        dateStyle: "medium",
      });
      const detailHref =
        post.postId === null ? null : localizePath(`/${workspaceId}/posts/${post.postId}`, locale);

      return h.div
        .key(post.targetId)
        .class("hairline rounded-card flex flex-col gap-1.5 bg-surface-2/40 px-3 py-2.5")
        .children(
          h.div
            .class("flex flex-wrap items-center justify-between gap-2")
            .children(
              h.span
                .class(
                  "inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground",
                )
                .children(
                  channel !== undefined && platformMark(h, channel.platform, "size-3.5 shrink-0"),
                  h.span
                    .class("truncate")
                    .children(channel?.label ?? tr.t("Analytics.widgets.channelGone")),
                ),
              h.span
                .class("font-mono text-xs tabular-nums text-ink-tertiary")
                .children(tr.t("Analytics.top.publishedAt", { at: publishedLabel })),
            ),
          h.div.class("flex flex-wrap items-center justify-between gap-2").children(
            h.div
              .class("flex flex-wrap items-center gap-1.5")
              .children(
                uiBadge(
                  h,
                  tr.t("Analytics.top.engagement", { count: interactionCount }),
                  "secondary",
                ),
                h.span
                  .class("font-mono text-xs tabular-nums text-ink-tertiary")
                  .children(
                    `${tr.t("Analytics.metric", { metric: "likes" })}: ${tr.number(post.metrics.likes)} · ${tr.t("Analytics.metric", { metric: "replies" })}: ${tr.number(post.metrics.replies)} · ${tr.t("Analytics.metric", { metric: "reposts" })}: ${tr.number(post.metrics.reposts)}`,
                  ),
              ),
            h.div.class("flex items-center gap-1.5").children(
              detailHref !== null &&
                uiLinkButton(h, {
                  href: detailHref,
                  size: "xs",
                  variant: "ghost",
                }).children(tr.t("Analytics.top.open")),
              post.permalink !== null &&
                uiLinkButton(h, {
                  href: post.permalink,
                  rel: "noopener noreferrer",
                  size: "xs",
                  target: "_blank",
                  variant: "ghost",
                }).children(
                  icon(h, ExternalLink, "size-3"),
                  tr.t("Analytics.top.view", { platform: channel?.platform ?? "other" }),
                ),
            ),
          ),
        );
    }),
  );
};

const renderComparison = <Msg>(h: Html.H<Msg>, dashboard: AnalyticsDashboard, tr: Translator) => {
  const days = daysBetween(dashboard.from, dashboard.to);
  const rows: readonly {
    readonly key: string;
    readonly current: number | null;
    readonly previous: number | null;
  }[] = [
    { current: dashboard.totals.posts, key: "posts", previous: dashboard.previousTotals.posts },
    {
      current: dashboard.totals.engagement,
      key: "engagement",
      previous: dashboard.previousTotals.engagement,
    },
    { current: dashboard.totals.likes, key: "likes", previous: dashboard.previousTotals.likes },
    {
      current: dashboard.totals.replies,
      key: "replies",
      previous: dashboard.previousTotals.replies,
    },
    {
      current: dashboard.totals.reposts,
      key: "reposts",
      previous: dashboard.previousTotals.reposts,
    },
    {
      current: dashboard.totals.impressions,
      key: "impressions",
      previous: dashboard.previousTotals.impressions,
    },
    { current: dashboard.totals.reach, key: "reach", previous: dashboard.previousTotals.reach },
    {
      current: dashboard.followers.current,
      key: "followers",
      previous: dashboard.previousFollowers.current,
    },
  ];

  return h.div.class("flex min-w-0 flex-col gap-3").children(
    h.p.class("text-xs text-ink-tertiary").children(
      tr.t("Analytics.trend.description", {
        from: dashboard.previous.from,
        to: dashboard.previous.to,
      }),
    ),
    !dashboard.previousKept &&
      uiAlert(h, {
        description: tr.t("Analytics.trend.notKept"),
        variant: "default",
      }),
    uiTable(
      h,
      { className: "text-xs" },
      uiTableHeader(
        h,
        uiTableRow(
          h,
          undefined,
          uiTableHead(h, undefined, tr.t("Analytics.trend.title", { days })),
          uiTableHead(h, "text-right", tr.t("Analytics.totals.title")),
          uiTableHead(h, "text-right", tr.t("Analytics.accounts.change")),
        ),
      ),
      uiTableBody(
        h,
        ...rows.map((row) => {
          const formatted = formatTrend(
            trendOf(row.current, row.previous),
            dashboard.previousKept,
            tr,
          );

          return uiTableRow(
            h,
            undefined,
            uiTableCell(
              h,
              "font-medium text-foreground",
              tr.t("Analytics.metric", { metric: row.key }),
            ),
            uiTableCell(
              h,
              "text-right font-mono tabular-nums",
              row.current === null ? "—" : tr.number(row.current),
            ),
            uiTableCell(
              h,
              "text-right font-mono tabular-nums text-ink-tertiary",
              formatted.text ?? tr.t("Analytics.trend.unknown"),
            ),
          ).key(row.key);
        }),
      ),
    ),
  );
};

const renderChannelsTable = <Msg>(
  h: Html.H<Msg>,
  dashboard: AnalyticsDashboard,
  channelsById: ReadonlyMap<string, ChannelOption>,
  tr: Translator,
) => {
  if (dashboard.channels.length === 0) {
    return uiEmptyState(h, {
      illustration: emptyChannelsIllustration(h, { className: "h-20 w-22.5" }),
      title: tr.t("Analytics.page.empty"),
    });
  }

  return uiTable(
    h,
    { className: "text-xs" },
    uiTableHeader(
      h,
      uiTableRow(
        h,
        undefined,
        uiTableHead(h, undefined, tr.t("Analytics.totals.channel")),
        uiTableHead(h, "text-right", tr.t("Analytics.metric", { metric: "posts" })),
        uiTableHead(h, "text-right", tr.t("Analytics.metric", { metric: "followers" })),
        uiTableHead(h, "text-right", tr.t("Analytics.metric", { metric: "engagement" })),
        uiTableHead(h, "text-right", tr.t("Analytics.metric", { metric: "likes" })),
      ),
    ),
    uiTableBody(
      h,
      ...dashboard.channels.map((ch) => {
        const info = channelsById.get(ch.channelId);
        const platform = ch.platform ?? info?.platform;

        return uiTableRow(
          h,
          undefined,
          uiTableCell(
            h,
            "font-medium text-foreground",
            h.span
              .class("inline-flex items-center gap-2")
              .children(
                platform !== undefined && platformMark(h, platform, "size-3.5 shrink-0"),
                info?.label ?? tr.t("Analytics.widgets.channelGone"),
              ),
          ),
          uiTableCell(h, "text-right font-mono tabular-nums", tr.number(ch.totals.posts)),
          uiTableCell(
            h,
            "text-right font-mono tabular-nums",
            ch.followers.current === null ? "—" : tr.number(ch.followers.current),
          ),
          uiTableCell(h, "text-right font-mono tabular-nums", tr.number(ch.totals.engagement)),
          uiTableCell(h, "text-right font-mono tabular-nums", tr.number(ch.totals.likes)),
        ).key(ch.channelId);
      }),
    ),
  );
};

const renderPlatformsTable = <Msg>(
  h: Html.H<Msg>,
  dashboard: AnalyticsDashboard,
  tr: Translator,
) => {
  if (dashboard.platforms.length === 0) {
    return uiEmptyState(h, {
      illustration: emptyAnalyticsIllustration(h, { className: "h-20 w-22.5" }),
      title: tr.t("Analytics.page.empty"),
    });
  }

  const totalEngagement = dashboard.totals.engagement;

  return uiTable(
    h,
    { className: "text-xs" },
    uiTableHeader(
      h,
      uiTableRow(
        h,
        undefined,
        uiTableHead(h, undefined, tr.t("Platforms.columns.platform")),
        uiTableHead(h, "text-right", tr.t("Analytics.metric", { metric: "posts" })),
        uiTableHead(h, "text-right", tr.t("Analytics.metric", { metric: "followers" })),
        uiTableHead(h, "text-right", tr.t("Analytics.metric", { metric: "engagement" })),
        uiTableHead(h, "text-right", tr.t("Analytics.metric", { metric: "impressions" })),
      ),
    ),
    uiTableBody(
      h,
      ...dashboard.platforms.map((pf) => {
        const share =
          totalEngagement > 0
            ? tr.number(pf.totals.engagement / totalEngagement, {
                maximumFractionDigits: 0,
                style: "percent",
              })
            : null;

        return uiTableRow(
          h,
          undefined,
          uiTableCell(
            h,
            "font-medium text-foreground",
            h.span
              .class("inline-flex items-center gap-2")
              .children(
                platformMark(h, pf.platform, "size-3.5 shrink-0"),
                tr.t("ChannelsPage.platform", { platform: pf.platform }),
              ),
          ),
          uiTableCell(h, "text-right font-mono tabular-nums", tr.number(pf.totals.posts)),
          uiTableCell(
            h,
            "text-right font-mono tabular-nums",
            pf.followers.current === null ? "—" : tr.number(pf.followers.current),
          ),
          uiTableCell(
            h,
            "text-right font-mono tabular-nums",
            share === null
              ? tr.number(pf.totals.engagement)
              : `${tr.number(pf.totals.engagement)} (${share})`,
          ),
          uiTableCell(
            h,
            "text-right font-mono tabular-nums",
            pf.totals.impressions === null ? "—" : tr.number(pf.totals.impressions),
          ),
        ).key(pf.platform);
      }),
    ),
  );
};

const renderActivity = (
  h: Html.H<typeof DashboardWidgetMsg.Type>,
  figures: Figures,
  from: string,
  to: string,
  mode: "chart" | "table",
  tr: Translator,
) => {
  const showQuotes = figures.totals.quotes !== null;
  const activeKeys = engagementKeys.filter((key) => key !== "quotes" || showQuotes);

  return h.div.class("flex min-w-0 flex-col gap-3").children(
    h.div.class("flex flex-wrap items-center justify-between gap-2").children(
      h.p
        .class("text-xs text-ink-tertiary")
        .children(tr.t("Analytics.chart.caption", { from, to })),
      uiToggleGroup(h, {
        ariaLabel: tr.t("Analytics.chart.views"),
        items: [
          { label: tr.t("Analytics.chart.chart"), value: "chart" },
          { label: tr.t("Analytics.chart.table"), value: "table" },
        ],
        key: "activity-mode",
        onChange: (values) =>
          DashboardWidgetMsg.ChangedActivityMode({
            mode: values[0] === "table" ? "table" : "chart",
          }),
        value: [mode],
        variant: "pill",
      }),
    ),
    figures.days.length === 0
      ? uiEmptyState(h, {
          illustration: emptyAnalyticsIllustration(h, { className: "h-20 w-22.5" }),
          title: tr.t("Analytics.widgets.noDays"),
        })
      : mode === "table"
        ? uiTable(
            h,
            { className: "text-xs" },
            uiTableHeader(
              h,
              uiTableRow(
                h,
                undefined,
                uiTableHead(h, undefined, tr.t("Analytics.chart.day")),
                ...activeKeys.map((key) =>
                  uiTableHead(h, "text-right", tr.t("Analytics.metric", { metric: key })).key(key),
                ),
              ),
            ),
            uiTableBody(
              h,
              ...figures.days.map((row) =>
                uiTableRow(
                  h,
                  undefined,
                  uiTableCell(
                    h,
                    "font-mono tabular-nums",
                    tr.dateTime(dayDate(row.date), {
                      day: "numeric",
                      month: "short",
                      timeZone: "UTC",
                    }),
                  ),
                  ...activeKeys.map((key) =>
                    uiTableCell(h, "text-right font-mono tabular-nums", tr.number(row[key])).key(
                      key,
                    ),
                  ),
                ).key(row.date),
              ),
            ),
          )
        : h.div.class("min-w-0 overflow-hidden").children(
            uiBarChart(
              h,
              figures.days.map((row) => ({
                label: row.date.slice(5),
                value: row.engagement,
              })),
              { ariaLabel: tr.t("Analytics.chart.title"), height: 220 },
            ),
          ),
  );
};

const DashboardWidgetBody = Html.component({
  message: DashboardWidgetMsg,
  model: Schema.Struct({
    activityMode: Schema.Literals(["chart", "table"]),
  }),
  name: "AnalyticsDashboardWidgetBody",
  props: Schema.Struct({
    channelId: Schema.NullOr(Schema.String),
    channels: Schema.Array(ChannelOptionSchema),
    from: Schema.String,
    kind: WidgetKindSchema,
    locale: LocaleSchema,
    timeZone: Schema.String,
    to: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    channelHistory: {
      args: ({ props }) =>
        props.channelId === null
          ? undefined
          : {
              input: {
                from: CalendarDay.make(props.from),
                socialAccountId: SocialAccountId.make(props.channelId),
                to: CalendarDay.make(props.to),
              },
            },
      query: AnalyticsUI.SocialAccountSnapshots,
    },
    comparison: {
      args: ({ props }) => ({
        input: {
          from: CalendarDay.make(props.from),
          to: CalendarDay.make(props.to),
        },
      }),
      query: AnalyticsUI.Comparison,
    },
    days: {
      args: ({ props }) => ({
        input: {
          from: CalendarDay.make(props.from),
          to: CalendarDay.make(props.to),
        },
      }),
      query: AnalyticsUI.Days,
    },
    engagement: {
      args: ({ props }) =>
        props.kind === "activity" || props.kind === "engagement"
          ? {
              input: {
                from: CalendarDay.make(props.from),
                to: CalendarDay.make(props.to),
              },
            }
          : undefined,
      query: AnalyticsUI.Engagement,
    },
    posts: {
      args: ({ props }) => ({
        input: {
          from: CalendarDay.make(props.from),
          take: 500,
          to: CalendarDay.make(props.to),
        },
      }),
      query: AnalyticsUI.Posts,
    },
    previousDays: {
      args: ({ queries }) =>
        Option.match(AsyncResult.value(queries.comparison), {
          onNone: () => undefined,
          onSome: (compared) => ({
            input: {
              from: compared.previousRange.from,
              to: compared.previousRange.to,
            },
          }),
        }),
      query: AnalyticsUI.Days,
    },
  },
}).make({
  init: () => ({ activityMode: "chart" as const }),
  update: {
    ChangedActivityMode: ($, { mode }) => $.evolve({ activityMode: mode }),
    ClickedRetry: ($) => $.run(retryDashboardCmd.make().pipe(Command.asNoop)),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale, { timeZone: h.props.timeZone });
    const comparisonVal = AsyncResult.value(h.queries.comparison);
    const daysVal = AsyncResult.value(h.queries.days);
    const previousDaysVal = AsyncResult.value(h.queries.previousDays);
    const postsVal = AsyncResult.value(h.queries.posts);
    const engagementVal = AsyncResult.value(h.queries.engagement);
    const channelHistoryVal = AsyncResult.value(h.queries.channelHistory);

    const failure =
      readFailureOf(h.queries.comparison) ??
      readFailureOf(h.queries.days) ??
      readFailureOf(h.queries.posts);
    const anyFailure =
      AsyncResult.isFailure(h.queries.comparison) ||
      AsyncResult.isFailure(h.queries.days) ||
      AsyncResult.isFailure(h.queries.posts);

    return Option.match(comparisonVal, {
      onNone: () =>
        anyFailure
          ? readFailureAlert(h, failure, {
              fallbackKey: "Analytics.page.loadFailed",
              locale: h.props.locale,
              onRetry: DashboardWidgetMsg.ClickedRetry(),
              tr,
              workspaceId: h.props.workspaceId,
            })
          : h.div
              .class("flex flex-col gap-2")
              .children(uiSkeleton(h, "h-16 w-full"), uiSkeleton(h, "h-24 w-full")),
      onSome: (compared) => {
        const dayRows = Option.match(daysVal, {
          onNone: () => [],
          onSome: (d) => d.days,
        });
        const prevDayRows = Option.match(previousDaysVal, {
          onNone: () => [],
          onSome: (d) => d.days,
        });
        const postRows = Option.match(postsVal, {
          onNone: () => [],
          onSome: (p) => p.posts,
        });
        const engagementRows = Option.match(engagementVal, {
          onNone: () => undefined,
          onSome: (e) => e.days,
        });

        const dashboard = dashboardOf({
          compared,
          days: dayRows,
          ...(engagementRows !== undefined ? { engagement: engagementRows } : {}),
          from: h.props.from,
          posts: postRows,
          previousDays: prevDayRows,
          to: h.props.to,
        });

        const figures: Figures =
          h.props.channelId === null
            ? workspaceFigures(dashboard)
            : Option.match(channelHistoryVal, {
                onNone: () => workspaceFigures(dashboard),
                onSome: (history) => {
                  const series = channelSeriesOf(
                    history,
                    { from: h.props.from, to: h.props.to },
                    postRows,
                  );

                  return channelFigures(dashboard, series).pipe(
                    Option.getOrElse(() => workspaceFigures(dashboard)),
                  );
                },
              });

        const channelsById = new Map(h.props.channels.map((ch) => [ch.id, ch]));
        const spanDays = daysBetween(h.props.from, h.props.to);
        const overCaption = tr.t("Analytics.widgets.overDays", { days: spanDays });

        const renderBody = () => {
          switch (h.props.kind) {
            case "followers": {
              const gainedLabel = formatGained(figures.followers.gained, "current", tr);
              const followerPoints = figures.days.flatMap((d) =>
                d.followers === null ? [] : [{ label: d.date.slice(5), value: d.followers }],
              );

              return h.div.class("flex min-w-0 flex-col gap-3").children(
                renderMetricCard(h, tr, {
                  ...(gainedLabel !== undefined ? { caption: gainedLabel } : {}),
                  current: figures.followers.current,
                  label: tr.t("Analytics.metric", { metric: "followers" }),
                  previous: figures.previousFollowers.current,
                  previousKept: figures.previousKept,
                }),
                followerPoints.length > 1 &&
                  h.div.class("min-w-0 overflow-hidden").children(
                    uiLineChart(h, followerPoints, {
                      ariaLabel: tr.t("Analytics.accounts.title"),
                      height: 110,
                    }),
                  ),
              );
            }

            case "engagement": {
              return h.div.class("flex min-w-0 flex-col gap-3").children(
                renderMetricCard(h, tr, {
                  caption: overCaption,
                  current: figures.totals.engagement,
                  label: tr.t("Analytics.metric", { metric: "engagement" }),
                  previous: figures.previousTotals.engagement,
                  previousKept: figures.previousKept,
                }),
                h.div.class("flex flex-wrap gap-1.5").children(
                  ...engagementKeys.map((key) => {
                    const val = figures.totals[key];

                    return uiBadge(
                      h,
                      `${tr.t("Analytics.metric", { metric: key })}: ${val === null ? "—" : tr.number(val)}`,
                      "outline",
                    ).key(key);
                  }),
                ),
              );
            }

            case "views": {
              const totalViews = sumOf(figures.days, "views");
              const viewPoints = figures.days.map((d) => ({
                label: d.date.slice(5),
                value: d.views ?? 0,
              }));

              return h.div.class("flex min-w-0 flex-col gap-3").children(
                uiMetricTile(h, {
                  caption: overCaption,
                  label: tr.t("Analytics.metric", { metric: "views" }),
                  value: totalViews === null ? "—" : tr.number(totalViews),
                }),
                totalViews !== null &&
                  viewPoints.length > 0 &&
                  h.div.class("min-w-0 overflow-hidden").children(
                    uiBarChart(h, viewPoints, {
                      ariaLabel: tr.t("Analytics.metric", { metric: "views" }),
                      colorIndex: 1,
                      height: 110,
                    }),
                  ),
              );
            }

            case "posts": {
              return h.div.class("flex min-w-0 flex-col gap-3").children(
                renderMetricCard(h, tr, {
                  caption: overCaption,
                  current: figures.totals.posts,
                  label: tr.t("Analytics.metric", { metric: "posts" }),
                  previous: figures.previousTotals.posts,
                  previousKept: figures.previousKept,
                }),
                figures.platforms.length > 0 &&
                  h.div
                    .class("flex flex-wrap gap-1.5")
                    .children(
                      ...figures.platforms.map((pf) =>
                        uiBadge(
                          h,
                          `${tr.t("ChannelsPage.platform", { platform: pf.platform })}: ${tr.number(pf.totals.posts)}`,
                          "secondary",
                        ).key(pf.platform),
                      ),
                    ),
              );
            }

            case "impressions": {
              return h.div.class("flex min-w-0 flex-col gap-2").children(
                renderMetricCard(h, tr, {
                  caption: overCaption,
                  current: figures.totals.impressions,
                  label: tr.t("Analytics.metric", { metric: "impressions" }),
                  previous: figures.previousTotals.impressions,
                  previousKept: figures.previousKept,
                }),
                figures.totals.impressions === null &&
                  figures.totals.posts > 0 &&
                  h.p
                    .class("text-xs text-ink-tertiary")
                    .children(tr.t("Analytics.page.noImpressions")),
              );
            }

            case "reach": {
              const reachValue = figures.totals.reach ?? sumOf(figures.days, "reach");

              return renderMetricCard(h, tr, {
                caption: overCaption,
                current: reachValue,
                label: tr.t("Analytics.metric", { metric: "reach" }),
                previous: figures.previousTotals.reach,
                previousKept: figures.previousKept,
              });
            }

            case "clicks": {
              return renderMetricCard(h, tr, {
                caption: overCaption,
                current: figures.totals.clicks,
                label: tr.t("Analytics.metric", { metric: "clicks" }),
                previous: figures.previousTotals.clicks,
                previousKept: figures.previousKept,
              });
            }

            case "saves": {
              return renderMetricCard(h, tr, {
                caption: overCaption,
                current: figures.totals.saves,
                label: tr.t("Analytics.metric", { metric: "saves" }),
                previous: figures.previousTotals.saves,
                previousKept: figures.previousKept,
              });
            }

            case "activity": {
              return renderActivity(h, figures, h.props.from, h.props.to, model.activityMode, tr);
            }

            case "comparison": {
              return renderComparison(h, dashboard, tr);
            }

            case "topPosts": {
              return renderTopPosts(
                h,
                dashboard,
                channelsById,
                h.props.locale,
                h.props.workspaceId,
                tr,
              );
            }

            case "channels": {
              return renderChannelsTable(h, dashboard, channelsById, tr);
            }

            case "platforms": {
              return renderPlatformsTable(h, dashboard, tr);
            }

            case "bestTimes":
            case "export": {
              return null;
            }
          }
        };

        return h.div.class("flex min-w-0 flex-col gap-3").children(
          anyFailure &&
            readFailureAlert(h, failure, {
              fallbackKey: "Analytics.page.loadFailed",
              locale: h.props.locale,
              onRetry: DashboardWidgetMsg.ClickedRetry(),
              tr,
              workspaceId: h.props.workspaceId,
            }),
          renderBody(),
        );
      },
    });
  },
});

// ---------------------------------------------------------------------------
// 4. Analytics Page (Customizable Widget Board + Persistence + Quick Export)
// ---------------------------------------------------------------------------

const AnalyticsMsg = UiSchema.TaggedEnum({
  AddedWidget: { kind: WidgetKindSchema },
  ChangedQuickExportFormat: { format: ExportFormatSchema },
  ChangedQuickRange: { range: RangeSchema },
  ChangedRenameDraft: { value: Schema.String },
  ChangedWidgetChannel: { channelId: Schema.NullOr(Schema.String), id: Schema.String },
  ChangedWidgetPeriod: { id: Schema.String, period: PeriodSchema },
  ChangedWidgetSearch: { query: Schema.String },
  ClickedQuickExport: { from: Schema.String, kind: ExportKindSchema, to: Schema.String },
  ClickedResetBoard: {},
  ClickedSaveRename: {},
  ClosedAddDrawer: {},
  ClosedExportPopover: {},
  ClosedRenameDialog: {},
  ClosedWidgetMenu: {},
  FinishedQuickExport: { outcome: ExportOutcomeSchema },
  LoadedBoard: { board: BoardSchema },
  OpenedAddDrawer: {},
  OpenedExportPopover: {},
  OpenedWidgetMenu: { id: Schema.String },
  SelectedWidgetAction: { action: Schema.String, id: Schema.String },
});

const persistBoard = (board: Board, userId: string, workspaceId: string) =>
  SaveAnalyticsWidgetsCommand.make({ board, userId, workspaceId }).pipe(Command.asNoop);

const toastCmd = (id: string, title: string) =>
  ShowToastCommand.make({ id, title, type: "success" }).pipe(Command.asNoop);

export const AnalyticsPage = Html.component({
  message: AnalyticsMsg,
  model: Schema.Struct({
    addDrawerOpen: Schema.Boolean,
    board: BoardSchema,
    boardLoaded: Schema.Boolean,
    exportPopoverOpen: Schema.Boolean,
    nextSeq: Schema.Int,
    openMenuWidgetId: Schema.NullOr(Schema.String),
    quickExportDownloading: Schema.NullOr(ExportKindSchema),
    quickExportError: Schema.NullOr(ExportOutcomeSchema),
    quickExportFormat: ExportFormatSchema,
    quickRange: RangeSchema,
    renameDraft: Schema.String,
    renameWidgetId: Schema.NullOr(Schema.String),
    widgetSearch: Schema.String,
  }),
  name: "AnalyticsPage",
  props: Schema.Struct({
    locale: LocaleSchema,
    userId: Schema.String,
    workspaceId: Schema.String,
  }),
  queries: {
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
    today: {
      args: () => ({}),
      query: CurrentCalendarDayQuery,
    },
  },
}).make({
  init: ($) =>
    $.set({
      addDrawerOpen: false,
      board: defaultBoard,
      boardLoaded: false,
      exportPopoverOpen: false,
      nextSeq: 1,
      openMenuWidgetId: null,
      quickExportDownloading: null,
      quickExportError: null,
      quickExportFormat: "csv" as const,
      quickRange: defaultRange,
      renameDraft: "",
      renameWidgetId: null,
      widgetSearch: "",
    }).run(
      LoadAnalyticsWidgetsCommand.make({
        userId: $.props.userId,
        workspaceId: $.props.workspaceId,
      }).pipe(Command.map((board) => AnalyticsMsg.LoadedBoard({ board }))),
    ),
  update: {
    AddedWidget: ($, { kind }) => {
      const tr = createTranslator($.props.locale);
      const id = nextWidgetId($.model.board, kind, $.model.nextSeq);
      const next = addWidget($.model.board, kind, id);
      const name = tr.t("Analytics.widgets.name", { kind });

      return $.evolve({
        board: next,
        nextSeq: $.model.nextSeq + 1,
      }).run(
        persistBoard(next, $.props.userId, $.props.workspaceId),
        toastCmd(`widget-added-${id}`, tr.t("Analytics.widgets.added", { name })),
      );
    },
    ChangedQuickExportFormat: ($, { format }) =>
      $.evolve({ quickExportError: null, quickExportFormat: format }),
    ChangedQuickRange: ($, { range }) => $.evolve({ quickExportError: null, quickRange: range }),
    ChangedRenameDraft: ($, { value }) => $.evolve({ renameDraft: value }),
    ChangedWidgetChannel: ($, { channelId, id }) => {
      const next = setChannel($.model.board, id, channelId);

      return $.evolve({ board: next }).run(persistBoard(next, $.props.userId, $.props.workspaceId));
    },
    ChangedWidgetPeriod: ($, { id, period }) => {
      const next = setPeriod($.model.board, id, period);

      return $.evolve({ board: next }).run(persistBoard(next, $.props.userId, $.props.workspaceId));
    },
    ChangedWidgetSearch: ($, { query }) => $.evolve({ widgetSearch: query }),
    ClickedQuickExport: ($, { from, kind, to }) => {
      if ($.model.quickExportDownloading !== null) {
        return $.model;
      }

      const format: ExportFormat = $.model.quickExportFormat;
      const ext = format === "ndjson" ? "ndjson" : "csv";
      const url = exportUrl(kind, { from, to }, format);
      const fallbackName = `peal-analytics-${kind}-${from}-to-${to}.${ext}`;

      return $.evolve({ quickExportDownloading: kind, quickExportError: null }).run(
        DownloadExportCommand.make({
          fallbackName,
          url,
          workspaceId: $.props.workspaceId,
        }).pipe(Command.map((outcome) => AnalyticsMsg.FinishedQuickExport({ outcome }))),
      );
    },
    ClickedResetBoard: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        board: defaultBoard,
        openMenuWidgetId: null,
      }).run(
        persistBoard(defaultBoard, $.props.userId, $.props.workspaceId),
        toastCmd("analytics-board-reset", tr.t("Analytics.widgets.resetDone")),
      );
    },
    ClickedSaveRename: ($) => {
      const targetId = $.model.renameWidgetId;

      if (targetId === null) {
        return $.model;
      }

      const next = renameWidget($.model.board, targetId, $.model.renameDraft);

      return $.evolve({
        board: next,
        renameDraft: "",
        renameWidgetId: null,
      }).run(persistBoard(next, $.props.userId, $.props.workspaceId));
    },
    ClosedAddDrawer: ($) => $.evolve({ addDrawerOpen: false, widgetSearch: "" }),
    ClosedExportPopover: ($) => $.evolve({ exportPopoverOpen: false }),
    ClosedRenameDialog: ($) => $.evolve({ renameDraft: "", renameWidgetId: null }),
    ClosedWidgetMenu: ($) => $.evolve({ openMenuWidgetId: null }),
    FinishedQuickExport: ($, { outcome }) =>
      $.evolve({
        quickExportDownloading: null,
        quickExportError: outcome === "File" ? null : outcome,
      }),
    LoadedBoard: ($, { board }) => $.evolve({ board, boardLoaded: true }),
    OpenedAddDrawer: ($) =>
      $.evolve({ addDrawerOpen: true, exportPopoverOpen: false, openMenuWidgetId: null }),
    OpenedExportPopover: ($) =>
      $.evolve({ addDrawerOpen: false, exportPopoverOpen: true, openMenuWidgetId: null }),
    OpenedWidgetMenu: ($, { id }) => $.evolve({ openMenuWidgetId: id }),
    SelectedWidgetAction: ($, { action, id }) => {
      const tr = createTranslator($.props.locale);
      const index = $.model.board.widgets.findIndex((w) => w.id === id);
      const target = index >= 0 ? $.model.board.widgets[index] : undefined;

      if (target === undefined) {
        return $.evolve({ openMenuWidgetId: null });
      }

      const name = widgetHeading(target, tr);

      if (action === "move-earlier") {
        const next = moveWidget($.model.board, id, Math.max(0, index - 1));

        return $.evolve({ board: next, openMenuWidgetId: null }).run(
          persistBoard(next, $.props.userId, $.props.workspaceId),
        );
      }

      if (action === "move-later") {
        const next = moveWidget(
          $.model.board,
          id,
          Math.min($.model.board.widgets.length - 1, index + 1),
        );

        return $.evolve({ board: next, openMenuWidgetId: null }).run(
          persistBoard(next, $.props.userId, $.props.workspaceId),
        );
      }

      if (action === "resize-width") {
        const currentWidth = widthOf(target);
        const currentHeight = heightOf(target);
        const minW = kinds[target.kind].minWidth;
        const nextWidth = currentWidth >= boardColumns ? minW : currentWidth + 1;
        const sized = sizeFor(target.kind, nextWidth, currentHeight);
        const next = resizeWidget($.model.board, id, sized.width, sized.height);

        return $.evolve({ board: next, openMenuWidgetId: null }).run(
          persistBoard(next, $.props.userId, $.props.workspaceId),
        );
      }

      if (action === "resize-height") {
        const currentWidth = widthOf(target);
        const currentHeight = heightOf(target);
        const nextHeight = currentHeight >= maxHeight ? 1 : maxHeight;
        const sized = sizeFor(target.kind, currentWidth, nextHeight);
        const next = resizeWidget($.model.board, id, sized.width, sized.height);

        return $.evolve({ board: next, openMenuWidgetId: null }).run(
          persistBoard(next, $.props.userId, $.props.workspaceId),
        );
      }

      if (action === "duplicate") {
        const copyId = nextWidgetId($.model.board, target.kind, $.model.nextSeq);
        const next = duplicateWidget($.model.board, id, copyId);

        return $.evolve({
          board: next,
          nextSeq: $.model.nextSeq + 1,
          openMenuWidgetId: null,
        }).run(
          persistBoard(next, $.props.userId, $.props.workspaceId),
          toastCmd(`widget-dup-${copyId}`, tr.t("Analytics.widgets.duplicated", { name })),
        );
      }

      if (action === "rename") {
        return $.evolve({
          openMenuWidgetId: null,
          renameDraft: target.title ?? "",
          renameWidgetId: id,
        });
      }

      if (action === "remove") {
        const next = removeWidget($.model.board, id);

        return $.evolve({ board: next, openMenuWidgetId: null }).run(
          persistBoard(next, $.props.userId, $.props.workspaceId),
          toastCmd(`widget-rem-${id}`, tr.t("Analytics.widgets.removed", { name })),
        );
      }

      return $.evolve({ openMenuWidgetId: null });
    },
  },
  view: (h, model) => {
    const timeZone = resolvedBrowserTimeZone();
    const tr = createTranslator(h.props.locale, { timeZone });
    const daySuffix = h.props.locale === "fr" ? "j" : "d";

    const channels: readonly ChannelOption[] = Option.match(AsyncResult.value(h.queries.roster), {
      onNone: () => [],
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () => [],
          onSome: (s) =>
            Object.entries(s.accounts).map(([socialAccountId, info]) => ({
              id: socialAccountId,
              label: channelTitle(info),
              platform: info.platform,
            })),
        }),
    });
    const channelIds = channels.map((c) => c.id);

    const todayOpt = AsyncResult.value(h.queries.today);
    const todayDate = Option.map(todayOpt, calendarDateFrom);
    const quickSummaryRange = Option.map(todayDate, (date) =>
      rangeEnding(date, model.quickRange, timeZone),
    );

    const renameTarget =
      model.renameWidgetId === null
        ? null
        : (model.board.widgets.find((w) => w.id === model.renameWidgetId) ?? null);

    return h.div.class("flex min-h-0 min-w-0 flex-1 flex-col").children(
      uiViewBar(h, {
        left: [
          uiToggleGroup(h, {
            ariaLabel: tr.t("Lists.period"),
            items: ranges.map((r) => ({
              label: `${r}${daySuffix}`,
              value: r,
            })),
            key: "analytics-quick-range",
            onChange: (values) => {
              const first = values[0];

              return AnalyticsMsg.ChangedQuickRange({
                range: first === "7" || first === "90" ? first : "30",
              });
            },
            value: [model.quickRange],
            variant: "pill",
          }),
          uiBadge(h, tr.t("Analytics.widgets.organicOnly"), "outline"),
        ],
        right: [
          Option.match(quickSummaryRange, {
            onNone: () => null,
            onSome: (range) => {
              const quickError =
                model.quickExportError === null
                  ? null
                  : exportErrorText(model.quickExportError, tr);

              return uiPopover(h, {
                align: "end",
                className: "w-80 p-3",
                content: h.div.class("flex flex-col gap-3").children(
                  h.span
                    .class("text-xs font-medium text-foreground")
                    .children(`${tr.t("Analytics.export.title")} · ${range.from} – ${range.to}`),
                  h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                    h.span
                      .class("text-xs font-medium text-ink-tertiary")
                      .children(tr.t("Analytics.export.format")),
                    uiToggleGroup(h, {
                      ariaLabel: tr.t("Analytics.export.format"),
                      items: [
                        { label: tr.t("Analytics.export.csv"), value: "csv" },
                        { label: tr.t("Analytics.export.ndjson"), value: "ndjson" },
                      ],
                      key: "analytics-quick-export-format",
                      onChange: (values) =>
                        AnalyticsMsg.ChangedQuickExportFormat({
                          format: values[0] === "ndjson" ? "ndjson" : "csv",
                        }),
                      value: [model.quickExportFormat],
                      variant: "pill",
                    }),
                  ),
                  h.div.class("flex flex-wrap gap-2").children(
                    uiButton(h, {
                      disabled: model.quickExportDownloading !== null,
                      onPress: AnalyticsMsg.ClickedQuickExport({
                        from: range.from,
                        kind: "posts",
                        to: range.to,
                      }),
                      size: "xs",
                      variant: "outline",
                    }).children(
                      icon(h, Download, "size-3.5"),
                      model.quickExportDownloading === "posts"
                        ? tr.t("Analytics.export.downloading")
                        : `${tr.t("Analytics.export.posts")} (${model.quickExportFormat.toUpperCase()})`,
                    ),
                    uiButton(h, {
                      disabled: model.quickExportDownloading !== null,
                      onPress: AnalyticsMsg.ClickedQuickExport({
                        from: range.from,
                        kind: "days",
                        to: range.to,
                      }),
                      size: "xs",
                      variant: "outline",
                    }).children(
                      icon(h, Download, "size-3.5"),
                      model.quickExportDownloading === "days"
                        ? tr.t("Analytics.export.downloading")
                        : `${tr.t("Analytics.export.accounts")} (${model.quickExportFormat.toUpperCase()})`,
                    ),
                  ),
                  quickError !== null &&
                    uiAlert(h, {
                      description: quickError,
                      variant: "destructive",
                    }),
                ),
                key: "analytics-quick-export-popover",
                onClose: () => AnalyticsMsg.ClosedExportPopover(),
                onOpen: () => AnalyticsMsg.OpenedExportPopover(),
                open: model.exportPopoverOpen,
                trigger: h.span
                  .class("inline-flex items-center gap-1.5")
                  .children(icon(h, Download, "size-3.5"), tr.t("Analytics.export.title")),
                triggerAriaLabel: tr.t("Analytics.export.title"),
                triggerClassName:
                  "hairline inline-flex h-7 items-center gap-1.5 rounded-full bg-surface-2 px-2.5 text-xs font-medium text-foreground hover:bg-surface-3",
              });
            },
          }),
          uiButton(h, {
            onPress: AnalyticsMsg.ClickedResetBoard(),
            size: "xs",
            variant: "outline",
          }).children(icon(h, RotateCcw, "size-3.5"), tr.t("Analytics.widgets.reset")),
          uiButton(h, {
            onPress: AnalyticsMsg.OpenedAddDrawer(),
            size: "xs",
            variant: "brand",
          }).children(icon(h, Plus, "size-3.5"), tr.t("Analytics.widgets.add")),
        ],
      }),
      // Customizable 4-column Widget Board (strictly organic social metrics)
      h.div
        .attrs({ "aria-label": tr.t("Analytics.widgets.boardLabel"), role: "region" })
        .class("mx-auto flex w-full min-w-0 max-w-6xl flex-col gap-5 p-6")
        .children(
          Option.match(todayDate, {
            onNone: () =>
              h.div
                .class("grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4")
                .children(
                  uiSkeleton(h, "h-36 w-full"),
                  uiSkeleton(h, "h-36 w-full md:col-span-2"),
                  uiSkeleton(h, "h-36 w-full"),
                ),
            onSome: (date) =>
              model.board.widgets.length === 0
                ? uiEmptyState(h, {
                    action: uiButton(h, {
                      onPress: AnalyticsMsg.OpenedAddDrawer(),
                      size: "sm",
                      variant: "brand",
                    }).children(icon(h, Plus, "size-3.5"), tr.t("Analytics.widgets.add")),
                    description: tr.t("Analytics.widgets.emptyText"),
                    illustration: emptyAnalyticsIllustration(h),
                    title: tr.t("Analytics.widgets.emptyTitle"),
                  })
                : h.div
                    .class("grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4")
                    .children(
                      ...model.board.widgets.map((widget, index) => {
                        const kindSpec = kinds[widget.kind];
                        const activePeriod = periodOf(widget);
                        const range = periodRange(activePeriod, date, timeZone);
                        const resolvedChannel = channelOf(widget, channelIds);
                        const title = widgetHeading(widget, tr);
                        const total = model.board.widgets.length;

                        const menuItems = [
                          {
                            disabled: index === 0,
                            label: tr.t("Analytics.widgets.moveEarlier"),
                            value: "move-earlier",
                          },
                          {
                            disabled: index === total - 1,
                            label: tr.t("Analytics.widgets.moveLater"),
                            value: "move-later",
                          },
                          {
                            label: tr.t("Analytics.widgets.resizeWidth", { name: title }),
                            separatorBefore: true,
                            value: "resize-width",
                          },
                          {
                            label: tr.t("Analytics.widgets.resizeHeight", { name: title }),
                            value: "resize-height",
                          },
                          {
                            label: tr.t("Analytics.widgets.duplicate"),
                            separatorBefore: true,
                            value: "duplicate",
                          },
                          {
                            label: tr.t("Analytics.widgets.rename"),
                            value: "rename",
                          },
                          {
                            destructive: true,
                            label: tr.t("Analytics.widgets.remove"),
                            separatorBefore: true,
                            value: "remove",
                          },
                        ];

                        return uiCard(h, `min-w-0 gap-3 p-4 ${spanClassFor(widget)}`.trim())
                          .key(widget.id)
                          .children(
                            // Widget Header: Title + Period/Channel Filters + Actions Menu
                            h.div
                              .class("flex flex-wrap items-start justify-between gap-2")
                              .children(
                                h.div
                                  .class("flex min-w-0 flex-col gap-0.5")
                                  .children(
                                    h.h2
                                      .class("truncate text-sm font-medium text-foreground")
                                      .children(title),
                                    h.span
                                      .class("font-mono text-xs tabular-nums text-ink-tertiary")
                                      .children(`${range.from} – ${range.to}`),
                                  ),
                                h.div.class("flex flex-wrap items-center gap-1.5").children(
                                  uiNativeSelect(h, {
                                    ariaLabel: `${title} — ${tr.t("Analytics.widgets.periodLabel")}`,
                                    className: "h-7 w-auto min-w-0 py-0 text-xs",
                                    onChange: (value) => {
                                      const parsed =
                                        Schema.decodeUnknownOption(PeriodSchema)(value);

                                      return AnalyticsMsg.ChangedWidgetPeriod({
                                        id: widget.id,
                                        period: Option.getOrElse(parsed, () => activePeriod),
                                      });
                                    },
                                    options: kindSpec.periods.map((p: Period) => ({
                                      label: tr.t("Analytics.widgets.period", { period: p }),
                                      value: p,
                                    })),
                                    value: activePeriod,
                                  }),
                                  kindSpec.channel !== "none" &&
                                    channels.length > 0 &&
                                    uiNativeSelect(h, {
                                      ariaLabel: `${title} — ${tr.t("Analytics.widgets.channelLabel")}`,
                                      className: "h-7 w-auto min-w-0 max-w-40 py-0 text-xs",
                                      onChange: (value) =>
                                        AnalyticsMsg.ChangedWidgetChannel({
                                          channelId: value === "" ? null : value,
                                          id: widget.id,
                                        }),
                                      options: [
                                        ...(kindSpec.channel === "optional"
                                          ? [
                                              {
                                                label: tr.t("Analytics.totals.all"),
                                                value: "",
                                              },
                                            ]
                                          : []),
                                        ...channels.map((ch) => ({
                                          label: ch.label,
                                          value: ch.id,
                                        })),
                                      ],
                                      value: resolvedChannel ?? "",
                                    }),
                                  uiDropdownMenu(h, {
                                    align: "end",
                                    items: menuItems,
                                    key: `widget-menu-${widget.id}`,
                                    onClose: () => AnalyticsMsg.ClosedWidgetMenu(),
                                    onOpen: () => AnalyticsMsg.OpenedWidgetMenu({ id: widget.id }),
                                    onSelect: (action) =>
                                      AnalyticsMsg.SelectedWidgetAction({
                                        action,
                                        id: widget.id,
                                      }),
                                    open: model.openMenuWidgetId === widget.id,
                                    trigger: icon(h, MoreHorizontal, "size-4"),
                                    triggerAriaLabel: tr.t("Analytics.widgets.more", {
                                      name: title,
                                    }),
                                    triggerClassName:
                                      "inline-flex size-7 items-center justify-center rounded-md text-ink-tertiary hover:bg-surface-2 hover:text-foreground",
                                  }),
                                ),
                              ),
                            // Widget Body
                            widget.kind === "bestTimes"
                              ? BestTimesWidgetBody(h, {
                                  key: `best-times-${widget.id}`,
                                  props: {
                                    channelId: resolvedChannel,
                                    from: range.from,
                                    locale: h.props.locale,
                                    period: activePeriod,
                                    timeZone,
                                    to: range.to,
                                    workspaceId: h.props.workspaceId,
                                  },
                                })
                              : widget.kind === "export"
                                ? ExportControls(h, {
                                    key: `export-widget-${widget.id}`,
                                    props: {
                                      compact: false,
                                      from: range.from,
                                      locale: h.props.locale,
                                      to: range.to,
                                      workspaceId: h.props.workspaceId,
                                    },
                                  })
                                : DashboardWidgetBody(h, {
                                    key: `dashboard-widget-${widget.id}`,
                                    props: {
                                      channelId: resolvedChannel,
                                      channels,
                                      from: range.from,
                                      kind: widget.kind,
                                      locale: h.props.locale,
                                      timeZone,
                                      to: range.to,
                                      workspaceId: h.props.workspaceId,
                                    },
                                  }),
                          );
                      }),
                    ),
          }),
        ),
      // Add Widgets Drawer
      uiDrawer(h, {
        closeLabel: tr.t("Analytics.widgets.close"),
        content: h.div.class("flex flex-col gap-4").children(
          uiInput(h, {
            ariaLabel: tr.t("Analytics.widgets.search"),
            name: "analytics-widget-search",
            onUpdate: (query) => AnalyticsMsg.ChangedWidgetSearch({ query }),
            placeholder: tr.t("Analytics.widgets.search"),
            size: "search",
            type: "search",
            value: model.widgetSearch,
          }),
          (() => {
            const matchingKinds = widgetKinds.filter((kind: WidgetKind) =>
              matches(
                model.widgetSearch,
                tr.t("Analytics.widgets.name", { kind }),
                tr.t("Analytics.widgets.about", { kind }),
              ),
            );

            if (matchingKinds.length === 0) {
              return uiEmptyState(h, {
                illustration: emptySearchIllustration(h, { className: "h-20 w-22.5" }),
                title: tr.t("Analytics.widgets.noMatch", { query: model.widgetSearch.trim() }),
              });
            }

            return h.div.class("flex flex-col gap-4").children(
              ...widgetSections.flatMap((section) => {
                const inSection = matchingKinds.filter((kind) =>
                  kinds[kind].sections.includes(section),
                );

                if (inSection.length === 0) {
                  return [];
                }

                return [
                  h.div
                    .key(section)
                    .class("flex flex-col gap-2")
                    .children(
                      h.h3
                        .class("text-xs font-semibold uppercase tracking-wide text-ink-tertiary")
                        .children(tr.t("Analytics.widgets.section", { section })),
                      ...inSection.map((kind) => {
                        const name = tr.t("Analytics.widgets.name", { kind });
                        const about = tr.t("Analytics.widgets.about", { kind });

                        return h.div
                          .key(`${section}-${kind}`)
                          .class(
                            "hairline rounded-card flex items-start justify-between gap-3 bg-surface-2/40 p-3",
                          )
                          .children(
                            h.div
                              .class("flex min-w-0 flex-col gap-0.5")
                              .children(
                                h.span.class("text-sm font-medium text-foreground").children(name),
                                h.span.class("text-xs text-ink-tertiary").children(about),
                              ),
                            uiButton(h, {
                              ariaLabel: tr.t("Analytics.widgets.addThis", { name }),
                              onPress: AnalyticsMsg.AddedWidget({ kind }),
                              size: "xs",
                              variant: "outline",
                            }).children(icon(h, Plus, "size-3.5")),
                          );
                      }),
                    ),
                ];
              }),
            );
          })(),
        ),
        description: tr.t("Analytics.widgets.panelDescription"),
        key: "analytics-add-widgets-drawer",
        onClose: () => AnalyticsMsg.ClosedAddDrawer(),
        open: model.addDrawerOpen,
        side: "right",
        title: tr.t("Analytics.widgets.add"),
      }),
      // Rename Widget Dialog
      uiDialog(h, {
        closeLabel: tr.t("Analytics.widgets.close"),
        content: h.div.class("flex flex-col gap-2").children(
          h.label
            .class("text-xs font-medium text-foreground")
            .attrs({ for: "analytics-rename-widget-input" })
            .children(tr.t("Analytics.widgets.renameLabel")),
          uiInput(h, {
            ariaLabel: tr.t("Analytics.widgets.renameLabel"),
            id: "analytics-rename-widget-input",
            maxLength: maxTitleLength,
            onUpdate: (value) => AnalyticsMsg.ChangedRenameDraft({ value }),
            placeholder:
              renameTarget === null
                ? ""
                : tr.t("Analytics.widgets.name", { kind: renameTarget.kind }),
            value: model.renameDraft,
          }),
          h.p.class("text-xs text-ink-tertiary").children(tr.t("Analytics.widgets.renameHint")),
        ),
        footer: h.div.class("flex items-center justify-end gap-2").children(
          uiButton(h, {
            onPress: AnalyticsMsg.ClosedRenameDialog(),
            size: "sm",
            variant: "outline",
          }).children(tr.t("Analytics.widgets.cancel")),
          uiButton(h, {
            onPress: AnalyticsMsg.ClickedSaveRename(),
            size: "sm",
            variant: "brand",
          }).children(tr.t("Analytics.widgets.save")),
        ),
        key: "analytics-rename-widget-dialog",
        onClose: () => AnalyticsMsg.ClosedRenameDialog(),
        open: model.renameWidgetId !== null,
        title: tr.t("Analytics.widgets.rename"),
      }),
    );
  },
});
