import { Array as Arr, DateTime, Option, Order, Schema, Stream } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, Subscription, UiSchema } from "effect/ui";
import type { View } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  Archive,
  CheckCheck,
  ExternalLink,
  Eye,
  EyeOff,
  ListFilter,
  MessageSquare,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
} from "lucide";
import { CommentId } from "peal-domain-inbox/Comment/Comment.id";
import { CommentRow } from "peal-domain-inbox/Comment/CommentStore";
import { ReplyId } from "peal-domain-inbox/Comment/Reply.id";
import type { ConversationState } from "peal-domain-inbox/Conversation/Conversation.aggregate";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import { ConversationRow } from "peal-domain-inbox/Conversation/ConversationStore";
import { MessageId } from "peal-domain-inbox/Conversation/Message.id";
import { Platform } from "peal-domain-inbox/Platform";
import { ReviewId } from "peal-domain-inbox/Review/Review.id";
import { ReviewRow } from "peal-domain-inbox/Review/Reviews.query";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { platformMark } from "peal-ui/effect/brand-mark";
import {
  emptyInboxIllustration,
  emptyReviewsIllustration,
} from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import { uiAlertDialog } from "peal-ui/effect/overlays";
import { IconPopover } from "peal-ui/effect/overlays/icon-popover";
import {
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiFilterChip,
  uiLinkButton,
  uiSearchField,
  uiSkeleton,
  uiToggleGroup,
} from "peal-ui/effect/primitives";
import { uiDataList } from "peal-ui/effect/workspace/data-list";
import { uiCommentRow } from "peal-ui/effect/workspace/detail-page";
import {
  displayPopoverClass,
  filterPopoverClass,
  uiActiveFiltersBar,
  uiFilterOption,
  uiFilterPopover,
  uiFilterPopoverFooter,
  uiFilterSection,
} from "peal-ui/effect/workspace/list-popovers";
import { uiContextList } from "peal-ui/effect/workspace/rail";
import { uiViewTabs } from "peal-ui/effect/workspace/view-bar";
import { InboxUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { channelTitle } from "#channels/channel-name.ts";
import { createTranslator } from "#i18n/translator.ts";
import { commentTargetOf } from "#inbox/comment-target.ts";
import { choiceOnDraft, replyChoice } from "#inbox/composer-choice.ts";
import {
  authorAvatar,
  detailHeading,
  formatTimestamp,
  replyComposer,
  sentRow,
} from "#inbox/inbox-detail.ts";
import {
  conversationIdOf,
  conversationSegmentOf,
  inboxQueryOf,
  inboxStateOfParams,
  inboxViews,
  knownThreadFilter,
  threadIdOf,
  threadSegmentOf,
  threadsInput,
  withInboxQuery,
} from "#inbox/inbox-query.ts";
import type { InboxState, InboxView } from "#inbox/inbox-query.ts";
import {
  inboxConversationRow,
  inboxListSkeleton,
  inboxReviewRow,
  inboxThreadRow,
} from "#inbox/inbox-rows.ts";
import { outgoingShown } from "#inbox/outgoing.ts";
import { replyFit, replyFits } from "#inbox/reply-text.ts";
import {
  hasLocationReply,
  replyPending,
  replyStatusOf,
  reviewTargetOf,
} from "#inbox/review-target.ts";
import { nestComments, oldestFirst, pendingReplyOf, stateOf } from "#inbox/thread-tree.ts";
import { unreadNow } from "#inbox/unread.ts";
import { isWebAddress } from "#posts/permalink.ts";
import { AppRoute, localizedRouteOf, localizePath } from "#routes.ts";
import {
  inboxListDefaults,
  InboxListPrefs,
  InboxListPrefsMsg,
  InboxOrderSchema,
  narrowedBelowSidebarStream,
} from "#shell/context-lists.ts";

const ComposerChoiceSchema = Schema.Struct({
  id: Schema.String,
  replied: Schema.Boolean,
  written: Schema.Boolean,
});

/** A channel as the roster gives it: what the list names it by. */
interface RosterAccount {
  readonly displayName: string | null;
  readonly handle: string;
  readonly label: string | null;
  readonly platform: string;
}

const isKnownState = <S extends { readonly _tag: string }>(
  state: S,
): state is Extract<S, { readonly _tag: "Known" }> => state._tag === "Known";

const handlingStateOf = <S extends { readonly _tag: string }, E>(
  result: AsyncResult.AsyncResult<{ readonly state: Option.Option<S> }, E>,
): Extract<S, { readonly _tag: "Known" }> | null =>
  Option.match(AsyncResult.value(result), {
    onNone: () => null,
    onSome: ({ state }) =>
      Option.match(state, {
        onNone: () => null,
        onSome: (s) => (isKnownState(s) ? s : null),
      }),
  });

const rawViewStateOf = <S, E>(
  result: AsyncResult.AsyncResult<{ readonly state: Option.Option<S> }, E>,
): S | null =>
  Option.match(AsyncResult.value(result), {
    onNone: () => null,
    onSome: ({ state }) => Option.getOrNull(state),
  });

const outboxMessagesOf = <M, S extends { readonly _tag: string }, E>(
  result: AsyncResult.AsyncResult<{ readonly state: Option.Option<S> }, E>,
  messagesOf: (known: Extract<S, { readonly _tag: "Known" }>) => readonly M[],
): readonly M[] => {
  const known = handlingStateOf(result);

  return known === null ? [] : messagesOf(known);
};

const inboxSearchOf = (state: InboxState) => {
  const params = new URLSearchParams(inboxQueryOf(state));
  const channel = params.get("channel");
  const status = params.get("status");
  const view = params.get("view");

  return {
    ...(channel !== null ? { channel } : {}),
    ...(status !== null ? { status } : {}),
    ...(view !== null ? { view } : {}),
  };
};

const inboxRouteOf = (
  props: {
    readonly activeId: string | null;
    readonly activeKind: "comment" | "message" | "none" | "review";
    readonly workspaceId: string;
  },
  state: InboxState,
) => {
  const baseSearch = inboxSearchOf(state);
  // While a review or conversation is open, omitting `?view=` makes
  // `inboxAskedOf` fall back to the open item's kind; keep `view: "comments"`
  // explicit so selecting Comments switches the list instead of snapping back.
  const search =
    state.view === "comments" && (props.activeKind === "review" || props.activeKind === "message")
      ? { ...baseSearch, view: "comments" }
      : baseSearch;

  if (props.activeKind === "comment" && props.activeId !== null) {
    return AppRoute.WorkspaceInboxThread({
      params: { threadId: props.activeId, workspaceId: props.workspaceId },
      search,
    });
  }

  if (props.activeKind === "review" && props.activeId !== null) {
    return AppRoute.WorkspaceInboxReview({
      params: { threadId: props.activeId, workspaceId: props.workspaceId },
      search,
    });
  }

  if (props.activeKind === "message" && props.activeId !== null) {
    return AppRoute.WorkspaceInboxMessage({
      params: { conversationId: props.activeId, workspaceId: props.workspaceId },
      search,
    });
  }

  return AppRoute.WorkspaceInbox({
    params: { workspaceId: props.workspaceId },
    search,
  });
};

// ---------------------------------------------------------------------------
// Single Comment Card with live Handling view, Reply composer (or shared
// thread composer selection), Hide/Unhide, Archive/Open, and manual
// confirmation for unconfirmed replies (NEVER resend on unconfirmed).
// ---------------------------------------------------------------------------

const CommentCommandError = Schema.Union([
  InboxUI.ArchiveComment.error,
  InboxUI.ConfirmReply.error,
  InboxUI.ModerateComment.error,
  InboxUI.OpenComment.error,
  InboxUI.ReplyToComment.error,
]);

const CommentRetryAction = Schema.Union([
  Schema.TaggedStruct("Archive", { archived: Schema.Boolean }),
  Schema.TaggedStruct("ConfirmReply", { found: Schema.Boolean, replyId: Schema.String }),
  Schema.TaggedStruct("Moderate", { action: Schema.Literals(["hide", "unhide"]) }),
  Schema.TaggedStruct("Reply", { text: Schema.String }),
]);

const CommentItemEvents = UiSchema.TaggedEnum({
  SelectedForReply: { commentId: Schema.String },
});

const CommentItemMsg = UiSchema.TaggedEnum({
  ChangedReplyText: { value: Schema.String },
  ClickedArchive: { archived: Schema.Boolean },
  ClickedConfirmReply: { found: Schema.Boolean, replyId: Schema.String },
  ClickedModerate: { action: Schema.Literals(["hide", "unhide"]) },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryFailedReply: { text: Schema.String },
  ClickedToggleReply: {},
  CommandDone: {},
  CommandFailed: { action: CommentRetryAction, failure: CommentCommandError },
  ReplySubmitted: {},
});

export const CommentItem = Html.component({
  events: CommentItemEvents,
  message: CommentItemMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(
      Schema.Struct({
        action: CommentRetryAction,
        error: CommentCommandError,
      }),
    ),
    replyOpen: Schema.Boolean,
    replyText: Schema.String,
    submitting: Schema.Boolean,
  }),
  name: "CommentItem",
  props: Schema.Struct({
    archived: Schema.Boolean,
    authorHandle: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    authorName: Schema.String,
    canHide: Schema.Boolean,
    canReply: Schema.Boolean,
    comment: Schema.optionalKey(CommentRow),
    commentId: Schema.String,
    fromSocialAccount: Schema.Boolean,
    locale: Schema.Literals(["en", "fr"]),
    permalink: Schema.NullOr(Schema.String),
    platform: Schema.optionalKey(Platform),
    shown: Schema.Boolean,
    targeted: Schema.optionalKey(Schema.Boolean),
    text: Schema.String,
    useSharedComposer: Schema.optionalKey(Schema.Boolean),
    workspaceId: Schema.optionalKey(Schema.String),
    writtenAtLabel: Schema.String,
  }),
  queries: {
    handling: {
      args: ({ props }) => ({ key: CommentId.make(props.commentId) }),
      query: InboxUI.Handling,
    },
  },
}).make({
  init: () => ({
    failure: null,
    replyOpen: false,
    replyText: "",
    submitting: false,
  }),
  update: {
    ChangedReplyText: ($, { value }) => $.evolve({ failure: null, replyText: value }),
    ClickedArchive: ($, { archived }) => {
      if ($.model.submitting) {
        return $.model;
      }

      const commentId = CommentId.make($.props.commentId);
      const action = { _tag: "Archive" as const, archived };

      return $.evolve({ failure: null, submitting: true }).run(
        archived
          ? InboxUI.OpenComment.make({ input: { commentId } }).pipe(
              Command.match({
                onFailure: (failure) => CommentItemMsg.CommandFailed({ action, failure }),
                onSuccess: () => CommentItemMsg.CommandDone(),
              }),
            )
          : InboxUI.ArchiveComment.make({ input: { commentId } }).pipe(
              Command.match({
                onFailure: (failure) => CommentItemMsg.CommandFailed({ action, failure }),
                onSuccess: () => CommentItemMsg.CommandDone(),
              }),
            ),
      );
    },
    ClickedConfirmReply: ($, { found, replyId }) => {
      if ($.model.submitting) {
        return $.model;
      }

      const action = { _tag: "ConfirmReply" as const, found, replyId };

      return $.evolve({ failure: null, submitting: true }).run(
        InboxUI.ConfirmReply.make({
          input: {
            commentId: CommentId.make($.props.commentId),
            found,
            replyId: ReplyId.make(replyId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => CommentItemMsg.CommandFailed({ action, failure }),
            onSuccess: () => CommentItemMsg.CommandDone(),
          }),
        ),
      );
    },
    ClickedModerate: ($, { action }) => {
      if ($.model.submitting) {
        return $.model;
      }

      const retryAction = { _tag: "Moderate" as const, action };

      return $.evolve({ failure: null, submitting: true }).run(
        InboxUI.ModerateComment.make({
          input: {
            action,
            commentId: CommentId.make($.props.commentId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => CommentItemMsg.CommandFailed({ action: retryAction, failure }),
            onSuccess: () => CommentItemMsg.CommandDone(),
          }),
        ),
      );
    },
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.submitting || $.model.failure === null) {
        return $.model;
      }

      const { action } = $.model.failure;
      const commentId = CommentId.make($.props.commentId);

      switch (action._tag) {
        case "Archive": {
          return $.evolve({ failure: null, submitting: true }).run(
            action.archived
              ? InboxUI.OpenComment.make({ commandId, input: { commentId } }).pipe(
                  Command.match({
                    onFailure: (failure) => CommentItemMsg.CommandFailed({ action, failure }),
                    onSuccess: () => CommentItemMsg.CommandDone(),
                  }),
                )
              : InboxUI.ArchiveComment.make({ commandId, input: { commentId } }).pipe(
                  Command.match({
                    onFailure: (failure) => CommentItemMsg.CommandFailed({ action, failure }),
                    onSuccess: () => CommentItemMsg.CommandDone(),
                  }),
                ),
          );
        }

        case "ConfirmReply": {
          return $.evolve({ failure: null, submitting: true }).run(
            InboxUI.ConfirmReply.make({
              commandId,
              input: {
                commentId,
                found: action.found,
                replyId: ReplyId.make(action.replyId),
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => CommentItemMsg.CommandFailed({ action, failure }),
                onSuccess: () => CommentItemMsg.CommandDone(),
              }),
            ),
          );
        }

        case "Moderate": {
          return $.evolve({ failure: null, submitting: true }).run(
            InboxUI.ModerateComment.make({
              commandId,
              input: {
                action: action.action,
                commentId,
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => CommentItemMsg.CommandFailed({ action, failure }),
                onSuccess: () => CommentItemMsg.CommandDone(),
              }),
            ),
          );
        }

        case "Reply": {
          return $.evolve({ failure: null, submitting: true }).run(
            InboxUI.ReplyToComment.make({
              commandId,
              input: {
                commentId,
                text: action.text,
              },
            }).pipe(
              Command.match({
                onFailure: (failure) => CommentItemMsg.CommandFailed({ action, failure }),
                onSuccess: () => CommentItemMsg.CommandDone(),
              }),
            ),
          );
        }
      }
    },
    ClickedRetryFailedReply: ($, { text }) => {
      const trimmed = text.trim();
      const handlingState = handlingStateOf($.queries.handling);
      const pending = pendingReplyOf(handlingState?.replies ?? []);

      if ($.model.submitting || pending !== null || trimmed === "") {
        return $.model;
      }

      const action = { _tag: "Reply" as const, text: trimmed };

      return $.evolve({ failure: null, submitting: true }).run(
        InboxUI.ReplyToComment.make({
          input: {
            commentId: CommentId.make($.props.commentId),
            text: trimmed,
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => CommentItemMsg.CommandFailed({ action, failure }),
            onSuccess: () => CommentItemMsg.CommandDone(),
          }),
        ),
      );
    },
    ClickedToggleReply: ($) =>
      $.props.useSharedComposer === true
        ? $.emit(CommentItemEvents.SelectedForReply({ commentId: $.props.commentId }))
        : $.evolve({ failure: null, replyOpen: !$.model.replyOpen }),
    CommandDone: ($) =>
      $.evolve({ failure: null, replyOpen: false, replyText: "", submitting: false }),
    CommandFailed: ($, { action, failure }) =>
      $.evolve({ failure: { action, error: failure }, submitting: false }),
    ReplySubmitted: ($) => {
      const trimmed = $.model.replyText.trim();
      const handlingState = handlingStateOf($.queries.handling);
      const pending = pendingReplyOf(handlingState?.replies ?? []);
      const fit =
        $.props.platform !== undefined
          ? replyFit($.props.platform, $.props.authorHandle ?? null, $.model.replyText)
          : null;

      if (
        $.model.submitting ||
        pending !== null ||
        trimmed === "" ||
        (fit !== null && !replyFits(fit))
      ) {
        return $.model;
      }

      const action = { _tag: "Reply" as const, text: trimmed };

      return $.evolve({ failure: null, submitting: true }).run(
        InboxUI.ReplyToComment.make({
          input: {
            commentId: CommentId.make($.props.commentId),
            text: trimmed,
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => CommentItemMsg.CommandFailed({ action, failure }),
            onSuccess: () => CommentItemMsg.CommandDone(),
          }),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    const handlingState = handlingStateOf(h.queries.handling);

    const replies = handlingState?.replies ?? [];
    const moderation = handlingState?.moderation;
    const isHidden =
      moderation !== undefined && moderation.action === "hide" && moderation.status._tag === "Done";
    const isArchived = handlingState?.archived ?? h.props.archived;
    const pendingStatus = pendingReplyOf(replies);
    const hasPendingReply = pendingStatus !== null;
    const hasAnsweredReply = replies.some((r) => r.status._tag !== "Failed");
    const commentState =
      h.props.comment !== undefined
        ? stateOf({
            ...h.props.comment,
            answered: h.props.comment.answered || hasAnsweredReply,
            archived: isArchived,
          })
        : !h.props.shown
          ? ("deleted" as const)
          : isArchived
            ? ("archived" as const)
            : hasAnsweredReply
              ? ("answered" as const)
              : ("new" as const);
    const isExpired = h.props.comment?.expired === true;
    const fit =
      h.props.platform !== undefined
        ? replyFit(h.props.platform, h.props.authorHandle ?? null, model.replyText)
        : null;
    const canSubmitInline =
      !model.submitting &&
      !hasPendingReply &&
      (fit !== null ? replyFits(fit) : model.replyText.trim() !== "");
    const platformName =
      h.props.platform !== undefined
        ? tr.t("ChannelsPage.platform", { platform: h.props.platform })
        : tr.t("Inbox.comment.somePlatform");
    const answerable = !h.props.fromSocialAccount && commentState !== "deleted";
    const writtenAt = h.props.comment?.writtenAt;

    return uiCommentRow(h, {
      // Named for whoever wrote it: the channel itself for its own comments,
      // whose link to the platform stays there.
      actionsLabel: tr.t("Inbox.comment.actions", { author: h.props.authorName }),
      actions:
        answerable || isWebAddress(h.props.permalink)
          ? [
              answerable &&
                h.props.canReply &&
                uiButton(h, {
                  disabled: model.submitting || hasPendingReply,
                  onPress: CommentItemMsg.ClickedToggleReply(),
                  pressed: h.props.targeted === true,
                  size: "2xs",
                  variant: "ghost",
                }).children(icon(h, MessageSquare, "size-3"), tr.t("Inbox.action.reply")),
              answerable &&
                uiButton(h, {
                  disabled: model.submitting,
                  onPress: CommentItemMsg.ClickedArchive({ archived: isArchived }),
                  size: "2xs",
                  variant: "ghost",
                }).children(
                  icon(h, Archive, "size-3"),
                  isArchived ? tr.t("Inbox.action.markWaiting") : tr.t("Inbox.action.markAnswered"),
                ),
              answerable &&
                h.props.canHide &&
                uiButton(h, {
                  disabled: model.submitting,
                  onPress: CommentItemMsg.ClickedModerate({ action: isHidden ? "unhide" : "hide" }),
                  size: "2xs",
                  variant: "ghost",
                }).children(
                  icon(h, isHidden ? Eye : EyeOff, "size-3"),
                  isHidden ? tr.t("Inbox.action.unhide") : tr.t("Inbox.action.hide"),
                ),
              isWebAddress(h.props.permalink) &&
                uiLinkButton(h, {
                  href: h.props.permalink,
                  rel: "noopener noreferrer",
                  size: "2xs",
                  target: "_blank",
                  variant: "ghost",
                }).children(icon(h, ExternalLink, "size-3"), tr.t("Inbox.comment.onPlatform")),
            ]
          : undefined,
      author: h.props.authorName,
      avatar: authorAvatar(h, h.props.commentId, h.props.authorName),
      body: [
        model.failure !== null &&
          commandFailureAlert(h, model.failure.error, {
            locale: h.props.locale,
            onRetry: (commandId) => CommentItemMsg.ClickedRetryCommand({ commandId }),
            tr,
            workspaceId: h.props.workspaceId,
          }),
        // Replies sent from Peal (NEVER offer Resend on Unconfirmed)
        ...replies.map((reply) => {
          const statusTag = reply.status._tag;
          const statusKey =
            statusTag === "Pending"
              ? "sending"
              : statusTag === "Sent"
                ? "sent"
                : statusTag === "Unconfirmed"
                  ? "unconfirmed"
                  : "failed";

          return sentRow(h, {
            after: [
              reply.status._tag === "Failed" &&
                h.div.class("flex flex-col gap-2").children(
                  uiAlert(h, {
                    description: tr.t("Inbox.reply.failed", {
                      reason: tr.t("Inbox.reply.reason", { reason: reply.status.reason }),
                    }),
                    variant: "destructive",
                  }),
                  h.props.canReply &&
                    h.div.class("flex flex-wrap gap-1").children(
                      uiButton(h, {
                        disabled: model.submitting || hasPendingReply,
                        onPress: CommentItemMsg.ClickedRetryFailedReply({ text: reply.text }),
                        size: "2xs",
                        variant: "secondary",
                      }).children(icon(h, RotateCcw, "size-3"), tr.t("Inbox.retry")),
                    ),
                ),
              reply.status._tag === "Unconfirmed" &&
                h.div.class("flex flex-col gap-2").children(
                  uiAlert(h, {
                    description: tr.t("Inbox.reply.unconfirmed", {
                      reason: tr.t("Inbox.reply.reason", { reason: reply.status.reason }),
                    }),
                  }),
                  h.div.class("flex flex-wrap gap-1").children(
                    uiButton(h, {
                      disabled: model.submitting,
                      onPress: CommentItemMsg.ClickedConfirmReply({
                        found: true,
                        replyId: reply.replyId,
                      }),
                      size: "2xs",
                      variant: "secondary",
                    }).children(tr.t("Inbox.reply.confirmSent")),
                    uiButton(h, {
                      disabled: model.submitting,
                      onPress: CommentItemMsg.ClickedConfirmReply({
                        found: false,
                        replyId: reply.replyId,
                      }),
                      size: "2xs",
                      variant: "secondary",
                    }).children(tr.t("Inbox.reply.confirmNotSent")),
                  ),
                ),
            ],
            from: tr.t("Inbox.reply.from", {
              at: formatTimestamp(reply.writtenAt, h.props.locale),
            }),
            key: reply.replyId,
            permalink:
              reply.status._tag === "Sent" && isWebAddress(reply.status.permalink)
                ? { href: reply.status.permalink, label: tr.t("Inbox.reply.onPlatform") }
                : null,
            status: tr.t("Inbox.reply.status", { status: statusKey }),
            text: reply.text,
            tone:
              statusTag === "Failed"
                ? "destructive"
                : statusTag === "Sent"
                  ? "outline"
                  : "secondary",
          });
        }),
        // Inline reply box (standalone usage when not driven by ThreadReplyComposer)
        h.props.useSharedComposer !== true &&
          model.replyOpen &&
          h.div.class("flex flex-col gap-2 pt-1").children(
            pendingStatus !== null &&
              uiAlert(h, {
                description: tr.t("Inbox.box.pending", { status: pendingStatus }),
              }),
            replyComposer(h, {
              blocked: !canSubmitInline,
              busy: model.submitting,
              fit,
              id: `reply-${h.props.commentId}`,
              label: tr.t("Inbox.box.label", { author: h.props.authorName }),
              notes: [
                fit !== null && fit.mention !== null
                  ? tr.t("Inbox.box.mention", { mention: fit.mention })
                  : null,
                tr.t("Inbox.box.public"),
              ],
              onSubmit: CommentItemMsg.ReplySubmitted(),
              onUpdate: (value) => CommentItemMsg.ChangedReplyText({ value }),
              sendLabel: model.submitting ? tr.t("Inbox.box.sending") : tr.t("Inbox.box.send"),
              tr,
              value: model.replyText,
            }),
          ),
      ],
      meta: [
        writtenAt === undefined &&
          h.span
            .class("shrink-0 text-ui-xs font-normal text-ink-muted tabular-nums")
            .children(h.props.writtenAtLabel),
        !h.props.fromSocialAccount &&
          (isExpired
            ? uiBadge(h, tr.t("Inbox.comment.expiredState"), "secondary")
            : uiBadge(
                h,
                tr.t("Inbox.comment.state", { state: commentState }),
                commentState === "new" ? "default" : "secondary",
              )),
        moderation !== undefined &&
          uiBadge(
            h,
            tr.t("Inbox.action.moderation", {
              action: moderation.action,
              status: moderation.status._tag,
            }),
            moderation.status._tag === "Failed" ? "destructive" : "secondary",
          ),
      ],
      rowKey: h.props.commentId,
      targeted: h.props.targeted === true,
      text:
        commentState === "deleted"
          ? isExpired
            ? tr.t("Inbox.comment.expired", { platform: platformName })
            : tr.t("Inbox.comment.deleted")
          : h.props.text,
      ...(writtenAt === undefined
        ? {}
        : { time: { dateTime: DateTime.formatIso(writtenAt), label: h.props.writtenAtLabel } }),
    });
  },
});

// ---------------------------------------------------------------------------
// Shared Thread Reply Composer aimed at `commentTargetOf(...)`
// ---------------------------------------------------------------------------

const ThreadReplyComposerEvents = UiSchema.TaggedEnum({
  DraftChanged: { targetId: Schema.String, text: Schema.String },
  ReplySent: {},
});

const ThreadReplyComposerMsg = UiSchema.TaggedEnum({
  ChangedText: { value: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  CommandFailed: { failure: InboxUI.ReplyToComment.error, text: Schema.String },
  ReplyDone: {},
  Submitted: {},
});

const ThreadReplyComposer = Html.component({
  events: ThreadReplyComposerEvents,
  message: ThreadReplyComposerMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(
      Schema.Struct({
        error: InboxUI.ReplyToComment.error,
        text: Schema.String,
      }),
    ),
    submitting: Schema.Boolean,
  }),
  name: "ThreadReplyComposer",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    platform: Schema.NullOr(Platform),
    replyText: Schema.String,
    targetAuthorHandle: Schema.NullOr(Schema.String),
    targetAuthorName: Schema.String,
    targetCommentId: Schema.String,
    workspaceId: Schema.optionalKey(Schema.String),
  }),
  queries: {
    handling: {
      args: ({ props }) => ({ key: CommentId.make(props.targetCommentId) }),
      query: InboxUI.Handling,
    },
  },
}).make({
  init: () => ({
    failure: null,
    submitting: false,
  }),
  update: {
    ChangedText: ($, { value }) =>
      $.evolve({ failure: null }).emit(
        ThreadReplyComposerEvents.DraftChanged({
          targetId: $.props.targetCommentId,
          text: value,
        }),
      ),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.submitting || $.model.failure === null) {
        return $.model;
      }

      const { text } = $.model.failure;

      return $.evolve({ failure: null, submitting: true }).run(
        InboxUI.ReplyToComment.make({
          commandId,
          input: {
            commentId: CommentId.make($.props.targetCommentId),
            text,
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => ThreadReplyComposerMsg.CommandFailed({ failure, text }),
            onSuccess: () => ThreadReplyComposerMsg.ReplyDone(),
          }),
        ),
      );
    },
    CommandFailed: ($, { failure, text }) =>
      $.evolve({ failure: { error: failure, text }, submitting: false }),
    ReplyDone: ($) =>
      $.evolve({ failure: null, submitting: false }).emit(ThreadReplyComposerEvents.ReplySent()),
    Submitted: ($) => {
      const trimmed = $.props.replyText.trim();
      const handlingState = handlingStateOf($.queries.handling);
      const pending = pendingReplyOf(handlingState?.replies ?? []);
      const fit =
        $.props.platform !== null
          ? replyFit($.props.platform, $.props.targetAuthorHandle, $.props.replyText)
          : null;

      if (
        $.model.submitting ||
        pending !== null ||
        trimmed === "" ||
        (fit !== null && !replyFits(fit))
      ) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        InboxUI.ReplyToComment.make({
          input: {
            commentId: CommentId.make($.props.targetCommentId),
            text: trimmed,
          },
        }).pipe(
          Command.match({
            onFailure: (failure) =>
              ThreadReplyComposerMsg.CommandFailed({ failure, text: trimmed }),
            onSuccess: () => ThreadReplyComposerMsg.ReplyDone(),
          }),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const handlingState = handlingStateOf(h.queries.handling);
    const pendingStatus = pendingReplyOf(handlingState?.replies ?? []);
    const fit =
      h.props.platform !== null
        ? replyFit(h.props.platform, h.props.targetAuthorHandle, h.props.replyText)
        : null;
    const canSend =
      !model.submitting &&
      pendingStatus === null &&
      (fit !== null ? replyFits(fit) : h.props.replyText.trim() !== "");

    return h.div.class("flex flex-col gap-2 pt-2").children(
      pendingStatus !== null &&
        uiAlert(h, {
          description: tr.t("Inbox.box.pending", { status: pendingStatus }),
        }),
      model.failure !== null &&
        commandFailureAlert(h, model.failure.error, {
          locale: h.props.locale,
          onRetry: (commandId) => ThreadReplyComposerMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      replyComposer(h, {
        blocked: !canSend,
        busy: model.submitting,
        fit,
        id: `thread-reply-${h.props.targetCommentId}`,
        label: tr.t("Inbox.box.label", { author: h.props.targetAuthorName }),
        notes: [
          fit !== null && fit.mention !== null
            ? tr.t("Inbox.box.mention", { mention: fit.mention })
            : null,
          tr.t("Inbox.box.public"),
        ],
        onSubmit: ThreadReplyComposerMsg.Submitted(),
        onUpdate: (value) => ThreadReplyComposerMsg.ChangedText({ value }),
        sendLabel: model.submitting ? tr.t("Inbox.box.sending") : tr.t("Inbox.box.send"),
        tr,
        value: h.props.replyText,
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Comment Thread Detail Pane (/inbox/:threadId)
// ---------------------------------------------------------------------------

const ThreadDetailMsg = UiSchema.TaggedEnum({
  ClickedLoadMoreComments: {},
  DraftChanged: { targetId: Schema.String, text: Schema.String },
  ReplySent: {},
  SelectedCommentForReply: { commentId: Schema.String },
});

export const InboxThreadDetail = Html.component({
  message: ThreadDetailMsg,
  model: Schema.Struct({
    composerChoice: Schema.NullOr(ComposerChoiceSchema),
    replyText: Schema.String,
  }),
  name: "InboxThreadDetail",
  props: Schema.Struct({
    channelLabel: Schema.String,
    locale: Schema.Literals(["en", "fr"]),
    platform: Platform.pipe(Schema.NullOr, Schema.optionalKey),
    socialAccountId: Schema.NullOr(Schema.String),
    threadId: Schema.String,
    workspaceId: Schema.optionalKey(Schema.String),
  }),
  queries: {
    abilities: {
      args: ({ props }) =>
        props.socialAccountId === null
          ? undefined
          : {
              input: {
                socialAccountId: SocialAccountId.make(props.socialAccountId),
              },
            },
      query: InboxUI.Abilities,
    },
    comments: {
      args: ({ props }) => ({
        input: {
          includeOwn: true,
          threadId: ThreadId.make(props.threadId),
        },
      }),
      query: InboxUI.Comments,
    },
  },
}).make({
  init: () => ({
    composerChoice: null,
    replyText: "",
  }),
  update: {
    ClickedLoadMoreComments: ($) => $.loadMore("comments"),
    DraftChanged: ($, { targetId, text }) =>
      $.evolve({
        composerChoice: choiceOnDraft($.model.composerChoice, targetId, text),
        replyText: text,
      }),
    ReplySent: ($) => $.evolve({ composerChoice: null, replyText: "" }),
    SelectedCommentForReply: ($, { commentId }) =>
      $.evolve({ composerChoice: replyChoice(commentId) }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    const abilities = h.queries.abilities.pipe(AsyncResult.value, Option.getOrNull);
    const commentsFailure = readFailureOf(h.queries.comments);

    const canReply = abilities === null ? true : abilities.reply === "available";
    const canHide = abilities === null ? true : abilities.hide === "available";
    const platform = h.props.platform ?? abilities?.platform ?? null;

    const authorNameOf = (comment: CommentRow): string =>
      comment.fromSocialAccount
        ? h.props.channelLabel
        : (comment.author?.displayName ??
          comment.author?.handle ??
          tr.t("Inbox.comment.unknownAuthor"));

    return h.div.class("flex flex-col gap-4").children(
      h.div.class("flex flex-col gap-3").children(
        detailHeading(h, tr.t("Inbox.row.thread", { channel: h.props.channelLabel }), platform),
        abilities !== null &&
          abilities.reply !== "available" &&
          uiAlert(h, {
            description: tr.t("Inbox.standing", { standing: abilities.reply }),
          }),
      ),
      AsyncResult.isFailure(h.queries.comments) &&
        readFailureAlert(h, commentsFailure, {
          fallbackKey: "Inbox.loadFailed",
          locale: h.props.locale,
          tr,
          workspaceId: h.props.workspaceId,
        }),
      Option.match(AsyncResult.value(h.queries.comments), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.comments)
            ? null
            : h.div
                .attr("aria-busy", "true")
                .class("flex flex-col gap-3")
                .children(uiSkeleton(h, "h-16 w-full"), uiSkeleton(h, "h-16 w-full")),
        onSome: (value) => {
          const ordered = oldestFirst([value.items]);

          if (ordered.length === 0) {
            return uiEmptyState(h, {
              illustration: emptyInboxIllustration(h),
              title: tr.t("Inbox.thread.empty"),
            });
          }

          const branches = nestComments(h.props.threadId, ordered);
          const answerable = ordered.filter((comment) => !comment.fromSocialAccount);
          const target = commentTargetOf(answerable, model.composerChoice);

          const renderComment = (comment: CommentRow) =>
            CommentItem(h, {
              key: comment.commentId,
              onEmit: {
                SelectedForReply: ({ commentId }) =>
                  ThreadDetailMsg.SelectedCommentForReply({ commentId }),
              },
              props: {
                archived: comment.archived,
                authorHandle: comment.author?.handle ?? null,
                authorName: authorNameOf(comment),
                canHide,
                canReply,
                comment,
                commentId: comment.commentId,
                fromSocialAccount: comment.fromSocialAccount,
                locale: h.props.locale,
                permalink: comment.permalink,
                ...(platform !== null ? { platform } : {}),
                shown: comment.shown,
                targeted: target?.commentId === comment.commentId,
                text: comment.text,
                useSharedComposer: true,
                ...(h.props.workspaceId !== undefined ? { workspaceId: h.props.workspaceId } : {}),
                writtenAtLabel: formatTimestamp(comment.writtenAt, h.props.locale),
              },
            });

          return h.div.class("flex flex-col gap-1").children(
            value.more._tag === "Available" &&
              h.div.class("flex justify-center pb-2").children(
                uiButton(h, {
                  onPress: ThreadDetailMsg.ClickedLoadMoreComments(),
                  size: "xs",
                  variant: "outline",
                }).children(tr.t("Inbox.thread.older")),
              ),
            ...branches.map((branch) =>
              h.div
                .key(branch.comment.commentId)
                .class("flex flex-col")
                .children(
                  renderComment(branch.comment),
                  branch.answers.length > 0 &&
                    h.div
                      .attrs({ "aria-label": tr.t("Inbox.comment.answers"), role: "group" })
                      .class("hairline-l ms-2.25 flex flex-col gap-1 ps-4")
                      .children(...branch.answers.map(renderComment)),
                ),
            ),
            canReply &&
              target !== undefined &&
              ThreadReplyComposer(h, {
                key: `composer-${h.props.threadId}`,
                onEmit: {
                  DraftChanged: ({ targetId, text }) =>
                    ThreadDetailMsg.DraftChanged({ targetId, text }),
                  ReplySent: () => ThreadDetailMsg.ReplySent(),
                },
                props: {
                  locale: h.props.locale,
                  platform,
                  replyText: model.replyText,
                  targetAuthorHandle: target.author?.handle ?? null,
                  targetAuthorName: authorNameOf(target),
                  targetCommentId: target.commentId,
                  ...(h.props.workspaceId !== undefined
                    ? { workspaceId: h.props.workspaceId }
                    : {}),
                },
              }),
          );
        },
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Direct Message Conversation Detail Pane (/inbox/messages/:conversationId)
// ---------------------------------------------------------------------------

const ConversationCommandError = Schema.Union([
  InboxUI.ConfirmMessage.error,
  InboxUI.SendMessage.error,
]);

const ConversationRetryAction = Schema.Union([
  Schema.TaggedStruct("Confirm", { found: Schema.Boolean, messageId: Schema.String }),
  Schema.TaggedStruct("Send", { text: Schema.String }),
]);

const ConversationDetailMsg = UiSchema.TaggedEnum({
  ChangedText: { value: Schema.String },
  ClickedConfirmMessage: { found: Schema.Boolean, messageId: Schema.String },
  ClickedLoadMoreMessages: {},
  ClickedMarkRead: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryFailedMessage: { text: Schema.String },
  ConfirmDone: {},
  Failed: { action: ConversationRetryAction, failure: ConversationCommandError },
  MarkedRead: {},
  Sent: {},
  Submitted: {},
});

export const InboxConversationDetail = Html.component({
  message: ConversationDetailMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(
      Schema.Struct({
        action: ConversationRetryAction,
        error: ConversationCommandError,
      }),
    ),
    sending: Schema.Boolean,
    text: Schema.String,
  }),
  name: "InboxConversationDetail",
  props: Schema.Struct({
    channelLabel: Schema.String,
    conversation: Schema.optionalKey(ConversationRow),
    conversationId: Schema.String,
    locale: Schema.Literals(["en", "fr"]),
    peopleLabel: Schema.String,
    unread: Schema.Boolean,
    workspaceId: Schema.optionalKey(Schema.String),
  }),
  queries: {
    messages: {
      args: ({ props }) => ({
        input: { conversationId: ConversationId.make(props.conversationId) },
      }),
      query: InboxUI.Messages,
    },
    outbox: {
      args: ({ props }) => ({
        key: ConversationId.make(props.conversationId),
      }),
      query: InboxUI.Outbox,
    },
  },
}).make({
  init: ($) => {
    const initial = $.set({ failure: null, sending: false, text: "" });

    if (!$.props.unread) {
      return initial;
    }

    return initial.run(
      InboxUI.MarkConversationRead.make({
        input: { conversationId: ConversationId.make($.props.conversationId) },
      }).pipe(
        Command.match({
          onFailure: () => ConversationDetailMsg.MarkedRead(),
          onSuccess: () => ConversationDetailMsg.MarkedRead(),
        }),
      ),
    );
  },
  update: {
    ChangedText: ($, { value }) => $.evolve({ failure: null, text: value }),
    ClickedConfirmMessage: ($, { found, messageId }) => {
      if ($.model.sending) {
        return $.model;
      }

      const action = { _tag: "Confirm" as const, found, messageId };

      return $.evolve({ failure: null, sending: true }).run(
        InboxUI.ConfirmMessage.make({
          input: {
            conversationId: ConversationId.make($.props.conversationId),
            found,
            messageId: MessageId.make(messageId),
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => ConversationDetailMsg.Failed({ action, failure }),
            onSuccess: () => ConversationDetailMsg.ConfirmDone(),
          }),
        ),
      );
    },
    ClickedLoadMoreMessages: ($) => $.loadMore("messages"),
    ClickedMarkRead: ($) =>
      $.run(
        InboxUI.MarkConversationRead.make({
          input: { conversationId: ConversationId.make($.props.conversationId) },
        }).pipe(
          Command.match({
            onFailure: () => ConversationDetailMsg.MarkedRead(),
            onSuccess: () => ConversationDetailMsg.MarkedRead(),
          }),
        ),
      ),
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.sending || $.model.failure === null) {
        return $.model;
      }

      const { action } = $.model.failure;
      const conversationId = ConversationId.make($.props.conversationId);

      if (action._tag === "Confirm") {
        return $.evolve({ failure: null, sending: true }).run(
          InboxUI.ConfirmMessage.make({
            commandId,
            input: {
              conversationId,
              found: action.found,
              messageId: MessageId.make(action.messageId),
            },
          }).pipe(
            Command.match({
              onFailure: (failure) => ConversationDetailMsg.Failed({ action, failure }),
              onSuccess: () => ConversationDetailMsg.ConfirmDone(),
            }),
          ),
        );
      }

      return $.evolve({ failure: null, sending: true }).run(
        InboxUI.SendMessage.make({
          commandId,
          input: {
            conversationId,
            text: action.text,
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => ConversationDetailMsg.Failed({ action, failure }),
            onSuccess: () => ConversationDetailMsg.Sent(),
          }),
        ),
      );
    },
    ClickedRetryFailedMessage: ($, { text }) => {
      const trimmed = text.trim();
      const outboxMessages = outboxMessagesOf($.queries.outbox, (s) => s.messages);
      const hasPending = outboxMessages.some(
        (m) => m.status._tag === "Pending" || m.status._tag === "Unconfirmed",
      );

      if ($.model.sending || hasPending || trimmed === "") {
        return $.model;
      }

      const action = { _tag: "Send" as const, text: trimmed };

      return $.evolve({ failure: null, sending: true }).run(
        InboxUI.SendMessage.make({
          input: {
            conversationId: ConversationId.make($.props.conversationId),
            text: trimmed,
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => ConversationDetailMsg.Failed({ action, failure }),
            onSuccess: () => ConversationDetailMsg.Sent(),
          }),
        ),
      );
    },
    ConfirmDone: ($) => $.evolve({ failure: null, sending: false }),
    Failed: ($, { action, failure }) =>
      $.evolve({ failure: { action, error: failure }, sending: false }),
    MarkedRead: ($) => $.model,
    Sent: ($) => $.evolve({ failure: null, sending: false, text: "" }),
    Submitted: ($) => {
      const trimmed = $.model.text.trim();
      const outboxMessages = outboxMessagesOf($.queries.outbox, (s) => s.messages);
      const hasPending = outboxMessages.some(
        (m) => m.status._tag === "Pending" || m.status._tag === "Unconfirmed",
      );
      const platform = $.props.conversation?.platform;
      const fit = platform !== undefined ? replyFit(platform, null, $.model.text) : null;

      if ($.model.sending || hasPending || trimmed === "" || (fit !== null && !replyFits(fit))) {
        return $.model;
      }

      const action = { _tag: "Send" as const, text: trimmed };

      return $.evolve({ failure: null, sending: true }).run(
        InboxUI.SendMessage.make({
          input: {
            conversationId: ConversationId.make($.props.conversationId),
            text: trimmed,
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => ConversationDetailMsg.Failed({ action, failure }),
            onSuccess: () => ConversationDetailMsg.Sent(),
          }),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    const outboxState: ConversationState | null = rawViewStateOf(h.queries.outbox);
    const outboxMessages = outboxMessagesOf(h.queries.outbox, (s) => s.messages);
    const listedMessages = Option.match(AsyncResult.value(h.queries.messages), {
      onNone: () => [],
      onSome: ({ items }) => items,
    });
    const visibleOutbox = outgoingShown(outboxMessages, listedMessages);
    const messagesFailure = readFailureOf(h.queries.messages);

    const hasPending = outboxMessages.some(
      (m) => m.status._tag === "Pending" || m.status._tag === "Unconfirmed",
    );
    const isUnread =
      h.props.conversation !== undefined
        ? unreadNow(h.props.conversation, outboxState)
        : h.props.unread;
    const platform = h.props.conversation?.platform;
    const fit = platform !== undefined ? replyFit(platform, null, model.text) : null;
    const canSend =
      !model.sending && !hasPending && (fit !== null ? replyFits(fit) : model.text.trim() !== "");
    const accountName = tr.t("InboxMessages.message.account");

    return h.div.class("flex flex-col gap-4").children(
      h.div.class("flex flex-wrap items-start justify-between gap-2").children(
        h.div
          .class("flex min-w-0 flex-col gap-1")
          .children(
            h.div
              .class("flex min-w-0 flex-wrap items-center gap-2")
              .children(
                detailHeading(
                  h,
                  tr.t("InboxMessages.row.with", { people: h.props.peopleLabel }),
                  platform ?? null,
                ),
                uiBadge(
                  h,
                  isUnread ? tr.t("InboxMessages.row.unread") : tr.t("InboxMessages.row.read"),
                  isUnread ? "default" : "outline",
                ),
              ),
            h.p
              .class("text-ui-xs font-normal leading-copy text-ink-muted")
              .children(h.props.channelLabel),
          ),
        isUnread &&
          uiButton(h, {
            onPress: ConversationDetailMsg.ClickedMarkRead(),
            size: "xs",
            variant: "secondary",
          }).children(icon(h, CheckCheck, "size-3.5"), tr.t("InboxMessages.thread.markRead")),
      ),
      h.props.conversation?.request === true &&
        uiAlert(h, { description: tr.t("InboxMessages.thread.request") }),
      AsyncResult.isFailure(h.queries.messages) &&
        readFailureAlert(h, messagesFailure, {
          fallbackKey: "InboxMessages.loadFailed",
          locale: h.props.locale,
          tr,
          workspaceId: h.props.workspaceId,
        }),
      Option.match(AsyncResult.value(h.queries.messages), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.messages)
            ? null
            : h.div
                .attr("aria-busy", "true")
                .class("flex flex-col gap-3")
                .children(uiSkeleton(h, "h-16 w-full"), uiSkeleton(h, "h-16 w-full")),
        onSome: (value) => {
          const chronological = [...value.items].reverse();

          return h.div.class("flex flex-col gap-1").children(
            value.more._tag === "Available" &&
              h.div.class("flex justify-center pb-2").children(
                uiButton(h, {
                  onPress: ConversationDetailMsg.ClickedLoadMoreMessages(),
                  size: "xs",
                  variant: "outline",
                }).children(tr.t("InboxMessages.thread.older")),
              ),
            ...chronological.map((msg) => {
              const author = msg.fromSocialAccount ? accountName : h.props.peopleLabel;

              return uiCommentRow(h, {
                author,
                avatar: authorAvatar(h, msg.platformMessageId, author),
                ...(msg.files > 0
                  ? {
                      meta: uiBadge(
                        h,
                        tr.t("InboxMessages.message.files", { count: msg.files }),
                        "secondary",
                      ),
                    }
                  : {}),
                rowKey: msg.platformMessageId,
                text: msg.text !== "" ? msg.text : tr.t("InboxMessages.message.noText"),
                time: {
                  dateTime: DateTime.formatIso(msg.sentAt),
                  label: formatTimestamp(msg.sentAt, h.props.locale),
                },
              });
            }),
          );
        },
      }),
      // Outbox status for messages sent from Peal, deduplicated against listed messages
      // via `outgoingShown` (NEVER offer Resend on Unconfirmed)
      visibleOutbox.length > 0 &&
        h.div.class("flex flex-col gap-1").children(
          ...visibleOutbox.map((out) => {
            const statusKey =
              out.status._tag === "Pending"
                ? "sending"
                : out.status._tag === "Sent"
                  ? "sent"
                  : out.status._tag === "Unconfirmed"
                    ? "unconfirmed"
                    : "failed";

            return uiCommentRow(h, {
              author: accountName,
              avatar: authorAvatar(h, out.messageId, accountName),
              body: [
                out.status._tag === "Failed" &&
                  h.div.class("flex flex-col gap-2").children(
                    uiAlert(h, {
                      description: tr.t("Inbox.reply.failed", {
                        reason: tr.t("Inbox.reply.reason", { reason: out.status.reason }),
                      }),
                      variant: "destructive",
                    }),
                    h.div.class("flex flex-wrap gap-1").children(
                      uiButton(h, {
                        disabled: model.sending || hasPending,
                        onPress: ConversationDetailMsg.ClickedRetryFailedMessage({
                          text: out.text,
                        }),
                        size: "2xs",
                        variant: "secondary",
                      }).children(icon(h, RotateCcw, "size-3"), tr.t("InboxMessages.retry")),
                    ),
                  ),
                out.status._tag === "Unconfirmed" &&
                  h.div.class("flex flex-col gap-2").children(
                    uiAlert(h, {
                      description: tr.t("Inbox.reply.unconfirmed", {
                        reason: tr.t("Inbox.reply.reason", { reason: out.status.reason }),
                      }),
                    }),
                    h.div.class("flex flex-wrap gap-1").children(
                      uiButton(h, {
                        disabled: model.sending,
                        onPress: ConversationDetailMsg.ClickedConfirmMessage({
                          found: true,
                          messageId: out.messageId,
                        }),
                        size: "2xs",
                        variant: "secondary",
                      }).children(tr.t("InboxMessages.message.confirmSent")),
                      uiButton(h, {
                        disabled: model.sending,
                        onPress: ConversationDetailMsg.ClickedConfirmMessage({
                          found: false,
                          messageId: out.messageId,
                        }),
                        size: "2xs",
                        variant: "secondary",
                      }).children(tr.t("InboxMessages.message.confirmNotSent")),
                    ),
                  ),
              ],
              meta: uiBadge(
                h,
                tr.t("InboxMessages.message.sent", { status: statusKey }),
                out.status._tag === "Failed"
                  ? "destructive"
                  : out.status._tag === "Sent"
                    ? "outline"
                    : "secondary",
              ),
              rowKey: out.messageId,
              text: out.text,
              time: {
                dateTime: DateTime.formatIso(out.writtenAt),
                label: formatTimestamp(out.writtenAt, h.props.locale),
              },
            });
          }),
        ),
      hasPending && uiAlert(h, { description: tr.t("InboxMessages.box.pending") }),
      model.failure !== null &&
        commandFailureAlert(h, model.failure.error, {
          locale: h.props.locale,
          onRetry: (commandId) => ConversationDetailMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      // DM answer box
      replyComposer(h, {
        blocked: !canSend,
        busy: model.sending,
        fit,
        id: `dm-reply-${h.props.conversationId}`,
        label: tr.t("InboxMessages.box.label"),
        notes: [tr.t("InboxMessages.box.private")],
        onSubmit: ConversationDetailMsg.Submitted(),
        onUpdate: (value) => ConversationDetailMsg.ChangedText({ value }),
        sendLabel: model.sending
          ? tr.t("InboxMessages.box.sending")
          : tr.t("InboxMessages.box.send"),
        tr,
        value: model.text,
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Google Business Profile / Page Review Detail Pane (/inbox/reviews/:reviewId)
// ---------------------------------------------------------------------------

const ReviewCommandError = Schema.Union([
  InboxUI.ArchiveReview.error,
  InboxUI.OpenReview.error,
  InboxUI.ReplyToReview.error,
  InboxUI.WithdrawReviewReply.error,
]);

const ReviewRetryAction = Schema.Union([
  Schema.TaggedStruct("Archive", { archived: Schema.Boolean, reviewId: Schema.String }),
  Schema.TaggedStruct("Reply", { reviewId: Schema.String, text: Schema.String }),
  Schema.TaggedStruct("Withdraw", { reviewId: Schema.String }),
]);

const ReviewDetailMsg = UiSchema.TaggedEnum({
  ChangedReplyText: { targetId: Schema.String, value: Schema.String },
  ClickedArchive: { archived: Schema.Boolean, reviewId: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryFailedReply: { reviewId: Schema.String, text: Schema.String },
  ClickedSelectReview: { reviewId: Schema.String },
  ClickedWithdraw: {},
  ClosedWithdrawConfirm: {},
  CommandDone: { clearDraft: Schema.Boolean },
  CommandFailed: { action: ReviewRetryAction, failure: ReviewCommandError },
  OpenedWithdrawConfirm: { reviewId: Schema.String },
  ReplySubmitted: {},
});

export const InboxReviewDetail = Html.component({
  message: ReviewDetailMsg,
  model: Schema.Struct({
    composerChoice: Schema.NullOr(ComposerChoiceSchema),
    confirmWithdrawReviewId: Schema.NullOr(Schema.String),
    failure: Schema.NullOr(
      Schema.Struct({
        action: ReviewRetryAction,
        error: ReviewCommandError,
      }),
    ),
    replyText: Schema.String,
    submitting: Schema.Boolean,
  }),
  name: "InboxReviewDetail",
  props: Schema.Struct({
    activeReviewId: Schema.String,
    channelLabel: Schema.String,
    locale: Schema.Literals(["en", "fr"]),
    reviews: Schema.Array(ReviewRow),
    workspaceId: Schema.optionalKey(Schema.String),
  }),
}).make({
  init: ($) => ({
    composerChoice: replyChoice($.props.activeReviewId),
    confirmWithdrawReviewId: null,
    failure: null,
    replyText: "",
    submitting: false,
  }),
  update: {
    ChangedReplyText: ($, { targetId, value }) =>
      $.evolve({
        composerChoice: choiceOnDraft($.model.composerChoice, targetId, value),
        failure: null,
        replyText: value,
      }),
    ClickedArchive: ($, { archived, reviewId }) => {
      if ($.model.submitting) {
        return $.model;
      }

      const id = ReviewId.make(reviewId);
      const action = { _tag: "Archive" as const, archived, reviewId };

      return $.evolve({ failure: null, submitting: true }).run(
        archived
          ? InboxUI.OpenReview.make({ input: { reviewId: id } }).pipe(
              Command.match({
                onFailure: (failure) => ReviewDetailMsg.CommandFailed({ action, failure }),
                onSuccess: () => ReviewDetailMsg.CommandDone({ clearDraft: false }),
              }),
            )
          : InboxUI.ArchiveReview.make({ input: { reviewId: id } }).pipe(
              Command.match({
                onFailure: (failure) => ReviewDetailMsg.CommandFailed({ action, failure }),
                onSuccess: () => ReviewDetailMsg.CommandDone({ clearDraft: false }),
              }),
            ),
      );
    },
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.submitting || $.model.failure === null) {
        return $.model;
      }

      const { action } = $.model.failure;
      const reviewId = ReviewId.make(action.reviewId);

      switch (action._tag) {
        case "Archive": {
          return $.evolve({ failure: null, submitting: true }).run(
            action.archived
              ? InboxUI.OpenReview.make({ commandId, input: { reviewId } }).pipe(
                  Command.match({
                    onFailure: (failure) => ReviewDetailMsg.CommandFailed({ action, failure }),
                    onSuccess: () => ReviewDetailMsg.CommandDone({ clearDraft: false }),
                  }),
                )
              : InboxUI.ArchiveReview.make({ commandId, input: { reviewId } }).pipe(
                  Command.match({
                    onFailure: (failure) => ReviewDetailMsg.CommandFailed({ action, failure }),
                    onSuccess: () => ReviewDetailMsg.CommandDone({ clearDraft: false }),
                  }),
                ),
          );
        }

        case "Reply": {
          return $.evolve({ failure: null, submitting: true }).run(
            InboxUI.ReplyToReview.make({
              commandId,
              input: { reviewId, text: action.text },
            }).pipe(
              Command.match({
                onFailure: (failure) => ReviewDetailMsg.CommandFailed({ action, failure }),
                onSuccess: () => ReviewDetailMsg.CommandDone({ clearDraft: true }),
              }),
            ),
          );
        }

        case "Withdraw": {
          return $.evolve({ failure: null, submitting: true }).run(
            InboxUI.WithdrawReviewReply.make({
              commandId,
              input: { reviewId },
            }).pipe(
              Command.match({
                onFailure: (failure) => ReviewDetailMsg.CommandFailed({ action, failure }),
                onSuccess: () => ReviewDetailMsg.CommandDone({ clearDraft: false }),
              }),
            ),
          );
        }
      }
    },
    ClickedRetryFailedReply: ($, { reviewId, text }) => {
      const trimmed = text.trim();
      const review = $.props.reviews.find((r) => r.reviewId === reviewId);

      if ($.model.submitting || trimmed === "" || (review !== undefined && replyPending(review))) {
        return $.model;
      }

      const action = { _tag: "Reply" as const, reviewId, text: trimmed };

      return $.evolve({ failure: null, submitting: true }).run(
        InboxUI.ReplyToReview.make({
          input: {
            reviewId: ReviewId.make(reviewId),
            text: trimmed,
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => ReviewDetailMsg.CommandFailed({ action, failure }),
            onSuccess: () => ReviewDetailMsg.CommandDone({ clearDraft: false }),
          }),
        ),
      );
    },
    ClickedSelectReview: ($, { reviewId }) =>
      $.evolve({ composerChoice: replyChoice(reviewId), failure: null }),
    ClickedWithdraw: ($) => {
      const reviewId = $.model.confirmWithdrawReviewId;

      if ($.model.submitting || reviewId === null) {
        return $.model;
      }

      const action = { _tag: "Withdraw" as const, reviewId };

      return $.evolve({
        confirmWithdrawReviewId: null,
        failure: null,
        submitting: true,
      }).run(
        InboxUI.WithdrawReviewReply.make({
          input: { reviewId: ReviewId.make(reviewId) },
        }).pipe(
          Command.match({
            onFailure: (failure) => ReviewDetailMsg.CommandFailed({ action, failure }),
            onSuccess: () => ReviewDetailMsg.CommandDone({ clearDraft: false }),
          }),
        ),
      );
    },
    ClosedWithdrawConfirm: ($) => $.evolve({ confirmWithdrawReviewId: null }),
    CommandDone: ($, { clearDraft }) =>
      clearDraft
        ? $.evolve({
            composerChoice: null,
            failure: null,
            replyText: "",
            submitting: false,
          })
        : $.evolve({ failure: null, submitting: false }),
    CommandFailed: ($, { action, failure }) =>
      $.evolve({ failure: { action, error: failure }, submitting: false }),
    OpenedWithdrawConfirm: ($, { reviewId }) => $.evolve({ confirmWithdrawReviewId: reviewId }),
    ReplySubmitted: ($) => {
      const target = reviewTargetOf($.props.reviews, $.model.composerChoice);

      if (target === undefined) {
        return $.model;
      }

      const trimmed = $.model.replyText.trim();
      const fit = replyFit(target.platform ?? "googleBusiness", null, $.model.replyText);

      if ($.model.submitting || replyPending(target) || !replyFits(fit)) {
        return $.model;
      }

      const action = { _tag: "Reply" as const, reviewId: target.reviewId, text: trimmed };

      return $.evolve({ failure: null, submitting: true }).run(
        InboxUI.ReplyToReview.make({
          input: {
            reviewId: ReviewId.make(target.reviewId),
            text: trimmed,
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => ReviewDetailMsg.CommandFailed({ action, failure }),
            onSuccess: () => ReviewDetailMsg.CommandDone({ clearDraft: true }),
          }),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const target = reviewTargetOf(h.props.reviews, model.composerChoice);
    const targetFit =
      target !== undefined
        ? replyFit(target.platform ?? "googleBusiness", null, model.replyText)
        : null;
    const targetPending = target !== undefined ? replyPending(target) : false;
    const platform = h.props.reviews[0]?.platform ?? "googleBusiness";

    return h.div.class("flex flex-col gap-4").children(
      h.div
        .class("flex flex-col gap-1")
        .children(
          detailHeading(
            h,
            tr.t("InboxReviews.row.location", { channel: h.props.channelLabel }),
            platform,
          ),
          h.p
            .class("text-ui-xs font-normal leading-copy text-ink-muted")
            .children(tr.t("InboxReviews.thread.kept", { days: 29 })),
        ),
      model.failure !== null &&
        commandFailureAlert(h, model.failure.error, {
          locale: h.props.locale,
          onRetry: (commandId) => ReviewDetailMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      h.div.class("flex flex-col gap-1").children(
        ...h.props.reviews.map((review) => {
          const reviewerName = review.reviewer ?? tr.t("InboxReviews.review.anonymous");
          const isPending = replyPending(review);
          const isTargeted = target?.reviewId === review.reviewId;

          return uiCommentRow(h, {
            actions: [
              uiButton(h, {
                disabled: model.submitting || isPending,
                onPress: ReviewDetailMsg.ClickedSelectReview({ reviewId: review.reviewId }),
                pressed: isTargeted,
                size: "2xs",
                variant: "ghost",
              }).children(icon(h, MessageSquare, "size-3"), tr.t("InboxReviews.review.answer")),
              uiButton(h, {
                disabled: model.submitting,
                onPress: ReviewDetailMsg.ClickedArchive({
                  archived: review.archived,
                  reviewId: review.reviewId,
                }),
                size: "2xs",
                variant: "ghost",
              }).children(
                icon(h, Archive, "size-3"),
                review.archived
                  ? tr.t("InboxReviews.review.markWaiting")
                  : tr.t("InboxReviews.review.markAnswered"),
              ),
            ],
            actionsLabel: tr.t("InboxReviews.review.actions", { reviewer: reviewerName }),
            author: reviewerName,
            avatar: authorAvatar(h, review.reviewId, reviewerName),
            body: [
              review.photos > 0 &&
                h.span
                  .class("text-ui-xs font-normal text-ink-muted")
                  .children(tr.t("InboxReviews.review.photos", { count: review.photos })),
              hasLocationReply(review) &&
                h.div.class("hairline-l flex flex-col gap-1 ps-3").children(
                  h.div.class("flex flex-wrap items-center gap-2").children(
                    h.span
                      .class("text-ui-xs font-medium text-ink-muted")
                      .children(tr.t("InboxReviews.review.ownerReply")),
                    uiButton(h, {
                      disabled: model.submitting || isPending,
                      onPress: ReviewDetailMsg.OpenedWithdrawConfirm({
                        reviewId: review.reviewId,
                      }),
                      size: "2xs",
                      variant: "ghost",
                    }).children(icon(h, Trash2, "size-3"), tr.t("InboxReviews.review.withdraw")),
                  ),
                  h.p
                    .class(
                      "text-ui font-normal leading-copy break-words whitespace-pre-wrap text-foreground",
                    )
                    .children(review.locationReply ?? ""),
                ),
              // Replies sent from Peal (NEVER offer Resend on Unconfirmed)
              ...review.replies.map((reply) => {
                const status = replyStatusOf(review, reply);

                return sentRow(h, {
                  after: [
                    reply.status._tag === "Failed" &&
                      h.div.class("flex flex-col gap-2").children(
                        uiAlert(h, {
                          description: tr.t("Inbox.reply.failed", {
                            reason: tr.t("Inbox.reply.reason", { reason: reply.status.reason }),
                          }),
                          variant: "destructive",
                        }),
                        h.div.class("flex flex-wrap gap-1").children(
                          uiButton(h, {
                            disabled: model.submitting || isPending,
                            onPress: ReviewDetailMsg.ClickedRetryFailedReply({
                              reviewId: review.reviewId,
                              text: reply.text,
                            }),
                            size: "2xs",
                            variant: "secondary",
                          }).children(icon(h, RotateCcw, "size-3"), tr.t("InboxReviews.retry")),
                        ),
                      ),
                    reply.status._tag === "Unconfirmed" &&
                      uiAlert(h, {
                        description: tr.t("InboxReviews.review.reply", {
                          status: "unconfirmed",
                        }),
                      }),
                  ],
                  from: tr.t("Inbox.reply.from", {
                    at: formatTimestamp(reply.writtenAt, h.props.locale),
                  }),
                  key: reply.replyId,
                  status: tr.t("InboxReviews.review.reply", { status }),
                  text: reply.text,
                  tone:
                    status === "failed"
                      ? "destructive"
                      : status === "sent"
                        ? "outline"
                        : "secondary",
                });
              }),
            ],
            meta: [
              review.stars !== null &&
                uiBadge(
                  h,
                  tr.t("InboxReviews.review.stars", { rating: review.stars }),
                  "secondary",
                ),
              uiBadge(
                h,
                tr.t("InboxReviews.review.state", {
                  state: review.waiting ? "new" : "answered",
                }),
                review.waiting ? "default" : "outline",
              ),
            ],
            rowKey: review.reviewId,
            targeted: isTargeted,
            text: review.text.trim() !== "" ? review.text : tr.t("InboxReviews.review.noText"),
            time: {
              dateTime: DateTime.formatIso(review.updatedAt),
              label: formatTimestamp(review.updatedAt, h.props.locale),
            },
          });
        }),
      ),
      target !== undefined &&
        h.div.class("flex flex-col gap-2 pt-2").children(
          targetPending && uiAlert(h, { description: tr.t("InboxReviews.box.pending") }),
          replyComposer(h, {
            blocked:
              model.submitting || targetPending || targetFit === null || !replyFits(targetFit),
            busy: model.submitting,
            fit: targetFit,
            fullCount: (fit) =>
              fit.unit === "utf8Bytes"
                ? tr.t("InboxReviews.box.count", { length: fit.length, maximum: fit.maximum })
                : tr.t("Inbox.box.count", {
                    length: fit.length,
                    maximum: fit.maximum,
                    unit: fit.unit,
                  }),
            id: `review-reply-${target.reviewId}`,
            label:
              target.reviewer !== null
                ? tr.t("InboxReviews.box.label", { reviewer: target.reviewer })
                : tr.t("InboxReviews.box.labelAnonymous"),
            notes: [tr.t("InboxReviews.box.public")],
            onSubmit: ReviewDetailMsg.ReplySubmitted(),
            onUpdate: (value) =>
              ReviewDetailMsg.ChangedReplyText({ targetId: target.reviewId, value }),
            sendLabel: model.submitting
              ? tr.t("InboxReviews.box.sending")
              : tr.t("InboxReviews.box.send"),
            tr,
            value: model.replyText,
          }),
        ),
      uiAlertDialog(h, {
        cancelLabel: tr.t("InboxReviews.review.cancel"),
        confirmLabel: tr.t("InboxReviews.review.withdraw"),
        description: tr.t("InboxReviews.review.withdrawDescription"),
        destructive: true,
        key: `withdraw-review-${h.props.activeReviewId}`,
        onCancel: () => ReviewDetailMsg.ClosedWithdrawConfirm(),
        onConfirm: () => ReviewDetailMsg.ClickedWithdraw(),
        open: model.confirmWithdrawReviewId !== null,
        title: tr.t("InboxReviews.review.withdrawTitle"),
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// The inbox's context (/inbox, /inbox/:threadId, /inbox/reviews/:threadId,
// /inbox/messages/:conversationId): its list in the contextual sidebar
// (`InboxList`, also the drawer's at 880px and narrower) and the open item in
// the panel (`InboxPage`), DESIGN.md, Contextual sidebar and Inbox. Both read
// the list from the address (the view, the channel, "Waiting for an answer")
// and the same queries, whose cache holds one entry per query and arguments,
// pages loaded included; the list's other choices are in `InboxListPrefs`.
// ---------------------------------------------------------------------------

const InboxProps = Schema.Struct({
  activeId: Schema.NullOr(Schema.String),
  activeKind: Schema.Literals(["comment", "message", "none", "review"]),
  /** The address's `?channel=`, `?status=` and `?view=`, as they are now. */
  channel: Schema.NullOr(Schema.String),
  status: Schema.NullOr(Schema.String),
  view: Schema.NullOr(Schema.String),
  locale: Schema.Literals(["en", "fr"]),
  workspaceId: Schema.String,
});

type InboxPropsType = typeof InboxProps.Type;

/**
 * The list the address asks for: its view (the open item's kind when the
 * address names none) and the comments' filter, as written there (before
 * the roster drops a channel the member can't read).
 */
const inboxAskedOf = (props: InboxPropsType): InboxState => {
  const parsed = inboxStateOfParams({
    channel: props.channel ?? undefined,
    status: props.status ?? undefined,
    view: props.view ?? undefined,
  });

  return {
    filter: parsed.filter,
    view:
      props.view !== null
        ? parsed.view
        : props.activeKind === "review"
          ? "reviews"
          : props.activeKind === "message"
            ? "messages"
            : parsed.view,
  };
};

type InboxRoster = AsyncResult.AsyncResult<
  {
    readonly state: Option.Option<{
      readonly accounts: { readonly [id: string]: RosterAccount };
    }>;
  },
  unknown
>;

/** The channels the member reads, by id, once the roster is in. */
const accountsOf = (roster: InboxRoster): Map<string, RosterAccount> =>
  Option.match(AsyncResult.value(roster), {
    onNone: () => new Map<string, RosterAccount>(),
    onSome: ({ state }) =>
      Option.match(state, {
        onNone: () => new Map<string, RosterAccount>(),
        onSome: (s) => new Map<string, RosterAccount>(Object.entries(s.accounts)),
      }),
  });

/** "Northwind on Mastodon": a channel and its platform, or the platform alone. */
const channelLabelOf = (
  tr: ReturnType<typeof createTranslator>,
  locale: "en" | "fr",
  accountsById: ReadonlyMap<string, RosterAccount>,
  socialAccountId: string,
  platform: string,
): string => {
  const platformName = tr.t("ChannelsPage.platform", { platform });
  const acc = accountsById.get(socialAccountId);

  if (acc !== undefined) {
    const channel = channelTitle(acc);

    return tr.has("ChannelsPage.channelOnPlatform")
      ? tr.t("ChannelsPage.channelOnPlatform", { channel, platform: platformName })
      : locale === "fr"
        ? `${channel} sur ${platformName}`
        : `${channel} on ${platformName}`;
  }

  return platformName;
};

/** Who a conversation is with, by name or handle. */
const peopleLabelOf = (
  tr: ReturnType<typeof createTranslator>,
  participants: readonly { readonly displayName: string | null; readonly handle: string }[],
): string => {
  const names = participants
    .map((p) => p.displayName ?? p.handle)
    .filter((name) => name.trim() !== "");

  return names.length > 0 ? names.join(", ") : tr.t("InboxMessages.message.them");
};

/** The open item's id as the lists name it: the address's, or the one it decodes to. */
const decodedIdOf = (
  props: InboxPropsType,
  kind: "comment" | "message" | "review",
  listed: (id: string) => boolean,
  decode: (segment: string) => string,
): string | null =>
  props.activeKind === kind && props.activeId !== null
    ? listed(props.activeId)
      ? props.activeId
      : decode(props.activeId)
    : null;

const itemsOf = <A, E>(
  result: AsyncResult.AsyncResult<{ readonly items: readonly A[] }, E>,
): readonly A[] =>
  Option.match(AsyncResult.value(result), {
    onNone: () => [],
    onSome: ({ items }) => items,
  });

const InboxListMsg = UiSchema.TaggedEnum({
  ChangedChannel: { channelId: Schema.String },
  ChangedOrder: { order: InboxOrderSchema },
  ChangedSearch: { value: Schema.String },
  ChangedTab: { tab: Schema.String },
  ClearedFilters: {},
  ClickedLoadMoreConversations: {},
  ClickedLoadMoreReviews: {},
  ClickedLoadMoreThreads: {},
  ClosedDisplay: {},
  ClosedFilter: {},
  ClosedOverlays: {},
  FollowedRow: {},
  OpenedDisplay: {},
  OpenedFilter: {},
  ToggledUnreadOnly: { pressed: Schema.Boolean },
  ToggledWaiting: { pressed: Schema.Boolean },
  ToggledWaitingReviews: { pressed: Schema.Boolean },
});

/** A row of the list was followed: the drawer that holds it closes. */
export const InboxListEvents = UiSchema.TaggedEnum({ Followed: {} });

const parseInboxView = (tab: string): InboxView =>
  inboxViews.find((each) => each === tab) ?? "comments";

/** A row of the inbox's list: the list item around the row's link. */
const inboxListItem = <Msg>(h: Html.H<Msg>, key: string, row: View.Input<Msg>) =>
  h.div.key(key).attr("role", "listitem").children(row);

/**
 * The inbox's list in the contextual sidebar (`surface: "sidebar"`) or the
 * drawer (`"drawer"`), DESIGN.md, Inbox: the header's Filter and Display
 * buttons, the views (Comments, Reviews, Messages) and the rows, each a link
 * that opens its item in the panel. The `menu` slot is the context's ⋯ menu,
 * which the sidebar's header holds. The view, the channel and "Waiting for an
 * answer" on comments are the address's, so the list in the drawer and the
 * one in the sidebar always agree; the rest is `InboxListPrefs`'s.
 */
export const InboxList = Html.component({
  events: InboxListEvents,
  message: InboxListMsg,
  model: Schema.Struct({
    displayOpen: Schema.Boolean,
    filterOpen: Schema.Boolean,
  }),
  name: "InboxList",
  props: Schema.Struct({
    ...InboxProps.fields,
    /** Whether the contextual sidebar (`surface === "sidebar"`) is collapsed. */
    sidebarCollapsed: Schema.optionalKey(Schema.Boolean),
    surface: Schema.Literals(["drawer", "sidebar"]),
  }),
  queries: {
    activeOutbox: {
      args: ({ props }) =>
        props.activeKind === "message" && props.activeId !== null
          ? { key: ConversationId.make(conversationIdOf(props.activeId)) }
          : undefined,
      query: InboxUI.Outbox,
    },
    conversations: {
      args: () => ({ input: {} }),
      query: InboxUI.Conversations,
    },
    reviews: {
      args: () => ({ input: {} }),
      query: InboxUI.Reviews,
    },
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
    threads: {
      args: ({ props }) => ({ input: threadsInput(inboxAskedOf(props).filter) }),
      query: InboxUI.Threads,
    },
    unreadCount: {
      args: () => ({ input: {} }),
      query: InboxUI.UnreadCount,
    },
  },
  reads: { prefs: { optional: true, owner: InboxListPrefs } },
  // An open popover is a moment, not a place: a restored page starts with
  // both closed (INTERACTIONS.md, State Preservation).
  restore: () => ({ displayOpen: false, filterOpen: false }),
  slots: ["menu"],
}).make({
  init: () => ({ displayOpen: false, filterOpen: false }),
  subscriptions: ({ model, props }) => {
    const hasOpenOverlay = props.surface === "sidebar" && (model.displayOpen || model.filterOpen);

    return [
      hasOpenOverlay &&
        Subscription.make("inbox-sidebar-narrowed", "open", () =>
          narrowedBelowSidebarStream.pipe(Stream.as(InboxListMsg.ClosedOverlays())),
        ),
      hasOpenOverlay &&
        props.sidebarCollapsed === true &&
        Subscription.make("inbox-sidebar-collapsed", "collapsed", () =>
          Stream.succeed(InboxListMsg.ClosedOverlays()),
        ),
    ];
  },
  update: {
    ChangedChannel: ($, { channelId }) => {
      const asked = inboxAskedOf($.props);
      const nextState: InboxState = {
        filter: { ...asked.filter, channelId: channelId.trim() === "" ? null : channelId },
        view: asked.view,
      };

      return $.run(
        Router.replace(
          AppRoute,
          localizedRouteOf(inboxRouteOf($.props, nextState), $.props.locale),
        ).pipe(Command.asNoop),
      );
    },
    ChangedOrder: ($, { order }) =>
      $.send(InboxListPrefs, InboxListPrefsMsg.ChangedOrder({ order })),
    ChangedSearch: ($, { value }) =>
      $.send(InboxListPrefs, InboxListPrefsMsg.ChangedSearch({ value })),
    ChangedTab: ($, { tab }) => {
      const asked = inboxAskedOf($.props);
      const nextState: InboxState = { filter: asked.filter, view: parseInboxView(tab) };

      return $.run(
        Router.replace(
          AppRoute,
          localizedRouteOf(inboxRouteOf($.props, nextState), $.props.locale),
        ).pipe(Command.asNoop),
      );
    },
    ClearedFilters: ($) => {
      const asked = inboxAskedOf($.props);
      const next = $.evolve({ filterOpen: false }).send(
        InboxListPrefs,
        InboxListPrefsMsg.Cleared({ view: asked.view }),
      );

      if (asked.view !== "comments") {
        return next;
      }

      const nextState: InboxState = {
        filter: { channelId: null, unanswered: false },
        view: asked.view,
      };

      return next.run(
        Router.replace(
          AppRoute,
          localizedRouteOf(inboxRouteOf($.props, nextState), $.props.locale),
        ).pipe(Command.asNoop),
      );
    },
    ClickedLoadMoreConversations: ($) => $.loadMore("conversations"),
    ClickedLoadMoreReviews: ($) => $.loadMore("reviews"),
    ClickedLoadMoreThreads: ($) => $.loadMore("threads"),
    ClosedDisplay: ($) => $.evolve({ displayOpen: false }),
    ClosedFilter: ($) => $.evolve({ filterOpen: false }),
    ClosedOverlays: ($) => $.evolve({ displayOpen: false, filterOpen: false }),
    FollowedRow: ($) => $.emit(InboxListEvents.Followed()),
    OpenedDisplay: ($) => $.evolve({ displayOpen: true, filterOpen: false }),
    OpenedFilter: ($) => $.evolve({ displayOpen: false, filterOpen: true }),
    ToggledUnreadOnly: ($, { pressed }) =>
      $.send(InboxListPrefs, InboxListPrefsMsg.ToggledUnreadOnly({ pressed })),
    ToggledWaiting: ($, { pressed }) => {
      const asked = inboxAskedOf($.props);
      const nextState: InboxState = {
        filter: { ...asked.filter, unanswered: pressed },
        view: asked.view,
      };

      return $.run(
        Router.replace(
          AppRoute,
          localizedRouteOf(inboxRouteOf($.props, nextState), $.props.locale),
        ).pipe(Command.asNoop),
      );
    },
    ToggledWaitingReviews: ($, { pressed }) =>
      $.send(InboxListPrefs, InboxListPrefsMsg.ToggledWaitingReviews({ pressed })),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const prefs = h.reads.prefs ?? inboxListDefaults;
    const isSidebar = h.props.surface === "sidebar";
    const sidebarHidden = isSidebar && h.props.sidebarCollapsed === true;
    const threadsFailure = readFailureOf(h.queries.threads);
    const conversationsFailure = readFailureOf(h.queries.conversations);
    const reviewsFailure = readFailureOf(h.queries.reviews);

    const rosterLoaded = h.queries.roster.pipe(AsyncResult.value, Option.isSome);
    const accountsById = accountsOf(h.queries.roster);
    const asked = inboxAskedOf(h.props);
    const effectiveFilter = rosterLoaded
      ? knownThreadFilter(asked.filter, [...accountsById.keys()])
      : asked.filter;
    const view = asked.view;
    const currentInboxState: InboxState = { filter: effectiveFilter, view };
    const labelOf = (socialAccountId: string, platform: string) =>
      channelLabelOf(tr, h.props.locale, accountsById, socialAccountId, platform);

    const threadsList = itemsOf(h.queries.threads);
    const conversationsList = itemsOf(h.queries.conversations);
    const reviewsList = itemsOf(h.queries.reviews);

    const decodedThreadId = decodedIdOf(
      h.props,
      "comment",
      (id) => threadsList.some((t) => t.threadId === id),
      threadIdOf,
    );
    const decodedConversationId = decodedIdOf(
      h.props,
      "message",
      (id) => conversationsList.some((c) => c.conversationId === id),
      conversationIdOf,
    );
    const decodedReviewId = decodedIdOf(
      h.props,
      "review",
      (id) => reviewsList.some((r) => r.reviewId === id),
      threadIdOf,
    );

    const activeConversation =
      decodedConversationId !== null
        ? (conversationsList.find((c) => c.conversationId === decodedConversationId) ?? null)
        : null;
    const activeOutboxState: ConversationState | null = rawViewStateOf(h.queries.activeOutbox);

    const isConversationUnread = (conv: ConversationRow): boolean =>
      activeConversation !== null && conv.conversationId === activeConversation.conversationId
        ? unreadNow(conv, activeOutboxState)
        : conv.unread;

    const waitingThreadsCount = threadsList.filter((t) => t.unanswered > 0).length;
    const waitingReviewsCount = reviewsList.filter((r) => r.waiting).length;
    const unreadConversationsCount = Option.match(AsyncResult.value(h.queries.unreadCount), {
      onNone: () => conversationsList.filter(isConversationUnread).length,
      onSome: ({ total }) =>
        activeConversation !== null &&
        activeConversation.unread &&
        !unreadNow(activeConversation, activeOutboxState)
          ? Math.max(0, total - 1)
          : total,
    });

    const normalizedSearch = prefs.search.trim().toLowerCase();
    const hasSearch = normalizedSearch !== "";
    const hasCommentFilters = effectiveFilter.unanswered || effectiveFilter.channelId !== null;
    const viewFiltered =
      hasSearch ||
      (view === "comments"
        ? hasCommentFilters
        : view === "reviews"
          ? prefs.waitingReviews
          : prefs.unreadOnly);
    const channelEntries = [...accountsById.entries()];
    // In the drawer a followed row closes it; in the sidebar it stays.
    const follow = isSidebar ? {} : { onFollow: InboxListMsg.FollowedRow() };

    // Structured vertical Filter popover: search field first, then the active
    // view's checkbox toggle and (for comments) single-select channel options.
    const filterContent = uiFilterPopover(h, {
      footer:
        viewFiltered &&
        uiFilterPopoverFooter(h, {
          label: tr.t("Lists.clear"),
          onClear: InboxListMsg.ClearedFilters(),
        }),
      search: uiSearchField(h, {
        ariaLabel: tr.t("Lists.filter"),
        className: "w-full",
        clearOnEscape: true,
        name: "inbox-search",
        onUpdate: (value) => InboxListMsg.ChangedSearch({ value }),
        placeholder: tr.t("Lists.filterPlaceholder"),
        value: prefs.search,
      }),
      sections: [
        uiFilterSection(h, {
          items: [
            view === "comments"
              ? uiFilterOption(h, {
                  key: "waiting",
                  label: tr.t("InboxList.waiting"),
                  mode: "multiple",
                  onPress: InboxListMsg.ToggledWaiting({ pressed: !effectiveFilter.unanswered }),
                  selected: effectiveFilter.unanswered,
                })
              : view === "reviews"
                ? uiFilterOption(h, {
                    key: "waiting-reviews",
                    label: tr.t("InboxList.waiting"),
                    mode: "multiple",
                    onPress: InboxListMsg.ToggledWaitingReviews({ pressed: !prefs.waitingReviews }),
                    selected: prefs.waitingReviews,
                  })
                : uiFilterOption(h, {
                    key: "unread",
                    label: tr.t("InboxMessages.row.unread"),
                    mode: "multiple",
                    onPress: InboxListMsg.ToggledUnreadOnly({ pressed: !prefs.unreadOnly }),
                    selected: prefs.unreadOnly,
                  }),
          ],
          label: tr.t("InboxList.status"),
        }),
        view === "comments" &&
          channelEntries.length > 0 &&
          uiFilterSection(h, {
            items: [
              uiFilterOption(h, {
                key: "channel-any",
                label: tr.t("InboxList.allChannels"),
                mode: "single",
                onPress: InboxListMsg.ChangedChannel({ channelId: "" }),
                selected: effectiveFilter.channelId === null,
              }),
              ...channelEntries.map(([id, acc]) =>
                uiFilterOption(h, {
                  ariaLabel: labelOf(id, acc.platform),
                  key: `channel-${id}`,
                  label: channelTitle(acc),
                  leading: platformMark(h, acc.platform, "size-3 shrink-0"),
                  mode: "single",
                  onPress: InboxListMsg.ChangedChannel({ channelId: id }),
                  selected: effectiveFilter.channelId === id,
                }),
              ),
            ],
            label: tr.t("InboxList.channel"),
            scrollable: true,
          }),
      ],
    });

    const displayContent = h.div.class("flex flex-col gap-1.5").children(
      h.span
        .attr("aria-hidden", "true")
        .class("text-ui-xs font-medium text-ink-muted")
        .children(tr.t("Lists.ordering")),
      uiToggleGroup(h, {
        ariaLabel: tr.t("Lists.ordering"),
        items: [
          { label: tr.t("Lists.orderNewest"), value: "recent" },
          { label: tr.t("Lists.orderUnanswered"), value: "unanswered" },
        ],
        key: "inbox-display-order",
        onChange: (values) =>
          InboxListMsg.ChangedOrder({
            order: values[0] === "unanswered" ? "unanswered" : "recent",
          }),
        size: "toolbar",
        value: [prefs.order],
      }),
    );

    // The popovers open towards the panel from the sidebar, and back over
    // the drawer from its end.
    const popoverAlign = isSidebar ? ("start" as const) : ("end" as const);

    const actions = [
      IconPopover(h, {
        key: "inbox-filter-popover",
        onEmit: {
          RequestedClose: () => InboxListMsg.ClosedFilter(),
          RequestedOpen: () => InboxListMsg.OpenedFilter(),
        },
        props: {
          align: popoverAlign,
          className: filterPopoverClass,
          label: tr.t("Lists.filters"),
          marked: viewFiltered,
          markedLabel: tr.t("Lists.activeFilters"),
          open: model.filterOpen && !sidebarHidden,
        },
        slots: {
          content: filterContent,
          icon: icon(h, ListFilter, "size-3.5"),
        },
      }),
      IconPopover(h, {
        key: "inbox-display-popover",
        onEmit: {
          RequestedClose: () => InboxListMsg.ClosedDisplay(),
          RequestedOpen: () => InboxListMsg.OpenedDisplay(),
        },
        props: {
          align: popoverAlign,
          className: displayPopoverClass,
          label: tr.t("Lists.display"),
          marked: prefs.order !== "recent",
          markedLabel: tr.t("Lists.customDisplay"),
          open: model.displayOpen && !sidebarHidden,
        },
        slots: {
          content: displayContent,
          icon: icon(h, SlidersHorizontal, "size-3.5"),
        },
      }),
    ];

    // The views wrap onto a second line rather than scroll when the
    // sidebar's 220px can't hold them (French).
    const viewTabs = uiViewTabs(h, {
      ariaLabel: tr.t("InboxList.lists"),
      className: "min-w-0 flex-wrap",
      tabs: inboxViews.map((viewName) => {
        const count =
          viewName === "reviews"
            ? waitingReviewsCount
            : viewName === "messages"
              ? unreadConversationsCount
              : waitingThreadsCount;

        return {
          attrs: { "data-view": viewName },
          ...(count > 0 ? { count } : {}),
          current: view === viewName,
          href: AppRoute.print(
            localizedRouteOf(
              inboxRouteOf(h.props, { filter: effectiveFilter, view: viewName }),
              h.props.locale,
            ),
          ),
          key: viewName,
          label:
            viewName === "reviews"
              ? tr.t("InboxList.reviews")
              : viewName === "messages"
                ? tr.t("InboxList.messages")
                : tr.t("InboxList.comments"),
          onSelect: InboxListMsg.ChangedTab({ tab: viewName }),
        };
      }),
    });

    const showMore = (onPress: typeof InboxListMsg.Type) =>
      h.div.class("flex justify-center pt-2 pb-3").children(
        uiButton(h, {
          onPress,
          size: "xs",
          variant: "outline",
        }).children(tr.t("InboxList.showMore")),
      );

    const reviewsBody = () => [
      AsyncResult.isFailure(h.queries.reviews) &&
        h.div.class("p-2").children(
          readFailureAlert(h, reviewsFailure, {
            fallbackKey: "InboxReviews.loadFailed",
            locale: h.props.locale,
            tr,
            workspaceId: ws,
          }),
        ),
      Option.match(AsyncResult.value(h.queries.reviews), {
        onNone: () => (AsyncResult.isFailure(h.queries.reviews) ? null : inboxListSkeleton(h)),
        onSome: ({ items, more }) => {
          const filteredReviews = items.filter((rev) => {
            if (prefs.waitingReviews && !rev.waiting) {
              return false;
            }

            if (!hasSearch) {
              return true;
            }

            return (
              (rev.reviewer ?? "").toLowerCase().includes(normalizedSearch) ||
              rev.text.toLowerCase().includes(normalizedSearch)
            );
          });
          const reviewNeedsReplyOrder: Order.Order<ReviewRow> = Order.combine(
            Order.mapInput(Order.Number, (rev: ReviewRow) => (rev.waiting ? 0 : 1)),
            Order.combine(
              Order.flip(
                Order.mapInput(Order.Number, (rev: ReviewRow) =>
                  DateTime.toEpochMillis(rev.updatedAt),
                ),
              ),
              Order.mapInput(Order.String, (rev: ReviewRow) => rev.reviewId),
            ),
          );
          const orderedReviews =
            prefs.order === "unanswered"
              ? Arr.sort(filteredReviews, reviewNeedsReplyOrder)
              : filteredReviews;

          return orderedReviews.length === 0
            ? uiEmptyState(h, {
                ...(viewFiltered
                  ? {
                      action: uiButton(h, {
                        onPress: InboxListMsg.ClearedFilters(),
                        size: "xs",
                        variant: "ghost",
                      }).children(tr.t("Lists.clearFilters")),
                    }
                  : { description: tr.t("InboxList.reviewsKept", { days: 30 }) }),
                headingLevel: 3,
                title: viewFiltered
                  ? tr.t("InboxList.noMatchingReviews")
                  : tr.t("InboxList.noReviews"),
                variant: "list",
              })
            : h.div.class("flex flex-col").children(
                uiDataList(h, {
                  ariaLabel: tr.t("InboxList.reviews"),
                  semantics: "list",
                  children: orderedReviews.map((rev) =>
                    inboxListItem(
                      h,
                      rev.reviewId,
                      inboxReviewRow(h, {
                        current:
                          h.props.activeKind === "review" && decodedReviewId === rev.reviewId,
                        href: localizePath(
                          withInboxQuery(
                            `/${ws}/inbox/reviews/${threadSegmentOf(rev.reviewId)}`,
                            currentInboxState,
                          ),
                          h.props.locale,
                        ),
                        locale: h.props.locale,
                        ...follow,
                        platform: rev.platform ?? "googleBusiness",
                        reviewer: rev.reviewer,
                        rowKey: `row-${rev.reviewId}`,
                        stars: rev.stars,
                        text: rev.text,
                        updatedAt: rev.updatedAt,
                        waiting: rev.waiting,
                      }),
                    ),
                  ),
                }),
                more._tag === "Available" && showMore(InboxListMsg.ClickedLoadMoreReviews()),
              );
        },
      }),
    ];

    const messagesBody = () => [
      AsyncResult.isFailure(h.queries.conversations) &&
        h.div.class("p-2").children(
          readFailureAlert(h, conversationsFailure, {
            fallbackKey: "InboxMessages.loadFailed",
            locale: h.props.locale,
            tr,
            workspaceId: ws,
          }),
        ),
      Option.match(AsyncResult.value(h.queries.conversations), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.conversations) ? null : inboxListSkeleton(h),
        onSome: ({ items, more }) => {
          const filteredConversations = items.filter((conv) => {
            if (prefs.unreadOnly && !isConversationUnread(conv)) {
              return false;
            }

            if (!hasSearch) {
              return true;
            }

            const people = peopleLabelOf(tr, conv.participants).toLowerCase();
            const channelLabel = labelOf(conv.socialAccountId, conv.platform).toLowerCase();

            return people.includes(normalizedSearch) || channelLabel.includes(normalizedSearch);
          });
          const conversationNeedsReplyOrder: Order.Order<ConversationRow> = Order.combine(
            Order.mapInput(Order.Number, (conv: ConversationRow) =>
              isConversationUnread(conv) ? 0 : 1,
            ),
            Order.combine(
              Order.flip(
                Order.mapInput(Order.Number, (conv: ConversationRow) =>
                  DateTime.toEpochMillis(conv.lastMessageAt),
                ),
              ),
              Order.mapInput(Order.String, (conv: ConversationRow) => conv.conversationId),
            ),
          );
          const orderedConversations =
            prefs.order === "unanswered"
              ? Arr.sort(filteredConversations, conversationNeedsReplyOrder)
              : filteredConversations;

          return orderedConversations.length === 0
            ? uiEmptyState(h, {
                ...(viewFiltered
                  ? {
                      action: uiButton(h, {
                        onPress: InboxListMsg.ClearedFilters(),
                        size: "xs",
                        variant: "ghost",
                      }).children(tr.t("Lists.clearFilters")),
                    }
                  : { description: tr.t("InboxList.messagesKept", { days: 30 }) }),
                headingLevel: 3,
                title: viewFiltered
                  ? tr.t("InboxList.noMatchingMessages")
                  : tr.t("InboxList.noMessages"),
                variant: "list",
              })
            : h.div.class("flex flex-col").children(
                uiDataList(h, {
                  ariaLabel: tr.t("InboxList.messages"),
                  semantics: "list",
                  children: orderedConversations.map((conv) =>
                    inboxListItem(
                      h,
                      conv.conversationId,
                      inboxConversationRow(h, {
                        channelLabel: labelOf(conv.socialAccountId, conv.platform),
                        current:
                          h.props.activeKind === "message" &&
                          decodedConversationId === conv.conversationId,
                        href: localizePath(
                          withInboxQuery(
                            `/${ws}/inbox/messages/${conversationSegmentOf(conv.conversationId)}`,
                            currentInboxState,
                          ),
                          h.props.locale,
                        ),
                        lastMessageAt: conv.lastMessageAt,
                        locale: h.props.locale,
                        ...follow,
                        people: peopleLabelOf(tr, conv.participants),
                        platform: conv.platform,
                        rowKey: `row-${conv.conversationId}`,
                        unread: isConversationUnread(conv),
                      }),
                    ),
                  ),
                }),
                more._tag === "Available" && showMore(InboxListMsg.ClickedLoadMoreConversations()),
              );
        },
      }),
    ];

    const commentsBody = () => [
      AsyncResult.isFailure(h.queries.threads) &&
        h.div.class("p-2").children(
          readFailureAlert(h, threadsFailure, {
            fallbackKey: "InboxList.loadFailed",
            locale: h.props.locale,
            tr,
            workspaceId: ws,
          }),
        ),
      Option.match(AsyncResult.value(h.queries.threads), {
        onNone: () => (AsyncResult.isFailure(h.queries.threads) ? null : inboxListSkeleton(h)),
        onSome: ({ items, more }) => {
          const filteredThreads = hasSearch
            ? items.filter((thread) =>
                labelOf(thread.socialAccountId, thread.platform)
                  .toLowerCase()
                  .includes(normalizedSearch),
              )
            : items;
          const threadNeedsReplyOrder: Order.Order<(typeof items)[number]> = Order.combine(
            Order.flip(
              Order.mapInput(Order.Number, (thread: (typeof items)[number]) => thread.unanswered),
            ),
            Order.combine(
              Order.flip(
                Order.mapInput(Order.Number, (thread: (typeof items)[number]) =>
                  thread.lastCommentAt === null ? 0 : DateTime.toEpochMillis(thread.lastCommentAt),
                ),
              ),
              Order.mapInput(Order.String, (thread: (typeof items)[number]) => thread.threadId),
            ),
          );
          const orderedThreads =
            prefs.order === "unanswered"
              ? Arr.sort(filteredThreads, threadNeedsReplyOrder)
              : filteredThreads;

          return orderedThreads.length === 0
            ? uiEmptyState(h, {
                ...(hasCommentFilters || hasSearch
                  ? {
                      action: uiButton(h, {
                        onPress: InboxListMsg.ClearedFilters(),
                        size: "xs",
                        variant: "ghost",
                      }).children(tr.t("Lists.clearFilters")),
                    }
                  : {}),
                headingLevel: 3,
                title:
                  hasCommentFilters || hasSearch
                    ? tr.t("InboxList.noMatch")
                    : tr.t("InboxList.noComments"),
                variant: "list",
              })
            : h.div.class("flex flex-col").children(
                uiDataList(h, {
                  ariaLabel: tr.t("InboxList.comments"),
                  semantics: "list",
                  children: orderedThreads.map((thread) =>
                    inboxListItem(
                      h,
                      thread.threadId,
                      inboxThreadRow(h, {
                        channelLabel: labelOf(thread.socialAccountId, thread.platform),
                        comments: thread.comments,
                        current:
                          h.props.activeKind === "comment" && decodedThreadId === thread.threadId,
                        href: localizePath(
                          withInboxQuery(
                            `/${ws}/inbox/${threadSegmentOf(thread.threadId)}`,
                            currentInboxState,
                          ),
                          h.props.locale,
                        ),
                        lastCommentAt: thread.lastCommentAt,
                        locale: h.props.locale,
                        ...follow,
                        platform: thread.platform,
                        rowKey: `row-${thread.threadId}`,
                        unanswered: thread.unanswered,
                      }),
                    ),
                  ),
                }),
                more._tag === "Available" && showMore(InboxListMsg.ClickedLoadMoreThreads()),
              );
        },
      }),
    ];

    const activeCommentChannel =
      effectiveFilter.channelId !== null ? accountsById.get(effectiveFilter.channelId) : undefined;
    const activeFiltersBar =
      viewFiltered &&
      uiActiveFiltersBar(h, {
        chips: [
          hasSearch &&
            uiFilterChip(h, {
              label: tr.t("Lists.filter"),
              onRemove: InboxListMsg.ChangedSearch({ value: "" }),
              removeAriaLabel: tr.t("Lists.remove", { property: tr.t("Lists.filter") }),
              tone: "brand",
              value: prefs.search.trim(),
            }),
          view === "comments" &&
            effectiveFilter.unanswered &&
            uiFilterChip(h, {
              label: tr.t("InboxList.status"),
              onRemove: InboxListMsg.ToggledWaiting({ pressed: false }),
              removeAriaLabel: tr.t("Lists.remove", { property: tr.t("InboxList.status") }),
              tone: "brand",
              value: tr.t("InboxList.waiting"),
            }),
          view === "comments" &&
            effectiveFilter.channelId !== null &&
            uiFilterChip(h, {
              label: tr.t("InboxList.channel"),
              onRemove: InboxListMsg.ChangedChannel({ channelId: "" }),
              removeAriaLabel: tr.t("Lists.remove", { property: tr.t("InboxList.channel") }),
              tone: "brand",
              value:
                activeCommentChannel !== undefined
                  ? channelTitle(activeCommentChannel)
                  : tr.t("Posts.List.unknownChannel"),
            }),
          view === "reviews" &&
            prefs.waitingReviews &&
            uiFilterChip(h, {
              label: tr.t("InboxList.status"),
              onRemove: InboxListMsg.ToggledWaitingReviews({ pressed: false }),
              removeAriaLabel: tr.t("Lists.remove", { property: tr.t("InboxList.status") }),
              tone: "brand",
              value: tr.t("InboxList.waiting"),
            }),
          view === "messages" &&
            prefs.unreadOnly &&
            uiFilterChip(h, {
              label: tr.t("InboxList.status"),
              onRemove: InboxListMsg.ToggledUnreadOnly({ pressed: false }),
              removeAriaLabel: tr.t("Lists.remove", { property: tr.t("InboxList.status") }),
              tone: "brand",
              value: tr.t("InboxMessages.row.unread"),
            }),
        ],
        clearLabel: tr.t("Lists.clear"),
        compact: true,
        onClear: InboxListMsg.ClearedFilters(),
      });

    return uiContextList(h, {
      actions,
      body: h.div
        .class("flex flex-col")
        .children(
          activeFiltersBar,
          ...(view === "reviews"
            ? reviewsBody()
            : view === "messages"
              ? messagesBody()
              : commentsBody()),
        ),
      bodyInset: "rows",
      menu: h.slots.menu,
      surface: h.props.surface,
      title: tr.t("WorkspaceShell.pages.inbox"),
      toolbar: viewTabs,
    });
  },
});

/**
 * The open item of the inbox in the panel (DESIGN.md, Inbox: Detail): a
 * post's comments, a review with its location's others, or a conversation;
 * with nothing open, the inbox's empty state. Its list is `InboxList`'s, in
 * the contextual sidebar.
 */
export const InboxPage = Html.component({
  message: UiSchema.TaggedEnum({}),
  model: Schema.Struct({}),
  name: "InboxPage",
  props: InboxProps,
  queries: {
    activeOutbox: {
      args: ({ props }) =>
        props.activeKind === "message" && props.activeId !== null
          ? { key: ConversationId.make(conversationIdOf(props.activeId)) }
          : undefined,
      query: InboxUI.Outbox,
    },
    conversations: {
      args: ({ props }) => (props.activeKind === "message" ? { input: {} } : undefined),
      query: InboxUI.Conversations,
    },
    reviews: {
      args: ({ props }) => (props.activeKind === "review" ? { input: {} } : undefined),
      query: InboxUI.Reviews,
    },
    roster: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: SocialAccountsUI.Roster,
    },
    threads: {
      args: ({ props }) =>
        props.activeKind === "comment"
          ? { input: threadsInput(inboxAskedOf(props).filter) }
          : undefined,
      query: InboxUI.Threads,
    },
  },
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const accountsById = accountsOf(h.queries.roster);
    const labelOf = (socialAccountId: string, platform: string) =>
      channelLabelOf(tr, h.props.locale, accountsById, socialAccountId, platform);

    const threadsList = itemsOf(h.queries.threads);
    const conversationsList = itemsOf(h.queries.conversations);
    const reviewsList = itemsOf(h.queries.reviews);

    const decodedThreadId = decodedIdOf(
      h.props,
      "comment",
      (id) => threadsList.some((t) => t.threadId === id),
      threadIdOf,
    );
    const decodedConversationId = decodedIdOf(
      h.props,
      "message",
      (id) => conversationsList.some((c) => c.conversationId === id),
      conversationIdOf,
    );
    const decodedReviewId = decodedIdOf(
      h.props,
      "review",
      (id) => reviewsList.some((r) => r.reviewId === id),
      threadIdOf,
    );

    const activeThread =
      decodedThreadId !== null
        ? (threadsList.find((t) => t.threadId === decodedThreadId) ?? null)
        : null;
    const activeConversation =
      decodedConversationId !== null
        ? (conversationsList.find((c) => c.conversationId === decodedConversationId) ?? null)
        : null;
    const activeReview =
      decodedReviewId !== null
        ? (reviewsList.find((r) => r.reviewId === decodedReviewId) ?? null)
        : null;
    const activeLocationReviews =
      activeReview !== null
        ? reviewsList.filter((r) => r.socialAccountId === activeReview.socialAccountId)
        : [];
    const activeOutboxState: ConversationState | null = rawViewStateOf(h.queries.activeOutbox);

    return h.div
      .attr("data-slot", "inbox-detail")
      .class(
        h.props.activeId === null
          ? "flex min-h-full flex-1 flex-col items-center justify-center p-4 sm:p-6"
          : "flex flex-col p-4 sm:p-6",
      )
      .children(
        h.props.activeId === null
          ? uiEmptyState(h, {
              description: tr.t("InboxList.nothingOpenHint"),
              illustration: emptyInboxIllustration(h),
              title: tr.t("InboxList.nothingOpen"),
            })
          : h.props.activeKind === "comment" && decodedThreadId !== null
            ? InboxThreadDetail(h, {
                key: `thread-${decodedThreadId}`,
                props: {
                  channelLabel:
                    activeThread !== null
                      ? labelOf(activeThread.socialAccountId, activeThread.platform)
                      : tr.t("Inbox.comment.somePlatform"),
                  locale: h.props.locale,
                  platform: activeThread?.platform ?? null,
                  socialAccountId: activeThread?.socialAccountId ?? null,
                  threadId: decodedThreadId,
                  workspaceId: ws,
                },
              })
            : h.props.activeKind === "message" && decodedConversationId !== null
              ? InboxConversationDetail(h, {
                  key: `conv-${decodedConversationId}`,
                  props: {
                    channelLabel:
                      activeConversation !== null
                        ? labelOf(activeConversation.socialAccountId, activeConversation.platform)
                        : tr.t("Inbox.comment.somePlatform"),
                    ...(activeConversation !== null ? { conversation: activeConversation } : {}),
                    conversationId: decodedConversationId,
                    locale: h.props.locale,
                    peopleLabel:
                      activeConversation !== null
                        ? peopleLabelOf(tr, activeConversation.participants)
                        : tr.t("InboxMessages.message.them"),
                    unread:
                      activeConversation !== null
                        ? unreadNow(activeConversation, activeOutboxState)
                        : false,
                    workspaceId: ws,
                  },
                })
              : activeReview !== null
                ? InboxReviewDetail(h, {
                    key: `review-${activeReview.reviewId}`,
                    props: {
                      activeReviewId: activeReview.reviewId,
                      channelLabel: labelOf(
                        activeReview.socialAccountId,
                        activeReview.platform ?? "googleBusiness",
                      ),
                      locale: h.props.locale,
                      reviews: activeLocationReviews,
                      workspaceId: ws,
                    },
                  })
                : uiEmptyState(h, {
                    description: tr.t("InboxList.nothingOpenHint"),
                    illustration: emptyReviewsIllustration(h),
                    title: tr.t("InboxList.nothingOpen"),
                  }),
      );
  },
});
