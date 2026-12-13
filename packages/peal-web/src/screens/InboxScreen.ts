import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Command, Router, UiSchema, type View } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import {
  AlertCircle,
  Archive,
  Check,
  ExternalLink,
  EyeOff,
  MessageSquare,
  RotateCcw,
  Send,
  Star,
  Trash2,
  X,
} from "lucide";
import { CommentId } from "peal-domain-inbox/Comment/Comment.id";
import type { CommentRow } from "peal-domain-inbox/Comment/CommentStore";
import { type ReplyStatus, webAddress } from "peal-domain-inbox/Comment/Reply";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import {
  ConversationRow as ConversationRowSchema,
  type ConversationRow,
  type ConversationStatus,
  type Participant,
} from "peal-domain-inbox/Conversation/ConversationStore";
import {
  moderationAllowed,
  ModerationAction,
  Platform as InboxPlatform,
  windowOf,
  windowOpen,
} from "peal-domain-inbox/Platform";
import { ReviewId } from "peal-domain-inbox/Review/Review.id";
import {
  ReviewRow as ReviewRowSchema,
  type ReviewRow,
} from "peal-domain-inbox/Review/Reviews.query";
import { ThreadRow as ThreadRowSchema, type ThreadRow } from "peal-domain-inbox/Thread/ThreadIndex";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Entry as RosterEntry } from "peal-domain-social-accounts/Account/Roster.view";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { CollectionHeader } from "#collection/CollectionHeader";
import {
  CollectionList,
  flattenGroupedRows,
  stepActiveItemId,
  type ContextAction,
} from "#collection/CollectionList";
import { DisplayPopover } from "#collection/DisplayPopover";
import {
  ActiveFilterCard,
  buildFacetViews,
  FilteredFooter,
  FilterMenuPopover,
} from "#collection/FilterBar";
import type { CollectionIcon } from "#collection/icons";
import {
  applyFilters,
  CollectionDisplaySchema,
  FilterRuleSchema,
  groupAndSortItems,
  removeFilterFacet,
  serializeFilters,
  toggleArrayValue,
  toggleFilterOperator,
  toggleFilterValue,
  type FacetSpec,
  type FilterRule,
  type GroupSpec,
  type SortSpec,
} from "#collection/model";
import { SplitInspector } from "#collection/SplitInspector";
import { cn } from "#lib/cn";
import { t, type MessageKey } from "#lib/i18n";
import { icon } from "#lib/icons";
import { formatDateTime, formatShortDate } from "#lib/intl-cache";
import { channelSummaryOf, formatHandle, platformMeta, shortEntityCode } from "#lib/platforms";
import { AppRoute } from "#routes";
import { ShellUiMessage, ShellUiProvider } from "#shell/providers";
import { InboxUI, SocialAccountsUI } from "#sync/domain";
import {
  DenialTagSchema,
  extractDenialTagFromFailure,
  extractInfiniteQueryDenialTag,
  extractQueryDenialTag,
  isInfiniteQueryRejection,
  isRejectionQueryCause,
} from "#sync/refusals";
import { Badge, BadgeDot, type BadgeVariant } from "#ui/badge";
import { Button } from "#ui/button";
import { Empty } from "#ui/empty";
import { EmptyInboxIllustration } from "#ui/empty-illustrations";
import { Separator } from "#ui/separator";

const InboxTabSchema = Schema.Literals(["comments", "messages", "reviews"]);
type InboxTab = typeof InboxTabSchema.Type;

const InboxActionKindSchema = Schema.Literals([
  "replyComment",
  "archiveComment",
  "openComment",
  "hideComment",
  "deleteComment",
  "sendMessage",
  "markRead",
  "archiveConversation",
  "reopenConversation",
  "acceptConversation",
  "replyReview",
  "archiveReview",
  "openReview",
  "withdrawReviewReply",
]);

const PendingInboxActionSchema = Schema.Struct({
  targetId: Schema.String,
  action: InboxActionKindSchema,
  seq: Schema.Finite,
});

type InboxItem =
  | { readonly _tag: "Thread"; readonly id: string; readonly row: ThreadRow }
  | { readonly _tag: "Conversation"; readonly id: string; readonly row: ConversationRow }
  | { readonly _tag: "Review"; readonly id: string; readonly row: ReviewRow };

const layoutOptions = [{ id: "list", label: t("posts.layout.list"), icon: "list" as const }];

const propertyOptions = [
  { id: "channel", label: t("inbox.prop.channel") },
  { id: "status", label: t("inbox.prop.status") },
  { id: "date", label: t("inbox.prop.date") },
];

const ALLOWED_INBOX_FACETS: ReadonlySet<string> = new Set(["status", "platform", "channel"]);

const STATUS_VALUES_BY_TAB: Readonly<Record<InboxTab, ReadonlyArray<string>>> = {
  comments: ["waiting", "open", "archived"],
  messages: ["unread", "active", "request", "archived"],
  reviews: ["waiting", "replied", "archived"],
};

const safeDecodeSegment = (raw: string): string => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

const normalizeInboxTab = (raw: string | null | undefined): InboxTab =>
  raw === "messages" || raw === "reviews" ? raw : "comments";

const parseInboxUrlFilters = (
  tab: InboxTab,
  raw: string | null | undefined,
): ReadonlyArray<FilterRule> => {
  if (raw === undefined || raw === null || raw.trim() === "") {
    return [];
  }
  const seen = new Set<string>();
  const allowedStatuses = new Set(STATUS_VALUES_BY_TAB[tab]);
  const allowedPlatforms = new Set<string>(InboxPlatform.literals);
  const rules: Array<FilterRule> = [];
  for (const rawSegment of raw.split(";")) {
    const segment = rawSegment.trim();
    if (segment === "") {
      continue;
    }
    const pieces = segment.split(":");
    if (pieces.length !== 3) {
      continue;
    }
    const [facet, op, rawValues] = pieces;
    if (
      facet === undefined ||
      !ALLOWED_INBOX_FACETS.has(facet) ||
      seen.has(facet) ||
      (op !== "is" && op !== "is_not") ||
      rawValues === undefined
    ) {
      continue;
    }
    const decoded = [
      ...new Set(
        rawValues
          .split(",")
          .map((value) => safeDecodeSegment(value.trim()))
          .filter((value) => value !== ""),
      ),
    ];
    const valid =
      facet === "status"
        ? decoded.filter((value) => allowedStatuses.has(value))
        : facet === "platform"
          ? decoded.filter((value) => allowedPlatforms.has(value))
          : decoded;
    if (valid.length > 0) {
      seen.add(facet);
      rules.push({ facet, operator: op, values: valid });
    }
  }
  return rules;
};

const pruneRulesForTab = (
  tab: InboxTab,
  rules: ReadonlyArray<FilterRule>,
): ReadonlyArray<FilterRule> => {
  const allowedStatuses = new Set(STATUS_VALUES_BY_TAB[tab]);
  const next: Array<FilterRule> = [];
  for (const rule of rules) {
    if (rule.facet !== "status") {
      next.push(rule);
      continue;
    }
    const valid = rule.values.filter((value) => allowedStatuses.has(value));
    if (valid.length > 0) {
      next.push({ ...rule, values: valid });
    }
  }
  return next;
};

const formatInboxError = (failure: unknown): string => {
  if (typeof failure !== "object" || failure === null || !("_tag" in failure)) {
    return t("inbox.error.action");
  }
  const tagged = failure as {
    readonly _tag: unknown;
    readonly rejection?: { readonly _tag?: unknown } | undefined;
  };
  if (tagged._tag === "Denied") {
    return t("inbox.error.permission");
  }
  if (tagged._tag === "Rejected") {
    switch (tagged.rejection?._tag) {
      case "MissingPermission":
        return t("inbox.error.permission");
      case "ConsentNeeded":
        return t("inbox.error.consent");
      case "ReplyEmpty":
        return t("inbox.error.emptyReply");
      case "ReplyTooLong":
        return t("inbox.error.replyTooLong");
      case "WindowClosed":
        return t("inbox.error.windowClosed");
      case "MessagesOff":
        return t("inbox.error.messagesOff");
      case "ReplyUnavailable":
      case "ModerationUnavailable":
      case "MessagesUnavailable":
      case "ReviewReplyUnavailable":
        return t("inbox.error.unavailable");
      case "ReplyPending":
      case "MessagePending":
      case "ModerationPending":
      case "ReviewReplyPending":
      case "ReviewWithdrawalPending":
        return t("inbox.error.pending");
      case "CommentGone":
      case "ReviewGone":
      case "CommentNotFound":
      case "ConversationNotFound":
      case "ReviewNotFound":
        return t("inbox.error.gone");
      case "PersonRequired":
        return t("inbox.error.personRequired");
      default:
        return t("inbox.error.action");
    }
  }
  return t("inbox.error.action");
};

const formatParticipants = (participants: ReadonlyArray<Participant>): string => {
  if (participants.length === 0) {
    return t("inbox.messages.unknownParticipant");
  }
  return participants
    .map((participant) => {
      const display = (participant.displayName ?? "").trim();
      if (display !== "") {
        return display;
      }
      const handle = formatHandle(participant.handle);
      return handle !== "" ? handle : participant.platformId;
    })
    .join(", ");
};

const formatAuthorName = (comment: CommentRow): string => {
  if (comment.fromSocialAccount) {
    return t("inbox.comments.ownBadge");
  }
  if (comment.author === null) {
    return t("inbox.messages.unknownParticipant");
  }
  const display = (comment.author.displayName ?? "").trim();
  if (display !== "") {
    return display;
  }
  const handle = formatHandle(comment.author.handle);
  return handle !== "" ? handle : comment.author.platformId;
};

const threadStatusOf = (row: ThreadRow): "waiting" | "open" | "archived" => {
  if (row.unanswered > 0) {
    return "waiting";
  }
  if (row.openComments > 0 || (row.comments === 0 && row.status === "reading")) {
    return "open";
  }
  return "archived";
};

const conversationStatusValuesOf = (row: ConversationRow): ReadonlyArray<string> => {
  if ((row.status ?? "active") === "archived") {
    return ["archived"];
  }
  const values: Array<string> = ["active"];
  if (row.unread) {
    values.push("unread");
  }
  if (row.request) {
    values.push("request");
  }
  return values;
};

const conversationPrimaryStatusOf = (
  row: ConversationRow,
): "unread" | "request" | "active" | "archived" => {
  if ((row.status ?? "active") === "archived") {
    return "archived";
  }
  if (row.unread) {
    return "unread";
  }
  if (row.request) {
    return "request";
  }
  return "active";
};

const reviewStatusOf = (row: ReviewRow): "waiting" | "replied" | "archived" => {
  if (row.archived) {
    return "archived";
  }
  return row.waiting ? "waiting" : "replied";
};

const statusBadgeMeta: Readonly<
  Record<string, { readonly label: string; readonly color: string; readonly variant: BadgeVariant }>
> = {
  waiting: { label: t("inbox.status.waiting"), color: "#e5a93c", variant: "warning" },
  open: { label: t("inbox.status.open"), color: "#5874ff", variant: "neutral" },
  archived: { label: t("inbox.status.archived"), color: "#9699a3", variant: "subtle" },
  unread: { label: t("inbox.status.unread"), color: "#5874ff", variant: "brand" },
  active: { label: t("inbox.status.active"), color: "#36b37e", variant: "neutral" },
  request: { label: t("inbox.status.request"), color: "#e5a93c", variant: "warning" },
  replied: { label: t("inbox.status.replied"), color: "#36b37e", variant: "success" },
};

const replyStatusKey: Readonly<Record<ReplyStatus["_tag"], MessageKey>> = {
  Pending: "inbox.reviews.replyStatus.Pending",
  Sent: "inbox.reviews.replyStatus.Sent",
  Failed: "inbox.reviews.replyStatus.Failed",
  Unconfirmed: "inbox.reviews.replyStatus.Unconfirmed",
};

const itemActivityMs = (item: InboxItem): number => {
  switch (item._tag) {
    case "Thread":
      return DateTime.toEpochMillis(item.row.lastCommentAt ?? item.row.publishedAt);
    case "Conversation":
      return DateTime.toEpochMillis(item.row.lastMessageAt);
    case "Review":
      return DateTime.toEpochMillis(item.row.updatedAt);
  }
};

const itemPlatformOf = (item: InboxItem): InboxPlatform => {
  switch (item._tag) {
    case "Thread":
      return item.row.platform;
    case "Conversation":
      return item.row.platform;
    case "Review":
      return item.row.platform ?? "googleBusiness";
  }
};

const itemChannelIdOf = (item: InboxItem): string => item.row.socialAccountId;

const itemPrimaryStatusOf = (item: InboxItem): string => {
  switch (item._tag) {
    case "Thread":
      return threadStatusOf(item.row);
    case "Conversation":
      return conversationPrimaryStatusOf(item.row);
    case "Review":
      return reviewStatusOf(item.row);
  }
};

const itemTitleOf = (item: InboxItem, roster: Readonly<Record<string, RosterEntry>>): string => {
  switch (item._tag) {
    case "Thread": {
      const channel = channelSummaryOf(item.row.socialAccountId, roster).label;
      const code = shortEntityCode(item.row.postId ?? item.row.platformPostId);
      return `${channel} · ${t("inbox.comments.postLabel", { code })}`;
    }
    case "Conversation":
      return formatParticipants(item.row.participants);
    case "Review": {
      const reviewer = (item.row.reviewer ?? "").trim() || t("inbox.reviews.anonymous");
      const snippet = item.row.text.trim();
      return snippet === "" ? reviewer : `${reviewer} — ${snippet}`;
    }
  }
};

const ClockNowCommand = Command.make("peal/inbox/ClockNow", {}, () =>
  Effect.map(DateTime.now, (now) => DateTime.toEpochMillis(now)),
);

const ReplyClearObserverProps = Schema.Struct({
  targetId: Schema.String,
  seq: Schema.Finite,
});

const ReplyClearObserverEvents = UiSchema.TaggedEnum({
  Cleared: { targetId: Schema.String, seq: Schema.Finite },
});

/**
 * Keyed observer mounted when the parent records a newly succeeded reply so
 * inspector draft text resets ONLY after server confirmation (never on failure).
 */
const ReplyClearObserver = Html.component({
  name: "InboxReplyClearObserver",
  restore: false,
  props: ReplyClearObserverProps,
  model: Schema.Null,
  message: Schema.Never,
  events: ReplyClearObserverEvents,
}).make({
  init: ($) =>
    $.set(null).emit(
      ReplyClearObserverEvents.Cleared({ targetId: $.props.targetId, seq: $.props.seq }),
    ),
  update: ($) => $.model,
  view: (h) => h.span.attr("aria-hidden", "true").class("hidden"),
});

