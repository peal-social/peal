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
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { SplitInspector } from "#collection/SplitInspector";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatShortDate } from "#lib/intl-cache";
import { channelSummaryOf, webAddress } from "#lib/platforms";
import { ShortLinksUI } from "#sync/domain";
import {
  DenialTagSchema,
  extractInfiniteQueryDenialTag,
  extractQueryDenialTag,
  isRejectionQueryCause,
} from "#sync/refusals";
import { Badge, BadgeDot } from "#ui/badge";
import { Button } from "#ui/button";
import { Card } from "#ui/card";
import { BarChart, type ChartBarItem } from "#ui/chart";
import { Empty } from "#ui/empty";
import { EmptyAnalyticsIllustration } from "#ui/empty-illustrations";
import { AlertBanner } from "#ui/feedback";
import { Switch } from "#ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "#ui/table";
import { ToastProvider, toastError, toastSuccess } from "#ui/toast";
import { shortLinkFullUrl, shortLinkPath } from "./shared.ts";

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

const ShortLinkClicksInspector = Html.component({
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

const RosterSummarySchema = Schema.Struct({
  label: Schema.String,
  color: Schema.String,
});

const ShortLinksTabProps = Schema.Struct({
  workspaceId: WorkspaceId,
  from: CalendarDay,
  to: CalendarDay,
  selectedAccountId: Schema.NullOr(SocialAccountId),
  rosterMap: Schema.Record(Schema.String, RosterSummarySchema),
});

const ShortLinksTabModel = Schema.Struct({
  selectedCode: Schema.NullOr(ShortCode),
  copiedCode: Schema.NullOr(ShortCode),
  savingDefault: Schema.Boolean,
  errorBanner: Schema.NullOr(Schema.String),
  handledDenial: Schema.NullOr(DenialTagSchema),
});

const ShortLinksTabMsg = UiSchema.TaggedEnum({
  SelectedLink: { code: Schema.NullOr(ShortCode) },
  CopyLink: { code: ShortCode },
  CopiedLink: { code: ShortCode },
  ToggledDefault: { byDefault: Schema.Boolean },
  DefaultSaved: { byDefault: Schema.Boolean },
  DefaultFailed: { message: Schema.String },
  LoadMore: {},
  DetectedDenial: { tag: DenialTagSchema },
  PermissionDenied: {},
  QueryRecovered: {},
  DismissedError: {},
});

const ShortLinksTabEvents = UiSchema.TaggedEnum({
  WorkspaceRevoked: { workspaceId: WorkspaceId },
});

const renderShortLinkRow = (
  h: Html.H<typeof ShortLinksTabMsg.Type>,
  link: ListedLink,
  rosterMap: Readonly<Record<string, { readonly label: string; readonly color: string }>>,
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
            .on("click", ShortLinksTabMsg.SelectedLink({ code: link.code }))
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
        formatShortDate(DateTime.toEpochMillis(link.createdAt)),
      ),
      TableCell(h, { class: "pr-0 pl-2 text-right" }).children(
        Button(h, {
          variant: "pill-ghost",
          size: "icon-xs",
          onPress: ShortLinksTabMsg.CopyLink({ code: link.code }),
        })
          .attr("aria-label", t("analytics.shortLinks.copy"))
          .children(icon(h, copied ? Check : Copy, { class: "size-3.5" })),
      ),
    );
};

export type RosterSummary = typeof RosterSummarySchema.Type;

export const buildRosterSummaryMap = (roster: Readonly<Record<string, RosterEntry>>) => {
  const out: Record<string, RosterSummary> = {};
  for (const id of Object.keys(roster)) {
    const summary = channelSummaryOf(id, roster);
    out[id] = { label: summary.label, color: summary.color };
  }
  return out;
};

/**
 * Live Short Links sub-tab inside Analytics backed by `ShortLinksUI.List`,
 * `ShortLinksUI.Default`, `ShortLinksUI.ChooseDefault`, and `ShortLinksUI.Clicks`.
 */
