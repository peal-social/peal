import * as DateTime from "effect/DateTime";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Bell, CheckCheck, Settings } from "lucide";
import type { Kind } from "peal-domain-notifications/Notice/Kind";
import { NoticeId } from "peal-domain-notifications/Notice/Notice.id";
import { UserId } from "peal-domain-shared/User.id";
import { AuthProvider } from "#auth/AuthProvider";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatDateTime } from "#lib/intl-cache";
import { AppRoute } from "#routes";
import { NotificationsUI } from "#sync/domain";
import { Button, buttonVariants } from "#ui/button";
import { Popover, PopoverPopup, PopoverPortal, PopoverPositioner } from "#ui/popover";
import { PopoverTriggerTooltip, resetSuppressedTooltipSub } from "#ui/tooltip";

const TRIGGER_ID = "header-notifications-trigger";

const noticeSummary = (kind: Kind): string =>
  Match.value(kind).pipe(
    Match.tagsExhaustive({
      PostPublished: () => t("notifications.kind.PostPublished"),
      PostFailed: (k) =>
        k.notSent === undefined
          ? t("notifications.kind.PostFailed")
          : t("notifications.kind.PostPublishedPartial"),
      PostUnconfirmed: () => t("notifications.kind.PostUnconfirmed"),
      PostApprovalRequested: () => t("notifications.kind.PostApprovalRequested"),
      PostApproved: () => t("notifications.kind.PostApproved"),
      PostRejected: () => t("notifications.kind.PostReturned"),
      PostCommented: () => t("notifications.kind.CommentsReceivedOne"),
      CommentsReceived: (k) =>
        k.count === 1
          ? t("notifications.kind.CommentsReceivedOne")
          : t("notifications.kind.CommentsReceived", { count: k.count }),
      MessagesReceived: (k) =>
        k.count === 1
          ? t("notifications.kind.MessagesReceivedOne")
          : t("notifications.kind.MessagesReceived", { count: k.count }),
      MessagesTurnedOff: () => t("notifications.kind.SocialAccountReconnectRequired"),
      SocialAccountReconnectRequired: () => t("notifications.kind.SocialAccountReconnectRequired"),
      SocialAccountReconnectSoon: () => t("notifications.kind.SocialAccountReconnectRequired"),
      SubscriptionStarted: () => t("settings.tab.billing"),
      TrialEnding: () => t("settings.tab.billing"),
      PaymentMethodNeeded: () => t("notifications.kind.BillingPaymentFailed"),
      PlansRetiring: () => t("settings.tab.billing"),
      AllowanceReached: () => t("settings.tab.billing"),
      SpendCapUsed: () => t("settings.tab.billing"),
      SubscriptionRenewing: () => t("settings.tab.billing"),
      SubscriptionCancelled: () => t("settings.tab.billing"),
      SubscriptionWithdrawn: () => t("settings.tab.billing"),
      WebhookEndpointDisabled: () => t("notifications.kind.WebhookDisabled"),
      WebhookDeliveriesFailing: () => t("notifications.kind.WebhookFailing"),
      RecyclingEnded: () => t("notifications.kind.RecyclingEnded"),
      FeedStopped: () => t("notifications.kind.FeedStopped"),
      FollowUpsNotSent: () => t("notifications.kind.AutomationActionFailed"),
      FollowUpRuleStopped: () => t("notifications.kind.AutomationRunFailed"),
      CommentRuleStopped: () => t("notifications.kind.AutomationRunFailed"),
      VideoGenerationEnded: (k) =>
        k.outcome === "succeeded"
          ? t("notifications.kind.AutomationSummary")
          : t("notifications.kind.AutomationRunFailed"),
      SlideshowEnded: (k) =>
        k.outcome === "succeeded"
          ? t("notifications.kind.AutomationSummary")
          : t("notifications.kind.AutomationRunFailed"),
      AdConnectionReconnectRequired: () => t("notifications.kind.SocialAccountReconnectRequired"),
      AdBoostChanged: () => t("notifications.kind.AutomationSummary"),
    }),
  );

const formatNoticeTime = (utc: DateTime.Utc): string => formatDateTime(DateTime.toEpochMillis(utc));

const FeedProps = Schema.Struct({
  userId: UserId,
  workspace: Schema.String,
});

const FeedMsg = UiSchema.TaggedEnum({
  MarkedRead: { noticeId: NoticeId },
  MarkedAllRead: {},
  Settled: {},
  OpenedSettings: {},
});

const FeedEvents = UiSchema.TaggedEnum({
  Closed: {},
});

/**
 * Mounted only while the Bell popover is open so `NotificationsUI.List` is
 * fetched on demand without adding query traffic to idle screens.
 */