// ---------------------------------------------------------------------------
// 1. Thread (Comments) Inspector Panel — strictly `restore: false`
// ---------------------------------------------------------------------------

const ThreadInspectorProps = Schema.Struct({
  thread: ThreadRowSchema,
  channelLabel: Schema.String,
  channelColor: Schema.String,
  pendingActions: Schema.Array(PendingInboxActionSchema),
  replyClearSeqByTarget: Schema.Record(Schema.String, Schema.Finite),
});

const ThreadInspectorModel = Schema.Struct({
  replyingCommentId: Schema.NullOr(CommentId),
  replyDraft: Schema.String,
  replyStartClearSeq: Schema.Finite,
  confirmDeleteCommentId: Schema.NullOr(CommentId),
});

const ThreadInspectorMsg = UiSchema.TaggedEnum({
  StartedReply: { commentId: CommentId },
  CancelledReply: {},
  DraftChanged: { value: Schema.String },
  SubmittedReply: { commentId: CommentId },
  ReplyCleared: { targetId: Schema.String },
  ClickedArchive: { commentId: CommentId },
  ClickedOpen: { commentId: CommentId },
  ClickedHide: { commentId: CommentId },
  RequestedDeleteConfirm: { commentId: CommentId },
  CancelledDeleteConfirm: {},
  ConfirmedDelete: { commentId: CommentId },
  LoadedMore: {},
  CommentsDenied: { tag: DenialTagSchema },
});

const ThreadInspectorEvents = UiSchema.TaggedEnum({
  RequestedReplyComment: { commentId: CommentId, text: Schema.String },
  RequestedArchiveComment: { commentId: CommentId },
  RequestedOpenComment: { commentId: CommentId },
  RequestedModerateComment: { commentId: CommentId, action: ModerationAction },
  DomainDenied: { tag: DenialTagSchema },
});

const ThreadInspectorPanel = Html.component({
  name: "ThreadInspectorPanel",
  restore: false,
  props: ThreadInspectorProps,
  model: ThreadInspectorModel,
  message: ThreadInspectorMsg,
  events: ThreadInspectorEvents,
  queries: {
    comments: {
      query: InboxUI.Comments,
      args: ({ props }) => ({
        input: { threadId: props.thread.threadId, includeOwn: true },
      }),
      restore: false,
      onChange: (result) => {
        const denial = extractInfiniteQueryDenialTag(result);
        return denial === null ? undefined : ThreadInspectorMsg.CommentsDenied({ tag: denial });
      },
    },
  },
}).make({
  init: () => ({
    replyingCommentId: null,
    replyDraft: "",
    replyStartClearSeq: 0,
    confirmDeleteCommentId: null,
  }),
  update: {
    StartedReply: ($, { commentId }) =>
      $.evolve({
        replyingCommentId: commentId,
        replyDraft: $.model.replyingCommentId === commentId ? $.model.replyDraft : "",
        replyStartClearSeq: $.props.replyClearSeqByTarget[commentId] ?? 0,
        confirmDeleteCommentId: null,
      }),
    CancelledReply: ($) =>
      $.evolve({ replyingCommentId: null, replyDraft: "", replyStartClearSeq: 0 }),
    DraftChanged: ($, { value }) => $.evolve({ replyDraft: value }),
    SubmittedReply: ($, { commentId }) => {
      const trimmed = $.model.replyDraft.trim();
      if (trimmed === "" || $.props.pendingActions.some((entry) => entry.targetId === commentId)) {
        return $.model;
      }
      return $.emit(ThreadInspectorEvents.RequestedReplyComment({ commentId, text: trimmed }));
    },
    ReplyCleared: ($, { targetId }) =>
      $.model.replyingCommentId === targetId
        ? $.evolve({ replyingCommentId: null, replyDraft: "", replyStartClearSeq: 0 })
        : $.model,
    ClickedArchive: ($, { commentId }) =>
      $.props.pendingActions.some((entry) => entry.targetId === commentId)
        ? $.model
        : $.emit(ThreadInspectorEvents.RequestedArchiveComment({ commentId })),
    ClickedOpen: ($, { commentId }) =>
      $.props.pendingActions.some((entry) => entry.targetId === commentId)
        ? $.model
        : $.emit(ThreadInspectorEvents.RequestedOpenComment({ commentId })),
    ClickedHide: ($, { commentId }) =>
      $.props.pendingActions.some((entry) => entry.targetId === commentId)
        ? $.model
        : $.emit(ThreadInspectorEvents.RequestedModerateComment({ commentId, action: "hide" })),
    RequestedDeleteConfirm: ($, { commentId }) => $.evolve({ confirmDeleteCommentId: commentId }),
    CancelledDeleteConfirm: ($) => $.evolve({ confirmDeleteCommentId: null }),
    ConfirmedDelete: ($, { commentId }) =>
      $.props.pendingActions.some((entry) => entry.targetId === commentId)
        ? $.model
        : $.evolve({ confirmDeleteCommentId: null }).emit(
            ThreadInspectorEvents.RequestedModerateComment({ commentId, action: "delete" }),
          ),
    LoadedMore: ($) => $.loadMore("comments"),
    CommentsDenied: ($, { tag }) => $.emit(ThreadInspectorEvents.DomainDenied({ tag })),
  },
  view: (h, model) => {
    const thread = h.props.thread;
    const commentsRes = h.queries.comments;
    const data = Option.getOrUndefined(AsyncResult.value(commentsRes));
    const comments = data?.items ?? [];

    const notFound = isInfiniteQueryRejection(commentsRes, "ThreadNotFound");
    const permissionDenied = isInfiniteQueryRejection(commentsRes, "MissingPermission");
    const denied = extractInfiniteQueryDenialTag(commentsRes) !== null;
    const failedWithoutData = AsyncResult.isFailure(commentsRes) && data === undefined;

    const canHide = moderationAllowed(thread.platform, "hide");
    const canDeleteAny = moderationAllowed(thread.platform, "delete");
    const canDeleteOwn = moderationAllowed(thread.platform, "delete", true);
    const pendingByTarget = new Map(
      h.props.pendingActions.map((entry) => [entry.targetId, entry.action]),
    );

    const status = threadStatusOf(thread);
    const statusInfo = statusBadgeMeta[status]!;
    const activeReplyClearSeq =
      model.replyingCommentId === null
        ? 0
        : (h.props.replyClearSeqByTarget[model.replyingCommentId] ?? 0);
    const shouldClearReply =
      model.replyingCommentId !== null && activeReplyClearSeq > model.replyStartClearSeq;
    const commentsLoadMoreFailed =
      !notFound && !permissionDenied && !denied && data?.more._tag === "Failed";
    const queryAlert = notFound
      ? null
      : permissionDenied
        ? { text: t("inbox.error.permission"), box: true }
        : denied
          ? { text: t("auth.verificationRequired"), box: true }
          : failedWithoutData
            ? { text: t("inbox.error.load"), box: false }
            : commentsLoadMoreFailed
              ? { text: t("inbox.error.loadMore"), box: true }
              : null;

    return h.div.class("flex flex-col gap-3.5 text-[13px]").children(
      shouldClearReply && model.replyingCommentId !== null
        ? ReplyClearObserver(h, {
            key: `comment-reply-clear-${model.replyingCommentId}-${activeReplyClearSeq}`,
            props: { targetId: model.replyingCommentId, seq: activeReplyClearSeq },
            onEmit: {
              Cleared: ({ targetId }) => ThreadInspectorMsg.ReplyCleared({ targetId }),
            },
          })
        : undefined,
      h.div
        .class("flex flex-wrap items-center gap-1.5")
        .children(
          Badge(h, { variant: statusInfo.variant }).children(
            BadgeDot(h, statusInfo.color),
            statusInfo.label,
          ),
          Badge(h, { class: "max-w-full" }).children(
            BadgeDot(h, h.props.channelColor),
            h.span.class("min-w-0 truncate").children(h.props.channelLabel),
          ),
          Badge(h).children(platformMeta[thread.platform].label),
          thread.isAd
            ? Badge(h, { variant: "warning" }).children(t("inbox.comments.adBadge"))
            : undefined,
        ),
      Separator(h),
      h.div
        .attrs({ "aria-live": "assertive", "aria-atomic": "true" })
        .class(queryAlert === null ? "sr-only" : undefined)
        .children(
          queryAlert === null
            ? undefined
            : h.p
                .attrs({ role: "alert" })
                .class(
                  queryAlert.box
                    ? "m-0 rounded-control bg-danger-soft px-3 py-2 text-xs text-danger-text"
                    : "m-0 text-xs text-danger-text",
                )
                .children(queryAlert.text),
        ),
      notFound
        ? h.p
            .class("m-0 py-6 text-center text-xs text-ink-tertiary")
            .children(t("inbox.comments.notFound"))
        : permissionDenied || denied || failedWithoutData
          ? undefined
          : commentsRes._tag === "Initial" && commentsRes.waiting
            ? h.p
                .attrs({ role: "status", "aria-live": "polite" })
                .class("m-0 py-6 text-center text-xs text-ink-tertiary")
                .children(t("inbox.comments.loadingItems"))
            : comments.length === 0
              ? h.p
                  .class("m-0 py-6 text-center text-xs text-ink-tertiary")
                  .children(t("inbox.comments.emptyThread"))
              : h.div.class("flex flex-col gap-2.5").children(
                  ...comments.map((comment) => {
                    const pending = pendingByTarget.get(comment.commentId);
                    const isReplying = model.replyingCommentId === comment.commentId;
                    const isConfirmingDelete = model.confirmDeleteCommentId === comment.commentId;
                    const safeLink = webAddress(comment.permalink);
                    const canDeleteThis = comment.fromSocialAccount ? canDeleteOwn : canDeleteAny;
                    const actionable =
                      comment.shown && !comment.expired && !comment.fromSocialAccount;

                    return h.article
                      .key(`comment-${comment.commentId}`)
                      .class(
                        cn(
                          "flex flex-col gap-2 rounded-control border-[0.5px] border-hairline p-2.5",
                          comment.fromSocialAccount ? "bg-brand-soft/40" : "bg-canvas",
                        ),
                      )
                      .children(
                        h.div
                          .class("flex items-center justify-between gap-2")
                          .children(
                            h.div
                              .class("flex min-w-0 items-center gap-1.5")
                              .children(
                                h.span
                                  .class("truncate text-xs font-medium text-ink-primary")
                                  .children(formatAuthorName(comment)),
                                comment.fromSocialAccount
                                  ? Badge(h, { variant: "brand" }).children(
                                      t("inbox.comments.ownBadge"),
                                    )
                                  : comment.archived
                                    ? Badge(h).children(t("inbox.status.archived"))
                                    : comment.answered
                                      ? Badge(h, { variant: "success" }).children(
                                          t("inbox.status.answered"),
                                        )
                                      : Badge(h, { variant: "warning" }).children(
                                          t("inbox.status.waiting"),
                                        ),
                              ),
                            h.span
                              .class("shrink-0 text-[11px] text-ink-tertiary tabular-nums")
                              .children(formatShortDate(DateTime.toEpochMillis(comment.writtenAt))),
                          ),
                        comment.expired
                          ? h.p
                              .class("m-0 text-xs italic text-ink-tertiary")
                              .children(t("inbox.comments.expired"))
                          : !comment.shown
                            ? h.p
                                .class("m-0 text-xs italic text-ink-tertiary")
                                .children(t("inbox.comments.removed"))
                            : h.p
                                .class(
                                  "m-0 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink-secondary",
                                )
                                .children(comment.text),
                        h.div.class("flex flex-wrap items-center gap-1.5").children(
                          actionable
                            ? Button(h, {
                                variant: isReplying ? "pill-active" : "secondary",
                                size: "pill-compact",
                                props: { disabled: pending !== undefined },
                                onPress: isReplying
                                  ? ThreadInspectorMsg.CancelledReply()
                                  : ThreadInspectorMsg.StartedReply({
                                      commentId: comment.commentId,
                                    }),
                              })
                                .attr("aria-expanded", isReplying ? "true" : "false")
                                .children(
                                  icon(h, MessageSquare, { class: "size-3" }),
                                  t("inbox.comments.replyButton"),
                                )
                            : undefined,
                          !comment.fromSocialAccount
                            ? Button(h, {
                                variant: "outline",
                                size: "pill-compact",
                                loading: pending === "archiveComment" || pending === "openComment",
                                props: { disabled: pending !== undefined },
                                onPress: comment.archived
                                  ? ThreadInspectorMsg.ClickedOpen({
                                      commentId: comment.commentId,
                                    })
                                  : ThreadInspectorMsg.ClickedArchive({
                                      commentId: comment.commentId,
                                    }),
                              }).children(
                                icon(h, comment.archived ? RotateCcw : Archive, {
                                  class: "size-3",
                                }),
                                comment.archived
                                  ? t("inbox.comments.reopen")
                                  : t("inbox.comments.archive"),
                              )
                            : undefined,
                          actionable && canHide
                            ? Button(h, {
                                variant: "ghost",
                                size: "pill-compact",
                                loading: pending === "hideComment",
                                props: { disabled: pending !== undefined },
                                onPress: ThreadInspectorMsg.ClickedHide({
                                  commentId: comment.commentId,
                                }),
                              }).children(
                                icon(h, EyeOff, { class: "size-3" }),
                                t("inbox.comments.hide"),
                              )
                            : undefined,
                          comment.shown && !comment.expired && canDeleteThis
                            ? isConfirmingDelete
                              ? h.div.class("flex items-center gap-1").children(
                                  Button(h, {
                                    variant: "destructive",
                                    size: "pill-compact",
                                    loading: pending === "deleteComment",
                                    props: { disabled: pending !== undefined },
                                    onPress: ThreadInspectorMsg.ConfirmedDelete({
                                      commentId: comment.commentId,
                                    }),
                                  }).children(t("inbox.comments.confirmDelete")),
                                  Button(h, {
                                    variant: "ghost",
                                    size: "pill-compact",
                                    onPress: ThreadInspectorMsg.CancelledDeleteConfirm(),
                                  }).children(t("common.cancel")),
                                )
                              : Button(h, {
                                  variant: "ghost",
                                  size: "pill-compact",
                                  props: { disabled: pending !== undefined },
                                  onPress: ThreadInspectorMsg.RequestedDeleteConfirm({
                                    commentId: comment.commentId,
                                  }),
                                }).children(
                                  icon(h, Trash2, { class: "size-3" }),
                                  t("inbox.comments.delete"),
                                )
                            : undefined,
                          safeLink === null
                            ? undefined
                            : h.a
                                .attrs({
                                  href: safeLink,
                                  target: "_blank",
                                  rel: "noopener noreferrer",
                                })
                                .class(
                                  "ml-auto inline-flex items-center gap-1 text-[11px] text-ink-tertiary no-underline hover:text-ink-primary",
                                )
                                .children(
                                  t("inbox.comments.viewOnPlatform"),
                                  icon(h, ExternalLink, { class: "size-3" }),
                                ),
                        ),
                        isReplying
                          ? h.form
                              .class(
                                "mt-1 flex flex-col gap-1.5 border-t-[0.5px] border-hairline pt-2",
                              )
                              .on(
                                "submit",
                                ThreadInspectorMsg.SubmittedReply({
                                  commentId: comment.commentId,
                                }),
                                { preventDefault: true },
                              )
                              .children(
                                h.textarea
                                  .attrs({
                                    rows: "2",
                                    "aria-label": t("inbox.comments.replyPlaceholder"),
                                    placeholder: t("inbox.comments.replyPlaceholder"),
                                    disabled: pending === "replyComment" ? "" : undefined,
                                  })
                                  .props({ value: model.replyDraft })
                                  .class(
                                    "w-full resize-y rounded-control border border-control bg-canvas px-2 py-1.5 " +
                                      "text-xs leading-relaxed text-ink-primary placeholder:text-ink-tertiary " +
                                      "focus-visible:border-brand focus-visible:outline-[1.5px] " +
                                      "focus-visible:outline-offset-0 focus-visible:outline-[var(--peal-focus-ring)]",
                                  )
                                  .on("input", (event) =>
                                    ThreadInspectorMsg.DraftChanged({ value: event.value }),
                                  ),
                                h.div.class("flex items-center justify-end gap-1.5").children(
                                  Button(h, {
                                    variant: "ghost",
                                    size: "pill-compact",
                                    props: { disabled: pending === "replyComment" },
                                    onPress: ThreadInspectorMsg.CancelledReply(),
                                  }).children(t("common.cancel")),
                                  Button(h, {
                                    variant: "default",
                                    size: "pill-compact",
                                    loading: pending === "replyComment",
                                    props: {
                                      type: "submit",
                                      disabled:
                                        pending !== undefined || model.replyDraft.trim() === "",
                                    },
                                  }).children(
                                    icon(h, Send, { class: "size-3" }),
                                    t("inbox.comments.sendReply"),
                                  ),
                                ),
                              )
                          : undefined,
                      );
                  }),
                  data !== undefined && data.more._tag !== "End"
                    ? Button(h, {
                        variant: "secondary",
                        size: "pill-compact",
                        class: "self-center",
                        loading: data.more._tag === "Loading",
                        onPress: ThreadInspectorMsg.LoadedMore(),
                      }).children(t("inbox.comments.loadMoreComments"))
                    : undefined,
                ),
    );
  },
});

