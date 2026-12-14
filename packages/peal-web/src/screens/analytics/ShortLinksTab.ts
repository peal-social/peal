import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Check, Copy, ExternalLink, Link2 } from "lucide";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { ListedLink } from "peal-domain-short-links/Clicks/LinkIndex";
import { ShortCode } from "peal-domain-short-links/Link/Link.id";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatShortDate } from "#lib/intl-cache";
import { webAddress } from "#lib/platforms";
import { ShortLinksUI } from "#sync/domain";
import {
  DenialTagSchema,
  extractInfiniteQueryDenialTag,
  isRejectionQueryCause,
} from "#sync/refusals";
import { Badge, BadgeDot } from "#ui/badge";
import { Button } from "#ui/button";
import { Card } from "#ui/card";
import { BarChart, type ChartBarItem } from "#ui/chart";
import { AlertBanner } from "#ui/feedback";
import { WidgetColSpanSchema, WidgetRowSpanSchema } from "#ui/resize-handle";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "#ui/table";
import { ToastProvider, toastSuccess } from "#ui/toast";
import {
  AnalyticsChartKindSchema,
  AnalyticsChartMetricSchema,
  SortDirectionSchema,
} from "./dashboard.ts";
import { renderSortableTableHead } from "./InboxAnalyticsWidget.ts";
import {
  type RosterSummary,
  RosterSummarySchema,
  shortLinkFullUrl,
  shortLinkPath,
} from "./shared.ts";

const CopyShortLinkCommand = Command.make(
  "peal/analytics/CopyShortLink",
  { args: { code: Schema.String } },
  ({ code }) =>
    Effect.promise(async () => {
      try {
        const url = shortLinkFullUrl(code);
        const clipboard = globalThis.navigator?.clipboard;
        if (clipboard !== undefined) {
          await clipboard.writeText(url);
        }
      } catch {
        // Ignore clipboard errors in headless or restricted contexts.
      }
      return code;
    }),
);

export const SelectedShortLinkSchema = Schema.Struct({
  code: ShortCode,
  socialAccountId: SocialAccountId,
  destination: Schema.String,
  createdAtMs: Schema.Finite,
  disabled: Schema.Boolean,
});
export type SelectedShortLink = typeof SelectedShortLinkSchema.Type;

const ClicksInspectorProps = Schema.Struct({
  code: ShortCode,
  channelLabel: Schema.String,
  channelColor: Schema.String,
  fallbackDestination: Schema.String,
  fallbackCreatedMs: Schema.Finite,
  fallbackDisabled: Schema.Boolean,
});

const ClicksInspectorMsg = UiSchema.TaggedEnum({
  CopyRequested: {},
  Copied: {},
});

/**
 * Right-pane click inspector rendered inside `SplitInspector` when a user
 * selects a tracked short link inside the Short links analytics widget.
 */
