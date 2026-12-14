import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Html } from "effect/ui/html";
import type { ConversationRow } from "peal-domain-inbox/Conversation/ConversationStore";
import type { ReviewRow } from "peal-domain-inbox/Review/Reviews.query";
import type { ThreadRow } from "peal-domain-inbox/Thread/ThreadIndex";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { formatShortDate } from "#lib/intl-cache";
import { InboxUI } from "#sync/domain";
import { Badge, BadgeDot } from "#ui/badge";
import { BarChart, type ChartBarItem } from "#ui/chart";
import {
  type WidgetColSpan,
  WidgetColSpanSchema,
  type WidgetRowSpan,
  WidgetRowSpanSchema,
} from "#ui/resize-handle";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "#ui/table";
import {
  AnalyticsChartKindSchema,
  AnalyticsChartMetricSchema,
  metricColorOf,
  metricLabelOf,
} from "./dashboard.ts";
import { RosterSummarySchema, type RosterSummary } from "./ShortLinksTab.ts";

const EMPTY_THREADS: ReadonlyArray<ThreadRow> = [];
const EMPTY_CONVERSATIONS: ReadonlyArray<ConversationRow> = [];
const EMPTY_REVIEWS: ReadonlyArray<ReviewRow> = [];

/**
 * Shared responsive KPI value typography scale driven by widget `(colSpan, rowSpan)`
 * so resizing a KPI widget wider or taller scales its primary number proportionally.
 */
export const kpiValueTextClass = (colSpan: WidgetColSpan, rowSpan: WidgetRowSpan): string => {
  if (rowSpan >= 3) {
    return colSpan >= 8 ? "text-5xl" : "text-4xl";
  }
  if (rowSpan === 2) {
    return colSpan >= 6 ? "text-4xl" : "text-3xl";
  }
  return colSpan >= 6 ? "text-3xl" : "text-2xl";
};

const InboxWidgetProps = Schema.Struct({
  widgetId: Schema.String,
  title: Schema.String,
  kind: AnalyticsChartKindSchema,
  metric: AnalyticsChartMetricSchema,
  colSpan: WidgetColSpanSchema,
  rowSpan: WidgetRowSpanSchema,
  selectedAccountId: Schema.NullOr(SocialAccountId),
  selectedPlatform: Schema.NullOr(Schema.String),
  rosterMap: Schema.Record(Schema.String, RosterSummarySchema),
});

const chartHeightForRow = (rowSpan: WidgetRowSpan): number => {
  if (rowSpan === 1) {
    return 132;
  }
  if (rowSpan === 3) {
    return 320;
  }
  if (rowSpan === 4) {
    return 440;
  }
  return 204;
};

/**
 * Memory-only Inbox analytics widget body backed by `InboxUI.Threads`,
 * `InboxUI.Conversations`, and `InboxUI.Reviews` (`restore: false` to honor
 * zero-IDB Inbox privacy). Deduplicates queries cleanly across multiple Inbox
 * widgets on the Overview and Inbox analytics views.
 */