export const ShortLinksTab = Html.component({
  name: "ShortLinksTab",
  restore: false,
  props: ShortLinksTabProps,
  model: ShortLinksTabModel,
  message: ShortLinksTabMsg,
  events: ShortLinksTabEvents,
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
          return ShortLinksTabMsg.DetectedDenial({ tag: denial });
        }
        if (AsyncResult.isFailure(result)) {
          if (isRejectionQueryCause(result.cause, "MissingPermission")) {
            return ShortLinksTabMsg.PermissionDenied();
          }
          return undefined;
        }
        return ShortLinksTabMsg.QueryRecovered();
      },
    },
    setting: {
      query: ShortLinksUI.Default,
      args: ({ props }) => ({ key: props.workspaceId }),
      restore: false,
      onChange: (result) => {
        if (!AsyncResult.isFailure(result)) {
          return undefined;
        }
        const denial = extractQueryDenialTag(result.cause);
        return denial === null ? undefined : ShortLinksTabMsg.DetectedDenial({ tag: denial });
      },
    },
  },
}).make({
  init: () => ({
    selectedCode: null,
    copiedCode: null,
    savingDefault: false,
    errorBanner: null,
    handledDenial: null,
  }),
  update: {
    SelectedLink: ($, { code }) =>
      $.evolve({ selectedCode: $.model.selectedCode === code ? null : code }),

    CopyLink: ($, { code }) =>
      $.run(
        CopyShortLinkCommand.make({ code }).pipe(
          Command.map(() => ShortLinksTabMsg.CopiedLink({ code })),
        ),
      ),

    CopiedLink: ($, { code }) =>
      $.evolve({ copiedCode: code }).send(
        ToastProvider,
        toastSuccess(`short-link-copy-${code}`, t("analytics.shortLinks.copied")),
      ),

    ToggledDefault: ($, { byDefault }) =>
      $.evolve({ savingDefault: true, errorBanner: null }).run(
        ShortLinksUI.ChooseDefault.make({
          input: { workspaceId: $.props.workspaceId, byDefault },
        }).pipe(
          Command.match({
            onSuccess: () => ShortLinksTabMsg.DefaultSaved({ byDefault }),
            onFailure: () =>
              ShortLinksTabMsg.DefaultFailed({
                message: t("analytics.shortLinks.error.toggle"),
              }),
          }),
        ),
      ),

    DefaultSaved: ($, { byDefault }) =>
      $.evolve({ savingDefault: false }).send(
        ToastProvider,
        toastSuccess(
          "short-links-default",
          byDefault
            ? t("analytics.shortLinks.defaultEnabled")
            : t("analytics.shortLinks.defaultDisabled"),
        ),
      ),

    DefaultFailed: ($, { message }) =>
      $.evolve({ savingDefault: false, errorBanner: message }).send(
        ToastProvider,
        toastError("short-links-default-err", message),
      ),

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
        : next.emit(ShortLinksTabEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }));
    },

    PermissionDenied: ($) => $.evolve({ errorBanner: t("analytics.error.permission") }),

    QueryRecovered: ($) =>
      $.model.handledDenial === null ? $.model : $.evolve({ handledDenial: null }),

    DismissedError: ($) => $.evolve({ errorBanner: null }),
  },
  view: (h, model) => {
    const linksRes = h.queries.links;
    const linksPage = Option.getOrUndefined(AsyncResult.value(linksRes));
    const entries = linksPage?.items ?? [];
    const loading = linksRes._tag === "Initial" && linksRes.waiting;
    const failed = AsyncResult.isFailure(linksRes) && linksPage === undefined;

    const settingSnap = Option.getOrUndefined(AsyncResult.value(h.queries.setting));
    const byDefault =
      settingSnap === undefined
        ? false
        : Option.getOrElse(settingSnap.state, () => ({ byDefault: false })).byDefault;

    const totalClicks = entries.reduce((sum, item) => sum + item.clicks, 0);
    const alertText = model.errorBanner ?? (failed ? t("analytics.shortLinks.error.load") : null);
    const selectedLink =
      model.selectedCode === null
        ? null
        : (entries.find((item) => item.code === model.selectedCode) ?? null);
    const selectedChannel =
      selectedLink === null
        ? { label: "", color: "var(--peal-accent)" }
        : (h.props.rosterMap[selectedLink.socialAccountId] ?? {
            label: selectedLink.socialAccountId.slice(0, 8),
            color: "var(--peal-accent)",
          });

    const topLinkBars: ReadonlyArray<ChartBarItem> = entries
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

    const renderMainContent = () => {
      if (loading) {
        return h.div
          .attrs({ role: "status", "aria-live": "polite" })
          .class("flex flex-1 items-center justify-center p-8 text-xs text-ink-tertiary")
          .children(t("analytics.shortLinks.loading"));
      }
      if (entries.length === 0) {
        return Empty(h, {
          illustration: EmptyAnalyticsIllustration(h),
          title: t("analytics.shortLinks.emptyTitle"),
          description: t("analytics.shortLinks.emptyDescription"),
        });
      }

      return h.div.class("flex flex-col gap-4").children(
        topLinkBars.length > 0 &&
          Card(h, { class: "flex flex-col gap-2 rounded-control p-3 shadow-none" }).children(
            h.h2
              .class("m-0 text-[13px] font-medium text-ink-primary")
              .children(t("analytics.shortLinks.topLinksTitle")),
            BarChart(h, {
              key: "short-links-top-bars",
              props: {
                items: [...topLinkBars],
                ariaLabel: t("analytics.shortLinks.topLinksLabel"),
                valueLabel: t("analytics.shortLinks.col.clicks"),
                emptyLabel: t("analytics.shortLinks.emptyTitle"),
                orientation: "horizontal",
              },
            }),
          ),
        Card(h, { class: "flex flex-col gap-2 rounded-control p-3 shadow-none" }).children(
          h.h2
            .class("m-0 text-[13px] font-medium text-ink-primary")
            .children(t("analytics.shortLinks.tableTitle")),
          TableContainer(h, {
            label: t("analytics.shortLinks.tableTitle"),
            class: "rounded-none border-0 bg-transparent",
          }).children(
            Table(h, { class: "text-xs" }).children(
              TableHeader(h).children(
                TableRow(h, { class: "hover:bg-transparent" }).children(
                  TableHead(h, { class: "h-7 px-0 pr-3" }).children(
                    t("analytics.shortLinks.col.link"),
                  ),
                  TableHead(h, { class: "h-7 px-2" }).children(
                    t("analytics.shortLinks.col.destination"),
                  ),
                  TableHead(h, { class: "h-7 px-2" }).children(
                    t("analytics.shortLinks.col.status"),
                  ),
                  TableHead(h, { class: "h-7 px-2 text-right" }).children(
                    t("analytics.shortLinks.col.clicks"),
                  ),
                  TableHead(h, { class: "h-7 px-2" }).children(
                    t("analytics.shortLinks.col.created"),
                  ),
                  TableHead(h, { class: "h-7 pr-0 pl-2 text-right" }),
                ),
              ),
              TableBody(h).children(
                ...entries.map((link) =>
                  renderShortLinkRow(
                    h,
                    link,
                    h.props.rosterMap,
                    model.selectedCode,
                    model.copiedCode,
                  ),
                ),
              ),
            ),
          ),
          linksPage?.more._tag === "Available" &&
            h.div.class("flex justify-center pt-1").children(
              Button(h, {
                variant: "secondary",
                size: "sm",
                onPress: ShortLinksTabMsg.LoadMore(),
              }).children(t("analytics.shortLinks.loadMore")),
            ),
        ),
      );
    };

    return h.div.class("flex min-h-0 flex-1 items-stretch overflow-hidden").children(
      h.div
        .class(
          "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 py-3 " +
            "pb-[calc(5.5rem+env(safe-area-inset-bottom))] tablet:pb-6",
        )
        .children(
          AlertBanner(h, {
            key: "short-links-alert",
            message: alertText,
            onDismiss: model.errorBanner === null ? undefined : ShortLinksTabMsg.DismissedError(),
          }),
          // Summary metrics + workspace default toggle
          Card(h, {
            class:
              "flex flex-row flex-wrap items-center justify-between gap-4 rounded-control bg-surface-subtle p-3 shadow-none",
          }).children(
            h.div
              .class("flex items-center gap-6")
              .children(
                h.div
                  .class("flex flex-col gap-0.5")
                  .children(
                    h.span
                      .class("text-[11px] font-medium text-ink-tertiary")
                      .children(t("analytics.shortLinks.activeCount")),
                    h.span
                      .class(
                        "text-lg font-semibold tracking-[-0.02em] text-ink-primary tabular-nums",
                      )
                      .children(entries.length.toLocaleString("en-US")),
                  ),
                h.div
                  .class("flex flex-col gap-0.5")
                  .children(
                    h.span
                      .class("text-[11px] font-medium text-ink-tertiary")
                      .children(t("analytics.shortLinks.totalClicks")),
                    h.span
                      .class(
                        "text-lg font-semibold tracking-[-0.02em] text-ink-primary tabular-nums",
                      )
                      .children(totalClicks.toLocaleString("en-US")),
                  ),
              ),
            h.div.class("flex items-center gap-3").children(
              h.div
                .class("flex flex-col")
                .children(
                  h.span
                    .class("text-xs font-medium text-ink-primary")
                    .children(t("analytics.shortLinks.defaultToggle")),
                  h.span
                    .class("text-[11px] text-ink-tertiary")
                    .children(t("analytics.shortLinks.defaultDescription")),
                ),
              Switch(h, {
                props: {
                  checked: byDefault,
                  disabled: model.savingDefault,
                },
                label: t("analytics.shortLinks.defaultToggle"),
                onToggle: ({ checked }) => ShortLinksTabMsg.ToggledDefault({ byDefault: checked }),
              }),
            ),
          ),
          renderMainContent(),
        ),
      SplitInspector(h, {
        key: "short-links-inspector",
        props: {
          open: selectedLink !== null,
          title: selectedLink === null ? "" : shortLinkPath(selectedLink.code),
          ...(selectedLink === null ? {} : { subtitle: selectedLink.destination }),
        },
        onEmit: {
          RequestedClose: () => ShortLinksTabMsg.SelectedLink({ code: null }),
          SelectedTab: () => undefined,
        },
        slots: {
          body:
            selectedLink === null
              ? undefined
              : ShortLinkClicksInspector(h, {
                  key: `sl-clicks-${selectedLink.code}`,
                  props: {
                    code: selectedLink.code,
                    channelLabel: selectedChannel.label,
                    channelColor: selectedChannel.color,
                    fallbackDestination: selectedLink.destination,
                    fallbackCreatedMs: DateTime.toEpochMillis(selectedLink.createdAt),
                    fallbackDisabled: selectedLink.disabled,
                  },
                }),
        },
      }),
    );
  },
});