const NotificationsFeed = Html.component({
  name: "NotificationsFeed",
  restore: false,
  props: FeedProps,
  model: Schema.Struct({ busy: Schema.Boolean }),
  message: FeedMsg,
  events: FeedEvents,
  queries: {
    list: {
      query: NotificationsUI.List,
      args: ({ props }) => ({ input: { userId: props.userId } }),
      restore: false,
    },
  },
}).make({
  init: () => ({ busy: false }),
  update: {
    MarkedRead: ($, { noticeId }) =>
      $.model.busy
        ? $.model
        : $.evolve({ busy: true }).run(
            NotificationsUI.MarkRead.make({
              input: { userId: $.props.userId, noticeId },
            }).pipe(
              Command.match({
                onSuccess: () => FeedMsg.Settled(),
                onFailure: () => FeedMsg.Settled(),
              }),
            ),
          ),

    MarkedAllRead: ($) =>
      $.model.busy
        ? $.model
        : $.evolve({ busy: true }).run(
            NotificationsUI.MarkAllRead.make({
              input: { userId: $.props.userId },
            }).pipe(
              Command.match({
                onSuccess: () => FeedMsg.Settled(),
                onFailure: () => FeedMsg.Settled(),
              }),
            ),
          ),

    Settled: ($) => $.evolve({ busy: false }),

    OpenedSettings: ($) =>
      $.emit(FeedEvents.Closed()).run(
        Router.push(
          AppRoute,
          AppRoute.WorkspaceSettings({
            params: { workspace: $.props.workspace },
            search: { view: "notifications" },
          }),
        ).pipe(Command.asNoop),
      ),
  },
  view: (h, model) => {
    const listRes = h.queries.list;
    const pages = Option.getOrUndefined(AsyncResult.value(listRes));
    const items = pages === undefined ? [] : pages.items;
    const hasUnread = items.some((row) => !row.read);
    const failed = AsyncResult.isFailure(listRes);
    const loading = pages === undefined && !failed;

    const renderBody = () => {
      if (loading) {
        return h.p
          .class("m-0 px-3 py-6 text-center text-xs text-ink-tertiary")
          .children(t("common.loading"));
      }
      if (failed) {
        return h.p
          .attrs({ role: "alert" })
          .class("m-0 px-3 py-6 text-center text-xs text-danger-text")
          .children(t("notifications.loadError"));
      }
      if (items.length === 0) {
        return h.div
          .class("flex flex-col items-center gap-1 px-4 py-6 text-center")
          .children(
            h.p
              .class("m-0 text-xs font-medium text-ink-secondary")
              .children(t("notifications.empty")),
            h.p.class("m-0 text-[11px] text-ink-tertiary").children(t("notifications.emptyHint")),
          );
      }
      return h.ul
        .attrs({ role: "list" })
        .class("m-0 list-none p-0 divide-y-[0.5px] divide-hairline")
        .children(
          ...items.map((row) =>
            h.li.key(row.noticeId).children(
              h.button
                .attrs({
                  type: "button",
                  disabled: row.read || model.busy ? "" : undefined,
                  "aria-label": row.read
                    ? noticeSummary(row.kind)
                    : `${noticeSummary(row.kind)} — ${t("notifications.markRead")}`,
                })
                .class(
                  cn(
                    "flex w-full items-start gap-2.5 px-3 py-2.5 text-left transition-colors duration-150",
                    row.read
                      ? "text-ink-tertiary cursor-default"
                      : "bg-surface-subtle/50 text-ink-primary hover:bg-surface-active/70 cursor-pointer",
                  ),
                )
                .on("click", () =>
                  row.read ? undefined : FeedMsg.MarkedRead({ noticeId: row.noticeId }),
                )
                .children(
                  h.span
                    .attr("aria-hidden", "true")
                    .class(
                      cn(
                        "mt-1.5 size-1.5 shrink-0 rounded-full",
                        row.read ? "bg-transparent" : "bg-brand",
                      ),
                    ),
                  h.span
                    .class("min-w-0 flex-1")
                    .children(
                      h.span
                        .class(
                          cn("block truncate text-xs", row.read ? "font-normal" : "font-medium"),
                        )
                        .children(noticeSummary(row.kind)),
                      h.span
                        .class("mt-0.5 block text-[11px] text-ink-tertiary tabular-nums")
                        .children(formatNoticeTime(row.issuedAt)),
                    ),
                ),
            ),
          ),
        );
    };

    return h.div.class("flex flex-col").children(
      h.div
        .class("flex items-center justify-between gap-2 border-b-[0.5px] border-hairline px-3 py-2")
        .children(
          h.span.class("text-xs font-medium text-ink-primary").children(t("notifications.title")),
          Button(h, {
            variant: "ghost",
            size: "sm",
            props: { disabled: !hasUnread || model.busy },
            onPress: FeedMsg.MarkedAllRead(),
          }).children(icon(h, CheckCheck, { class: "size-3" }), t("notifications.markAllRead")),
        ),
      h.div
        .class("max-h-[320px] min-h-[96px] overflow-y-auto divide-y-[0.5px] divide-hairline")
        .children(renderBody()),
      h.div
        .class("flex items-center justify-end border-t-[0.5px] border-hairline px-2 py-1.5")
        .children(
          Button(h, {
            variant: "ghost",
            size: "sm",
            onPress: FeedMsg.OpenedSettings(),
          }).children(
            icon(h, Settings, { class: "size-3 text-ink-tertiary" }),
            t("notifications.settingsLink"),
          ),
        ),
    );
  },
});