export const InboxWidgetBody = Html.component({
  name: "InboxWidgetBody",
  restore: false,
  props: InboxWidgetProps,
  model: Schema.Null,
  message: Schema.Never,
  queries: {
    threads: {
      query: InboxUI.Threads,
      args: ({ props }) => ({
        input: props.selectedAccountId === null ? {} : { socialAccountId: props.selectedAccountId },
      }),
      restore: false,
    },
    conversations: {
      query: InboxUI.Conversations,
      args: ({ props }) => ({
        input: props.selectedAccountId === null ? {} : { socialAccountId: props.selectedAccountId },
      }),
      restore: false,
    },
    reviews: {
      query: InboxUI.Reviews,
      args: ({ props }) => ({
        input: props.selectedAccountId === null ? {} : { socialAccountId: props.selectedAccountId },
      }),
      restore: false,
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const threadsPage = Option.getOrUndefined(AsyncResult.value(h.queries.threads));
    const convPage = Option.getOrUndefined(AsyncResult.value(h.queries.conversations));
    const reviewsPage = Option.getOrUndefined(AsyncResult.value(h.queries.reviews));

    const rawThreads = threadsPage?.items ?? EMPTY_THREADS;
    const rawConvs = convPage?.items ?? EMPTY_CONVERSATIONS;
    const rawReviews = reviewsPage?.items ?? EMPTY_REVIEWS;

    const platform = h.props.selectedPlatform;
    const threads =
      platform === null ? rawThreads : rawThreads.filter((r) => r.platform === platform);
    const convs = platform === null ? rawConvs : rawConvs.filter((r) => r.platform === platform);
    const reviews =
      platform === null ? rawReviews : rawReviews.filter((r) => r.platform === platform);

    const rosterMap: Readonly<Record<string, RosterSummary>> = h.props.rosterMap;
    const metric = h.props.metric;
    const color = metricColorOf(metric);

    if (h.props.kind === "kpi") {
      let value = 0;
      if (metric === "unread") {
        value = convs.filter((c) => c.unread).length;
      } else if (metric === "open-threads") {
        value = threads.filter((tr) => tr.openComments > 0).length;
      } else if (metric === "waiting-reviews") {
        value = reviews.filter((rev) => rev.waiting).length;
      } else {
        value = threads.reduce((sum, tr) => sum + tr.unanswered, 0);
      }

      return h.div
        .class("mt-auto flex flex-1 items-end justify-between gap-2 pt-1")
        .children(
          h.span
            .class(
              cn(
                "text-ink-primary font-semibold tracking-tight tabular-nums transition-[font-size] duration-150",
                kpiValueTextClass(h.props.colSpan, h.props.rowSpan),
              ),
            )
            .children(value.toLocaleString("en-US")),
        );
    }

    if (h.props.kind === "table") {
      if (threads.length === 0) {
        return h.p
          .class("m-0 py-6 text-center text-xs text-ink-tertiary")
          .children(t("analytics.inbox.empty"));
      }
      const sorted = [...threads].toSorted(
        (a, b) => b.unanswered - a.unanswered || b.openComments - a.openComments,
      );
      return TableContainer(h, { class: "min-h-0 flex-1 overflow-auto border-0" }).children(
        Table(h).children(
          TableHeader(h).children(
            TableRow(h).children(
              TableHead(h, { class: "px-0 pr-3" }).children(t("analytics.inbox.col.account")),
              TableHead(h, { class: "px-2 text-right" }).children(
                t("analytics.inbox.col.comments"),
              ),
              TableHead(h, { class: "px-2 text-right" }).children(t("analytics.inbox.col.open")),
              TableHead(h, { class: "px-2 text-right" }).children(
                t("analytics.inbox.col.unanswered"),
              ),
              TableHead(h, { class: "pr-0 pl-2 text-right" }).children(
                t("analytics.inbox.col.lastActivity"),
              ),
            ),
          ),
          TableBody(h).children(
            ...sorted.slice(0, 12).map((row) => {
              const ch = rosterMap[row.socialAccountId] ?? {
                label: row.socialAccountId.slice(0, 8),
                color: "var(--peal-accent)",
              };
              const lastMs = DateTime.toEpochMillis(row.lastCommentAt ?? row.publishedAt);
              return TableRow(h)
                .key(`inbox-thread-${row.threadId}`)
                .children(
                  TableCell(h, { class: "px-0 pr-3 text-xs" }).children(
                    Badge(h).children(BadgeDot(h, ch.color), ch.label),
                  ),
                  TableCell(h, { class: "px-2 text-right text-xs tabular-nums" }).children(
                    row.comments.toLocaleString("en-US"),
                  ),
                  TableCell(h, { class: "px-2 text-right text-xs tabular-nums" }).children(
                    row.openComments.toLocaleString("en-US"),
                  ),
                  TableCell(h, {
                    class: "px-2 text-right text-xs font-medium tabular-nums",
                  }).children(row.unanswered.toLocaleString("en-US")),
                  TableCell(h, {
                    class: "pr-0 pl-2 text-right text-xs text-ink-secondary tabular-nums",
                  }).children(formatShortDate(lastMs)),
                );
            }),
          ),
        ),
      );
    }

    // Horizontal / vertical bar chart by account
    const totalsByAccount = new Map<string, number>();
    const bump = (accountId: string, amount: number) => {
      if (amount <= 0) {
        return;
      }
      totalsByAccount.set(accountId, (totalsByAccount.get(accountId) ?? 0) + amount);
    };

    if (metric === "unread") {
      for (const c of convs) {
        if (c.unread) {
          bump(c.socialAccountId, 1);
        }
      }
    } else if (metric === "open-threads") {
      for (const tr of threads) {
        if (tr.openComments > 0) {
          bump(tr.socialAccountId, tr.openComments);
        }
      }
    } else if (metric === "waiting-reviews") {
      for (const rev of reviews) {
        if (rev.waiting) {
          bump(rev.socialAccountId, 1);
        }
      }
    } else {
      for (const tr of threads) {
        bump(tr.socialAccountId, tr.unanswered);
      }
      for (const c of convs) {
        if (c.unread) {
          bump(c.socialAccountId, 1);
        }
      }
      for (const rev of reviews) {
        if (rev.waiting) {
          bump(rev.socialAccountId, 1);
        }
      }
    }

    const barItems: ReadonlyArray<ChartBarItem> = [...totalsByAccount.entries()]
      .toSorted(([, a], [, b]) => b - a)
      .slice(0, 6)
      .map(([accountId, value]) => {
        const ch = rosterMap[accountId] ?? {
          label: accountId.slice(0, 8),
          color: "var(--peal-accent)",
        };
        return {
          id: accountId,
          label: ch.label,
          value,
          color: ch.color,
        };
      });

    return BarChart(h, {
      key: `inbox-bar-${h.props.widgetId}-${h.props.kind}-${metric}-${h.props.rowSpan}`,
      props: {
        items: [...barItems],
        ariaLabel: h.props.title,
        valueLabel: metricLabelOf(metric),
        emptyLabel: t("analytics.inbox.empty"),
        orientation: h.props.kind === "bar-vertical" ? "vertical" : "horizontal",
        color,
        height: chartHeightForRow(h.props.rowSpan),
      },
    });
  },
});