export const ShortLinkClicksInspector = Html.component({
  name: "ShortLinkClicksInspector",
  restore: false,
  props: ClicksInspectorProps,
  model: Schema.Struct({ copied: Schema.Boolean }),
  message: ClicksInspectorMsg,
  queries: {
    clicks: {
      query: ShortLinksUI.Clicks,
      args: ({ props }) => ({ key: props.code }),
      restore: false,
    },
  },
}).make({
  init: () => ({ copied: false }),
  update: {
    CopyRequested: ($) =>
      $.run(
        CopyShortLinkCommand.make({ code: $.props.code }).pipe(
          Command.map(() => ClicksInspectorMsg.Copied()),
        ),
      ),

    Copied: ($) =>
      $.evolve({ copied: true }).send(
        ToastProvider,
        toastSuccess(`short-link-copy-${$.props.code}`, t("analytics.shortLinks.copied")),
      ),
  },
  view: (h, model) => {
    const snap = Option.getOrUndefined(AsyncResult.value(h.queries.clicks));
    const state = snap === undefined ? undefined : Option.getOrUndefined(snap.state);
    const destination = state?.destination ?? h.props.fallbackDestination;
    const disabled = state?.disabled ?? h.props.fallbackDisabled;
    const createdMs =
      state?.createdAt !== null && state?.createdAt !== undefined
        ? DateTime.toEpochMillis(state.createdAt)
        : h.props.fallbackCreatedMs;
    const safeDestination = webAddress(destination);

    const dayEntries = Object.entries(state?.days ?? {}).toSorted(([a], [b]) => a.localeCompare(b));
    const totalAllTime = dayEntries.reduce((sum, [, count]) => sum + count, 0);
    const dailyBars: ReadonlyArray<ChartBarItem> = dayEntries.map(([day, count]) => ({
      id: day,
      label: day.slice(5),
      value: count,
    }));

    return h.div.class("flex flex-col gap-4").children(
      h.div.class("flex items-center justify-between gap-2").children(
        h.div
          .class("flex min-w-0 items-center gap-1.5")
          .children(
            Badge(h).children(BadgeDot(h, h.props.channelColor), h.props.channelLabel),
            Badge(h, { variant: disabled ? "danger" : "success" }).children(
              disabled
                ? t("analytics.shortLinks.statusDisabled")
                : t("analytics.shortLinks.statusActive"),
            ),
          ),
        Button(h, {
          variant: "secondary",
          size: "sm",
          onPress: ClicksInspectorMsg.CopyRequested(),
        }).children(
          icon(h, model.copied ? Check : Copy, { class: "size-3.5" }),
          model.copied ? t("analytics.shortLinks.copied") : t("analytics.shortLinks.copy"),
        ),
      ),
      Card(h, {
        class: "flex flex-col gap-2.5 rounded-control bg-canvas p-3 shadow-none",
      }).children(
        h.div.class("flex flex-col gap-0.5").children(
          h.span
            .class("text-[11px] font-medium text-ink-tertiary")
            .children(t("analytics.shortLinks.inspectorDestination")),
          safeDestination !== null
            ? h.a
                .attrs({
                  href: safeDestination,
                  target: "_blank",
                  rel: "noopener noreferrer",
                })
                .class(
                  "inline-flex items-center gap-1 break-all text-xs text-brand-text hover:underline",
                )
                .children(destination, icon(h, ExternalLink, { class: "size-3 shrink-0" }))
            : h.span.class("break-all text-xs text-ink-secondary").children(destination),
        ),
        h.div
          .class("grid grid-cols-2 gap-2 border-t-[0.5px] border-hairline pt-2.5")
          .children(
            h.div
              .class("flex flex-col gap-0.5")
              .children(
                h.span
                  .class("text-[11px] text-ink-tertiary")
                  .children(t("analytics.shortLinks.inspectorCreated")),
                h.span
                  .class("text-xs font-medium text-ink-primary tabular-nums")
                  .children(formatShortDate(createdMs)),
              ),
            h.div
              .class("flex flex-col gap-0.5")
              .children(
                h.span
                  .class("text-[11px] text-ink-tertiary")
                  .children(t("analytics.shortLinks.inspectorTotalClicks")),
                h.span
                  .class("text-xs font-semibold text-ink-primary tabular-nums")
                  .children(totalAllTime.toLocaleString("en-US")),
              ),
          ),
      ),
      Card(h, { class: "flex flex-col gap-2 rounded-control bg-canvas p-3 shadow-none" }).children(
        h.h3
          .class("m-0 text-xs font-medium text-ink-primary")
          .children(t("analytics.shortLinks.inspectorClicksTitle")),
        BarChart(h, {
          key: `short-link-daily-${h.props.code}`,
          props: {
            items: [...dailyBars],
            ariaLabel: t("analytics.shortLinks.inspectorClicksLabel", { code: h.props.code }),
            valueLabel: t("analytics.shortLinks.col.clicks"),
            emptyLabel: t("analytics.shortLinks.inspectorClicksEmpty"),
            orientation: "vertical",
            height: 156,
          },
        }),
      ),
    );
  },
});

export { type RosterSummary, RosterSummarySchema };

const ShortLinksWidgetProps = Schema.Struct({
  workspaceId: WorkspaceId,
  kind: AnalyticsChartKindSchema,
  metric: AnalyticsChartMetricSchema,
  colSpan: WidgetColSpanSchema,
  rowSpan: WidgetRowSpanSchema,
  from: CalendarDay,
  to: CalendarDay,
  selectedAccountId: Schema.NullOr(SocialAccountId),
  selectedCode: Schema.NullOr(ShortCode),
  sortBy: Schema.String,
  sortDir: SortDirectionSchema,
  filterValue: Schema.NullOr(Schema.String),
  rosterMap: Schema.Record(Schema.String, RosterSummarySchema),
});

const ShortLinksWidgetModel = Schema.Struct({
  copiedCode: Schema.NullOr(ShortCode),
  errorBanner: Schema.NullOr(Schema.String),
  handledDenial: Schema.NullOr(DenialTagSchema),
});

