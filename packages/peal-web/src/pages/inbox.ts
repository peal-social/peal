import { DateTime, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Archive, ExternalLink, Eye, EyeOff, MessageSquare, Send, Star, Trash2 } from "lucide";
import { CommentId } from "peal-domain-inbox/Comment/Comment.id";
import { ReplyId } from "peal-domain-inbox/Comment/Reply.id";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import { MessageId } from "peal-domain-inbox/Conversation/Message.id";
import { ReviewId } from "peal-domain-inbox/Review/Review.id";
import { ThreadId } from "peal-domain-inbox/Thread/Thread.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { platformMark } from "peal-ui/effect/brand-mark";
import { icon } from "peal-ui/effect/icon";
import { uiAlertDialog, uiTabs } from "peal-ui/effect/overlays";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiCard,
  uiEmptyState,
  uiSkeleton,
  uiStatusDot,
  uiTextarea,
} from "peal-ui/effect/primitives";
import { uiSplitPane } from "peal-ui/effect/workspace/split-pane";
import { InboxUI, SocialAccountsUI } from "#api/domain-ui.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { channelTitle } from "#channels/channel-name.ts";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";

const formatTimestamp = (at: DateTime.Utc, locale: "en" | "fr"): string =>
  new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(DateTime.toDateUtc(at));

const isSafeExternalUrl = (url: string | null | undefined): url is string =>
  typeof url === "string" && (url.startsWith("https://") || url.startsWith("http://"));

// ---------------------------------------------------------------------------
// Single Comment Card with live Handling view, Reply composer, Hide/Unhide,
// Archive/Open, and manual confirmation for unconfirmed replies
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

const CommentItemMsg = UiSchema.TaggedEnum({
  ChangedReplyText: { value: Schema.String },
  ClickedArchive: { archived: Schema.Boolean },
  ClickedConfirmReply: { found: Schema.Boolean, replyId: Schema.String },
  ClickedModerate: { action: Schema.Literals(["hide", "unhide"]) },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedToggleReply: {},
  CommandDone: {},
  CommandFailed: { action: CommentRetryAction, failure: CommentCommandError },
  ReplySubmitted: {},
});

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

const outboxMessagesOf = <M, S extends { readonly _tag: string }, E>(
  result: AsyncResult.AsyncResult<{ readonly state: Option.Option<S> }, E>,
  messagesOf: (known: Extract<S, { readonly _tag: "Known" }>) => readonly M[],
): readonly M[] => {
  const known = handlingStateOf(result);

  return known === null ? [] : messagesOf(known);
};

