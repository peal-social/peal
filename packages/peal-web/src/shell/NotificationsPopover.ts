import * as DateTime from "effect/DateTime";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { CheckCheck, Settings } from "lucide";
import type { Kind } from "peal-domain-notifications/Notice/Kind";
import { NoticeId } from "peal-domain-notifications/Notice/Notice.id";
import { UserId } from "peal-domain-shared/User.id";
import { AuthProvider } from "#auth/AuthProvider";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatDateTime } from "#lib/intl-cache";
import { ShellUiMessage, ShellUiProvider } from "#shell/providers";
import { NotificationsUI } from "#sync/domain";
import { Button } from "#ui/button";
import { Dialog, DialogBackdrop, DialogPopup, DialogPortal, DialogViewport } from "#ui/dialog";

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
      $.emit(FeedEvents.Closed()).send(
        ShellUiProvider,
        ShellUiMessage.OpenPreferences({ tab: "notifications" }),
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

const SignedInUnreadDot = Html.component({
  name: "SignedInUnreadDot",
  restore: false,
  props: Schema.Struct({ userId: UserId }),
  model: Schema.Null,
  message: Schema.Never,
  queries: {
    unread: {
      query: NotificationsUI.Unread,
      args: ({ props }) => ({ input: { userId: props.userId } }),
      restore: false,
    },
  },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const unreadCount = Option.getOrElse(
      Option.map(AsyncResult.value(h.queries.unread), (value) => value.count),
      () => 0,
    );
    if (unreadCount <= 0) {
      return h.span.attr("aria-hidden", "true").class("hidden");
    }
    const label = t("notifications.unreadBadge", { count: unreadCount });
    return h.span
      .attrs({ role: "status", "aria-label": label, title: label })
      .class(
        "pointer-events-none absolute top-0.5 right-0.5 size-2 rounded-full bg-brand ring-2 ring-chrome",
      );
  },
});

/**
 * Isolated unread notification indicator rendered directly on the signed-in
 * user's rail avatar (zero separate Bell icon needed in headers or rail).
 */
export const NotificationsUnreadDot = Html.component({
  name: "NotificationsUnreadDot",
  restore: false,
  props: Schema.Struct({}),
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
    return SignedInUnreadDot(h, {
      key: `notifications-unread-dot-${authUser.id}`,
      props: { userId: UserId.make(authUser.id) },
    });
  },
});

const NotificationsSheetMsg = UiSchema.TaggedEnum({
  Closed: {},
});

const NotificationsSheetEvents = UiSchema.TaggedEnum({
  Closed: {},
});

/**
 * Global notifications sheet opened from the user avatar's Account menu.
 */
export const NotificationsPopover = Html.component({
  name: "NotificationsPopover",
  restore: false,
  props: Schema.Struct({ open: Schema.Boolean }),
  model: Schema.Null,
  message: NotificationsSheetMsg,
  events: NotificationsSheetEvents,
  reads: {
    auth: { provider: AuthProvider, optional: true },
  },
}).make({
  init: () => null,
  update: {
    Closed: ($) => $.emit(NotificationsSheetEvents.Closed()),
  },
  view: (h) => {
    const authUser = h.reads.auth?.status === "signed-in" ? h.reads.auth.user : null;
    if (authUser === null) {
      return h.span.attr("aria-hidden", "true").class("hidden");
    }
    return Dialog(h, {
      key: `notifications-dialog-${authUser.id}`,
      props: { open: h.props.open },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => NotificationsSheetMsg.Closed(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        DialogPortal(h, dialog)?.children(
          DialogBackdrop(h, dialog, { class: "bg-transparent backdrop-blur-none" }),
          DialogViewport(h, dialog, { align: "right" }).children(
            DialogPopup(h, dialog, {
              variant: "sheet-right",
              class: "w-[360px] max-w-[calc(100vw-24px)] p-0",
            }).children(
              NotificationsFeed(h, {
                key: "notifications-feed",
                props: { userId: UserId.make(authUser.id) },
                onEmit: {
                  Closed: () => NotificationsSheetMsg.Closed(),
                },
              }),
            ),
          ),
        ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
    });
  },
});
