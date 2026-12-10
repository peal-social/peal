import { Array as Arr, DateTime, Option, Order, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  Archive,
  CheckCheck,
  ExternalLink,
  Eye,
  EyeOff,
  MessageSquare,
  RotateCcw,
  Send,
  Star,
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
  emptyMessagesIllustration,
  emptyReviewsIllustration,
  emptySearchIllustration,
} from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import { uiAlertDialog, uiTabs } from "peal-ui/effect/overlays";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiCard,
  uiEmptyState,
  uiInput,
  uiNativeSelect,
  uiSkeleton,
  uiStatusDot,
  uiTextarea,
  uiToggle,
  uiToggleGroup,
} from "peal-ui/effect/primitives";
import { uiSplitPane } from "peal-ui/effect/workspace/split-pane";
import { InboxUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { channelTitle } from "#channels/channel-name.ts";
import { createTranslator } from "#i18n/translator.ts";
import { commentTargetOf } from "#inbox/comment-target.ts";
import { choiceOnDraft, replyChoice } from "#inbox/composer-choice.ts";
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
import { outgoingShown } from "#inbox/outgoing.ts";
import { replyFit, replyFits } from "#inbox/reply-text.ts";
import type { ReplyFit } from "#inbox/reply-text.ts";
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

const ComposerChoiceSchema = Schema.Struct({
  id: Schema.String,
  replied: Schema.Boolean,
  written: Schema.Boolean,
});

const InboxViewSchema = Schema.Literals(["comments", "messages", "reviews"]);

const formatTimestamp = (at: DateTime.Utc, locale: "en" | "fr"): string =>
  new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(DateTime.toDateUtc(at));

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

const renderReplyFitMeta = <Msg>(
  h: Html.H<Msg>,
  fit: ReplyFit,
  tr: ReturnType<typeof createTranslator>,
  options: { readonly isReview?: boolean } = {},
) =>
  h.div.class("flex flex-wrap items-center gap-2 text-xs").children(
    h.span
      .class(
        fit.remaining < 0
          ? "font-mono font-medium tabular-nums text-destructive-text"
          : "font-mono tabular-nums text-muted-foreground",
      )
      .children(
        options.isReview === true && fit.unit === "utf8Bytes"
          ? tr.t("InboxReviews.box.count", { length: fit.length, maximum: fit.maximum })
          : tr.t("Inbox.box.count", {
              length: fit.length,
              maximum: fit.maximum,
              unit: fit.unit,
            }),
      ),
    fit.remaining < 0 &&
      h.span
        .class("font-medium text-destructive-text")
        .children(tr.t("Inbox.box.tooLong", { over: -fit.remaining })),
  );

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
  const search = inboxSearchOf(state);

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

    return uiCard(
      h,
      h.props.targeted === true ? "gap-3 ring-1 ring-brand-focus/50" : "gap-3",
    ).children(
      h.div.class("flex flex-wrap items-center justify-between gap-2").children(
        h.div.class("flex flex-wrap items-center gap-2").children(
          h.span.class("text-sm font-medium text-foreground").children(h.props.authorName),
          h.span.class("text-xs text-muted-foreground").children(h.props.writtenAtLabel),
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
        ),
        isWebAddress(h.props.permalink) &&
          h.a
            .attrs({
              href: h.props.permalink,
              rel: "noopener noreferrer",
              target: "_blank",
            })
            .class(
              "inline-flex items-center gap-1 text-xs text-primary underline-offset-4 hover:underline",
            )
            .children(tr.t("Inbox.comment.onPlatform"), icon(h, ExternalLink, "size-3")),
      ),
      h.p
        .class("whitespace-pre-wrap text-ui text-foreground")
        .children(
          commentState === "deleted"
            ? isExpired
              ? tr.t("Inbox.comment.expired", { platform: platformName })
              : tr.t("Inbox.comment.deleted")
            : h.props.text,
        ),
      model.failure !== null &&
        commandFailureAlert(h, model.failure.error, {
          locale: h.props.locale,
          onRetry: (commandId) => CommentItemMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      // Replies sent from Peal (NEVER offer Resend on Unconfirmed)
      replies.length > 0 &&
        h.div.class("hairline-l flex flex-col gap-2 pl-3").children(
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
            const permalink =
              reply.status._tag === "Sent" && isWebAddress(reply.status.permalink)
                ? reply.status.permalink
                : null;

            return h.div
              .key(reply.replyId)
              .class("hairline rounded-card flex flex-col gap-1.5 bg-surface-2/55 p-3 text-ui")
              .children(
                h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                  h.span.class("text-xs font-medium text-muted-foreground").children(
                    tr.t("Inbox.reply.from", {
                      at: formatTimestamp(reply.writtenAt, h.props.locale),
                    }),
                  ),
                  uiBadge(
                    h,
                    tr.t("Inbox.reply.status", { status: statusKey }),
                    statusTag === "Failed"
                      ? "destructive"
                      : statusTag === "Sent"
                        ? "outline"
                        : "secondary",
                  ),
                ),
                h.p.class("whitespace-pre-wrap text-sm text-foreground").children(reply.text),
                permalink !== null &&
                  h.a
                    .attrs({
                      href: permalink,
                      rel: "noopener noreferrer",
                      target: "_blank",
                    })
                    .class(
                      "inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline",
                    )
                    .children(tr.t("Inbox.reply.onPlatform"), icon(h, ExternalLink, "size-3")),
                reply.status._tag === "Failed" &&
                  h.div.class("flex flex-col gap-2").children(
                    uiAlert(h, {
                      description: tr.t("Inbox.reply.failed", {
                        reason: tr.t("Inbox.reply.reason", { reason: reply.status.reason }),
                      }),
                      variant: "destructive",
                    }),
                    h.props.canReply &&
                      h.div.class("flex flex-wrap gap-2").children(
                        uiButton(h, {
                          disabled: model.submitting || hasPendingReply,
                          onPress: CommentItemMsg.ClickedRetryFailedReply({ text: reply.text }),
                          size: "xs",
                          variant: "outline",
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
                    h.div.class("flex flex-wrap gap-2").children(
                      uiButton(h, {
                        disabled: model.submitting,
                        onPress: CommentItemMsg.ClickedConfirmReply({
                          found: true,
                          replyId: reply.replyId,
                        }),
                        size: "xs",
                        variant: "outline",
                      }).children(tr.t("Inbox.reply.confirmSent")),
                      uiButton(h, {
                        disabled: model.submitting,
                        onPress: CommentItemMsg.ClickedConfirmReply({
                          found: false,
                          replyId: reply.replyId,
                        }),
                        size: "xs",
                        variant: "outline",
                      }).children(tr.t("Inbox.reply.confirmNotSent")),
                    ),
                  ),
              );
          }),
        ),
      // Actions bar for comments written by others
      !h.props.fromSocialAccount &&
        commentState !== "deleted" &&
        h.div.class("flex flex-wrap items-center gap-2").children(
          h.props.canReply &&
            uiButton(h, {
              disabled: model.submitting || hasPendingReply,
              onPress: CommentItemMsg.ClickedToggleReply(),
              size: "xs",
              variant: h.props.targeted === true ? "secondary" : "outline",
            }).children(icon(h, MessageSquare, "size-3"), tr.t("Inbox.action.reply")),
          h.props.canHide &&
            uiButton(h, {
              disabled: model.submitting,
              onPress: CommentItemMsg.ClickedModerate({ action: isHidden ? "unhide" : "hide" }),
              size: "xs",
              variant: "outline",
            }).children(
              icon(h, isHidden ? Eye : EyeOff, "size-3"),
              isHidden ? tr.t("Inbox.action.unhide") : tr.t("Inbox.action.hide"),
            ),
          uiButton(h, {
            disabled: model.submitting,
            onPress: CommentItemMsg.ClickedArchive({ archived: isArchived }),
            size: "xs",
            variant: "ghost",
          }).children(
            icon(h, Archive, "size-3"),
            isArchived ? tr.t("Inbox.action.markWaiting") : tr.t("Inbox.action.markAnswered"),
          ),
        ),
      // Inline reply form (standalone usage when not driven by ThreadReplyComposer)
      h.props.useSharedComposer !== true &&
        model.replyOpen &&
        h.form
          .on("submit", () => CommentItemMsg.ReplySubmitted(), { preventDefault: true })
          .class("hairline-t flex flex-col gap-2 pt-3")
          .children(
            pendingStatus !== null &&
              uiAlert(h, {
                description: tr.t("Inbox.box.pending", { status: pendingStatus }),
              }),
            h.label
              .attr("for", `reply-${h.props.commentId}`)
              .class(labelClasses)
              .children(tr.t("Inbox.box.label", { author: h.props.authorName })),
            fit !== null &&
              fit.mention !== null &&
              h.p
                .class("text-xs text-muted-foreground")
                .children(tr.t("Inbox.box.mention", { mention: fit.mention })),
            uiTextarea(h, {
              id: `reply-${h.props.commentId}`,
              invalid: fit !== null && !fit.empty && fit.remaining < 0,
              onUpdate: (value) => CommentItemMsg.ChangedReplyText({ value }),
              rows: 3,
              value: model.replyText,
            }),
            h.div.class("flex flex-wrap items-center justify-between gap-2").children(
              h.div
                .class("flex flex-col gap-1")
                .children(
                  h.span.class("text-xs text-muted-foreground").children(tr.t("Inbox.box.public")),
                  fit !== null && renderReplyFitMeta(h, fit, tr),
                ),
              uiButton(h, {
                disabled: !canSubmitInline,
                size: "sm",
                type: "submit",
              }).children(
                icon(h, Send, "size-3.5"),
                model.submitting ? tr.t("Inbox.box.sending") : tr.t("Inbox.box.send"),
              ),
            ),
          ),
    );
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

    return h.form
      .on("submit", () => ThreadReplyComposerMsg.Submitted(), { preventDefault: true })
      .class("hairline-t flex flex-col gap-2 pt-4")
      .children(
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
        h.label
          .attr("for", `thread-reply-${h.props.targetCommentId}`)
          .class(labelClasses)
          .children(tr.t("Inbox.box.label", { author: h.props.targetAuthorName })),
        fit !== null &&
          fit.mention !== null &&
          h.p
            .class("text-xs text-muted-foreground")
            .children(tr.t("Inbox.box.mention", { mention: fit.mention })),
        uiTextarea(h, {
          id: `thread-reply-${h.props.targetCommentId}`,
          invalid: fit !== null && !fit.empty && fit.remaining < 0,
          onUpdate: (value) => ThreadReplyComposerMsg.ChangedText({ value }),
          rows: 3,
          value: h.props.replyText,
        }),
        h.div.class("flex flex-wrap items-center justify-between gap-2").children(
          h.div
            .class("flex flex-col gap-1")
            .children(
              h.span.class("text-xs text-muted-foreground").children(tr.t("Inbox.box.public")),
              fit !== null && renderReplyFitMeta(h, fit, tr),
            ),
          uiButton(h, {
            disabled: !canSend,
            size: "sm",
            type: "submit",
          }).children(
            icon(h, Send, "size-3.5"),
            model.submitting ? tr.t("Inbox.box.sending") : tr.t("Inbox.box.send"),
          ),
        ),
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
      h.div.class("hairline-b flex flex-col gap-1 pb-3").children(
        h.h2
          .class("text-base font-semibold text-foreground")
          .children(tr.t("Inbox.row.thread", { channel: h.props.channelLabel })),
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
                .class("flex flex-col gap-3")
                .children(uiSkeleton(h, "h-24 w-full"), uiSkeleton(h, "h-24 w-full")),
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

          return h.div.class("flex flex-col gap-3").children(
            value.more._tag === "Available" &&
              h.div.class("flex justify-center").children(
                uiButton(h, {
                  onPress: ThreadDetailMsg.ClickedLoadMoreComments(),
                  size: "xs",
                  variant: "outline",
                }).children(tr.t("Inbox.thread.older")),
              ),
            ...branches.map((branch) =>
              h.div
                .key(branch.comment.commentId)
                .class("flex flex-col gap-2")
                .children(
                  renderComment(branch.comment),
                  branch.answers.length > 0 &&
                    h.div
                      .attr("aria-label", tr.t("Inbox.comment.answers"))
                      .class("hairline-l ml-4 flex flex-col gap-2 pl-4")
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

    return h.div.class("flex flex-col gap-4").children(
      h.div.class("hairline-b flex flex-wrap items-start justify-between gap-2 pb-3").children(
        h.div
          .class("flex flex-col gap-1")
          .children(
            h.div
              .class("flex flex-wrap items-center gap-2")
              .children(
                h.h2
                  .class("text-base font-semibold text-foreground")
                  .children(tr.t("InboxMessages.row.with", { people: h.props.peopleLabel })),
                uiBadge(
                  h,
                  isUnread ? tr.t("InboxMessages.row.unread") : tr.t("InboxMessages.row.read"),
                  isUnread ? "default" : "outline",
                ),
              ),
            h.p.class("text-xs text-muted-foreground").children(h.props.channelLabel),
          ),
        isUnread &&
          uiButton(h, {
            onPress: ConversationDetailMsg.ClickedMarkRead(),
            size: "xs",
            variant: "outline",
          }).children(icon(h, CheckCheck, "size-3"), tr.t("InboxMessages.thread.markRead")),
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
                .class("flex flex-col gap-3")
                .children(uiSkeleton(h, "h-16 w-full"), uiSkeleton(h, "h-16 w-full")),
        onSome: (value) => {
          const chronological = [...value.items].reverse();

          return h.div.class("flex flex-col gap-3").children(
            value.more._tag === "Available" &&
              h.div.class("flex justify-center").children(
                uiButton(h, {
                  onPress: ConversationDetailMsg.ClickedLoadMoreMessages(),
                  size: "xs",
                  variant: "outline",
                }).children(tr.t("InboxMessages.thread.older")),
              ),
            ...chronological.map((msg) =>
              h.div
                .key(msg.platformMessageId)
                .class(
                  msg.fromSocialAccount
                    ? "hairline rounded-card ml-auto flex max-w-lg flex-col gap-1 bg-surface-2/70 px-3.5 py-2.5 text-ui"
                    : "hairline rounded-card mr-auto flex max-w-lg flex-col gap-1 bg-surface-2/40 px-3.5 py-2.5 text-ui",
                )
                .children(
                  h.div
                    .class("flex items-center justify-between gap-3 text-xs text-muted-foreground")
                    .children(
                      h.span
                        .class("font-medium")
                        .children(
                          msg.fromSocialAccount
                            ? tr.t("InboxMessages.message.account")
                            : h.props.peopleLabel,
                        ),
                      h.span
                        .class("font-mono tabular-nums")
                        .children(formatTimestamp(msg.sentAt, h.props.locale)),
                    ),
                  h.p
                    .class("whitespace-pre-wrap text-ui text-foreground")
                    .children(msg.text !== "" ? msg.text : tr.t("InboxMessages.message.noText")),
                  msg.files > 0 &&
                    uiBadge(
                      h,
                      tr.t("InboxMessages.message.files", { count: msg.files }),
                      "secondary",
                    ),
                ),
            ),
          );
        },
      }),
      // Outbox status for messages sent from Peal, deduplicated against listed messages
      // via `outgoingShown` (NEVER offer Resend on Unconfirmed)
      visibleOutbox.length > 0 &&
        h.div.class("flex flex-col gap-2").children(
          ...visibleOutbox.map((out) => {
            const statusKey =
              out.status._tag === "Pending"
                ? "sending"
                : out.status._tag === "Sent"
                  ? "sent"
                  : out.status._tag === "Unconfirmed"
                    ? "unconfirmed"
                    : "failed";

            return h.div
              .key(out.messageId)
              .class(
                "hairline rounded-card ml-auto flex max-w-lg flex-col gap-1.5 bg-surface-2/55 px-3.5 py-2.5 text-ui",
              )
              .children(
                h.div.class("flex items-center justify-between gap-2").children(
                  h.span.class("text-xs text-muted-foreground").children(
                    tr.t("InboxMessages.message.from", {
                      at: formatTimestamp(out.writtenAt, h.props.locale),
                    }),
                  ),
                  uiBadge(
                    h,
                    tr.t("InboxMessages.message.sent", { status: statusKey }),
                    out.status._tag === "Failed"
                      ? "destructive"
                      : out.status._tag === "Sent"
                        ? "outline"
                        : "secondary",
                  ),
                ),
                h.p.class("whitespace-pre-wrap text-ui text-foreground").children(out.text),
                out.status._tag === "Failed" &&
                  h.div.class("flex flex-col gap-2 pt-1").children(
                    uiAlert(h, {
                      description: tr.t("Inbox.reply.failed", {
                        reason: tr.t("Inbox.reply.reason", { reason: out.status.reason }),
                      }),
                      variant: "destructive",
                    }),
                    h.div.class("flex flex-wrap gap-2").children(
                      uiButton(h, {
                        disabled: model.sending || hasPending,
                        onPress: ConversationDetailMsg.ClickedRetryFailedMessage({
                          text: out.text,
                        }),
                        size: "xs",
                        variant: "outline",
                      }).children(icon(h, RotateCcw, "size-3"), tr.t("InboxMessages.retry")),
                    ),
                  ),
                out.status._tag === "Unconfirmed" &&
                  h.div.class("flex flex-col gap-2 pt-1").children(
                    uiAlert(h, {
                      description: tr.t("Inbox.reply.unconfirmed", {
                        reason: tr.t("Inbox.reply.reason", { reason: out.status.reason }),
                      }),
                    }),
                    h.div.class("flex flex-wrap gap-2").children(
                      uiButton(h, {
                        disabled: model.sending,
                        onPress: ConversationDetailMsg.ClickedConfirmMessage({
                          found: true,
                          messageId: out.messageId,
                        }),
                        size: "xs",
                        variant: "outline",
                      }).children(tr.t("InboxMessages.message.confirmSent")),
                      uiButton(h, {
                        disabled: model.sending,
                        onPress: ConversationDetailMsg.ClickedConfirmMessage({
                          found: false,
                          messageId: out.messageId,
                        }),
                        size: "xs",
                        variant: "outline",
                      }).children(tr.t("InboxMessages.message.confirmNotSent")),
                    ),
                  ),
              );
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
      // DM answer composer
      h.form
        .on("submit", () => ConversationDetailMsg.Submitted(), { preventDefault: true })
        .class("hairline-t flex flex-col gap-2 pt-4")
        .children(
          h.label
            .attr("for", `dm-reply-${h.props.conversationId}`)
            .class(labelClasses)
            .children(tr.t("InboxMessages.box.label")),
          uiTextarea(h, {
            id: `dm-reply-${h.props.conversationId}`,
            invalid: fit !== null && !fit.empty && fit.remaining < 0,
            onUpdate: (value) => ConversationDetailMsg.ChangedText({ value }),
            rows: 3,
            value: model.text,
          }),
          h.div.class("flex flex-wrap items-center justify-between gap-2").children(
            h.div
              .class("flex flex-col gap-1")
              .children(
                h.span
                  .class("text-xs text-muted-foreground")
                  .children(tr.t("InboxMessages.box.private")),
                fit !== null && renderReplyFitMeta(h, fit, tr),
              ),
            uiButton(h, {
              disabled: !canSend,
              size: "sm",
              type: "submit",
            }).children(
              icon(h, Send, "size-3.5"),
              model.sending ? tr.t("InboxMessages.box.sending") : tr.t("InboxMessages.box.send"),
            ),
          ),
        ),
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

    return h.div.class("flex flex-col gap-4").children(
      h.div
        .class("hairline-b flex flex-col gap-1 pb-3")
        .children(
          h.h2
            .class("text-base font-semibold text-foreground")
            .children(tr.t("InboxReviews.row.location", { channel: h.props.channelLabel })),
          h.p
            .class("text-xs text-muted-foreground")
            .children(tr.t("InboxReviews.thread.kept", { days: 29 })),
        ),
      model.failure !== null &&
        commandFailureAlert(h, model.failure.error, {
          locale: h.props.locale,
          onRetry: (commandId) => ReviewDetailMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      ...h.props.reviews.map((review) => {
        const reviewerName = review.reviewer ?? tr.t("InboxReviews.review.anonymous");
        const isPending = replyPending(review);
        const isTargeted = target?.reviewId === review.reviewId;

        return uiCard(h, isTargeted ? "gap-3 ring-1 ring-brand-focus/50" : "gap-3")
          .key(review.reviewId)
          .children(
            h.div.class("flex flex-wrap items-start justify-between gap-2").children(
              h.div.class("flex flex-col gap-1").children(
                h.div.class("flex flex-wrap items-center gap-2").children(
                  h.span.class("text-sm font-semibold text-foreground").children(reviewerName),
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
                ),
                h.p.class("text-xs text-muted-foreground").children(
                  tr.t("InboxReviews.review.written", {
                    at: formatTimestamp(review.updatedAt, h.props.locale),
                  }),
                ),
              ),
              h.div.class("flex flex-wrap items-center gap-1.5").children(
                uiButton(h, {
                  disabled: model.submitting || isPending,
                  onPress: ReviewDetailMsg.ClickedSelectReview({ reviewId: review.reviewId }),
                  size: "xs",
                  variant: isTargeted ? "secondary" : "outline",
                }).children(icon(h, MessageSquare, "size-3"), tr.t("InboxReviews.review.answer")),
                uiButton(h, {
                  disabled: model.submitting,
                  onPress: ReviewDetailMsg.ClickedArchive({
                    archived: review.archived,
                    reviewId: review.reviewId,
                  }),
                  size: "xs",
                  variant: "ghost",
                }).children(
                  icon(h, Archive, "size-3"),
                  review.archived
                    ? tr.t("InboxReviews.review.markWaiting")
                    : tr.t("InboxReviews.review.markAnswered"),
                ),
              ),
            ),
            h.p
              .class("whitespace-pre-wrap text-ui text-foreground")
              .children(
                review.text.trim() !== "" ? review.text : tr.t("InboxReviews.review.noText"),
              ),
            review.photos > 0 &&
              uiBadge(h, tr.t("InboxReviews.review.photos", { count: review.photos }), "secondary"),
            hasLocationReply(review) &&
              h.div.class("hairline rounded-card flex flex-col gap-2 bg-surface-2/60 p-3").children(
                h.div.class("flex items-center justify-between gap-2").children(
                  h.span
                    .class("text-xs font-medium text-ink-tertiary")
                    .children(tr.t("InboxReviews.review.ownerReply")),
                  uiButton(h, {
                    disabled: model.submitting || isPending,
                    onPress: ReviewDetailMsg.OpenedWithdrawConfirm({ reviewId: review.reviewId }),
                    size: "xs",
                    variant: "ghost",
                  }).children(icon(h, Trash2, "size-3"), tr.t("InboxReviews.review.withdraw")),
                ),
                h.p
                  .class("whitespace-pre-wrap text-ui text-foreground")
                  .children(review.locationReply ?? ""),
              ),
            // Replies sent from Peal (NEVER offer Resend on Unconfirmed)
            review.replies.length > 0 &&
              h.div.class("hairline-l flex flex-col gap-2 pl-3").children(
                ...review.replies.map((reply) => {
                  const status = replyStatusOf(review, reply);

                  return h.div
                    .key(reply.replyId)
                    .class(
                      "hairline rounded-card flex flex-col gap-1.5 bg-surface-2/55 p-3 text-ui",
                    )
                    .children(
                      h.div.class("flex flex-wrap items-center justify-between gap-2").children(
                        h.span.class("text-xs text-muted-foreground").children(
                          tr.t("Inbox.reply.from", {
                            at: formatTimestamp(reply.writtenAt, h.props.locale),
                          }),
                        ),
                        uiBadge(
                          h,
                          tr.t("InboxReviews.review.reply", { status }),
                          status === "failed"
                            ? "destructive"
                            : status === "sent"
                              ? "outline"
                              : "secondary",
                        ),
                      ),
                      h.p.class("whitespace-pre-wrap text-sm text-foreground").children(reply.text),
                      reply.status._tag === "Failed" &&
                        h.div.class("flex flex-col gap-2").children(
                          uiAlert(h, {
                            description: tr.t("Inbox.reply.failed", {
                              reason: tr.t("Inbox.reply.reason", { reason: reply.status.reason }),
                            }),
                            variant: "destructive",
                          }),
                          h.div.class("flex flex-wrap gap-2").children(
                            uiButton(h, {
                              disabled: model.submitting || isPending,
                              onPress: ReviewDetailMsg.ClickedRetryFailedReply({
                                reviewId: review.reviewId,
                                text: reply.text,
                              }),
                              size: "xs",
                              variant: "outline",
                            }).children(icon(h, RotateCcw, "size-3"), tr.t("InboxReviews.retry")),
                          ),
                        ),
                      reply.status._tag === "Unconfirmed" &&
                        uiAlert(h, {
                          description: tr.t("InboxReviews.review.reply", {
                            status: "unconfirmed",
                          }),
                        }),
                    );
                }),
              ),
          );
      }),
      target !== undefined &&
        h.form
          .on("submit", () => ReviewDetailMsg.ReplySubmitted(), { preventDefault: true })
          .class("hairline-t flex flex-col gap-2 pt-4")
          .children(
            targetPending && uiAlert(h, { description: tr.t("InboxReviews.box.pending") }),
            h.label
              .attr("for", `review-reply-${target.reviewId}`)
              .class(labelClasses)
              .children(
                target.reviewer !== null
                  ? tr.t("InboxReviews.box.label", { reviewer: target.reviewer })
                  : tr.t("InboxReviews.box.labelAnonymous"),
              ),
            uiTextarea(h, {
              id: `review-reply-${target.reviewId}`,
              invalid: targetFit !== null && !targetFit.empty && targetFit.remaining < 0,
              onUpdate: (value) =>
                ReviewDetailMsg.ChangedReplyText({ targetId: target.reviewId, value }),
              rows: 3,
              value: model.replyText,
            }),
            h.div.class("flex flex-wrap items-center justify-between gap-2").children(
              h.div
                .class("flex flex-col gap-1")
                .children(
                  h.span
                    .class("text-xs text-muted-foreground")
                    .children(tr.t("InboxReviews.box.public")),
                  targetFit !== null && renderReplyFitMeta(h, targetFit, tr, { isReview: true }),
                ),
              uiButton(h, {
                disabled:
                  model.submitting || targetPending || targetFit === null || !replyFits(targetFit),
                size: "sm",
                type: "submit",
              }).children(
                icon(h, Send, "size-3.5"),
                model.submitting ? tr.t("InboxReviews.box.sending") : tr.t("InboxReviews.box.send"),
              ),
            ),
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
// Inbox Split Page (/inbox, /inbox/:threadId, /inbox/reviews/:threadId,
// /inbox/messages/:conversationId)
// ---------------------------------------------------------------------------

const InboxOrderSchema = Schema.Literals(["recent", "unanswered"]);

const InboxMsg = UiSchema.TaggedEnum({
  ChangedChannel: { channelId: Schema.String },
  ChangedOrder: { order: InboxOrderSchema },
  ChangedSearch: { value: Schema.String },
  ChangedTab: { tab: Schema.String },
  ClickedLoadMoreConversations: {},
  ClickedLoadMoreReviews: {},
  ClickedLoadMoreThreads: {},
  ToggledUnreadOnly: { pressed: Schema.Boolean },
  ToggledWaiting: { pressed: Schema.Boolean },
  ToggledWaitingReviews: { pressed: Schema.Boolean },
});

const parseInboxView = (tab: string): InboxView =>
  inboxViews.find((each) => each === tab) ?? "comments";

export const InboxPage = Html.component({
  message: InboxMsg,
  model: Schema.Struct({
    channelId: Schema.NullOr(Schema.String),
    order: InboxOrderSchema,
    search: Schema.String,
    unanswered: Schema.Boolean,
    unreadOnly: Schema.Boolean,
    view: InboxViewSchema,
    waitingReviews: Schema.Boolean,
  }),
  name: "InboxPage",
  props: Schema.Struct({
    activeId: Schema.NullOr(Schema.String),
    activeKind: Schema.Literals(["comment", "message", "none", "review"]),
    initialChannel: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialStatus: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialView: Schema.NullOr(Schema.String),
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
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
      args: ({ model }) => ({
        input: threadsInput({ channelId: model.channelId, unanswered: model.unanswered }),
      }),
      query: InboxUI.Threads,
    },
    unreadCount: {
      args: () => ({ input: {} }),
      query: InboxUI.UnreadCount,
    },
  },
}).make({
  init: ($) => {
    const parsed = inboxStateOfParams({
      channel: $.props.initialChannel ?? undefined,
      status: $.props.initialStatus ?? undefined,
      view: $.props.initialView ?? undefined,
    });

    const view: InboxView =
      $.props.initialView !== null
        ? parsed.view
        : $.props.activeKind === "review"
          ? "reviews"
          : $.props.activeKind === "message"
            ? "messages"
            : parsed.view;

    return {
      channelId: parsed.filter.channelId,
      order: "recent" as const,
      search: "",
      unanswered: parsed.filter.unanswered,
      unreadOnly: false,
      view,
      waitingReviews: false,
    };
  },
  update: {
    ChangedChannel: ($, { channelId }) => {
      const nextChannel = channelId.trim() === "" ? null : channelId;
      const nextState: InboxState = {
        filter: { channelId: nextChannel, unanswered: $.model.unanswered },
        view: $.model.view,
      };

      return $.evolve({ channelId: nextChannel }).run(
        Router.replace(
          AppRoute,
          localizedRouteOf(inboxRouteOf($.props, nextState), $.props.locale),
        ).pipe(Command.asNoop),
      );
    },
    ChangedOrder: ($, { order }) => $.evolve({ order }),
    ChangedSearch: ($, { value }) => $.evolve({ search: value }),
    ChangedTab: ($, { tab }) => {
      const nextView = parseInboxView(tab);
      const nextState: InboxState = {
        filter: { channelId: $.model.channelId, unanswered: $.model.unanswered },
        view: nextView,
      };

      return $.evolve({ view: nextView }).run(
        Router.replace(
          AppRoute,
          localizedRouteOf(inboxRouteOf($.props, nextState), $.props.locale),
        ).pipe(Command.asNoop),
      );
    },
    ClickedLoadMoreConversations: ($) => $.loadMore("conversations"),
    ClickedLoadMoreReviews: ($) => $.loadMore("reviews"),
    ClickedLoadMoreThreads: ($) => $.loadMore("threads"),
    ToggledUnreadOnly: ($, { pressed }) => $.evolve({ unreadOnly: pressed }),
    ToggledWaiting: ($, { pressed }) => {
      const nextState: InboxState = {
        filter: { channelId: $.model.channelId, unanswered: pressed },
        view: $.model.view,
      };

      return $.evolve({ unanswered: pressed }).run(
        Router.replace(
          AppRoute,
          localizedRouteOf(inboxRouteOf($.props, nextState), $.props.locale),
        ).pipe(Command.asNoop),
      );
    },
    ToggledWaitingReviews: ($, { pressed }) => $.evolve({ waitingReviews: pressed }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const threadsFailure = readFailureOf(h.queries.threads);
    const conversationsFailure = readFailureOf(h.queries.conversations);
    const reviewsFailure = readFailureOf(h.queries.reviews);

    const rosterLoaded = h.queries.roster.pipe(AsyncResult.value, Option.isSome);
    const accountsById = Option.match(AsyncResult.value(h.queries.roster), {
      onNone: () =>
        new Map<
          string,
          {
            readonly displayName: string | null;
            readonly handle: string;
            readonly label: string | null;
            readonly platform: string;
          }
        >(),
      onSome: ({ state }) =>
        Option.match(state, {
          onNone: () =>
            new Map<
              string,
              {
                readonly displayName: string | null;
                readonly handle: string;
                readonly label: string | null;
                readonly platform: string;
              }
            >(),
          onSome: (s) => new Map(Object.entries(s.accounts)),
        }),
    });

    const readableChannelIds = [...accountsById.keys()];
    const rawFilter = { channelId: model.channelId, unanswered: model.unanswered };
    const effectiveFilter = rosterLoaded
      ? knownThreadFilter(rawFilter, readableChannelIds)
      : rawFilter;
    const currentInboxState: InboxState = {
      filter: effectiveFilter,
      view: model.view,
    };

    const channelLabelOf = (socialAccountId: string, platform: string): string => {
      const platformName = tr.t("ChannelsPage.platform", { platform });
      const acc = accountsById.get(socialAccountId);

      if (acc !== undefined) {
        const channel = channelTitle(acc);

        return tr.has("ChannelsPage.channelOnPlatform")
          ? tr.t("ChannelsPage.channelOnPlatform", { channel, platform: platformName })
          : h.props.locale === "fr"
            ? `${channel} sur ${platformName}`
            : `${channel} on ${platformName}`;
      }

      return platformName;
    };

    const threadsList = Option.match(AsyncResult.value(h.queries.threads), {
      onNone: () => [],
      onSome: ({ items }) => items,
    });

    const conversationsList = Option.match(AsyncResult.value(h.queries.conversations), {
      onNone: () => [],
      onSome: ({ items }) => items,
    });

    const reviewsList = Option.match(AsyncResult.value(h.queries.reviews), {
      onNone: () => [],
      onSome: ({ items }) => items,
    });

    const decodedThreadId =
      h.props.activeKind === "comment" && h.props.activeId !== null
        ? threadsList.some((t) => t.threadId === h.props.activeId)
          ? h.props.activeId
          : threadIdOf(h.props.activeId)
        : null;

    const decodedConversationId =
      h.props.activeKind === "message" && h.props.activeId !== null
        ? conversationsList.some((c) => c.conversationId === h.props.activeId)
          ? h.props.activeId
          : conversationIdOf(h.props.activeId)
        : null;

    const decodedReviewId =
      h.props.activeKind === "review" && h.props.activeId !== null
        ? reviewsList.some((r) => r.reviewId === h.props.activeId)
          ? h.props.activeId
          : threadIdOf(h.props.activeId)
        : null;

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

    const isConversationUnread = (conv: ConversationRow): boolean =>
      activeConversation !== null && conv.conversationId === activeConversation.conversationId
        ? unreadNow(conv, activeOutboxState)
        : conv.unread;

    const waitingThreadsCount = threadsList.filter((t) => t.unanswered > 0).length;
    const waitingReviewsCount = reviewsList.filter((r) => r.waiting).length;
    const unreadConversationsCount = Option.match(AsyncResult.value(h.queries.unreadCount), {
      onNone: () => conversationsList.filter(isConversationUnread).length,
      onSome: ({ total }) => {
        if (
          activeConversation !== null &&
          activeConversation.unread &&
          !unreadNow(activeConversation, activeOutboxState)
        ) {
          return Math.max(0, total - 1);
        }

        return total;
      },
    });

    const peopleLabelOf = (
      participants: readonly { readonly displayName: string | null; readonly handle: string }[],
    ): string => {
      const names = participants
        .map((p) => p.displayName ?? p.handle)
        .filter((name) => name.trim() !== "");

      return names.length > 0 ? names.join(", ") : tr.t("InboxMessages.message.them");
    };

    const channelOptions = [
      { label: tr.t("InboxList.allChannels"), value: "" },
      ...[...accountsById.entries()].map(([id, acc]) => ({
        label: channelLabelOf(id, acc.platform),
        value: id,
      })),
    ];

    const hasCommentFilters = effectiveFilter.unanswered || effectiveFilter.channelId !== null;
    const normalizedSearch = model.search.trim().toLowerCase();
    const inboxSearchOrderBar = h.div.class("flex flex-wrap items-center gap-1.5 pb-1.5").children(
      uiInput(h, {
        ariaLabel: tr.t("Lists.filter"),
        className: "min-w-0 flex-1 rounded-full",
        name: "inbox-search",
        onUpdate: (value) => InboxMsg.ChangedSearch({ value }),
        placeholder: tr.t("Lists.filterPlaceholder"),
        size: "xs",
        type: "search",
        value: model.search,
      }),
      uiToggleGroup(h, {
        ariaLabel: tr.t("Lists.ordering"),
        items: [
          { label: tr.t("Lists.orderNewest"), value: "recent" },
          { label: tr.t("Lists.orderUnanswered"), value: "unanswered" },
        ],
        key: "inbox-order-toggle",
        onChange: (values) =>
          InboxMsg.ChangedOrder({
            order: values[0] === "unanswered" ? "unanswered" : "recent",
          }),
        value: [model.order],
        variant: "pill",
      }),
    );

    const selectedRowClass =
      "relative flex h-13.75 items-center justify-between gap-2 rounded-lg bg-surface-3 px-2.5 text-ui transition-colors duration-150 before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-brand";
    const idleRowClass =
      "flex h-13.75 items-center justify-between gap-2 rounded-lg px-2.5 text-ui transition-colors duration-150 hover:bg-surface-2/80";
    const selectedThreadClass =
      "relative flex h-13.75 flex-col justify-center gap-0.5 rounded-lg bg-surface-3 px-2.5 text-ui transition-colors duration-150 before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-brand";
    const idleThreadClass =
      "flex h-13.75 flex-col justify-center gap-0.5 rounded-lg px-2.5 text-ui transition-colors duration-150 hover:bg-surface-2/80";

    return uiSplitPane(h, {
      className: "h-full",
      detail: h.div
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
                        ? channelLabelOf(activeThread.socialAccountId, activeThread.platform)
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
                          ? channelLabelOf(
                              activeConversation.socialAccountId,
                              activeConversation.platform,
                            )
                          : tr.t("Inbox.comment.somePlatform"),
                      ...(activeConversation !== null ? { conversation: activeConversation } : {}),
                      conversationId: decodedConversationId,
                      locale: h.props.locale,
                      peopleLabel:
                        activeConversation !== null
                          ? peopleLabelOf(activeConversation.participants)
                          : tr.t("InboxMessages.message.them"),
                      unread:
                        activeConversation !== null
                          ? isConversationUnread(activeConversation)
                          : false,
                      workspaceId: ws,
                    },
                  })
                : activeReview !== null
                  ? InboxReviewDetail(h, {
                      key: `review-${activeReview.reviewId}`,
                      props: {
                        activeReviewId: activeReview.reviewId,
                        channelLabel: channelLabelOf(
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
                      title: tr.t("InboxReviews.thread.title"),
                    }),
        ),
      list: h.div.class("p-2 pb-2").children(
        uiTabs(h, {
          key: "inbox-tabs",
          onChange: (tab) => InboxMsg.ChangedTab({ tab }),
          panel: (active) => {
            if (active === "reviews") {
              return h.div.class("flex flex-col gap-2").children(
                inboxSearchOrderBar,
                h.div.class("flex flex-wrap items-center gap-2 pb-1").children(
                  uiToggle(h, {
                    ariaLabel: tr.t("InboxList.waiting"),
                    children: [tr.t("InboxList.waiting")],
                    className: "hairline",
                    onToggle: (pressed) => InboxMsg.ToggledWaitingReviews({ pressed }),
                    pressed: model.waitingReviews,
                  }),
                ),
                AsyncResult.isFailure(h.queries.reviews) &&
                  readFailureAlert(h, reviewsFailure, {
                    fallbackKey: "InboxReviews.loadFailed",
                    locale: h.props.locale,
                    tr,
                    workspaceId: ws,
                  }),
                Option.match(AsyncResult.value(h.queries.reviews), {
                  onNone: () =>
                    AsyncResult.isFailure(h.queries.reviews) ? null : uiSkeleton(h, "h-24 w-full"),
                  onSome: ({ items, more }) => {
                    const filteredReviews = items.filter((rev) => {
                      if (model.waitingReviews && !rev.waiting) {
                        return false;
                      }

                      if (normalizedSearch === "") {
                        return true;
                      }

                      return (
                        (rev.reviewer ?? "").toLowerCase().includes(normalizedSearch) ||
                        rev.text.toLowerCase().includes(normalizedSearch)
                      );
                    });
                    const orderedReviews =
                      model.order === "unanswered"
                        ? Arr.sort(
                            filteredReviews,
                            Order.mapInput(Order.Number, (rev: ReviewRow) => (rev.waiting ? 0 : 1)),
                          )
                        : filteredReviews;

                    return orderedReviews.length === 0
                      ? uiEmptyState(h, {
                          description: tr.t("InboxList.reviewsKept", { days: 30 }),
                          illustration:
                            model.waitingReviews || normalizedSearch !== ""
                              ? emptySearchIllustration(h, { className: "h-20 w-22.5" })
                              : emptyReviewsIllustration(h, {
                                  className: "h-20 w-22.5",
                                }),
                          title: tr.t("InboxList.noReviews"),
                        })
                      : h.div.class("flex flex-col gap-0.5").children(
                          ...orderedReviews.map((rev) => {
                            const isSelected =
                              h.props.activeKind === "review" && decodedReviewId === rev.reviewId;

                            return h.a
                              .key(rev.reviewId)
                              .attr(
                                "href",
                                localizePath(
                                  withInboxQuery(
                                    `/${ws}/inbox/reviews/${threadSegmentOf(rev.reviewId)}`,
                                    currentInboxState,
                                  ),
                                  h.props.locale,
                                ),
                              )
                              .class(isSelected ? selectedRowClass : idleRowClass)
                              .children(
                                h.div.class("flex min-w-0 flex-1 flex-col gap-0.5").children(
                                  h.div.class("flex items-center gap-1.5").children(
                                    uiStatusDot(h, rev.waiting ? "brand" : "neutral", {
                                      className: "size-1.5",
                                    }),
                                    h.span
                                      .class("truncate font-medium text-foreground")
                                      .children(
                                        rev.reviewer ?? tr.t("InboxReviews.review.anonymous"),
                                      ),
                                  ),
                                  rev.text.trim() !== "" &&
                                    h.p
                                      .class("truncate text-xs text-ink-tertiary")
                                      .children(rev.text),
                                ),
                                rev.stars !== null &&
                                  h.span
                                    .class(
                                      "inline-flex shrink-0 items-center gap-0.5 font-mono text-xs tabular-nums text-ink-muted",
                                    )
                                    .children(
                                      icon(h, Star, "size-3 text-warning"),
                                      String(rev.stars),
                                    ),
                              );
                          }),
                          more._tag === "Available" &&
                            h.div.class("flex justify-center pt-2").children(
                              uiButton(h, {
                                onPress: InboxMsg.ClickedLoadMoreReviews(),
                                size: "xs",
                                variant: "outline",
                              }).children(tr.t("InboxList.showMore")),
                            ),
                        );
                  },
                }),
              );
            }

            if (active === "messages") {
              return h.div.class("flex flex-col gap-2").children(
                inboxSearchOrderBar,
                h.div.class("flex flex-wrap items-center gap-2 pb-1").children(
                  uiToggle(h, {
                    ariaLabel: tr.t("InboxMessages.row.unread"),
                    children: [tr.t("InboxMessages.row.unread")],
                    className: "hairline",
                    onToggle: (pressed) => InboxMsg.ToggledUnreadOnly({ pressed }),
                    pressed: model.unreadOnly,
                  }),
                ),
                AsyncResult.isFailure(h.queries.conversations) &&
                  readFailureAlert(h, conversationsFailure, {
                    fallbackKey: "InboxMessages.loadFailed",
                    locale: h.props.locale,
                    tr,
                    workspaceId: ws,
                  }),
                Option.match(AsyncResult.value(h.queries.conversations), {
                  onNone: () =>
                    AsyncResult.isFailure(h.queries.conversations)
                      ? null
                      : uiSkeleton(h, "h-24 w-full"),
                  onSome: ({ items, more }) => {
                    const filteredConversations = items.filter((conv) => {
                      if (model.unreadOnly && !isConversationUnread(conv)) {
                        return false;
                      }

                      if (normalizedSearch === "") {
                        return true;
                      }

                      const people = peopleLabelOf(conv.participants).toLowerCase();
                      const channelLabel = channelLabelOf(
                        conv.socialAccountId,
                        conv.platform,
                      ).toLowerCase();

                      return (
                        people.includes(normalizedSearch) || channelLabel.includes(normalizedSearch)
                      );
                    });
                    const orderedConversations =
                      model.order === "unanswered"
                        ? Arr.sort(
                            filteredConversations,
                            Order.mapInput(Order.Number, (conv: ConversationRow) =>
                              isConversationUnread(conv) ? 0 : 1,
                            ),
                          )
                        : filteredConversations;

                    return orderedConversations.length === 0
                      ? uiEmptyState(h, {
                          description: tr.t("InboxList.messagesKept", { days: 30 }),
                          illustration:
                            model.unreadOnly || normalizedSearch !== ""
                              ? emptySearchIllustration(h, { className: "h-20 w-22.5" })
                              : emptyMessagesIllustration(h, {
                                  className: "h-20 w-22.5",
                                }),
                          title: tr.t("InboxList.noMessages"),
                        })
                      : h.div.class("flex flex-col gap-0.5").children(
                          ...orderedConversations.map((conv) => {
                            const people = peopleLabelOf(conv.participants);
                            const channelLabel = channelLabelOf(
                              conv.socialAccountId,
                              conv.platform,
                            );
                            const isSelected =
                              h.props.activeKind === "message" &&
                              decodedConversationId === conv.conversationId;
                            const convUnread = isConversationUnread(conv);

                            return h.a
                              .key(conv.conversationId)
                              .attr(
                                "href",
                                localizePath(
                                  withInboxQuery(
                                    `/${ws}/inbox/messages/${conversationSegmentOf(conv.conversationId)}`,
                                    currentInboxState,
                                  ),
                                  h.props.locale,
                                ),
                              )
                              .class(isSelected ? selectedRowClass : idleRowClass)
                              .children(
                                h.div
                                  .class("min-w-0 flex-1")
                                  .children(
                                    h.div
                                      .class("flex items-center gap-1.5")
                                      .children(
                                        convUnread &&
                                          uiStatusDot(h, "brand", { className: "size-1.5" }),
                                        platformMark(h, conv.platform, "size-3.5 shrink-0"),
                                        h.span
                                          .class("truncate font-medium text-foreground")
                                          .children(tr.t("InboxMessages.row.with", { people })),
                                      ),
                                    h.p
                                      .class("truncate text-xs text-ink-tertiary")
                                      .children(channelLabel),
                                  ),
                                convUnread &&
                                  h.span
                                    .class(
                                      "inline-flex h-5 shrink-0 items-center rounded-full bg-brand-tint px-2 text-xs font-medium text-brand-text",
                                    )
                                    .children(tr.t("InboxMessages.row.unread")),
                              );
                          }),
                          more._tag === "Available" &&
                            h.div.class("flex justify-center pt-2").children(
                              uiButton(h, {
                                onPress: InboxMsg.ClickedLoadMoreConversations(),
                                size: "xs",
                                variant: "outline",
                              }).children(tr.t("InboxList.showMore")),
                            ),
                        );
                  },
                }),
              );
            }

            return h.div.class("flex flex-col gap-2").children(
              inboxSearchOrderBar,
              // Comments filters: waiting toggle + channel selector (URL-synced)
              h.div.class("flex flex-wrap items-center gap-2 pb-1").children(
                uiToggle(h, {
                  ariaLabel: tr.t("InboxList.waiting"),
                  children: [tr.t("InboxList.waiting")],
                  className: "hairline",
                  onToggle: (pressed) => InboxMsg.ToggledWaiting({ pressed }),
                  pressed: effectiveFilter.unanswered,
                }),
                channelOptions.length > 1 &&
                  h.div.class("min-w-0 flex-1").children(
                    uiNativeSelect(h, {
                      ariaLabel: tr.t("InboxList.channel"),
                      className: "h-7 text-ui-xs",
                      onChange: (channelId) => InboxMsg.ChangedChannel({ channelId }),
                      options: channelOptions,
                      value: effectiveFilter.channelId ?? "",
                    }),
                  ),
              ),
              AsyncResult.isFailure(h.queries.threads) &&
                readFailureAlert(h, threadsFailure, {
                  fallbackKey: "InboxList.loadFailed",
                  locale: h.props.locale,
                  tr,
                  workspaceId: ws,
                }),
              Option.match(AsyncResult.value(h.queries.threads), {
                onNone: () =>
                  AsyncResult.isFailure(h.queries.threads) ? null : uiSkeleton(h, "h-24 w-full"),
                onSome: ({ items, more }) => {
                  const filteredThreads =
                    normalizedSearch === ""
                      ? items
                      : items.filter((thread) =>
                          channelLabelOf(thread.socialAccountId, thread.platform)
                            .toLowerCase()
                            .includes(normalizedSearch),
                        );
                  const orderedThreads =
                    model.order === "unanswered"
                      ? Arr.sort(
                          filteredThreads,
                          Order.flip(
                            Order.mapInput(
                              Order.Number,
                              (thread: (typeof items)[number]) => thread.unanswered,
                            ),
                          ),
                        )
                      : filteredThreads;

                  return orderedThreads.length === 0
                    ? uiEmptyState(h, {
                        illustration:
                          hasCommentFilters || normalizedSearch !== ""
                            ? emptySearchIllustration(h, { className: "h-20 w-22.5" })
                            : emptyInboxIllustration(h, { className: "h-20 w-22.5" }),
                        title:
                          hasCommentFilters || normalizedSearch !== ""
                            ? tr.t("InboxList.noMatch")
                            : tr.t("InboxList.noComments"),
                      })
                    : h.div.class("flex flex-col gap-0.5").children(
                        ...orderedThreads.map((thread) => {
                          const channelLabel = channelLabelOf(
                            thread.socialAccountId,
                            thread.platform,
                          );
                          const isSelected =
                            h.props.activeKind === "comment" && decodedThreadId === thread.threadId;

                          return h.a
                            .key(thread.threadId)
                            .attr(
                              "href",
                              localizePath(
                                withInboxQuery(
                                  `/${ws}/inbox/${threadSegmentOf(thread.threadId)}`,
                                  currentInboxState,
                                ),
                                h.props.locale,
                              ),
                            )
                            .class(isSelected ? selectedThreadClass : idleThreadClass)
                            .children(
                              h.div
                                .class("flex items-center justify-between gap-2")
                                .children(
                                  h.span
                                    .class(
                                      "inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground",
                                    )
                                    .children(
                                      thread.unanswered > 0 &&
                                        uiStatusDot(h, "brand", { className: "size-1.5" }),
                                      platformMark(h, thread.platform, "size-3.5 shrink-0"),
                                      h.span
                                        .class("truncate")
                                        .children(
                                          tr.t("Inbox.row.thread", { channel: channelLabel }),
                                        ),
                                    ),
                                ),
                              h.div
                                .class(
                                  "flex items-center justify-between gap-2 text-xs text-ink-tertiary",
                                )
                                .children(
                                  h.span.class("font-mono tabular-nums").children(
                                    tr.t("Inbox.row.counts", {
                                      comments: thread.comments,
                                      unanswered: thread.unanswered,
                                    }),
                                  ),
                                  thread.unanswered > 0 &&
                                    h.span
                                      .class(
                                        "shrink-0 font-mono text-ui-xs font-medium tabular-nums text-brand-text",
                                      )
                                      .children(String(thread.unanswered)),
                                ),
                            );
                        }),
                        more._tag === "Available" &&
                          h.div.class("flex justify-center pt-2").children(
                            uiButton(h, {
                              onPress: InboxMsg.ClickedLoadMoreThreads(),
                              size: "xs",
                              variant: "outline",
                            }).children(tr.t("InboxList.showMore")),
                          ),
                      );
                },
              }),
            );
          },
          tabs: inboxViews.map((viewName) => {
            if (viewName === "reviews") {
              return {
                ...(waitingReviewsCount > 0 ? { count: waitingReviewsCount } : {}),
                label: tr.t("InboxList.reviews"),
                value: viewName,
              };
            }

            if (viewName === "messages") {
              return {
                ...(unreadConversationsCount > 0 ? { count: unreadConversationsCount } : {}),
                label: tr.t("InboxList.messages"),
                value: viewName,
              };
            }

            return {
              ...(waitingThreadsCount > 0 ? { count: waitingThreadsCount } : {}),
              label: tr.t("InboxList.comments"),
              value: viewName,
            };
          }),
          value: model.view,
        }),
      ),
      listClassName: "md:w-100",
    });
  },
});