export const CommentItem = Html.component({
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
    authorName: Schema.String,
    canHide: Schema.Boolean,
    canReply: Schema.Boolean,
    commentId: Schema.String,
    fromSocialAccount: Schema.Boolean,
    locale: Schema.Literals(["en", "fr"]),
    permalink: Schema.NullOr(Schema.String),
    shown: Schema.Boolean,
    text: Schema.String,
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
    ClickedToggleReply: ($) => $.evolve({ failure: null, replyOpen: !$.model.replyOpen }),
    CommandDone: ($) =>
      $.evolve({ failure: null, replyOpen: false, replyText: "", submitting: false }),
    CommandFailed: ($, { action, failure }) =>
      $.evolve({ failure: { action, error: failure }, submitting: false }),
    ReplySubmitted: ($) => {
      const trimmed = $.model.replyText.trim();
      const handlingState = handlingStateOf($.queries.handling);
      const hasPendingReply =
        handlingState?.replies.some(
          (r) => r.status._tag === "Pending" || r.status._tag === "Unconfirmed",
        ) ?? false;

      if ($.model.submitting || hasPendingReply || trimmed === "") {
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
    const hasPendingReply = replies.some(
      (r) => r.status._tag === "Pending" || r.status._tag === "Unconfirmed",
    );

    return uiCard(h, "gap-3").children(
      h.div.class("flex flex-wrap items-center justify-between gap-2").children(
        h.div.class("flex flex-wrap items-center gap-2").children(
          h.span.class("text-sm font-medium text-foreground").children(h.props.authorName),
          h.span.class("text-xs text-muted-foreground").children(h.props.writtenAtLabel),
          isArchived && uiBadge(h, tr.t("Inbox.comment.state", { state: "archived" }), "secondary"),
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
        isSafeExternalUrl(h.props.permalink) &&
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
        .children(h.props.shown ? h.props.text : tr.t("Inbox.comment.deleted")),
      model.failure !== null &&
        commandFailureAlert(h, model.failure.error, {
          locale: h.props.locale,
          onRetry: (commandId) => CommentItemMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      // Replies sent from Peal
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
              reply.status._tag === "Sent" && isSafeExternalUrl(reply.status.permalink)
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
                  uiAlert(h, {
                    description: tr.t("Inbox.reply.failed", {
                      reason: tr.t("Inbox.reply.reason", { reason: reply.status.reason }),
                    }),
                    variant: "destructive",
                  }),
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
                      }).children(tr.t("InboxMessages.message.confirmSent")),
                      uiButton(h, {
                        disabled: model.submitting,
                        onPress: CommentItemMsg.ClickedConfirmReply({
                          found: false,
                          replyId: reply.replyId,
                        }),
                        size: "xs",
                        variant: "outline",
                      }).children(tr.t("InboxMessages.message.confirmNotSent")),
                    ),
                  ),
              );
          }),
        ),
      // Actions bar for comments written by others
      !h.props.fromSocialAccount &&
        h.props.shown &&
        h.div.class("flex flex-wrap items-center gap-2").children(
          h.props.canReply &&
            uiButton(h, {
              disabled: model.submitting || hasPendingReply,
              onPress: CommentItemMsg.ClickedToggleReply(),
              size: "xs",
              variant: "outline",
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
      // Inline reply form
      model.replyOpen &&
        h.form
          .on("submit", () => CommentItemMsg.ReplySubmitted(), { preventDefault: true })
          .class("hairline-t flex flex-col gap-2 pt-3")
          .children(
            h.label
              .attr("for", `reply-${h.props.commentId}`)
              .class(labelClasses)
              .children(tr.t("Inbox.box.label", { author: h.props.authorName })),
            uiTextarea(h, {
              id: `reply-${h.props.commentId}`,
              onUpdate: (value) => CommentItemMsg.ChangedReplyText({ value }),
              rows: 3,
              value: model.replyText,
            }),
            h.div.class("flex items-center justify-between gap-2").children(
              h.span.class("text-xs text-muted-foreground").children(tr.t("Inbox.box.public")),
              uiButton(h, {
                disabled: model.submitting || hasPendingReply || model.replyText.trim() === "",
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
// Comment Thread Detail Pane (/inbox/:threadId)
// ---------------------------------------------------------------------------

const ThreadDetailMsg = UiSchema.TaggedEnum({
  ClickedLoadMoreComments: {},
});

const InboxThreadDetail = Html.component({
  message: ThreadDetailMsg,
  model: Schema.Struct({}),
  name: "InboxThreadDetail",
  props: Schema.Struct({
    channelLabel: Schema.String,
    locale: Schema.Literals(["en", "fr"]),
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
  init: () => ({}),
  update: {
    ClickedLoadMoreComments: ($) => $.loadMore("comments"),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);

    const abilities = h.queries.abilities.pipe(AsyncResult.value, Option.getOrNull);
    const commentsFailure = readFailureOf(h.queries.comments);

    const canReply = abilities === null ? true : abilities.reply === "available";
    const canHide = abilities === null ? true : abilities.hide === "available";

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
          const ordered = [...value.items].reverse();

          if (ordered.length === 0) {
            return uiEmptyState(h, { title: tr.t("Inbox.thread.empty") });
          }

          return h.div.class("flex flex-col gap-3").children(
            value.more._tag === "Available" &&
              h.div.class("flex justify-center").children(
                uiButton(h, {
                  onPress: ThreadDetailMsg.ClickedLoadMoreComments(),
                  size: "xs",
                  variant: "outline",
                }).children(tr.t("Inbox.thread.older")),
              ),
            ...ordered.map((comment) => {
              const authorName = comment.fromSocialAccount
                ? h.props.channelLabel
                : (comment.author?.displayName ??
                  comment.author?.handle ??
                  tr.t("Inbox.comment.unknownAuthor"));

              return CommentItem(h, {
                key: comment.commentId,
                props: {
                  archived: comment.archived,
                  authorName,
                  canHide,
                  canReply,
                  commentId: comment.commentId,
                  fromSocialAccount: comment.fromSocialAccount,
                  locale: h.props.locale,
                  permalink: comment.permalink,
                  shown: comment.shown,
                  text: comment.text,
                  ...(h.props.workspaceId !== undefined
                    ? { workspaceId: h.props.workspaceId }
                    : {}),
                  writtenAtLabel: formatTimestamp(comment.writtenAt, h.props.locale),
                },
              });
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
  ClickedRetryCommand: { commandId: Schema.String },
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
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    const outboxMessages = outboxMessagesOf(h.queries.outbox, (s) => s.messages);
    const messagesFailure = readFailureOf(h.queries.messages);

    const hasPending = outboxMessages.some(
      (m) => m.status._tag === "Pending" || m.status._tag === "Unconfirmed",
    );

    return h.div.class("flex flex-col gap-4").children(
      h.div
        .class("hairline-b flex flex-col gap-1 pb-3")
        .children(
          h.h2
            .class("text-base font-semibold text-foreground")
            .children(tr.t("InboxMessages.row.with", { people: h.props.peopleLabel })),
          h.p.class("text-xs text-muted-foreground").children(h.props.channelLabel),
        ),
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
      // Outbox status for messages sent from Peal (NEVER offer Resend on Unconfirmed)
      outboxMessages.length > 0 &&
        h.div.class("flex flex-col gap-2").children(
          ...outboxMessages.map((out) => {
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
                out.status._tag === "Unconfirmed" &&
                  h.div.class("flex flex-wrap gap-2 pt-1").children(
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
              );
          }),
        ),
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
            onUpdate: (value) => ConversationDetailMsg.ChangedText({ value }),
            rows: 3,
            value: model.text,
          }),
          h.div.class("flex items-center justify-between gap-2").children(
            h.span
              .class("text-xs text-muted-foreground")
              .children(tr.t("InboxMessages.box.private")),
            uiButton(h, {
              disabled: model.sending || hasPending || model.text.trim() === "",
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
// Google Business Profile Review Detail Pane (/inbox/reviews/:reviewId)
// ---------------------------------------------------------------------------

const ReviewCommandError = Schema.Union([
  InboxUI.ArchiveReview.error,
  InboxUI.OpenReview.error,
  InboxUI.ReplyToReview.error,
  InboxUI.WithdrawReviewReply.error,
]);

const ReviewRetryAction = Schema.Union([
  Schema.TaggedStruct("Archive", { archived: Schema.Boolean }),
  Schema.TaggedStruct("Reply", { text: Schema.String }),
  Schema.TaggedStruct("Withdraw", {}),
]);

const ReviewDetailMsg = UiSchema.TaggedEnum({
  ChangedReplyText: { value: Schema.String },
  ClickedArchive: { archived: Schema.Boolean },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedWithdraw: {},
  ClosedWithdrawConfirm: {},
  CommandDone: {},
  CommandFailed: { action: ReviewRetryAction, failure: ReviewCommandError },
  OpenedWithdrawConfirm: {},
  ReplySubmitted: {},
});

const InboxReviewDetail = Html.component({
  message: ReviewDetailMsg,
  model: Schema.Struct({
    confirmWithdraw: Schema.Boolean,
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
    archived: Schema.Boolean,
    channelLabel: Schema.String,
    hasPendingReply: Schema.Boolean,
    locale: Schema.Literals(["en", "fr"]),
    locationReply: Schema.NullOr(Schema.String),
    photos: Schema.Int,
    reviewId: Schema.String,
    reviewer: Schema.NullOr(Schema.String),
    stars: Schema.NullOr(Schema.Int),
    text: Schema.String,
    updatedAtLabel: Schema.String,
    waiting: Schema.Boolean,
    workspaceId: Schema.optionalKey(Schema.String),
  }),
}).make({
  init: () => ({
    confirmWithdraw: false,
    failure: null,
    replyText: "",
    submitting: false,
  }),
  update: {
    ChangedReplyText: ($, { value }) => $.evolve({ failure: null, replyText: value }),
    ClickedArchive: ($, { archived }) => {
      if ($.model.submitting) {
        return $.model;
      }

      const reviewId = ReviewId.make($.props.reviewId);
      const action = { _tag: "Archive" as const, archived };

      return $.evolve({ failure: null, submitting: true }).run(
        archived
          ? InboxUI.OpenReview.make({ input: { reviewId } }).pipe(
              Command.match({
                onFailure: (failure) => ReviewDetailMsg.CommandFailed({ action, failure }),
                onSuccess: () => ReviewDetailMsg.CommandDone(),
              }),
            )
          : InboxUI.ArchiveReview.make({ input: { reviewId } }).pipe(
              Command.match({
                onFailure: (failure) => ReviewDetailMsg.CommandFailed({ action, failure }),
                onSuccess: () => ReviewDetailMsg.CommandDone(),
              }),
            ),
      );
    },
    ClickedRetryCommand: ($, { commandId }) => {
      if ($.model.submitting || $.model.failure === null) {
        return $.model;
      }

      const { action } = $.model.failure;
      const reviewId = ReviewId.make($.props.reviewId);

      switch (action._tag) {
        case "Archive": {
          return $.evolve({ failure: null, submitting: true }).run(
            action.archived
              ? InboxUI.OpenReview.make({ commandId, input: { reviewId } }).pipe(
                  Command.match({
                    onFailure: (failure) => ReviewDetailMsg.CommandFailed({ action, failure }),
                    onSuccess: () => ReviewDetailMsg.CommandDone(),
                  }),
                )
              : InboxUI.ArchiveReview.make({ commandId, input: { reviewId } }).pipe(
                  Command.match({
                    onFailure: (failure) => ReviewDetailMsg.CommandFailed({ action, failure }),
                    onSuccess: () => ReviewDetailMsg.CommandDone(),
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
                onSuccess: () => ReviewDetailMsg.CommandDone(),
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
                onSuccess: () => ReviewDetailMsg.CommandDone(),
              }),
            ),
          );
        }
      }
    },
    ClickedWithdraw: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const action = { _tag: "Withdraw" as const };

      return $.evolve({ confirmWithdraw: false, failure: null, submitting: true }).run(
        InboxUI.WithdrawReviewReply.make({
          input: { reviewId: ReviewId.make($.props.reviewId) },
        }).pipe(
          Command.match({
            onFailure: (failure) => ReviewDetailMsg.CommandFailed({ action, failure }),
            onSuccess: () => ReviewDetailMsg.CommandDone(),
          }),
        ),
      );
    },
    ClosedWithdrawConfirm: ($) => $.evolve({ confirmWithdraw: false }),
    CommandDone: ($) => $.evolve({ failure: null, replyText: "", submitting: false }),
    CommandFailed: ($, { action, failure }) =>
      $.evolve({ failure: { action, error: failure }, submitting: false }),
    OpenedWithdrawConfirm: ($) => $.evolve({ confirmWithdraw: true }),
    ReplySubmitted: ($) => {
      const trimmed = $.model.replyText.trim();

      if ($.model.submitting || $.props.hasPendingReply || trimmed === "") {
        return $.model;
      }

      const action = { _tag: "Reply" as const, text: trimmed };

      return $.evolve({ failure: null, submitting: true }).run(
        InboxUI.ReplyToReview.make({
          input: {
            reviewId: ReviewId.make($.props.reviewId),
            text: trimmed,
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => ReviewDetailMsg.CommandFailed({ action, failure }),
            onSuccess: () => ReviewDetailMsg.CommandDone(),
          }),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const reviewerName = h.props.reviewer ?? tr.t("InboxReviews.review.anonymous");

    return h.div.class("flex flex-col gap-4").children(
      h.div.class("hairline-b flex flex-wrap items-start justify-between gap-3 pb-3").children(
        h.div.class("flex flex-col gap-1").children(
          h.div.class("flex flex-wrap items-center gap-2").children(
            h.h2.class("text-base font-semibold text-foreground").children(reviewerName),
            h.props.stars !== null &&
              uiBadge(h, tr.t("InboxReviews.review.stars", { rating: h.props.stars }), "secondary"),
            uiBadge(
              h,
              tr.t("InboxReviews.review.state", {
                state: h.props.waiting ? "new" : "answered",
              }),
              h.props.waiting ? "default" : "outline",
            ),
          ),
          h.p
            .class("text-xs text-muted-foreground")
            .children(
              `${h.props.channelLabel} · ${tr.t("InboxReviews.review.written", { at: h.props.updatedAtLabel })}`,
            ),
        ),
        uiButton(h, {
          disabled: model.submitting,
          onPress: ReviewDetailMsg.ClickedArchive({ archived: h.props.archived }),
          size: "xs",
          variant: "outline",
        }).children(
          icon(h, Archive, "size-3"),
          h.props.archived
            ? tr.t("InboxReviews.review.markWaiting")
            : tr.t("InboxReviews.review.markAnswered"),
        ),
      ),
      uiCard(h, "gap-3").children(
        h.p
          .class("whitespace-pre-wrap text-ui text-foreground")
          .children(h.props.text.trim() !== "" ? h.props.text : tr.t("InboxReviews.review.noText")),
        h.props.photos > 0 &&
          uiBadge(h, tr.t("InboxReviews.review.photos", { count: h.props.photos }), "secondary"),
        h.props.locationReply !== null &&
          h.div.class("hairline rounded-card flex flex-col gap-2 bg-surface-2/60 p-3").children(
            h.div.class("flex items-center justify-between gap-2").children(
              h.span
                .class("text-xs font-medium text-ink-tertiary")
                .children(tr.t("InboxReviews.review.ownerReply")),
              uiButton(h, {
                disabled: model.submitting || h.props.hasPendingReply,
                onPress: ReviewDetailMsg.OpenedWithdrawConfirm(),
                size: "xs",
                variant: "ghost",
              }).children(icon(h, Trash2, "size-3"), tr.t("InboxReviews.review.withdraw")),
            ),
            h.p
              .class("whitespace-pre-wrap text-ui text-foreground")
              .children(h.props.locationReply),
          ),
      ),
      h.props.hasPendingReply && uiAlert(h, { description: tr.t("InboxReviews.box.pending") }),
      model.failure !== null &&
        commandFailureAlert(h, model.failure.error, {
          locale: h.props.locale,
          onRetry: (commandId) => ReviewDetailMsg.ClickedRetryCommand({ commandId }),
          tr,
          workspaceId: h.props.workspaceId,
        }),
      h.form
        .on("submit", () => ReviewDetailMsg.ReplySubmitted(), { preventDefault: true })
        .class("hairline-t flex flex-col gap-2 pt-4")
        .children(
          h.label
            .attr("for", `review-reply-${h.props.reviewId}`)
            .class(labelClasses)
            .children(
              h.props.reviewer !== null
                ? tr.t("InboxReviews.box.label", { reviewer: h.props.reviewer })
                : tr.t("InboxReviews.box.labelAnonymous"),
            ),
          uiTextarea(h, {
            id: `review-reply-${h.props.reviewId}`,
            onUpdate: (value) => ReviewDetailMsg.ChangedReplyText({ value }),
            rows: 3,
            value: model.replyText,
          }),
          h.div.class("flex items-center justify-between gap-2").children(
            h.span.class("text-xs text-muted-foreground").children(tr.t("InboxReviews.box.public")),
            uiButton(h, {
              disabled:
                model.submitting || h.props.hasPendingReply || model.replyText.trim() === "",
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
        key: `withdraw-review-${h.props.reviewId}`,
        onCancel: () => ReviewDetailMsg.ClosedWithdrawConfirm(),
        onConfirm: () => ReviewDetailMsg.ClickedWithdraw(),
        open: model.confirmWithdraw,
        title: tr.t("InboxReviews.review.withdrawTitle"),
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// Inbox Split Page (/inbox, /inbox/:threadId, /inbox/messages/:conversationId)
// ---------------------------------------------------------------------------

const InboxMsg = UiSchema.TaggedEnum({
  ChangedTab: { tab: Schema.String },
  ClickedLoadMoreConversations: {},
  ClickedLoadMoreReviews: {},
  ClickedLoadMoreThreads: {},
});

export const InboxPage = Html.component({
  message: InboxMsg,
  model: Schema.Struct({
    tab: Schema.String,
  }),
  name: "InboxPage",
  props: Schema.Struct({
    activeId: Schema.NullOr(Schema.String),
    activeKind: Schema.Literals(["comment", "message", "none", "review"]),
    initialView: Schema.NullOr(Schema.String),
    locale: Schema.Literals(["en", "fr"]),
    workspaceId: Schema.String,
  }),
  queries: {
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
      args: () => ({ input: {} }),
      query: InboxUI.Threads,
    },
  },
}).make({
  init: ($) => ({
    tab:
      $.props.activeKind === "review" || $.props.initialView === "reviews"
        ? "reviews"
        : $.props.activeKind === "message" || $.props.initialView === "messages"
          ? "messages"
          : "comments",
  }),
  update: {
    ChangedTab: ($, { tab }) => $.evolve({ tab }),
    ClickedLoadMoreConversations: ($) => $.loadMore("conversations"),
    ClickedLoadMoreReviews: ($) => $.loadMore("reviews"),
    ClickedLoadMoreThreads: ($) => $.loadMore("threads"),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const ws = h.props.workspaceId;
    const threadsFailure = readFailureOf(h.queries.threads);
    const conversationsFailure = readFailureOf(h.queries.conversations);
    const reviewsFailure = readFailureOf(h.queries.reviews);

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

    const activeThread =
      h.props.activeKind === "comment" && h.props.activeId !== null
        ? (threadsList.find((t) => t.threadId === h.props.activeId) ?? null)
        : null;

    const activeConversation =
      h.props.activeKind === "message" && h.props.activeId !== null
        ? (conversationsList.find((c) => c.conversationId === h.props.activeId) ?? null)
        : null;

    const activeReview =
      h.props.activeKind === "review" && h.props.activeId !== null
        ? (reviewsList.find((r) => r.reviewId === h.props.activeId) ?? null)
        : null;

    const peopleLabelOf = (
      participants: readonly { readonly displayName: string | null; readonly handle: string }[],
    ): string => {
      const names = participants
        .map((p) => p.displayName ?? p.handle)
        .filter((name) => name.trim() !== "");

      return names.length > 0 ? names.join(", ") : tr.t("InboxMessages.message.them");
    };

    return uiSplitPane(h, {
      className: "h-full",
      listClassName: "md:w-100",
      detail: h.div
        .class(
          h.props.activeId === null
            ? "flex min-h-full flex-1 flex-col items-center justify-center p-6"
            : "flex flex-col p-6",
        )
        .children(
          h.props.activeId === null
            ? uiEmptyState(h, {
                description: tr.t("InboxList.nothingOpenHint"),
                title: tr.t("InboxList.nothingOpen"),
              })
            : h.props.activeKind === "comment"
              ? InboxThreadDetail(h, {
                  key: `thread-${h.props.activeId}`,
                  props: {
                    channelLabel:
                      activeThread !== null
                        ? channelLabelOf(activeThread.socialAccountId, activeThread.platform)
                        : tr.t("Inbox.comment.somePlatform"),
                    locale: h.props.locale,
                    socialAccountId: activeThread?.socialAccountId ?? null,
                    threadId: h.props.activeId,
                    workspaceId: ws,
                  },
                })
              : h.props.activeKind === "message"
                ? InboxConversationDetail(h, {
                    key: `conv-${h.props.activeId}`,
                    props: {
                      channelLabel:
                        activeConversation !== null
                          ? channelLabelOf(
                              activeConversation.socialAccountId,
                              activeConversation.platform,
                            )
                          : tr.t("Inbox.comment.somePlatform"),
                      conversationId: h.props.activeId,
                      locale: h.props.locale,
                      peopleLabel:
                        activeConversation !== null
                          ? peopleLabelOf(activeConversation.participants)
                          : tr.t("InboxMessages.message.them"),
                      unread: activeConversation?.unread ?? false,
                      workspaceId: ws,
                    },
                  })
                : activeReview !== null
                  ? InboxReviewDetail(h, {
                      key: `review-${activeReview.reviewId}`,
                      props: {
                        archived: activeReview.archived,
                        channelLabel: channelLabelOf(
                          activeReview.socialAccountId,
                          activeReview.platform ?? "googleBusiness",
                        ),
                        hasPendingReply: activeReview.replies.some(
                          (r) => r.status._tag === "Pending" || r.status._tag === "Unconfirmed",
                        ),
                        locale: h.props.locale,
                        locationReply: activeReview.locationReply,
                        photos: activeReview.photos,
                        reviewId: activeReview.reviewId,
                        reviewer: activeReview.reviewer,
                        stars: activeReview.stars,
                        text: activeReview.text,
                        updatedAtLabel: formatTimestamp(activeReview.updatedAt, h.props.locale),
                        waiting: activeReview.waiting,
                        workspaceId: ws,
                      },
                    })
                  : uiEmptyState(h, {
                      description: tr.t("InboxList.nothingOpenHint"),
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
                  onSome: ({ items, more }) =>
                    items.length === 0
                      ? uiEmptyState(h, {
                          description: tr.t("InboxList.reviewsKept", { days: 30 }),
                          title: tr.t("InboxList.noReviews"),
                        })
                      : h.div.class("flex flex-col gap-0.5").children(
                          ...items.map((rev) => {
                            const isSelected =
                              h.props.activeKind === "review" && h.props.activeId === rev.reviewId;

                            return h.a
                              .key(rev.reviewId)
                              .attr(
                                "href",
                                localizePath(
                                  `/${ws}/inbox/reviews/${rev.reviewId}`,
                                  h.props.locale,
                                ),
                              )
                              .class(
                                isSelected
                                  ? "flex h-13.75 items-center justify-between gap-2 rounded-lg bg-surface-3 px-2.5 text-[13px] transition-colors duration-150"
                                  : "flex h-13.75 items-center justify-between gap-2 rounded-lg px-2.5 text-[13px] transition-colors duration-150 hover:bg-surface-2/80",
                              )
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
                        ),
                }),
              );
            }

            if (active === "messages") {
              return h.div.class("flex flex-col gap-2").children(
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
                  onSome: ({ items, more }) =>
                    items.length === 0
                      ? uiEmptyState(h, {
                          description: tr.t("InboxList.messagesKept", { days: 30 }),
                          title: tr.t("InboxList.noMessages"),
                        })
                      : h.div.class("flex flex-col gap-0.5").children(
                          ...items.map((conv) => {
                            const people = peopleLabelOf(conv.participants);
                            const channelLabel = channelLabelOf(
                              conv.socialAccountId,
                              conv.platform,
                            );
                            const isSelected =
                              h.props.activeKind === "message" &&
                              h.props.activeId === conv.conversationId;

                            return h.a
                              .key(conv.conversationId)
                              .attr(
                                "href",
                                localizePath(
                                  `/${ws}/inbox/messages/${conv.conversationId}`,
                                  h.props.locale,
                                ),
                              )
                              .class(
                                isSelected
                                  ? "flex h-13.75 items-center justify-between gap-2 rounded-lg bg-surface-3 px-2.5 text-[13px] transition-colors duration-150"
                                  : "flex h-13.75 items-center justify-between gap-2 rounded-lg px-2.5 text-[13px] transition-colors duration-150 hover:bg-surface-2/80",
                              )
                              .children(
                                h.div
                                  .class("min-w-0 flex-1")
                                  .children(
                                    h.div
                                      .class("flex items-center gap-1.5")
                                      .children(
                                        conv.unread &&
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
                                conv.unread &&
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
                        ),
                }),
              );
            }

            return h.div.class("flex flex-col gap-2").children(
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
                onSome: ({ items, more }) =>
                  items.length === 0
                    ? uiEmptyState(h, { title: tr.t("InboxList.noComments") })
                    : h.div.class("flex flex-col gap-0.5").children(
                        ...items.map((thread) => {
                          const channelLabel = channelLabelOf(
                            thread.socialAccountId,
                            thread.platform,
                          );
                          const isSelected =
                            h.props.activeKind === "comment" &&
                            h.props.activeId === thread.threadId;

                          return h.a
                            .key(thread.threadId)
                            .attr(
                              "href",
                              localizePath(`/${ws}/inbox/${thread.threadId}`, h.props.locale),
                            )
                            .class(
                              isSelected
                                ? "flex h-13.75 flex-col justify-center gap-0.5 rounded-lg bg-surface-3 px-2.5 text-[13px] transition-colors duration-150"
                                : "flex h-13.75 flex-col justify-center gap-0.5 rounded-lg px-2.5 text-[13px] transition-colors duration-150 hover:bg-surface-2/80",
                            )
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
                      ),
              }),
            );
          },
          tabs: [
            { label: tr.t("InboxList.comments"), value: "comments" },
            { label: tr.t("InboxList.reviews"), value: "reviews" },
            { label: tr.t("InboxList.messages"), value: "messages" },
          ],
          value: model.tab,
        }),
      ),
    });
  },
});