const ShortLinksWidgetMsg = UiSchema.TaggedEnum({
  SelectLink: { link: SelectedShortLinkSchema },
  CopyLink: { code: ShortCode },
  CopiedLink: { code: ShortCode },
  ClickedSort: { column: Schema.String },
  LoadMore: {},
  DetectedDenial: { tag: DenialTagSchema },
  PermissionDenied: {},
  QueryRecovered: {},
  DismissedError: {},
});

const ShortLinksWidgetEvents = UiSchema.TaggedEnum({
  SelectedLink: { link: SelectedShortLinkSchema },
  SortRequested: { column: Schema.String },
  WorkspaceRevoked: { workspaceId: WorkspaceId },
});

const renderShortLinkRow = (
  h: Html.H<typeof ShortLinksWidgetMsg.Type>,
  link: ListedLink,
  rosterMap: Readonly<Record<string, RosterSummary>>,
  selectedCode: ShortCode | null,
  copiedCode: ShortCode | null,
) => {
  const channel = rosterMap[link.socialAccountId] ?? {
    label: link.socialAccountId.slice(0, 8),
    color: "var(--peal-accent)",
  };
  const safeDest = webAddress(link.destination);
  const selected = selectedCode === link.code;
  const copied = copiedCode === link.code;
  const createdAtMs = DateTime.toEpochMillis(link.createdAt);

  return TableRow(h, {
    class: cn(selected && "bg-surface-active"),
  })
    .key(`sl-${link.code}`)
    .children(
      TableCell(h, { class: "px-0 pr-3 text-xs" }).children(
        h.div.class("flex items-center gap-1.5").children(
          h.button
            .attrs({
              type: "button",
              "aria-pressed": selected ? "true" : "false",
            })
            .class(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-control px-1 py-0.5 " +
                "font-mono text-xs font-medium text-ink-primary transition-colors duration-120 " +
                "hover:bg-surface-hover",
            )
            .on(
              "click",
              ShortLinksWidgetMsg.SelectLink({
                link: {
                  code: link.code,
                  socialAccountId: link.socialAccountId,
                  destination: link.destination,
                  createdAtMs,
                  disabled: link.disabled,
                },
              }),
            )
            .children(
              icon(h, Link2, { class: "size-3.5 shrink-0 text-ink-tertiary" }),
              shortLinkPath(link.code),
            ),
          Badge(h).children(BadgeDot(h, channel.color), channel.label),
        ),
      ),
      TableCell(h, { class: "max-w-[260px] px-2 text-xs" }).children(
        h.div.class("flex min-w-0 items-center gap-1.5").children(
          h.span.class("min-w-0 truncate text-ink-secondary").children(link.destination),
          safeDest !== null &&
            h.a
              .attrs({
                href: safeDest,
                target: "_blank",
                rel: "noopener noreferrer",
                "aria-label": t("analytics.shortLinks.openDestination"),
              })
              .class(
                "inline-flex size-5 shrink-0 items-center justify-center rounded-control " +
                  "text-ink-tertiary hover:bg-surface-active hover:text-ink-primary",
              )
              .children(icon(h, ExternalLink, { class: "size-3" })),
        ),
      ),
      TableCell(h, { class: "px-2 text-xs" }).children(
        Badge(h, { variant: link.disabled ? "danger" : "success" }).children(
          link.disabled
            ? t("analytics.shortLinks.statusDisabled")
            : t("analytics.shortLinks.statusActive"),
        ),
      ),
      TableCell(h, { class: "px-2 text-right text-xs font-medium tabular-nums" }).children(
        link.clicks.toLocaleString("en-US"),
      ),
      TableCell(h, { class: "px-2 text-xs text-ink-secondary tabular-nums" }).children(
        formatShortDate(createdAtMs),
      ),
      TableCell(h, { class: "pr-0 pl-2 text-right" }).children(
        Button(h, {
          variant: "pill-ghost",
          size: "icon-xs",
          onPress: ShortLinksWidgetMsg.CopyLink({ code: link.code }),
        })
          .attr("aria-label", t("analytics.shortLinks.copy"))
          .children(icon(h, copied ? Check : Copy, { class: "size-3.5" })),
      ),
    );
};

/**
 * Self-contained Short Links widget body mounted inside the shared Analytics
 * `ChartWidgetCard` shell. Selecting a row opens `ShortLinkClicksInspector` in
 * the screen's `SplitInspector`. Workspace default shortening lives in Settings.
 */