// ---------------------------------------------------------------------------
// 2. Conversation (Direct Messages) Inspector Panel — strictly `restore: false`
// ---------------------------------------------------------------------------

const ConversationInspectorProps = Schema.Struct({
  conversation: ConversationRowSchema,
  channelLabel: Schema.String,
  channelColor: Schema.String,
  nowMs: Schema.NullOr(Schema.Finite),
  pendingAction: Schema.NullOr(InboxActionKindSchema),
  replyClearSeq: Schema.Finite,
});

const ConversationInspectorModel = Schema.Struct({
  draft: Schema.String,
  handledClearSeq: Schema.Finite,
});

const ConversationInspectorMsg = UiSchema.TaggedEnum({
  DraftChanged: { value: Schema.String },
  Submitted: {},
  ReplyCleared: { targetId: Schema.String, seq: Schema.Finite },
  ClickedMarkRead: {},
  ClickedAccept: {},
  ClickedToggleStatus: {},
  LoadedMore: {},
  MessagesDenied: { tag: DenialTagSchema },
});

const ConversationInspectorEvents = UiSchema.TaggedEnum({
  RequestedSendMessage: { conversationId: ConversationId, text: Schema.String },
  RequestedMarkRead: { conversationId: ConversationId },
  RequestedAcceptConversation: { conversationId: ConversationId },
  RequestedSetConversationStatus: {
    conversationId: ConversationId,
    status: Schema.Literals(["active", "archived"]),
  },
  DomainDenied: { tag: DenialTagSchema },
});

const ConversationInspectorPanel = Html.component({
  name: "ConversationInspectorPanel",
  restore: false,
  props: ConversationInspectorProps,
  model: ConversationInspectorModel,
  message: ConversationInspectorMsg,
  events: ConversationInspectorEvents,
  queries: {
    messages: {
      query: InboxUI.Messages,
      args: ({ props }) => ({
        input: { conversationId: props.conversation.conversationId },
      }),
      restore: false,
      onChange: (result) => {
        const denial = extractInfiniteQueryDenialTag(result);
        return denial === null
          ? undefined
          : ConversationInspectorMsg.MessagesDenied({ tag: denial });
      },
    },
  },
}).make({
  init: ({ props }) => ({ draft: "", handledClearSeq: props.replyClearSeq }),
  update: {
    DraftChanged: ($, { value }) => $.evolve({ draft: value }),
    Submitted: ($) => {
      const trimmed = $.model.draft.trim();
      if (trimmed === "" || $.props.pendingAction !== null) {
        return $.model;
      }
      return $.emit(
        ConversationInspectorEvents.RequestedSendMessage({
          conversationId: $.props.conversation.conversationId,
          text: trimmed,
        }),
      );
    },
    ReplyCleared: ($, { targetId, seq }) =>
      targetId === $.props.conversation.conversationId
        ? $.evolve({ draft: "", handledClearSeq: seq })
        : $.model,
    ClickedMarkRead: ($) =>
      $.props.pendingAction !== null
        ? $.model
        : $.emit(
            ConversationInspectorEvents.RequestedMarkRead({
              conversationId: $.props.conversation.conversationId,
            }),
          ),
    ClickedAccept: ($) =>
      $.props.pendingAction !== null
        ? $.model
        : $.emit(
            ConversationInspectorEvents.RequestedAcceptConversation({
              conversationId: $.props.conversation.conversationId,
            }),
          ),
    ClickedToggleStatus: ($) => {
      if ($.props.pendingAction !== null) {
        return $.model;
      }
      const nextStatus: ConversationStatus =
        ($.props.conversation.status ?? "active") === "archived" ? "active" : "archived";
      return $.emit(
        ConversationInspectorEvents.RequestedSetConversationStatus({
          conversationId: $.props.conversation.conversationId,
          status: nextStatus,
        }),
      );
    },
    LoadedMore: ($) => $.loadMore("messages"),
    MessagesDenied: ($, { tag }) => $.emit(ConversationInspectorEvents.DomainDenied({ tag })),
  },
  view: (h, model) => {
    const conv = h.props.conversation;
    const messagesRes = h.queries.messages;
    const data = Option.getOrUndefined(AsyncResult.value(messagesRes));
    // `Messages` returns newest-first; reverse for natural chat reading order.
    const messages = (data?.items ?? []).toReversed();

    const notFound = isInfiniteQueryRejection(messagesRes, "ConversationNotFound");
    const consentNeeded = isInfiniteQueryRejection(messagesRes, "ConsentNeeded");
    const permissionDenied = isInfiniteQueryRejection(messagesRes, "MissingPermission");
    const denied = extractInfiniteQueryDenialTag(messagesRes) !== null;
    const failedWithoutData = AsyncResult.isFailure(messagesRes) && data === undefined;

    const isArchived = (conv.status ?? "active") === "archived";
    const anyPending = h.props.pendingAction !== null;
    const replyWindow = windowOf(conv.platform, conv.lastFromOthersAt);
    const windowClosed =
      replyWindow._tag === "Shut" ||
      (replyWindow._tag === "Until" &&
        h.props.nowMs !== null &&
        !windowOpen(replyWindow, DateTime.makeUnsafe(h.props.nowMs)));

    const participantById = new Map(
      conv.participants.map((p) => [
        p.platformId,
        (p.displayName ?? "").trim() || formatHandle(p.handle) || p.platformId,
      ]),
    );
    const shouldClearReply = h.props.replyClearSeq > model.handledClearSeq;
    const messagesLoadMoreFailed =
      !notFound && !consentNeeded && !permissionDenied && !denied && data?.more._tag === "Failed";
    const queryAlert = notFound
      ? null
      : consentNeeded
        ? {
            text: t("inbox.error.consent"),
            cls: "m-0 rounded-control bg-warning-soft px-3 py-2 text-xs text-warning-text",
          }
        : permissionDenied
          ? {
              text: t("inbox.error.permission"),
              cls: "m-0 rounded-control bg-danger-soft px-3 py-2 text-xs text-danger-text",
            }
          : denied
            ? {
                text: t("auth.verificationRequired"),
                cls: "m-0 rounded-control bg-danger-soft px-3 py-2 text-xs text-danger-text",
              }
            : failedWithoutData
              ? { text: t("inbox.error.load"), cls: "m-0 text-xs text-danger-text" }
              : messagesLoadMoreFailed
                ? {
                    text: t("inbox.error.loadMore"),
                    cls: "m-0 rounded-control bg-danger-soft px-3 py-2 text-xs text-danger-text",
                  }
                : null;
    const hideComposer = notFound || consentNeeded || permissionDenied || denied;

    return h.div.class("flex flex-col gap-3.5 text-[13px]").children(
      shouldClearReply
        ? ReplyClearObserver(h, {
            key: `dm-reply-clear-${conv.conversationId}-${h.props.replyClearSeq}`,
            props: { targetId: conv.conversationId, seq: h.props.replyClearSeq },
            onEmit: {
              Cleared: ({ targetId, seq }) =>
                ConversationInspectorMsg.ReplyCleared({ targetId, seq }),
            },
          })
        : undefined,
      h.div
        .class("flex flex-wrap items-center gap-1.5")
        .children(
          conv.unread
            ? Badge(h, { variant: "brand" }).children(
                BadgeDot(h, statusBadgeMeta["unread"]!.color),
                t("inbox.status.unread"),
              )
            : undefined,
          conv.request
            ? Badge(h, { variant: "warning" }).children(
                BadgeDot(h, statusBadgeMeta["request"]!.color),
                t("inbox.status.request"),
              )
            : undefined,
          isArchived ? Badge(h).children(t("inbox.status.archived")) : undefined,
          Badge(h, { class: "max-w-full" }).children(
            BadgeDot(h, h.props.channelColor),
            h.span.class("min-w-0 truncate").children(h.props.channelLabel),
          ),
          Badge(h).children(platformMeta[conv.platform].label),
        ),
      h.div.class("flex flex-wrap items-center gap-1.5").children(
        conv.unread
          ? Button(h, {
              variant: "secondary",
              size: "pill-compact",
              loading: h.props.pendingAction === "markRead",
              props: { disabled: anyPending },
              onPress: ConversationInspectorMsg.ClickedMarkRead(),
            }).children(icon(h, Check, { class: "size-3" }), t("inbox.messages.markRead"))
          : undefined,
        conv.request
          ? Button(h, {
              variant: "default",
              size: "pill-compact",
              loading: h.props.pendingAction === "acceptConversation",
              props: { disabled: anyPending },
              onPress: ConversationInspectorMsg.ClickedAccept(),
            }).children(t("inbox.messages.acceptRequest"))
          : undefined,
        Button(h, {
          variant: "outline",
          size: "pill-compact",
          loading:
            h.props.pendingAction === "archiveConversation" ||
            h.props.pendingAction === "reopenConversation",
          props: { disabled: anyPending },
          onPress: ConversationInspectorMsg.ClickedToggleStatus(),
        }).children(
          icon(h, isArchived ? RotateCcw : Archive, { class: "size-3" }),
          isArchived ? t("inbox.messages.reopen") : t("inbox.messages.archive"),
        ),
      ),
      Separator(h),
      h.div
        .attrs({ "aria-live": "assertive", "aria-atomic": "true" })
        .class(queryAlert === null ? "sr-only" : undefined)
        .children(
          queryAlert === null
            ? undefined
            : h.p.attrs({ role: "alert" }).class(queryAlert.cls).children(queryAlert.text),
        ),
      notFound
        ? h.p
            .class("m-0 py-6 text-center text-xs text-ink-tertiary")
            .children(t("inbox.messages.notFound"))
        : consentNeeded || permissionDenied || denied || failedWithoutData
          ? undefined
          : messagesRes._tag === "Initial" && messagesRes.waiting
            ? h.p
                .attrs({ role: "status", "aria-live": "polite" })
                .class("m-0 py-6 text-center text-xs text-ink-tertiary")
                .children(t("inbox.messages.loadingItems"))
            : messages.length === 0
              ? h.p
                  .class("m-0 py-6 text-center text-xs text-ink-tertiary")
                  .children(t("inbox.messages.emptyConversation"))
              : h.div.class("flex flex-col gap-2").children(
                  data !== undefined && data.more._tag !== "End"
                    ? Button(h, {
                        variant: "secondary",
                        size: "pill-compact",
                        class: "self-center",
                        loading: data.more._tag === "Loading",
                        onPress: ConversationInspectorMsg.LoadedMore(),
                      }).children(t("inbox.messages.loadMoreMessages"))
                    : undefined,
                  ...messages.map((msg) => {
                    const sender = msg.fromSocialAccount
                      ? t("inbox.messages.you")
                      : ((msg.senderId !== null ? participantById.get(msg.senderId) : undefined) ??
                        formatParticipants(conv.participants));
                    return h.div
                      .key(`msg-${msg.platformMessageId}`)
                      .class(
                        cn(
                          "flex flex-col gap-1 rounded-control border-[0.5px] border-hairline px-2.5 py-2",
                          msg.fromSocialAccount ? "ml-6 bg-brand-soft/60" : "mr-6 bg-canvas",
                        ),
                      )
                      .children(
                        h.div
                          .class("flex items-center justify-between gap-2")
                          .children(
                            h.span
                              .class("truncate text-[11px] font-medium text-ink-secondary")
                              .children(sender),
                            h.span
                              .class("shrink-0 text-[10px] text-ink-tertiary tabular-nums")
                              .children(formatDateTime(DateTime.toEpochMillis(msg.sentAt))),
                          ),
                        msg.text.trim() !== ""
                          ? h.p
                              .class(
                                "m-0 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink-primary",
                              )
                              .children(msg.text)
                          : undefined,
                        msg.files > 0
                          ? h.span
                              .class("text-[11px] text-ink-tertiary")
                              .children(
                                msg.files === 1
                                  ? t("inbox.messages.filesSingular")
                                  : t("inbox.messages.filesPlural", { count: msg.files }),
                              )
                          : undefined,
                      );
                  }),
                ),
      hideComposer ? undefined : Separator(h),
      hideComposer
        ? undefined
        : isArchived
          ? h.p.class("m-0 text-xs text-ink-tertiary").children(t("inbox.messages.archivedNotice"))
          : h.form
              .class("flex flex-col gap-2")
              .on("submit", ConversationInspectorMsg.Submitted(), { preventDefault: true })
              .children(
                windowClosed
                  ? h.p
                      .class(
                        "m-0 rounded-control bg-surface-control px-2.5 py-1.5 text-[11px] text-ink-secondary",
                      )
                      .children(t("inbox.messages.windowClosedNotice"))
                  : undefined,
                h.textarea
                  .attrs({
                    rows: "3",
                    "aria-label": t("inbox.messages.replyPlaceholder"),
                    placeholder: t("inbox.messages.replyPlaceholder"),
                    disabled: anyPending ? "" : undefined,
                  })
                  .props({ value: model.draft })
                  .class(
                    "w-full resize-y rounded-control border border-control bg-canvas px-2.5 py-2 " +
                      "text-xs leading-relaxed text-ink-primary placeholder:text-ink-tertiary " +
                      "focus-visible:border-brand focus-visible:outline-[1.5px] " +
                      "focus-visible:outline-offset-0 focus-visible:outline-[var(--peal-focus-ring)]",
                  )
                  .on("input", (event) =>
                    ConversationInspectorMsg.DraftChanged({ value: event.value }),
                  ),
                h.div.class("flex justify-end").children(
                  Button(h, {
                    variant: "default",
                    size: "sm",
                    loading: h.props.pendingAction === "sendMessage",
                    props: {
                      type: "submit",
                      disabled: anyPending || model.draft.trim() === "",
                    },
                  }).children(icon(h, Send, { class: "size-3" }), t("inbox.messages.send")),
                ),
              ),
    );
  },
});