const SignedInPopoverProps = Schema.Struct({
  userId: UserId,
  workspace: Schema.String,
});

const PopoverMsg = UiSchema.TaggedEnum({
  SetOpen: { open: Schema.Boolean },
  SetTipOpen: { open: Schema.Boolean },
});

const SignedInNotificationsPopover = Html.component({
  name: "SignedInNotificationsPopover",
  restore: false,
  props: SignedInPopoverProps,
  model: Schema.Struct({ open: Schema.Boolean, tipOpen: Schema.Boolean }),
  message: PopoverMsg,
  queries: {
    unread: {
      query: NotificationsUI.Unread,
      args: ({ props }) => ({ input: { userId: props.userId } }),
      restore: false,
    },
  },
}).make({
  init: () => ({ open: false, tipOpen: false }),
  update: {
    SetOpen: ($, { open }) =>
      $.model.open === open ? $.model : $.evolve({ open, tipOpen: false }),

    SetTipOpen: ($, { open }) => ($.model.tipOpen === open ? $.model : $.evolve({ tipOpen: open })),
  },
  subscriptions: ({ model }) =>
    resetSuppressedTooltipSub(model.tipOpen, model.open, PopoverMsg.SetTipOpen({ open: false })),
  view: (h, model) => {
    const unreadCount = Option.getOrElse(
      Option.map(AsyncResult.value(h.queries.unread), (value) => value.count),
      () => 0,
    );
    const label =
      unreadCount > 0
        ? t("notifications.unreadBadge", { count: unreadCount })
        : t("notifications.title");

    return PopoverTriggerTooltip(h, {
      key: "notifications-tooltip",
      open: model.tipOpen,
      popoverOpen: model.open,
      label: t("notifications.title"),
      side: "bottom",
      onTipOpenChange: (open) => PopoverMsg.SetTipOpen({ open }),
      renderPopover: (tooltip) =>
        Popover(h, {
          key: "notifications-popover",
          props: {
            open: model.open,
            side: "bottom",
            align: "end",
            sideOffset: 6,
          },
          onEmit: {
            RequestedOpen: () => PopoverMsg.SetOpen({ open: true }),
            RequestedClose: () => PopoverMsg.SetOpen({ open: false }),
            Settled: () => undefined,
          },
          view: (popover) =>
            h.span.class("inline-flex").children(
              popover
                .trigger({
                  element: tooltip
                    .trigger(h.button.attrs({ type: "button", "aria-label": label }))
                    .id(TRIGGER_ID)
                    .class(
                      buttonVariants({
                        variant: model.open ? "pill-active" : "pill-ghost",
                        size: "icon-pill",
                      }),
                    ),
                })
                .children(
                  h.span
                    .class("relative inline-flex items-center justify-center")
                    .children(
                      icon(h, Bell),
                      unreadCount > 0 &&
                        h.span
                          .attr("aria-hidden", "true")
                          .class("absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-brand"),
                    ),
                ),
              PopoverPortal(h, popover)?.children(
                PopoverPositioner(h, popover).children(
                  PopoverPopup(h, popover, {
                    class: "w-[340px] max-w-[calc(100vw-24px)] p-0",
                  }).children(
                    NotificationsFeed(h, {
                      key: "notifications-feed",
                      props: {
                        userId: h.props.userId,
                        workspace: h.props.workspace,
                      },
                      onEmit: {
                        Closed: () => PopoverMsg.SetOpen({ open: false }),
                      },
                    }),
                  ),
                ),
              ),
            ),
        }),
    });
  },
});

/**
 * Header Row 1 Bell notifications control backed by `peal-domain-notifications`.
 * Renders nothing when signed out so anonymous surfaces never trigger session queries.
 */
export const NotificationsPopover = Html.component({
  name: "NotificationsPopover",
  restore: false,
  props: Schema.Struct({ workspace: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    auth: { provider: AuthProvider, optional: true },
  },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const authUser = h.reads.auth?.status === "signed-in" ? h.reads.auth.user : null;
    if (authUser === null) {
      return h.span.attr("aria-hidden", "true").class("hidden");
    }
    return SignedInNotificationsPopover(h, {
      key: `notifications-popover-${authUser.id}`,
      props: {
        userId: UserId.make(authUser.id),
        workspace: h.props.workspace,
      },
    });
  },
});
