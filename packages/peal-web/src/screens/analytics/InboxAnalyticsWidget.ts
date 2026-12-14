import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { ArrowDown, ArrowUp } from "lucide";
import type { ConversationRow } from "peal-domain-inbox/Conversation/ConversationStore";
import type { ReviewRow } from "peal-domain-inbox/Review/Reviews.query";
import type { ThreadRow } from "peal-domain-inbox/Thread/ThreadIndex";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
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
  type SortDirection,
  SortDirectionSchema,
  metricColorOf,
  metricLabelOf,
} from "./dashboard.ts";
import { RosterSummarySchema, type RosterSummary } from "./shared.ts";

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

/**
 * Shared clickable sortable table column header used across all Analytics table
 * widgets (`Platform breakdown`, `Top performing posts`, `Active comment threads`,
 * and `Short links`).
 */
export const renderSortableTableHead = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly column: string;
    readonly activeSort: string;
    readonly sortDir: SortDirection;
    readonly align?: "left" | "right" | undefined;
    readonly class?: string | undefined;
    readonly onSort: Msg;
  },
) => {
  const active = options.activeSort === options.column;
  const right = options.align === "right";
  const sortIcon = options.sortDir === "asc" ? ArrowUp : ArrowDown;
  return TableHead(h, { class: cn(right && "text-right", options.class) }).children(
    h.button
      .attrs({
        type: "button",
        "aria-pressed": active ? "true" : "false",
      })
      .class(
        cn(
          "rounded-control inline-flex cursor-pointer items-center gap-1 px-1 py-0.5 text-[11px] " +
            "hover:bg-surface-hover hover:text-ink-primary font-medium transition-colors duration-120",
          right && "flex-row-reverse",
          active ? "text-ink-primary" : "text-ink-tertiary",
        ),
      )
      .on("click", options.onSort)
      .children(
        options.label,
        active && icon(h, sortIcon, { class: "size-3 shrink-0 text-brand-text" }),
      ),
  );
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
  sortBy: Schema.String,
  sortDir: SortDirectionSchema,
  filterValue: Schema.NullOr(Schema.String),
  rosterMap: Schema.Record(Schema.String, RosterSummarySchema),
});

const InboxWidgetMsg = UiSchema.TaggedEnum({
  ClickedSort: { column: Schema.String },
});

const InboxWidgetEvents = UiSchema.TaggedEnum({
  SortRequested: { column: Schema.String },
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
 * zero-IDB Inbox privacy).
 */
export const InboxWidgetBody = Html.component({
  name: "InboxWidgetBody",
  restore: false,
  props: InboxWidgetProps,
  model: Schema.Null,
  message: InboxWidgetMsg,
  events: InboxWidgetEvents,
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
  update: {
    ClickedSort: ($, { column }) => $.emit(InboxWidgetEvents.SortRequested({ column })),
  },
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
      const stateFilter = h.props.filterValue;
      const filteredThreads = threads.filter((tr) => {
        if (stateFilter === "unanswered") {
          return tr.unanswered > 0;
        }
        if (stateFilter === "open") {
          return tr.openComments > 0;
        }
        return true;
      });
      if (filteredThreads.length === 0) {
        return h.p
          .class("m-0 py-6 text-center text-xs text-ink-tertiary")
          .children(t("analytics.inbox.empty"));
      }
      const dir = h.props.sortDir === "asc" ? 1 : -1;
      const sortVal = (row: ThreadRow): number => {
        if (h.props.sortBy === "comments") {
          return row.comments;
        }
        if (h.props.sortBy === "open") {
          return row.openComments;
        }
        if (h.props.sortBy === "lastActivity") {
          return DateTime.toEpochMillis(row.lastCommentAt ?? row.publishedAt);
        }
        return row.unanswered;
      };
      const sorted = [...filteredThreads].toSorted((a, b) => (sortVal(a) - sortVal(b)) * dir);
      return TableContainer(h, { class: "min-h-0 flex-1 overflow-auto border-0" }).children(
        Table(h).children(
          TableHeader(h).children(
            TableRow(h).children(
              TableHead(h, { class: "px-0 pr-3" }).children(t("analytics.inbox.col.account")),
              renderSortableTableHead(h, {
                label: t("analytics.inbox.col.comments"),
                column: "comments",
                activeSort: h.props.sortBy,
                sortDir: h.props.sortDir,
                align: "right",
                class: "px-2",
                onSort: InboxWidgetMsg.ClickedSort({ column: "comments" }),
              }),
              renderSortableTableHead(h, {
                label: t("analytics.inbox.col.open"),
                column: "open",
                activeSort: h.props.sortBy,
                sortDir: h.props.sortDir,
                align: "right",
                class: "px-2",
                onSort: InboxWidgetMsg.ClickedSort({ column: "open" }),
              }),
              renderSortableTableHead(h, {
                label: t("analytics.inbox.col.unanswered"),
                column: "unanswered",
                activeSort: h.props.sortBy,
                sortDir: h.props.sortDir,
                align: "right",
                class: "px-2",
                onSort: InboxWidgetMsg.ClickedSort({ column: "unanswered" }),
              }),
              renderSortableTableHead(h, {
                label: t("analytics.inbox.col.lastActivity"),
                column: "lastActivity",
                activeSort: h.props.sortBy,
                sortDir: h.props.sortDir,
                align: "right",
                class: "pr-0 pl-2",
                onSort: InboxWidgetMsg.ClickedSort({ column: "lastActivity" }),
              }),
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

    // Horizontal / vertical bar chart per platform/account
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