// ---------------------------------------------------------------------------
// 3. Review Inspector Panel — strictly `restore: false`
// ---------------------------------------------------------------------------

const ReviewInspectorProps = Schema.Struct({
  review: ReviewRowSchema,
  channelLabel: Schema.String,
  channelColor: Schema.String,
  pendingAction: Schema.NullOr(InboxActionKindSchema),
  replyClearSeq: Schema.Finite,
});

const ReviewInspectorModel = Schema.Struct({
  draft: Schema.String,
  confirmWithdraw: Schema.Boolean,
  handledClearSeq: Schema.Finite,
});

const ReviewInspectorMsg = UiSchema.TaggedEnum({
  DraftChanged: { value: Schema.String },
  SubmittedReply: {},
  ReplyCleared: { targetId: Schema.String, seq: Schema.Finite },
  ClickedToggleArchive: {},
  RequestedWithdrawConfirm: {},
  CancelledWithdrawConfirm: {},
  ConfirmedWithdraw: {},
});

const ReviewInspectorEvents = UiSchema.TaggedEnum({
  RequestedReplyReview: { reviewId: ReviewId, text: Schema.String },
  RequestedArchiveReview: { reviewId: ReviewId },
  RequestedOpenReview: { reviewId: ReviewId },
  RequestedWithdrawReviewReply: { reviewId: ReviewId },
});

const ReviewInspectorPanel = Html.component({
  name: "ReviewInspectorPanel",
  restore: false,
  props: ReviewInspectorProps,
  model: ReviewInspectorModel,
  message: ReviewInspectorMsg,
  events: ReviewInspectorEvents,
}).make({
  init: ({ props }) => ({
    draft: "",
    confirmWithdraw: false,
    handledClearSeq: props.replyClearSeq,
  }),
  update: {
    DraftChanged: ($, { value }) => $.evolve({ draft: value }),
    SubmittedReply: ($) => {
      const trimmed = $.model.draft.trim();
      if (trimmed === "" || $.props.pendingAction !== null) {
        return $.model;
      }
      return $.emit(
        ReviewInspectorEvents.RequestedReplyReview({
          reviewId: $.props.review.reviewId,
          text: trimmed,
        }),
      );
    },
    ReplyCleared: ($, { targetId, seq }) =>
      targetId === $.props.review.reviewId
        ? $.evolve({ draft: "", handledClearSeq: seq })
        : $.model,
    ClickedToggleArchive: ($) => {
      if ($.props.pendingAction !== null) {
        return $.model;
      }
      return $.props.review.archived
        ? $.emit(ReviewInspectorEvents.RequestedOpenReview({ reviewId: $.props.review.reviewId }))
        : $.emit(
            ReviewInspectorEvents.RequestedArchiveReview({ reviewId: $.props.review.reviewId }),
          );
    },
    RequestedWithdrawConfirm: ($) => $.evolve({ confirmWithdraw: true }),
    CancelledWithdrawConfirm: ($) => $.evolve({ confirmWithdraw: false }),
    ConfirmedWithdraw: ($) =>
      $.props.pendingAction !== null
        ? $.model
        : $.evolve({ confirmWithdraw: false }).emit(
            ReviewInspectorEvents.RequestedWithdrawReviewReply({
              reviewId: $.props.review.reviewId,
            }),
          ),
  },
  view: (h, model) => {
    const review = h.props.review;
    const status = reviewStatusOf(review);
    const statusInfo = statusBadgeMeta[status]!;
    const platform = review.platform ?? "googleBusiness";
    const anyPending = h.props.pendingAction !== null;
    const canWithdraw = review.locationReply !== null && review.withdrawal?._tag !== "Pending";
    const shouldClearReply = h.props.replyClearSeq > model.handledClearSeq;

    return h.div.class("flex flex-col gap-3.5 text-[13px]").children(
      shouldClearReply
        ? ReplyClearObserver(h, {
            key: `review-reply-clear-${review.reviewId}-${h.props.replyClearSeq}`,
            props: { targetId: review.reviewId, seq: h.props.replyClearSeq },
            onEmit: {
              Cleared: ({ targetId, seq }) => ReviewInspectorMsg.ReplyCleared({ targetId, seq }),
            },
          })
        : undefined,
      h.div.class("flex flex-wrap items-center gap-1.5").children(
        review.stars !== null
          ? Badge(h, {
              variant: review.stars >= 4 ? "success" : review.stars <= 2 ? "danger" : "warning",
            }).children(
              icon(h, Star, { class: "size-3 fill-current" }),
              h.span.attr("aria-hidden", "true").children(String(review.stars)),
              h.span
                .class("sr-only")
                .children(
                  review.stars === 1
                    ? t("inbox.reviews.starsAccessibleSingular")
                    : t("inbox.reviews.starsAccessible", { stars: review.stars }),
                ),
            )
          : review.recommendationType === "positive"
            ? Badge(h, { variant: "success" }).children(t("inbox.reviews.recommends"))
            : review.recommendationType === "negative"
              ? Badge(h, { variant: "danger" }).children(t("inbox.reviews.notRecommends"))
              : undefined,
        Badge(h, { variant: statusInfo.variant }).children(
          BadgeDot(h, statusInfo.color),
          statusInfo.label,
        ),
        Badge(h, { class: "max-w-full" }).children(
          BadgeDot(h, h.props.channelColor),
          h.span.class("min-w-0 truncate").children(h.props.channelLabel),
        ),
        Badge(h).children(platformMeta[platform].label),
      ),
      h.div
        .class("flex flex-col gap-1.5")
        .children(
          h.div
            .class("flex items-center justify-between gap-2")
            .children(
              h.span
                .class("min-w-0 break-words text-xs font-medium text-ink-primary")
                .children((review.reviewer ?? "").trim() || t("inbox.reviews.anonymous")),
              h.span
                .class("shrink-0 text-[11px] text-ink-tertiary tabular-nums")
                .children(formatDateTime(DateTime.toEpochMillis(review.updatedAt))),
            ),
          h.p
            .class(
              cn(
                "m-0 whitespace-pre-wrap break-words text-[13px] leading-relaxed",
                review.text.trim() === "" ? "italic text-ink-tertiary" : "text-ink-secondary",
              ),
            )
            .children(review.text.trim() === "" ? t("inbox.reviews.noText") : review.text),
          review.photos > 0
            ? h.span
                .class("text-[11px] text-ink-tertiary")
                .children(
                  review.photos === 1
                    ? t("inbox.reviews.photosSingular")
                    : t("inbox.reviews.photosPlural", { count: review.photos }),
                )
            : undefined,
        ),
      h.div.class("flex flex-wrap items-center gap-1.5").children(
        Button(h, {
          variant: "outline",
          size: "pill-compact",
          loading:
            h.props.pendingAction === "archiveReview" || h.props.pendingAction === "openReview",
          props: { disabled: anyPending },
          onPress: ReviewInspectorMsg.ClickedToggleArchive(),
        }).children(
          icon(h, review.archived ? RotateCcw : Archive, { class: "size-3" }),
          review.archived ? t("inbox.reviews.reopen") : t("inbox.reviews.archive"),
        ),
        canWithdraw
          ? model.confirmWithdraw
            ? h.div.class("flex items-center gap-1").children(
                Button(h, {
                  variant: "destructive",
                  size: "pill-compact",
                  loading: h.props.pendingAction === "withdrawReviewReply",
                  props: { disabled: anyPending },
                  onPress: ReviewInspectorMsg.ConfirmedWithdraw(),
                }).children(t("inbox.reviews.confirmWithdraw")),
                Button(h, {
                  variant: "ghost",
                  size: "pill-compact",
                  onPress: ReviewInspectorMsg.CancelledWithdrawConfirm(),
                }).children(t("common.cancel")),
              )
            : Button(h, {
                variant: "ghost",
                size: "pill-compact",
                props: { disabled: anyPending },
                onPress: ReviewInspectorMsg.RequestedWithdrawConfirm(),
              }).children(icon(h, Trash2, { class: "size-3" }), t("inbox.reviews.withdrawReply"))
          : undefined,
      ),
      review.locationReply !== null
        ? h.div
            .class(
              "flex flex-col gap-1 rounded-control border-[0.5px] border-hairline bg-brand-soft/40 p-2.5",
            )
            .children(
              h.span
                .class("text-[11px] font-medium text-ink-tertiary")
                .children(t("inbox.reviews.locationReplyHeading")),
              h.p
                .class(
                  "m-0 whitespace-pre-wrap break-words text-xs leading-relaxed text-ink-primary",
                )
                .children(review.locationReply),
            )
        : undefined,
      review.replies.length > 0
        ? h.div.class("flex flex-col gap-1.5").children(
            h.span
              .class("text-[11px] font-medium text-ink-tertiary")
              .children(t("inbox.reviews.repliesHeading")),
            ...review.replies.map((reply) =>
              h.div
                .key(`rev-reply-${reply.replyId}`)
                .class(
                  "flex flex-col gap-1 rounded-control border-[0.5px] border-hairline bg-canvas p-2",
                )
                .children(
                  h.div.class("flex items-center justify-between gap-2").children(
                    Badge(h, {
                      variant:
                        reply.status._tag === "Sent"
                          ? "success"
                          : reply.status._tag === "Failed"
                            ? "danger"
                            : "warning",
                    }).children(t(replyStatusKey[reply.status._tag])),
                    h.span
                      .class("text-[10px] text-ink-tertiary tabular-nums")
                      .children(formatShortDate(DateTime.toEpochMillis(reply.writtenAt))),
                  ),
                  h.p
                    .class("m-0 whitespace-pre-wrap break-words text-xs text-ink-secondary")
                    .children(reply.text),
                ),
            ),
          )
        : undefined,
      Separator(h),
      h.form
        .class("flex flex-col gap-2")
        .on("submit", ReviewInspectorMsg.SubmittedReply(), { preventDefault: true })
        .children(
          h.textarea
            .attrs({
              rows: "3",
              "aria-label": t("inbox.reviews.replyPlaceholder"),
              placeholder: t("inbox.reviews.replyPlaceholder"),
              disabled: anyPending ? "" : undefined,
            })
            .props({ value: model.draft })
            .class(
              "w-full resize-y rounded-control border border-control bg-canvas px-2.5 py-2 " +
                "text-xs leading-relaxed text-ink-primary placeholder:text-ink-tertiary " +
                "focus-visible:border-brand focus-visible:outline-[1.5px] " +
                "focus-visible:outline-offset-0 focus-visible:outline-[var(--peal-focus-ring)]",
            )
            .on("input", (event) => ReviewInspectorMsg.DraftChanged({ value: event.value })),
          h.div.class("flex justify-end").children(
            Button(h, {
              variant: "default",
              size: "sm",
              loading: h.props.pendingAction === "replyReview",
              props: {
                type: "submit",
                disabled: anyPending || model.draft.trim() === "",
              },
            }).children(icon(h, Send, { class: "size-3" }), t("inbox.reviews.sendReply")),
          ),
        ),
    );
  },
});

// ---------------------------------------------------------------------------
// 4. Unified Inbox Screen — strictly non-persisted, `restore: false`
// ---------------------------------------------------------------------------

const InboxUrlSyncProps = Schema.Struct({
  view: Schema.NullOr(Schema.String),
  filter: Schema.NullOr(Schema.String),
});

const InboxUrlSyncEvents = UiSchema.TaggedEnum({
  Changed: {
    view: Schema.NullOr(Schema.String),
    filter: Schema.NullOr(Schema.String),
  },
});

const InboxUrlSync = Html.component({
  name: "InboxUrlSync",
  restore: false,
  props: InboxUrlSyncProps,
  model: Schema.Null,
  message: Schema.Never,
  events: InboxUrlSyncEvents,
}).make({
  init: ($) =>
    $.set(null).emit(InboxUrlSyncEvents.Changed({ view: $.props.view, filter: $.props.filter })),
  update: ($) => $.model,
  view: (h) => h.span.attr("aria-hidden", "true").class("hidden"),
});

const InboxScreenProps = Schema.Struct({
  workspace: Schema.String,
  workspaceId: WorkspaceId,
  initialView: Schema.optionalKey(Schema.String),
  initialFilter: Schema.optionalKey(Schema.String),
});