export const ShortLinksWidgetBody = Html.component({
  name: "ShortLinksWidgetBody",
  restore: false,
  props: ShortLinksWidgetProps,
  model: ShortLinksWidgetModel,
  message: ShortLinksWidgetMsg,
  events: ShortLinksWidgetEvents,
  queries: {
    links: {
      query: ShortLinksUI.List,
      args: ({ props }) => ({
        input: {
          from: props.from,
          to: props.to,
          ...(props.selectedAccountId === null ? {} : { socialAccountId: props.selectedAccountId }),
        },
      }),
      restore: false,
      onChange: (result) => {
        const denial = extractInfiniteQueryDenialTag(result);
        if (denial !== null) {
          return ShortLinksWidgetMsg.DetectedDenial({ tag: denial });
        }
        if (AsyncResult.isFailure(result)) {
          if (isRejectionQueryCause(result.cause, "MissingPermission")) {
            return ShortLinksWidgetMsg.PermissionDenied();
          }
          return undefined;
        }
        return ShortLinksWidgetMsg.QueryRecovered();
      },
    },
  },
}).make({
  init: () => ({
    copiedCode: null,
    errorBanner: null,
    handledDenial: null,
  }),
  update: {
    SelectLink: ($, { link }) => $.emit(ShortLinksWidgetEvents.SelectedLink({ link })),

    CopyLink: ($, { code }) =>
      $.run(
        CopyShortLinkCommand.make({ code }).pipe(
          Command.map(() => ShortLinksWidgetMsg.CopiedLink({ code })),
        ),
      ),

    CopiedLink: ($, { code }) =>
      $.evolve({ copiedCode: code }).send(
        ToastProvider,
        toastSuccess(`short-link-copy-${code}`, t("analytics.shortLinks.copied")),
      ),

    ClickedSort: ($, { column }) => $.emit(ShortLinksWidgetEvents.SortRequested({ column })),

    LoadMore: ($) => $.loadMore("links"),

    DetectedDenial: ($, { tag }) => {
      if (tag === "SecondStepRequired") {
        return $.evolve({ errorBanner: t("common.secondStepRequired") });
      }
      if ($.model.handledDenial === tag) {
        return $.model;
      }
      const next = $.evolve({ handledDenial: tag });
      return tag === "Unauthorized"
        ? next.send(AuthProvider, AuthMessage.SignOutRequested())
        : next.emit(ShortLinksWidgetEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }));
    },

    PermissionDenied: ($) => $.evolve({ errorBanner: t("analytics.error.permission") }),

    QueryRecovered: ($) =>
      $.model.handledDenial === null ? $.model : $.evolve({ handledDenial: null }),

    DismissedError: ($) => $.evolve({ errorBanner: null }),
  },
  view: (h, model) => {
    const linksRes = h.queries.links;
    const linksPage = Option.getOrUndefined(AsyncResult.value(linksRes));
    const items: ReadonlyArray<ListedLink> = linksPage?.items ?? [];
    const hasMore = linksPage?.more._tag === "Available";
    const loadingMore = linksPage?.more._tag === "Loading";
    const loadingInitial = linksRes._tag === "Initial" && linksRes.waiting;
    const loadFailed = AsyncResult.isFailure(linksRes) && linksPage === undefined;
    const alertText =
      model.errorBanner ?? (loadFailed ? t("analytics.shortLinks.error.load") : null);

    if (h.props.kind === "kpi") {
      const totalClicks = items.reduce((sum, item) => sum + item.clicks, 0);
      let displayValue = totalClicks.toLocaleString("en-US");
      if (h.props.metric === "short-links-count") {
        displayValue = items.length.toLocaleString("en-US");
      } else if (h.props.metric === "short-links-avg-clicks") {
        displayValue =
          items.length === 0
            ? t("analytics.notReported")
            : Math.round(totalClicks / items.length).toLocaleString("en-US");
      }
      let sizeCls = h.props.colSpan >= 6 ? "text-3xl" : "text-2xl";
      if (h.props.rowSpan >= 3) {
        sizeCls = h.props.colSpan >= 8 ? "text-5xl" : "text-4xl";
      } else if (h.props.rowSpan === 2) {
        sizeCls = h.props.colSpan >= 6 ? "text-4xl" : "text-3xl";
      }
      return h.div
        .class("mt-auto flex flex-1 items-end justify-between gap-2 pt-1")
        .children(
          h.span
            .class(
              cn(
                "text-ink-primary font-semibold tracking-tight tabular-nums transition-[font-size] duration-150",
                sizeCls,
              ),
            )
            .children(displayValue),
        );
    }

    if (h.props.kind === "bar-horizontal" || h.props.kind === "bar-vertical") {
      const topBars: ReadonlyArray<ChartBarItem> = items
        .filter((item) => item.clicks > 0)
        .toSorted((a, b) => b.clicks - a.clicks)
        .slice(0, 6)
        .map((item) => ({
          id: item.code,
          label: shortLinkPath(item.code),
          value: item.clicks,
          color: h.props.rosterMap[item.socialAccountId]?.color ?? "var(--peal-accent)",
          detail: item.destination,
        }));
      return BarChart(h, {
        key: `short-links-top-bars-${h.props.kind}-${h.props.rowSpan}`,
        props: {
          items: [...topBars],
          ariaLabel: t("analytics.shortLinks.topLinksLabel"),
          valueLabel: t("analytics.shortLinks.col.clicks"),
          emptyLabel: t("analytics.shortLinks.emptyDescription"),
          orientation: h.props.kind === "bar-vertical" ? "vertical" : "horizontal",
          height: h.props.rowSpan >= 3 ? 312 : 196,
        },
      });
    }

    const statusFilter = h.props.filterValue;
    const visibleItems = items.filter((item) => {
      if (statusFilter === "active") {
        return !item.disabled;
      }
      if (statusFilter === "disabled") {
        return item.disabled;
      }
      return true;
    });
    const dir = h.props.sortDir === "asc" ? 1 : -1;
    const sortedItems = [...visibleItems].toSorted((a, b) => {
      const av = h.props.sortBy === "created" ? DateTime.toEpochMillis(a.createdAt) : a.clicks;
      const bv = h.props.sortBy === "created" ? DateTime.toEpochMillis(b.createdAt) : b.clicks;
      return (av - bv) * dir;
    });

    return h.div.class("flex min-h-0 flex-1 flex-col gap-2.5").children(
      AlertBanner(h, {
        key: "short-links-alert",
        message: alertText,
        onDismiss: model.errorBanner === null ? undefined : ShortLinksWidgetMsg.DismissedError(),
      }),
      loadingInitial &&
        h.div
          .class("py-6 text-center text-xs text-ink-tertiary")
          .children(t("analytics.shortLinks.loading")),
      !loadingInitial &&
        sortedItems.length === 0 &&
        h.p
          .class("m-0 py-6 text-center text-xs text-ink-tertiary")
          .children(t("analytics.shortLinks.emptyDescription")),
      sortedItems.length > 0 &&
        TableContainer(h, { class: "min-h-0 flex-1 overflow-auto border-0" }).children(
          Table(h).children(
            TableHeader(h).children(
              TableRow(h).children(
                TableHead(h, { class: "px-0 pr-3" }).children(t("analytics.shortLinks.col.link")),
                TableHead(h, { class: "px-2" }).children(t("analytics.shortLinks.col.destination")),
                TableHead(h, { class: "px-2" }).children(t("analytics.shortLinks.col.status")),
                renderSortableTableHead(h, {
                  label: t("analytics.shortLinks.col.clicks"),
                  column: "clicks",
                  activeSort: h.props.sortBy,
                  sortDir: h.props.sortDir,
                  align: "right",
                  class: "px-2",
                  onSort: ShortLinksWidgetMsg.ClickedSort({ column: "clicks" }),
                }),
                renderSortableTableHead(h, {
                  label: t("analytics.shortLinks.col.created"),
                  column: "created",
                  activeSort: h.props.sortBy,
                  sortDir: h.props.sortDir,
                  align: "left",
                  class: "px-2",
                  onSort: ShortLinksWidgetMsg.ClickedSort({ column: "created" }),
                }),
                TableHead(h, { class: "pr-0 pl-2 text-right" }).children(""),
              ),
            ),
            TableBody(h).children(
              ...sortedItems.map((link) =>
                renderShortLinkRow(
                  h,
                  link,
                  h.props.rosterMap,
                  h.props.selectedCode,
                  model.copiedCode,
                ),
              ),
            ),
          ),
        ),
      hasMore &&
        h.div.class("flex justify-center pt-1").children(
          Button(h, {
            variant: "secondary",
            size: "sm",
            onPress: ShortLinksWidgetMsg.LoadMore(),
          })
            .prop("disabled", loadingMore)
            .children(
              loadingMore ? t("analytics.shortLinks.loading") : t("analytics.shortLinks.loadMore"),
            ),
        ),
    );
  },
});