const InboxScreenModel = Schema.Struct({
  favorite: Schema.Boolean,
  activeTab: InboxTabSchema,
  filterOpen: Schema.Boolean,
  displayOpen: Schema.Boolean,
  inspectorOpen: Schema.Boolean,
  rules: Schema.Array(FilterRuleSchema),
  display: CollectionDisplaySchema,
  collapsedGroups: Schema.Array(Schema.String),
  activeId: Schema.NullOr(Schema.String),
  scrollSeq: Schema.Finite,
  nowMs: Schema.NullOr(Schema.Finite),
  pendingActions: Schema.Array(PendingInboxActionSchema),
  pendingActionSeq: Schema.Finite,
  replyClearSeqByTarget: Schema.Record(Schema.String, Schema.Finite),
  errorBanner: Schema.NullOr(Schema.String),
  handledDenial: Schema.NullOr(DenialTagSchema),
});

type InboxScreenState = typeof InboxScreenModel.Type;

const InboxScreenMsg = UiSchema.TaggedEnum({
  ClockLoaded: { nowMs: Schema.Finite },
  ToggledFavorite: {},
  SelectedTab: { id: Schema.String },
  SyncedExternalSearch: {
    view: Schema.NullOr(Schema.String),
    filter: Schema.NullOr(Schema.String),
  },
  SetFilterOpen: { open: Schema.Boolean },
  SetDisplayOpen: { open: Schema.Boolean },
  ToggledInspector: {},
  ClosedInspector: {},
  ToggledFilterValue: { facet: Schema.String, value: Schema.String },
  ToggledFilterOperator: { facet: Schema.String },
  RemovedFilterFacet: { facet: Schema.String },
  ClearedFilters: {},
  ChangedLayout: { layout: Schema.String },
  ChangedGroupBy: { groupBy: Schema.String },
  ChangedOrderBy: { orderBy: Schema.String },
  ToggledOrderDirection: {},
  SetShowEmptyGroups: { show: Schema.Boolean },
  ToggledProperty: { property: Schema.String },
  ToggledGroup: { groupId: Schema.String },
  ActivatedRow: { id: Schema.String },
  SteppedRow: { delta: Schema.Literals([1, -1]) },
  OpenedActiveRowInspector: {},
  PickedContextAction: { id: Schema.String, action: Schema.String },
  LoadedMore: {},
  RequestedReplyComment: { commentId: CommentId, text: Schema.String },
  RequestedArchiveComment: { commentId: CommentId },
  RequestedOpenComment: { commentId: CommentId },
  RequestedModerateComment: { commentId: CommentId, action: ModerationAction },
  RequestedSendMessage: { conversationId: ConversationId, text: Schema.String },
  RequestedMarkRead: { conversationId: ConversationId },
  RequestedAcceptConversation: { conversationId: ConversationId },
  RequestedSetConversationStatus: {
    conversationId: ConversationId,
    status: Schema.Literals(["active", "archived"]),
  },
  RequestedReplyReview: { reviewId: ReviewId, text: Schema.String },
  RequestedArchiveReview: { reviewId: ReviewId },
  RequestedOpenReview: { reviewId: ReviewId },
  RequestedWithdrawReviewReply: { reviewId: ReviewId },
  MutationSettled: {
    ok: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    denial: Schema.NullOr(DenialTagSchema),
    pending: PendingInboxActionSchema,
    clearsReply: Schema.Boolean,
  },
  DismissedError: {},
  OpenedPalette: {},
  PressedEscape: {},
  DetectedDenial: { tag: DenialTagSchema },
  ListRecovered: {},
});

const InboxScreenEvents = UiSchema.TaggedEnum({
  WorkspaceRevoked: { workspaceId: WorkspaceId },
});

const isInboxPlatform = Schema.is(InboxPlatform);

const enqueuePendingAction = (
  model: Pick<InboxScreenState, "pendingActions" | "pendingActionSeq">,
  targetId: string,
  action: typeof InboxActionKindSchema.Type,
) => {
  if (model.pendingActions.some((entry) => entry.targetId === targetId)) {
    return null;
  }
  const seq = model.pendingActionSeq + 1;
  const pending = { targetId, action, seq };
  return { seq, pending, pendingActions: [...model.pendingActions, pending] };
};

const buildInboxFacets = (
  tab: InboxTab,
  items: ReadonlyArray<InboxItem>,
  roster: Readonly<Record<string, RosterEntry>>,
  rules: ReadonlyArray<FilterRule>,
): ReadonlyArray<FacetSpec<InboxItem> & { readonly icon: CollectionIcon }> => {
  const statusOptions = STATUS_VALUES_BY_TAB[tab].map((value) => ({
    value,
    label: statusBadgeMeta[value]!.label,
    color: statusBadgeMeta[value]!.color,
  }));

  const presentPlatforms = new Set<InboxPlatform>();
  for (const item of items) {
    presentPlatforms.add(itemPlatformOf(item));
  }
  for (const rule of rules) {
    if (rule.facet === "platform") {
      for (const value of rule.values) {
        if (isInboxPlatform(value)) {
          presentPlatforms.add(value);
        }
      }
    }
  }
  const platformOptions = InboxPlatform.literals
    .filter((p) => presentPlatforms.size === 0 || presentPlatforms.has(p))
    .map((p) => ({
      value: p,
      label: platformMeta[p].label,
      color: platformMeta[p].color,
    }));

  const channelIds = new Set<string>(Object.keys(roster));
  for (const item of items) {
    channelIds.add(itemChannelIdOf(item));
  }
  for (const rule of rules) {
    if (rule.facet === "channel") {
      for (const value of rule.values) {
        channelIds.add(value);
      }
    }
  }
  const channelOptions = [...channelIds]
    .map((id) => {
      const summary = channelSummaryOf(id, roster);
      return { value: id, label: summary.label, color: summary.color };
    })
    .toSorted((a, b) => a.label.localeCompare(b.label));

  return [
    {
      id: "status",
      label: t("inbox.facet.status"),
      icon: "status",
      options: statusOptions,
      extract: (item) => {
        switch (item._tag) {
          case "Thread":
            return [threadStatusOf(item.row)];
          case "Conversation":
            return conversationStatusValuesOf(item.row);
          case "Review":
            return [reviewStatusOf(item.row)];
        }
      },
    },
    {
      id: "platform",
      label: t("inbox.facet.platform"),
      icon: "channel",
      options: platformOptions,
      extract: (item) => [itemPlatformOf(item)],
    },
    ...(channelOptions.length > 0
      ? [
          {
            id: "channel",
            label: t("inbox.facet.channel"),
            icon: "channel" as const,
            options: channelOptions,
            extract: (item: InboxItem) => [itemChannelIdOf(item)],
          },
        ]
      : []),
  ];
};

const buildInboxGroups = (
  tab: InboxTab,
  items: ReadonlyArray<InboxItem>,
  roster: Readonly<Record<string, RosterEntry>>,
): ReadonlyArray<GroupSpec<InboxItem>> => {
  const channelIds = new Set<string>();
  for (const item of items) {
    channelIds.add(itemChannelIdOf(item));
  }
  const channelBuckets = [...channelIds]
    .map((id) => {
      const summary = channelSummaryOf(id, roster);
      return { id, label: summary.label, color: summary.color };
    })
    .toSorted((a, b) => a.label.localeCompare(b.label));

  return [
    {
      id: "status",
      label: t("inbox.facet.status"),
      buckets: STATUS_VALUES_BY_TAB[tab].map((value) => ({
        id: value,
        label: statusBadgeMeta[value]!.label,
        color: statusBadgeMeta[value]!.color,
      })),
      bucketOf: itemPrimaryStatusOf,
    },
    {
      id: "platform",
      label: t("inbox.facet.platform"),
      buckets: InboxPlatform.literals.map((p) => ({
        id: p,
        label: platformMeta[p].label,
        color: platformMeta[p].color,
      })),
      bucketOf: itemPlatformOf,
    },
    {
      id: "channel",
      label: t("inbox.facet.channel"),
      buckets: channelBuckets,
      bucketOf: itemChannelIdOf,
    },
  ];
};

const buildInboxSorts = (
  roster: Readonly<Record<string, RosterEntry>>,
): ReadonlyArray<SortSpec<InboxItem>> => [
  {
    id: "recent",
    label: t("inbox.sort.recent"),
    compare: (a, b) => itemActivityMs(a) - itemActivityMs(b),
  },
  {
    id: "channel",
    label: t("inbox.sort.channel"),
    compare: (a, b) =>
      channelSummaryOf(itemChannelIdOf(a), roster).label.localeCompare(
        channelSummaryOf(itemChannelIdOf(b), roster).label,
      ),
  },
  {
    id: "platform",
    label: t("inbox.sort.platform"),
    compare: (a, b) =>
      platformMeta[itemPlatformOf(a)].label.localeCompare(platformMeta[itemPlatformOf(b)].label),
  },
];

const syncInboxUrl = (workspace: string, tab: InboxTab, rules: ReadonlyArray<FilterRule>) => {
  const filter = serializeFilters(rules);
  const search: { view?: string; filter?: string } = {};
  if (tab !== "comments") {
    search.view = tab;
  }
  if (filter !== undefined) {
    search.filter = filter;
  }
  return Router.replace(AppRoute, AppRoute.WorkspaceInbox({ params: { workspace }, search })).pipe(
    Command.asNoop,
  );
};

const matchInboxMutation = <R, A, E>(
  cmd: Command.Unmatched<A, E, R, "Effect">,
  pending: typeof PendingInboxActionSchema.Type,
  clearsReply = false,
) =>
  Command.match(cmd, {
    onSuccess: () =>
      InboxScreenMsg.MutationSettled({
        ok: true,
        error: null,
        denial: null,
        pending,
        clearsReply,
      }),
    onFailure: (failure) =>
      InboxScreenMsg.MutationSettled({
        ok: false,
        error: formatInboxError(failure),
        denial: extractDenialTagFromFailure(failure),
        pending,
        clearsReply: false,
      }),
  });

const isAccessRevoked = <A extends { readonly more: { readonly _tag: string } }, E>(
  res: AsyncResult.AsyncResult<A, E>,
): boolean =>
  isInfiniteQueryRejection(res, "ConsentNeeded") ||
  isInfiniteQueryRejection(res, "MissingPermission") ||
  extractInfiniteQueryDenialTag(res) !== null;

const extractInboxItemsAndRoster = (
  activeTab: InboxTab,
  queries: {
    readonly threads: AsyncResult.AsyncResult<
      { readonly items: ReadonlyArray<ThreadRow>; readonly more: { readonly _tag: string } },
      unknown
    >;
    readonly conversations: AsyncResult.AsyncResult<
      { readonly items: ReadonlyArray<ConversationRow>; readonly more: { readonly _tag: string } },
      unknown
    >;
    readonly reviews: AsyncResult.AsyncResult<
      { readonly items: ReadonlyArray<ReviewRow>; readonly more: { readonly _tag: string } },
      unknown
    >;
    readonly roster: AsyncResult.AsyncResult<
      {
        readonly state: Option.Option<{ readonly accounts: Readonly<Record<string, RosterEntry>> }>;
      },
      unknown
    >;
  },
): {
  readonly items: ReadonlyArray<InboxItem>;
  readonly roster: Readonly<Record<string, RosterEntry>>;
} => {
  const rosterSnap = Option.getOrUndefined(AsyncResult.value(queries.roster));
  const roster =
    rosterSnap === undefined ? {} : (Option.getOrUndefined(rosterSnap.state)?.accounts ?? {});

  switch (activeTab) {
    case "comments": {
      if (isAccessRevoked(queries.threads)) {
        return { items: [], roster };
      }
      const data = Option.getOrUndefined(AsyncResult.value(queries.threads));
      return {
        items: (data?.items ?? []).map((row) => ({
          _tag: "Thread" as const,
          id: row.threadId,
          row,
        })),
        roster,
      };
    }
    case "messages": {
      if (isAccessRevoked(queries.conversations)) {
        return { items: [], roster };
      }
      const data = Option.getOrUndefined(AsyncResult.value(queries.conversations));
      return {
        items: (data?.items ?? []).map((row) => ({
          _tag: "Conversation" as const,
          id: row.conversationId,
          row,
        })),
        roster,
      };
    }
    case "reviews": {
      if (isAccessRevoked(queries.reviews)) {
        return { items: [], roster };
      }
      const data = Option.getOrUndefined(AsyncResult.value(queries.reviews));
      return {
        items: (data?.items ?? []).map((row) => ({
          _tag: "Review" as const,
          id: row.reviewId,
          row,
        })),
        roster,
      };
    }
  }
};

const computeInboxView = (
  model: InboxScreenState,
  items: ReadonlyArray<InboxItem>,
  roster: Readonly<Record<string, RosterEntry>>,
) => {
  const facets = buildInboxFacets(model.activeTab, items, roster, model.rules);
  const groupsSpec = buildInboxGroups(model.activeTab, items, roster);
  const sortsSpec = buildInboxSorts(roster);
  const filteredItems = applyFilters(items, model.rules, facets);
  const groups = groupAndSortItems(filteredItems, {
    display: model.display,
    groups: groupsSpec,
    sorts: sortsSpec,
  });
  const flattened = flattenGroupedRows(groups, model.collapsedGroups, (item) => item.id);
  return { facets, groupsSpec, sortsSpec, filteredItems, groups, flattened };
};

const summarizeInfiniteQuery = <A extends { readonly more: { readonly _tag: string } }, E>(
  res: AsyncResult.AsyncResult<A, E>,
) => {
  const data = Option.getOrUndefined(AsyncResult.value(res));
  const isFailure = AsyncResult.isFailure(res);
  return {
    moreTag: data?.more._tag,
    isConsentRejected: isInfiniteQueryRejection(res, "ConsentNeeded"),
    isPermissionRejected: isInfiniteQueryRejection(res, "MissingPermission"),
    isDenied: extractInfiniteQueryDenialTag(res) !== null,
    failedWithoutData: isFailure && data === undefined,
    loadingInitial: res._tag === "Initial" && res.waiting,
  };
};

/**
 * Strictly non-persisted unified Inbox workspace (`Comments`, `Messages`,
 * `Reviews`) backed by `InboxUI` + `SocialAccountsUI.Roster`. All mutations
 * execute on the parent screen with per-item duplicate guards so optimistic
 * list changes never interrupt in-flight RPCs.
 */
export const InboxScreen = Html.component({
  name: "InboxScreen",
  restore: false,
  props: InboxScreenProps,
  model: InboxScreenModel,
  message: InboxScreenMsg,
  events: InboxScreenEvents,
  queries: {
    threads: {
      query: InboxUI.Threads,
      args: ({ model }) => (model.activeTab === "comments" ? { input: {} } : undefined),
      restore: false,
      onChange: (result) => {
        const denial = extractInfiniteQueryDenialTag(result);
        if (denial !== null) {
          return InboxScreenMsg.DetectedDenial({ tag: denial });
        }
        if (result._tag === "Success" && result.value.more._tag !== "Failed") {
          return InboxScreenMsg.ListRecovered();
        }
        return undefined;
      },
    },
    conversations: {
      query: InboxUI.Conversations,
      args: ({ model }) => (model.activeTab === "messages" ? { input: {} } : undefined),
      restore: false,
      onChange: (result) => {
        const denial = extractInfiniteQueryDenialTag(result);
        if (denial !== null) {
          return InboxScreenMsg.DetectedDenial({ tag: denial });
        }
        if (result._tag === "Success" && result.value.more._tag !== "Failed") {
          return InboxScreenMsg.ListRecovered();
        }
        return undefined;
      },
    },
    reviews: {
      query: InboxUI.Reviews,
      args: ({ model }) => (model.activeTab === "reviews" ? { input: {} } : undefined),
      restore: false,
      onChange: (result) => {
        const denial = extractInfiniteQueryDenialTag(result);
        if (denial !== null) {
          return InboxScreenMsg.DetectedDenial({ tag: denial });
        }
        if (result._tag === "Success" && result.value.more._tag !== "Failed") {
          return InboxScreenMsg.ListRecovered();
        }
        return undefined;
      },
    },
    unreadCount: {
      query: InboxUI.UnreadCount,
      args: () => ({ input: {} }),
      restore: false,
      onChange: (result) => {
        if (!AsyncResult.isFailure(result)) {
          return undefined;
        }
        const denial = extractQueryDenialTag(result.cause);
        return denial === null ? undefined : InboxScreenMsg.DetectedDenial({ tag: denial });
      },
    },
    roster: {
      query: SocialAccountsUI.Roster,
      args: ({ props }) => ({ key: props.workspaceId }),
      restore: false,
      onChange: (result) => {
        if (!AsyncResult.isFailure(result)) {
          return undefined;
        }
        const denial = extractQueryDenialTag(result.cause);
        return denial === null ? undefined : InboxScreenMsg.DetectedDenial({ tag: denial });
      },
    },
  },
}).make({
  init: ($) => {
    const initialTab = normalizeInboxTab($.props.initialView);
    const initialModel: InboxScreenState = {
      favorite: false,
      activeTab: initialTab,
      filterOpen: false,
      displayOpen: false,
      inspectorOpen: false,
      rules: [...parseInboxUrlFilters(initialTab, $.props.initialFilter)],
      display: {
        layout: "list",
        groupBy: "status",
        orderBy: "recent",
        orderDirection: "desc",
        showEmptyGroups: false,
        properties: ["channel", "status", "date"],
      },
      collapsedGroups: [],
      activeId: null,
      scrollSeq: 0,
      nowMs: null,
      pendingActions: [],
      pendingActionSeq: 0,
      replyClearSeqByTarget: {},
      errorBanner: null,
      handledDenial: null,
    };
    return $.set(initialModel).run(
      ClockNowCommand.make({}).pipe(Command.map((nowMs) => InboxScreenMsg.ClockLoaded({ nowMs }))),
    );
  },
  update: {
    ClockLoaded: ($, { nowMs }) => $.evolve({ nowMs }),
    ToggledFavorite: ($) => $.evolve({ favorite: (value) => !value }),
    SelectedTab: ($, { id }) => {
      const nextTab = normalizeInboxTab(id);
      if (nextTab === $.model.activeTab) {
        return $.model;
      }
      const nextRules = pruneRulesForTab(nextTab, $.model.rules);
      return $.evolve({
        activeTab: nextTab,
        rules: [...nextRules],
        activeId: null,
        inspectorOpen: false,
        collapsedGroups: [],
        errorBanner: null,
      }).run(syncInboxUrl($.props.workspace, nextTab, nextRules));
    },
    SyncedExternalSearch: ($, { view, filter }) => {
      const nextTab = normalizeInboxTab(view);
      const nextRules = parseInboxUrlFilters(nextTab, filter);
      const sameTab = nextTab === $.model.activeTab;
      const sameFilters =
        (serializeFilters(nextRules) ?? null) === (serializeFilters($.model.rules) ?? null);
      if (sameTab && sameFilters) {
        return $.model;
      }
      return $.evolve({
        activeTab: nextTab,
        rules: [...nextRules],
        ...(sameTab ? {} : { activeId: null, inspectorOpen: false, collapsedGroups: [] }),
      });
    },
    SetFilterOpen: ($, { open }) =>
      $.evolve({ filterOpen: open, displayOpen: open ? false : $.model.displayOpen }),
    SetDisplayOpen: ($, { open }) =>
      $.evolve({ displayOpen: open, filterOpen: open ? false : $.model.filterOpen }),
    ToggledInspector: ($) => {
      const nextOpen = !$.model.inspectorOpen;
      if (!nextOpen) {
        return $.evolve({ inspectorOpen: false });
      }
      const { items, roster } = extractInboxItemsAndRoster($.model.activeTab, $.queries);
      const { flattened } = computeInboxView($.model, items, roster);
      const activeId =
        $.model.activeId !== null && flattened.visibleItemIds.includes($.model.activeId)
          ? $.model.activeId
          : (flattened.visibleItemIds[0] ?? null);
      return $.evolve({ inspectorOpen: true, activeId });
    },
    ClosedInspector: ($) => $.evolve({ inspectorOpen: false }),
    ToggledFilterValue: ($, { facet, value }) => {
      const rules = toggleFilterValue($.model.rules, facet, value);
      return $.evolve({ rules: [...rules] }).run(
        syncInboxUrl($.props.workspace, $.model.activeTab, rules),
      );
    },
    ToggledFilterOperator: ($, { facet }) => {
      const rules = toggleFilterOperator($.model.rules, facet);
      return $.evolve({ rules: [...rules] }).run(
        syncInboxUrl($.props.workspace, $.model.activeTab, rules),
      );
    },
    RemovedFilterFacet: ($, { facet }) => {
      const rules = removeFilterFacet($.model.rules, facet);
      return $.evolve({ rules: [...rules] }).run(
        syncInboxUrl($.props.workspace, $.model.activeTab, rules),
      );
    },
    ClearedFilters: ($) =>
      $.evolve({ rules: [] }).run(syncInboxUrl($.props.workspace, $.model.activeTab, [])),
    ChangedLayout: ($) =>
      $.evolve({
        display: (d) => ({ ...d, layout: "list" as const }),
      }),
    ChangedGroupBy: ($, { groupBy }) =>
      $.evolve({
        display: (d) => ({ ...d, groupBy }),
        collapsedGroups: [],
      }),
    ChangedOrderBy: ($, { orderBy }) =>
      $.evolve({
        display: (d) => ({ ...d, orderBy }),
      }),
    ToggledOrderDirection: ($) =>
      $.evolve({
        display: (d) => ({
          ...d,
          orderDirection: d.orderDirection === "asc" ? "desc" : "asc",
        }),
      }),
    SetShowEmptyGroups: ($, { show }) =>
      $.evolve({ display: (d) => ({ ...d, showEmptyGroups: show }) }),
    ToggledProperty: ($, { property }) =>
      $.evolve({
        display: (d) => ({ ...d, properties: [...toggleArrayValue(d.properties, property)] }),
      }),
    ToggledGroup: ($, { groupId }) =>
      $.evolve({
        collapsedGroups: (groups) => [...toggleArrayValue(groups, groupId)],
      }),
    ActivatedRow: ($, { id }) =>
      $.evolve({ activeId: id, inspectorOpen: true, filterOpen: false, displayOpen: false }),
    SteppedRow: ($, { delta }) => {
      const { items, roster } = extractInboxItemsAndRoster($.model.activeTab, $.queries);
      const { flattened } = computeInboxView($.model, items, roster);
      const nextId = stepActiveItemId(flattened.visibleItemIds, $.model.activeId, delta);
      if (nextId === null || nextId === $.model.activeId) {
        return $.model;
      }
      return $.evolve({ activeId: nextId, scrollSeq: (seq) => seq + 1 });
    },
    OpenedActiveRowInspector: ($) => {
      const { items, roster } = extractInboxItemsAndRoster($.model.activeTab, $.queries);
      const { flattened } = computeInboxView($.model, items, roster);
      const targetId =
        $.model.activeId !== null && flattened.visibleItemIds.includes($.model.activeId)
          ? $.model.activeId
          : (flattened.visibleItemIds[0] ?? null);
      if (targetId === null) {
        return $.model;
      }
      return $.evolve({ activeId: targetId, inspectorOpen: true });
    },
    PickedContextAction: ($, { id, action }) => {
      if (action === "inspect") {
        return $.evolve({ activeId: id, inspectorOpen: true });
      }
      if ($.model.activeTab === "messages") {
        const conversationId = ConversationId.make(id);
        if (action === "markRead") {
          const queued = enqueuePendingAction($.model, id, "markRead");
          return queued === null
            ? $.model
            : $.evolve({
                pendingActionSeq: queued.seq,
                pendingActions: queued.pendingActions,
                errorBanner: null,
              }).run(
                matchInboxMutation(
                  InboxUI.MarkConversationRead.make({ input: { conversationId } }),
                  queued.pending,
                ),
              );
        }
        if (action === "accept") {
          const queued = enqueuePendingAction($.model, id, "acceptConversation");
          return queued === null
            ? $.model
            : $.evolve({
                pendingActionSeq: queued.seq,
                pendingActions: queued.pendingActions,
                errorBanner: null,
              }).run(
                matchInboxMutation(
                  InboxUI.AcceptConversation.make({ input: { conversationId } }),
                  queued.pending,
                ),
              );
        }
        if (action === "archive" || action === "reopen") {
          const nextStatus: ConversationStatus = action === "archive" ? "archived" : "active";
          const queued = enqueuePendingAction(
            $.model,
            id,
            action === "archive" ? "archiveConversation" : "reopenConversation",
          );
          return queued === null
            ? $.model
            : $.evolve({
                pendingActionSeq: queued.seq,
                pendingActions: queued.pendingActions,
                errorBanner: null,
              }).run(
                matchInboxMutation(
                  InboxUI.SetConversationStatus.make({
                    input: { conversationId, status: nextStatus },
                  }),
                  queued.pending,
                ),
              );
        }
      }
      if ($.model.activeTab === "reviews") {
        const reviewId = ReviewId.make(id);
        if (action === "archive") {
          const queued = enqueuePendingAction($.model, id, "archiveReview");
          return queued === null
            ? $.model
            : $.evolve({
                pendingActionSeq: queued.seq,
                pendingActions: queued.pendingActions,
                errorBanner: null,
              }).run(
                matchInboxMutation(
                  InboxUI.ArchiveReview.make({ input: { reviewId } }),
                  queued.pending,
                ),
              );
        }
        if (action === "reopen") {
          const queued = enqueuePendingAction($.model, id, "openReview");
          return queued === null
            ? $.model
            : $.evolve({
                pendingActionSeq: queued.seq,
                pendingActions: queued.pendingActions,
                errorBanner: null,
              }).run(
                matchInboxMutation(
                  InboxUI.OpenReview.make({ input: { reviewId } }),
                  queued.pending,
                ),
              );
        }
      }
      return $.model;
    },
    LoadedMore: ($) => {
      switch ($.model.activeTab) {
        case "comments":
          return $.loadMore("threads");
        case "messages":
          return $.loadMore("conversations");
        case "reviews":
          return $.loadMore("reviews");
      }
    },
    RequestedReplyComment: ($, { commentId, text }) => {
      const queued = enqueuePendingAction($.model, commentId, "replyComment");
      return queued === null
        ? $.model
        : $.evolve({
            pendingActionSeq: queued.seq,
            pendingActions: queued.pendingActions,
            errorBanner: null,
          }).run(
            matchInboxMutation(
              InboxUI.ReplyToComment.make({ input: { commentId, text } }),
              queued.pending,
              true,
            ),
          );
    },
    RequestedArchiveComment: ($, { commentId }) => {
      const queued = enqueuePendingAction($.model, commentId, "archiveComment");
      return queued === null
        ? $.model
        : $.evolve({
            pendingActionSeq: queued.seq,
            pendingActions: queued.pendingActions,
            errorBanner: null,
          }).run(
            matchInboxMutation(
              InboxUI.ArchiveComment.make({ input: { commentId } }),
              queued.pending,
            ),
          );
    },
    RequestedOpenComment: ($, { commentId }) => {
      const queued = enqueuePendingAction($.model, commentId, "openComment");
      return queued === null
        ? $.model
        : $.evolve({
            pendingActionSeq: queued.seq,
            pendingActions: queued.pendingActions,
            errorBanner: null,
          }).run(
            matchInboxMutation(InboxUI.OpenComment.make({ input: { commentId } }), queued.pending),
          );
    },
    RequestedModerateComment: ($, { commentId, action }) => {
      const queued = enqueuePendingAction(
        $.model,
        commentId,
        action === "delete" ? "deleteComment" : "hideComment",
      );
      return queued === null
        ? $.model
        : $.evolve({
            pendingActionSeq: queued.seq,
            pendingActions: queued.pendingActions,
            errorBanner: null,
          }).run(
            matchInboxMutation(
              InboxUI.ModerateComment.make({ input: { commentId, action } }),
              queued.pending,
            ),
          );
    },
    RequestedSendMessage: ($, { conversationId, text }) => {
      const queued = enqueuePendingAction($.model, conversationId, "sendMessage");
      return queued === null
        ? $.model
        : $.evolve({
            pendingActionSeq: queued.seq,
            pendingActions: queued.pendingActions,
            errorBanner: null,
          }).run(
            matchInboxMutation(
              InboxUI.SendMessage.make({ input: { conversationId, text } }),
              queued.pending,
              true,
            ),
          );
    },
    RequestedMarkRead: ($, { conversationId }) => {
      const queued = enqueuePendingAction($.model, conversationId, "markRead");
      return queued === null
        ? $.model
        : $.evolve({
            pendingActionSeq: queued.seq,
            pendingActions: queued.pendingActions,
            errorBanner: null,
          }).run(
            matchInboxMutation(
              InboxUI.MarkConversationRead.make({ input: { conversationId } }),
              queued.pending,
            ),
          );
    },
    RequestedAcceptConversation: ($, { conversationId }) => {
      const queued = enqueuePendingAction($.model, conversationId, "acceptConversation");
      return queued === null
        ? $.model
        : $.evolve({
            pendingActionSeq: queued.seq,
            pendingActions: queued.pendingActions,
            errorBanner: null,
          }).run(
            matchInboxMutation(
              InboxUI.AcceptConversation.make({ input: { conversationId } }),
              queued.pending,
            ),
          );
    },
    RequestedSetConversationStatus: ($, { conversationId, status }) => {
      const queued = enqueuePendingAction(
        $.model,
        conversationId,
        status === "archived" ? "archiveConversation" : "reopenConversation",
      );
      return queued === null
        ? $.model
        : $.evolve({
            pendingActionSeq: queued.seq,
            pendingActions: queued.pendingActions,
            errorBanner: null,
          }).run(
            matchInboxMutation(
              InboxUI.SetConversationStatus.make({ input: { conversationId, status } }),
              queued.pending,
            ),
          );
    },
    RequestedReplyReview: ($, { reviewId, text }) => {
      const queued = enqueuePendingAction($.model, reviewId, "replyReview");
      return queued === null
        ? $.model
        : $.evolve({
            pendingActionSeq: queued.seq,
            pendingActions: queued.pendingActions,
            errorBanner: null,
          }).run(
            matchInboxMutation(
              InboxUI.ReplyToReview.make({ input: { reviewId, text } }),
              queued.pending,
              true,
            ),
          );
    },
    RequestedArchiveReview: ($, { reviewId }) => {
      const queued = enqueuePendingAction($.model, reviewId, "archiveReview");
      return queued === null
        ? $.model
        : $.evolve({
            pendingActionSeq: queued.seq,
            pendingActions: queued.pendingActions,
            errorBanner: null,
          }).run(
            matchInboxMutation(InboxUI.ArchiveReview.make({ input: { reviewId } }), queued.pending),
          );
    },
    RequestedOpenReview: ($, { reviewId }) => {
      const queued = enqueuePendingAction($.model, reviewId, "openReview");
      return queued === null
        ? $.model
        : $.evolve({
            pendingActionSeq: queued.seq,
            pendingActions: queued.pendingActions,
            errorBanner: null,
          }).run(
            matchInboxMutation(InboxUI.OpenReview.make({ input: { reviewId } }), queued.pending),
          );
    },
    RequestedWithdrawReviewReply: ($, { reviewId }) => {
      const queued = enqueuePendingAction($.model, reviewId, "withdrawReviewReply");
      return queued === null
        ? $.model
        : $.evolve({
            pendingActionSeq: queued.seq,
            pendingActions: queued.pendingActions,
            errorBanner: null,
          }).run(
            matchInboxMutation(
              InboxUI.WithdrawReviewReply.make({ input: { reviewId } }),
              queued.pending,
            ),
          );
    },
    MutationSettled: ($, { ok, error, denial, pending, clearsReply }) => {
      const cleared: InboxScreenState = {
        ...$.model,
        pendingActions: $.model.pendingActions.filter((entry) => entry.seq !== pending.seq),
        replyClearSeqByTarget:
          ok && clearsReply
            ? {
                ...$.model.replyClearSeqByTarget,
                [pending.targetId]: ($.model.replyClearSeqByTarget[pending.targetId] ?? 0) + 1,
              }
            : $.model.replyClearSeqByTarget,
      };
      if (denial !== null) {
        if (denial === "SecondStepRequired") {
          return $.set({ ...cleared, errorBanner: t("auth.verificationRequired") });
        }
        if (cleared.handledDenial === denial) {
          return $.set(cleared);
        }
        const next = $.set({ ...cleared, handledDenial: denial });
        if (denial === "Unauthorized") {
          return next.send(AuthProvider, AuthMessage.SignOutRequested());
        }
        return next.emit(InboxScreenEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }));
      }
      return ok
        ? $.set({ ...cleared, errorBanner: null, handledDenial: null })
        : $.set({ ...cleared, errorBanner: error });
    },
    DismissedError: ($) => $.evolve({ errorBanner: null, handledDenial: null }),
    ListRecovered: ($) =>
      $.model.handledDenial === null ? $.model : $.evolve({ handledDenial: null }),
    OpenedPalette: ($) => $.send(ShellUiProvider, ShellUiMessage.OpenPalette()),
    PressedEscape: ($) => {
      if ($.model.filterOpen || $.model.displayOpen) {
        return $.evolve({ filterOpen: false, displayOpen: false });
      }
      if ($.model.inspectorOpen) {
        return $.evolve({ inspectorOpen: false });
      }
      return $.model;
    },
    DetectedDenial: ($, { tag }) => {
      if (tag === "SecondStepRequired") {
        return $.evolve({ errorBanner: t("auth.verificationRequired") });
      }
      if ($.model.handledDenial === tag) {
        return $.model;
      }
      const next = $.evolve({ handledDenial: tag });
      if (tag === "Unauthorized") {
        return next.send(AuthProvider, AuthMessage.SignOutRequested());
      }
      return next.emit(InboxScreenEvents.WorkspaceRevoked({ workspaceId: $.props.workspaceId }));
    },
  },
  subscriptions: ({ model }) => [
    HtmlSubscription.keySequences(
      [
        { key: "j", message: InboxScreenMsg.SteppedRow({ delta: 1 }) },
        { key: "k", message: InboxScreenMsg.SteppedRow({ delta: -1 }) },
        { key: "o", message: InboxScreenMsg.OpenedActiveRowInspector() },
        { key: "f", message: InboxScreenMsg.SetFilterOpen({ open: true }) },
        {
          key: "i",
          mod: true,
          whileModal: model.inspectorOpen && !model.filterOpen && !model.displayOpen,
          whileTyping: true,
          message: InboxScreenMsg.ToggledInspector(),
        },
        ...(model.inspectorOpen && !model.filterOpen && !model.displayOpen
          ? [{ key: "Escape", message: InboxScreenMsg.PressedEscape() }]
          : []),
      ],
      { preventDefault: true },
    ),
  ],
  view: (h, model) => {
    const activeSummary =
      model.activeTab === "comments"
        ? summarizeInfiniteQuery(h.queries.threads)
        : model.activeTab === "messages"
          ? summarizeInfiniteQuery(h.queries.conversations)
          : summarizeInfiniteQuery(h.queries.reviews);
    const {
      moreTag,
      isConsentRejected,
      isPermissionRejected,
      isDenied,
      failedWithoutData,
      loadingInitial,
    } = activeSummary;

    const unreadRejected =
      AsyncResult.isFailure(h.queries.unreadCount) &&
      (isRejectionQueryCause(h.queries.unreadCount.cause, "MissingPermission") ||
        isRejectionQueryCause(h.queries.unreadCount.cause, "ConsentNeeded") ||
        extractQueryDenialTag(h.queries.unreadCount.cause) !== null);
    const unreadData = unreadRejected
      ? undefined
      : Option.getOrUndefined(AsyncResult.value(h.queries.unreadCount));
    const unreadTotal = unreadData?.total ?? 0;

    // `extractInboxItemsAndRoster` returns `[]` whenever consent, permission, or session/2FA is revoked.
    const { items, roster } = extractInboxItemsAndRoster(model.activeTab, h.queries);
    const { facets, groupsSpec, sortsSpec, filteredItems, flattened } = computeInboxView(
      model,
      items,
      roster,
    );
    const hiddenByFilters = items.length - filteredItems.length;
    const facetViews = buildFacetViews(items, model.rules, facets);
    const visibleProps = new Set(model.display.properties);
    const visibleIdSet = new Set(flattened.visibleItemIds);
    const activeItemId =
      model.activeId !== null && visibleIdSet.has(model.activeId)
        ? model.activeId
        : (flattened.visibleItemIds[0] ?? null);
    const inspectedItem =
      activeItemId !== null ? filteredItems.find((item) => item.id === activeItemId) : undefined;

    const tabs = [
      { id: "comments", label: t("inbox.tab.comments") },
      {
        id: "messages",
        label:
          unreadTotal > 0 ? `${t("inbox.tab.messages")} (${unreadTotal})` : t("inbox.tab.messages"),
      },
      { id: "reviews", label: t("inbox.tab.reviews") },
    ];

    const contextActionsForTab: ReadonlyArray<ContextAction> =
      model.activeTab === "comments"
        ? [{ value: "inspect", label: t("inbox.action.inspect") }]
        : model.activeTab === "messages"
          ? [
              { value: "inspect", label: t("inbox.action.inspect") },
              { value: "markRead", label: t("inbox.messages.markRead") },
              { value: "accept", label: t("inbox.messages.acceptRequest") },
              { value: "archive", label: t("inbox.messages.archive"), separatorBefore: true },
              { value: "reopen", label: t("inbox.messages.reopen") },
            ]
          : [
              { value: "inspect", label: t("inbox.action.inspect") },
              { value: "archive", label: t("inbox.reviews.archive"), separatorBefore: true },
              { value: "reopen", label: t("inbox.reviews.reopen") },
            ];

    const renderRow = (item: InboxItem) => {
      const statusKey = itemPrimaryStatusOf(item);
      const statusInfo = statusBadgeMeta[statusKey]!;
      const channel = channelSummaryOf(itemChannelIdOf(item), roster);
      const dateStr = formatShortDate(itemActivityMs(item));

      switch (item._tag) {
        case "Thread": {
          const row = item.row;
          const code = shortEntityCode(row.postId ?? row.platformPostId);
          const countLabel =
            row.comments === 1
              ? t("inbox.comments.countSingular")
              : t("inbox.comments.countPlural", { count: row.comments });
          return h.div
            .class("flex min-w-0 flex-1 items-center justify-between gap-3")
            .children(
              h.div
                .class("flex min-w-0 flex-1 items-center gap-2")
                .children(
                  BadgeDot(h, statusInfo.color),
                  h.span
                    .class("min-w-0 truncate font-medium text-ink-primary")
                    .children(t("inbox.comments.postLabel", { code })),
                  row.isAd
                    ? Badge(h, { variant: "warning" }).children(t("inbox.comments.adBadge"))
                    : undefined,
                  h.span
                    .class("hidden shrink-0 text-xs text-ink-tertiary tabular-nums tablet:inline")
                    .children(countLabel),
                ),
              h.div
                .class("flex shrink-0 items-center gap-2")
                .children(
                  visibleProps.has("status")
                    ? Badge(h, { variant: statusInfo.variant }).children(
                        row.unanswered > 0
                          ? t("inbox.comments.waitingCount", { count: row.unanswered })
                          : statusInfo.label,
                      )
                    : h.span
                        .class("sr-only")
                        .children(
                          row.unanswered > 0
                            ? t("inbox.comments.waitingCount", { count: row.unanswered })
                            : statusInfo.label,
                        ),
                  visibleProps.has("channel")
                    ? Badge(h, { class: "hidden max-w-[140px] tablet:inline-flex" }).children(
                        BadgeDot(h, channel.color),
                        h.span.class("truncate").children(channel.label),
                      )
                    : undefined,
                  visibleProps.has("date")
                    ? h.span
                        .class("w-12 shrink-0 text-right text-xs text-ink-tertiary tabular-nums")
                        .children(dateStr)
                    : undefined,
                ),
            );
        }
        case "Conversation": {
          const row = item.row;
          const name = formatParticipants(row.participants);
          return h.div
            .class("flex min-w-0 flex-1 items-center justify-between gap-3")
            .children(
              h.div
                .class("flex min-w-0 flex-1 items-center gap-2")
                .children(
                  BadgeDot(h, statusInfo.color),
                  h.span
                    .class(
                      cn(
                        "min-w-0 truncate",
                        row.unread
                          ? "font-semibold text-ink-primary"
                          : "font-medium text-ink-primary",
                      ),
                    )
                    .children(name),
                  row.request && statusKey !== "request"
                    ? Badge(h, { variant: "warning" }).children(t("inbox.status.request"))
                    : undefined,
                ),
              h.div
                .class("flex shrink-0 items-center gap-2")
                .children(
                  visibleProps.has("status")
                    ? Badge(h, { variant: statusInfo.variant }).children(statusInfo.label)
                    : h.span.class("sr-only").children(statusInfo.label),
                  visibleProps.has("channel")
                    ? Badge(h, { class: "hidden max-w-[140px] tablet:inline-flex" }).children(
                        BadgeDot(h, channel.color),
                        h.span.class("truncate").children(channel.label),
                      )
                    : undefined,
                  visibleProps.has("date")
                    ? h.span
                        .class("w-12 shrink-0 text-right text-xs text-ink-tertiary tabular-nums")
                        .children(dateStr)
                    : undefined,
                ),
            );
        }
        case "Review": {
          const row = item.row;
          const reviewer = (row.reviewer ?? "").trim() || t("inbox.reviews.anonymous");
          const snippet = row.text.trim();
          return h.div.class("flex min-w-0 flex-1 items-center justify-between gap-3").children(
            h.div.class("flex min-w-0 flex-1 items-center gap-2").children(
              row.stars !== null
                ? Badge(h, {
                    variant: row.stars >= 4 ? "success" : row.stars <= 2 ? "danger" : "warning",
                  }).children(t("inbox.reviews.stars", { stars: row.stars }))
                : row.recommendationType === "positive"
                  ? Badge(h, { variant: "success" }).children(t("inbox.reviews.recommends"))
                  : row.recommendationType === "negative"
                    ? Badge(h, { variant: "danger" }).children(t("inbox.reviews.notRecommends"))
                    : BadgeDot(h, statusInfo.color),
              h.span
                .class(
                  cn(
                    "min-w-0 truncate font-medium text-ink-primary",
                    snippet !== "" ? "tablet:max-w-[180px]" : undefined,
                  ),
                )
                .children(reviewer),
              snippet !== ""
                ? h.span
                    .class("hidden min-w-0 flex-1 truncate text-xs text-ink-tertiary tablet:inline")
                    .children(snippet)
                : undefined,
            ),
            h.div
              .class("flex shrink-0 items-center gap-2")
              .children(
                visibleProps.has("status")
                  ? Badge(h, { variant: statusInfo.variant }).children(statusInfo.label)
                  : h.span.class("sr-only").children(statusInfo.label),
                visibleProps.has("channel")
                  ? Badge(h, { class: "hidden max-w-[140px] tablet:inline-flex" }).children(
                      BadgeDot(h, channel.color),
                      h.span.class("truncate").children(channel.label),
                    )
                  : undefined,
                visibleProps.has("date")
                  ? h.span
                      .class("w-12 shrink-0 text-right text-xs text-ink-tertiary tabular-nums")
                      .children(dateStr)
                  : undefined,
              ),
          );
        }
      }
    };

    const emptyCopy =
      model.activeTab === "comments"
        ? {
            loading: t("inbox.comments.loading"),
            emptyTitle: t("inbox.comments.emptyTitle"),
            emptyDescription: t("inbox.comments.emptyDescription"),
            filteredTitle: t("inbox.comments.filteredEmptyTitle"),
            filteredDescription: t("inbox.comments.filteredEmptyDescription"),
            loadMore: t("inbox.comments.loadMore"),
          }
        : model.activeTab === "messages"
          ? {
              loading: t("inbox.messages.loading"),
              emptyTitle: t("inbox.messages.emptyTitle"),
              emptyDescription: t("inbox.messages.emptyDescription"),
              filteredTitle: t("inbox.messages.filteredEmptyTitle"),
              filteredDescription: t("inbox.messages.filteredEmptyDescription"),
              loadMore: t("inbox.messages.loadMore"),
            }
          : {
              loading: t("inbox.reviews.loading"),
              emptyTitle: t("inbox.reviews.emptyTitle"),
              emptyDescription: t("inbox.reviews.emptyDescription"),
              filteredTitle: t("inbox.reviews.filteredEmptyTitle"),
              filteredDescription: t("inbox.reviews.filteredEmptyDescription"),
              loadMore: t("inbox.reviews.loadMore"),
            };

    const externalSyncKey = `${h.props.initialView ?? ""}|${h.props.initialFilter ?? ""}`;

    const renderInspectorBody = () => {
      if (!model.inspectorOpen || inspectedItem === undefined) {
        return h.p
          .class("m-0 py-8 text-center text-xs text-ink-tertiary")
          .children(t("collection.inspector.empty"));
      }
      const channel = channelSummaryOf(itemChannelIdOf(inspectedItem), roster);
      switch (inspectedItem._tag) {
        case "Thread":
          return ThreadInspectorPanel(h, {
            key: `inbox-thread-inspector-${inspectedItem.row.threadId}`,
            props: {
              thread: inspectedItem.row,
              channelLabel: channel.label,
              channelColor: channel.color,
              pendingActions: model.pendingActions,
              replyClearSeqByTarget: model.replyClearSeqByTarget,
            },
            onEmit: {
              RequestedReplyComment: ({ commentId, text }) =>
                InboxScreenMsg.RequestedReplyComment({ commentId, text }),
              RequestedArchiveComment: ({ commentId }) =>
                InboxScreenMsg.RequestedArchiveComment({ commentId }),
              RequestedOpenComment: ({ commentId }) =>
                InboxScreenMsg.RequestedOpenComment({ commentId }),
              RequestedModerateComment: ({ commentId, action }) =>
                InboxScreenMsg.RequestedModerateComment({ commentId, action }),
              DomainDenied: ({ tag }) => InboxScreenMsg.DetectedDenial({ tag }),
            },
          });
        case "Conversation":
          return ConversationInspectorPanel(h, {
            key: `inbox-conv-inspector-${inspectedItem.row.conversationId}`,
            props: {
              conversation: inspectedItem.row,
              channelLabel: channel.label,
              channelColor: channel.color,
              nowMs: model.nowMs,
              pendingAction:
                model.pendingActions.find(
                  (entry) => entry.targetId === inspectedItem.row.conversationId,
                )?.action ?? null,
              replyClearSeq: model.replyClearSeqByTarget[inspectedItem.row.conversationId] ?? 0,
            },
            onEmit: {
              RequestedSendMessage: ({ conversationId, text }) =>
                InboxScreenMsg.RequestedSendMessage({ conversationId, text }),
              RequestedMarkRead: ({ conversationId }) =>
                InboxScreenMsg.RequestedMarkRead({ conversationId }),
              RequestedAcceptConversation: ({ conversationId }) =>
                InboxScreenMsg.RequestedAcceptConversation({ conversationId }),
              RequestedSetConversationStatus: ({ conversationId, status }) =>
                InboxScreenMsg.RequestedSetConversationStatus({ conversationId, status }),
              DomainDenied: ({ tag }) => InboxScreenMsg.DetectedDenial({ tag }),
            },
          });
        case "Review":
          return ReviewInspectorPanel(h, {
            key: `inbox-review-inspector-${inspectedItem.row.reviewId}`,
            props: {
              review: inspectedItem.row,
              channelLabel: channel.label,
              channelColor: channel.color,
              pendingAction:
                model.pendingActions.find((entry) => entry.targetId === inspectedItem.row.reviewId)
                  ?.action ?? null,
              replyClearSeq: model.replyClearSeqByTarget[inspectedItem.row.reviewId] ?? 0,
            },
            onEmit: {
              RequestedReplyReview: ({ reviewId, text }) =>
                InboxScreenMsg.RequestedReplyReview({ reviewId, text }),
              RequestedArchiveReview: ({ reviewId }) =>
                InboxScreenMsg.RequestedArchiveReview({ reviewId }),
              RequestedOpenReview: ({ reviewId }) =>
                InboxScreenMsg.RequestedOpenReview({ reviewId }),
              RequestedWithdrawReviewReply: ({ reviewId }) =>
                InboxScreenMsg.RequestedWithdrawReviewReply({ reviewId }),
            },
          });
      }
    };

    const loadMoreFooter =
      moreTag !== undefined && moreTag !== "End"
        ? h.div.class("flex justify-center py-3").children(
            Button(h, {
              variant: "secondary",
              size: "sm",
              loading: moreTag === "Loading",
              onPress: InboxScreenMsg.LoadedMore(),
            }).children(emptyCopy.loadMore),
          )
        : undefined;

    const listFooter =
      hiddenByFilters > 0 || loadMoreFooter !== undefined
        ? h.div.class("flex flex-col").children(
            hiddenByFilters > 0
              ? FilteredFooter(h, {
                  hiddenCount: hiddenByFilters,
                  onClear: InboxScreenMsg.ClearedFilters(),
                })
              : undefined,
            loadMoreFooter,
          )
        : undefined;

    const loadMoreAlert =
      !isConsentRejected && !isPermissionRejected && !isDenied && moreTag === "Failed"
        ? t("inbox.error.loadMore")
        : null;
    const mainAlert = model.inspectorOpen ? loadMoreAlert : (model.errorBanner ?? loadMoreAlert);
    const mainAlertDismissible = !model.inspectorOpen && model.errorBanner !== null;
    const inspectorAlert = model.inspectorOpen ? model.errorBanner : null;

    const renderAlertBanner = (message: string, dismissible: boolean, marginClass: string) =>
      h.div
        .attrs({ role: "alert" })
        .class(
          cn(
            "flex items-center justify-between gap-2 rounded-control bg-danger-soft px-3 py-2 text-xs text-danger-text",
            marginClass,
          ),
        )
        .children(
          h.span
            .class("flex min-w-0 items-center gap-1.5 break-words")
            .children(icon(h, AlertCircle, { class: "size-3.5 shrink-0" }), message),
          dismissible
            ? Button(h, {
                variant: "pill-ghost",
                size: "icon-xs",
                onPress: InboxScreenMsg.DismissedError(),
              })
                .attr("aria-label", t("posts.error.dismiss"))
                .children(icon(h, X, { class: "size-3" }))
            : undefined,
        );

    const wrapEmptyState = (
      node: View.Content<typeof InboxScreenMsg.Type>,
      footerNode?: View.Content<typeof InboxScreenMsg.Type>,
    ) =>
      h.div
        .class(
          "flex flex-1 flex-col overflow-y-auto pb-[calc(5.5rem+env(safe-area-inset-bottom))] tablet:pb-6",
        )
        .children(node, footerNode);

    return h.div.class("flex min-h-0 flex-1 flex-col overflow-hidden").children(
      InboxUrlSync(h, {
        key: `inbox-url-sync-${externalSyncKey}`,
        props: {
          view: h.props.initialView ?? null,
          filter: h.props.initialFilter ?? null,
        },
        onEmit: {
          Changed: ({ view, filter }) => InboxScreenMsg.SyncedExternalSearch({ view, filter }),
        },
      }),
      CollectionHeader(h, {
        title: t("inbox.title"),
        count: filteredItems.length,
        favorite: model.favorite,
        onToggleFavorite: InboxScreenMsg.ToggledFavorite(),
        tabs,
        activeTab: model.activeTab,
        onSelectTab: (id) => InboxScreenMsg.SelectedTab({ id }),
        filterControl: FilterMenuPopover(h, {
          key: `inbox-filter-popover-${model.activeTab}`,
          props: {
            open: model.filterOpen,
            facets: [...facetViews],
            rules: [...model.rules],
            triggerMode: "header",
          },
          onEmit: {
            RequestedOpen: () => InboxScreenMsg.SetFilterOpen({ open: true }),
            RequestedClose: () => InboxScreenMsg.SetFilterOpen({ open: false }),
            ToggledValue: ({ facet, value }) => InboxScreenMsg.ToggledFilterValue({ facet, value }),
          },
        }),
        displayControl: DisplayPopover(h, {
          key: "inbox-display-popover",
          props: {
            open: model.displayOpen,
            display: model.display,
            layouts: layoutOptions,
            groupOptions: groupsSpec.map((g) => ({ id: g.id, label: g.label })),
            sortOptions: sortsSpec.map((s) => ({ id: s.id, label: s.label })),
            propertyOptions,
          },
          onEmit: {
            RequestedOpen: () => InboxScreenMsg.SetDisplayOpen({ open: true }),
            RequestedClose: () => InboxScreenMsg.SetDisplayOpen({ open: false }),
            ChangedLayout: ({ layout }) => InboxScreenMsg.ChangedLayout({ layout }),
            ChangedGroupBy: ({ groupBy }) => InboxScreenMsg.ChangedGroupBy({ groupBy }),
            ChangedOrderBy: ({ orderBy }) => InboxScreenMsg.ChangedOrderBy({ orderBy }),
            ToggledOrderDirection: () => InboxScreenMsg.ToggledOrderDirection(),
            SetShowEmptyGroups: ({ show }) => InboxScreenMsg.SetShowEmptyGroups({ show }),
            ToggledProperty: ({ property }) => InboxScreenMsg.ToggledProperty({ property }),
          },
        }),
        inspectorOpen: model.inspectorOpen,
        onToggleInspector: InboxScreenMsg.ToggledInspector(),
        onOpenAgent: InboxScreenMsg.OpenedPalette(),
      }),
      h.div
        .attrs({ "aria-live": "assertive", "aria-atomic": "true" })
        .class(mainAlert === null ? "sr-only" : undefined)
        .children(
          mainAlert === null
            ? undefined
            : renderAlertBanner(mainAlert, mainAlertDismissible, "mx-2 mb-1.5"),
        ),
      ActiveFilterCard(h, {
        key: `inbox-active-filters-${model.activeTab}`,
        props: { facets: [...facetViews], rules: [...model.rules] },
        onEmit: {
          ToggledOperator: ({ facet }) => InboxScreenMsg.ToggledFilterOperator({ facet }),
          ToggledValue: ({ facet, value }) => InboxScreenMsg.ToggledFilterValue({ facet, value }),
          RemovedFacet: ({ facet }) => InboxScreenMsg.RemovedFilterFacet({ facet }),
          ClearedAll: () => InboxScreenMsg.ClearedFilters(),
        },
      }),
      h.div.class("relative flex min-h-0 flex-1 overflow-hidden").children(
        h.div.class("flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden").children(
          isConsentRejected
            ? wrapEmptyState(
                Empty(h, {
                  illustration: EmptyInboxIllustration(h),
                  title: t("inbox.error.consent"),
                  description: emptyCopy.emptyDescription,
                }),
              )
            : isPermissionRejected
              ? wrapEmptyState(
                  Empty(h, {
                    illustration: EmptyInboxIllustration(h),
                    title: t("inbox.error.permission"),
                    description: emptyCopy.emptyDescription,
                  }),
                )
              : isDenied
                ? wrapEmptyState(
                    Empty(h, {
                      illustration: EmptyInboxIllustration(h),
                      title: t("auth.verificationRequired"),
                      description: emptyCopy.emptyDescription,
                    }),
                  )
                : failedWithoutData
                  ? wrapEmptyState(
                      Empty(h, {
                        illustration: EmptyInboxIllustration(h),
                        title: t("inbox.error.load"),
                        description: t("workspace.offlineDescription"),
                      }),
                    )
                  : loadingInitial
                    ? h.div
                        .attrs({ role: "status", "aria-live": "polite" })
                        .class(
                          "flex flex-1 items-center justify-center p-8 text-xs text-ink-tertiary",
                        )
                        .children(emptyCopy.loading)
                    : filteredItems.length === 0
                      ? wrapEmptyState(
                          Empty(h, {
                            illustration: EmptyInboxIllustration(h),
                            title:
                              model.rules.length > 0
                                ? emptyCopy.filteredTitle
                                : emptyCopy.emptyTitle,
                            description:
                              model.rules.length > 0
                                ? emptyCopy.filteredDescription
                                : emptyCopy.emptyDescription,
                            action:
                              model.rules.length > 0
                                ? Button(h, {
                                    variant: "secondary",
                                    size: "sm",
                                    onPress: InboxScreenMsg.ClearedFilters(),
                                  }).children(t("collection.filterClearFilters"))
                                : undefined,
                          }),
                          listFooter,
                        )
                      : CollectionList(h, {
                          key: `inbox-list-${model.activeTab}`,
                          flattened,
                          activeId: activeItemId,
                          selectedIds: [],
                          scrollSeq: model.scrollSeq,
                          listLabel: t("inbox.title"),
                          getRowLabel: (item) => itemTitleOf(item, roster),
                          renderRow: (_h, item) => renderRow(item),
                          onToggleGroup: (groupId) => InboxScreenMsg.ToggledGroup({ groupId }),
                          onActivateRow: (id) => InboxScreenMsg.ActivatedRow({ id }),
                          contextActions: contextActionsForTab,
                          onContextAction: (id, action) =>
                            InboxScreenMsg.PickedContextAction({ id, action }),
                          footer: listFooter,
                        }),
        ),
        SplitInspector(h, {
          key: "inbox-inspector",
          props: {
            open: model.inspectorOpen,
            title:
              inspectedItem !== undefined
                ? itemTitleOf(inspectedItem, roster)
                : t("collection.inspector.title"),
            ...(inspectedItem !== undefined
              ? { subtitle: platformMeta[itemPlatformOf(inspectedItem)].label }
              : {}),
          },
          onEmit: {
            RequestedClose: () => InboxScreenMsg.ClosedInspector(),
            SelectedTab: () => undefined,
          },
          slots: {
            body: h.div.class("flex flex-col").children(
              h.div
                .attrs({ "aria-live": "assertive", "aria-atomic": "true" })
                .class(inspectorAlert === null ? "sr-only" : "mb-3")
                .children(
                  inspectorAlert === null ? undefined : renderAlertBanner(inspectorAlert, true, ""),
                ),
              renderInspectorBody(),
            ),
          },
        }),
      ),
    );
  },
});
